package com.hasyim56.batchuploader.service

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import com.hasyim56.batchuploader.data.AppDatabase
import com.hasyim56.batchuploader.data.UploadFileEntity
import com.hasyim56.batchuploader.data.UploadTaskEntity
import com.hasyim56.batchuploader.network.ErrorCategory
import com.hasyim56.batchuploader.network.GitHubApiClient
import com.hasyim56.batchuploader.network.GitHubApiException
import com.hasyim56.batchuploader.network.RetryPolicy
import com.hasyim56.batchuploader.network.StreamAbortedByControlException
import com.hasyim56.batchuploader.network.TreeBlobRef
import com.hasyim56.batchuploader.saf.FileLimitExceededException
import com.hasyim56.batchuploader.saf.InsufficientStorageException
import com.hasyim56.batchuploader.saf.SafFileScanner
import com.hasyim56.batchuploader.saf.SafStagingManager
import com.hasyim56.batchuploader.saf.SafUriAccessException
import com.hasyim56.batchuploader.saf.SourceFileChangedException
import com.hasyim56.batchuploader.saf.StagedFileMissingException
import com.hasyim56.batchuploader.saf.StagingAbortedException
import com.hasyim56.batchuploader.security.SecureTokenStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

sealed class ExecutionOutcome {
    data class Completed(val commitSha: String, val commitUrl: String) : ExecutionOutcome()
    data class Paused(val reason: String) : ExecutionOutcome()
    object Cancelled : ExecutionOutcome()
    data class RetryNeeded(val reason: String) : ExecutionOutcome()
    data class Failed(val errorMessage: String) : ExecutionOutcome()
}

class BatchUploadExecutor(private val context: Context) {

    private val dao = AppDatabase.getInstance(context).uploadDao()
    private val tokenStore = SecureTokenStore(context)
    private val apiClient = GitHubApiClient()

    companion object {
        private const val LARGE_FILE_SERIALIZE_THRESHOLD_BYTES = 15L * 1024L * 1024L
        private const val PROGRESS_EMIT_INTERVAL_MS = 250L
        private const val MAX_STAGING_RECOVERY_RETRIES = 2
        const val ERROR_CODE_USER_PAUSED = "USER_PAUSED"
        const val ERROR_CODE_RETRY_WAIT = "RETRY_WAIT"
        const val ERROR_CODE_INTERRUPTED = "INTERRUPTED"
    }

    fun computeEffectiveConcurrency(task: UploadTaskEntity): Int {
        val requested = task.requestedConcurrency.coerceIn(1, 8)
        if (!task.batterySaver) return requested

        val (pct, charging) = readBatteryState()
        return when {
            !charging && pct <= 20 -> 1
            !charging && pct <= 35 -> minOf(requested, 2)
            else -> requested
        }
    }

    fun readBatteryState(): Pair<Int, Boolean> {
        val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, 100) ?: 100
        val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val pct = if (scale > 0) (level * 100) / scale else 100
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
            status == BatteryManager.BATTERY_STATUS_FULL
        return pct to charging
    }

    fun isNetworkSuitable(wifiOnly: Boolean): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val net = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(net) ?: return false
        val hasInternet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        if (!hasInternet) return false
        if (wifiOnly) {
            return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
        }
        return true
    }

    private fun checkControlSignals(taskId: String, wifiOnly: Boolean) {
        when (BatchUploadEventBus.getControlSignal(taskId)) {
            "cancel" -> throw UserCancelledException("Dibatalkan oleh pengguna")
            "pause" -> throw PausedSignalException("Dijeda oleh pengguna")
        }
        if (!isNetworkSuitable(wifiOnly)) {
            throw TransientPauseException(
                if (wifiOnly) "Koneksi Wi-Fi terputus saat mengunggah."
                else "Koneksi internet terputus saat mengunggah."
            )
        }
    }

    private suspend fun isExplicitUserCancel(taskId: String): Boolean {
        if (BatchUploadEventBus.getControlSignal(taskId) == "cancel") return true
        return dao.getTaskById(taskId)?.status == "cancelled"
    }

    private suspend fun cooperativeSleep(taskId: String, wifiOnly: Boolean, durationMs: Long) {
        var remaining = durationMs.coerceAtLeast(0L)
        while (remaining > 0L) {
            checkControlSignals(taskId, wifiOnly)
            val slice = minOf(remaining, 350L)
            delay(slice)
            remaining -= slice
        }
        checkControlSignals(taskId, wifiOnly)
    }

    private suspend fun recoverTaskFromManifestIfNeeded(taskId: String): Pair<UploadTaskEntity?, List<UploadFileEntity>> {
        var task = dao.getTaskById(taskId)
        var files = if (task != null) dao.getFilesForTask(taskId) else emptyList()

        if (task == null || files.isEmpty()) {
            val manifest = SafStagingManager.loadTaskManifest(context, taskId)
            if (manifest != null && manifest.files.isNotEmpty()) {
                val restoredTask = task ?: manifest.task
                val restoredFiles = manifest.files
                dao.insertTaskWithFiles(restoredTask, restoredFiles)
                task = dao.getTaskById(taskId) ?: restoredTask
                files = dao.getFilesForTask(taskId).ifEmpty { restoredFiles }
                BatchUploadEventBus.emit(
                    UploadBusEvent.Log(
                        "Antrean task $taskId dipulihkan dari manifest persisten (${files.size} file).",
                        "warn"
                    )
                )
            }
        }
        return task to files
    }

    suspend fun executeTask(
        taskId: String,
        triggeredByUserResume: Boolean = false,
        onNotificationProgress: (percent: Int, title: String, subtitle: String) -> Unit
    ): ExecutionOutcome = withContext(Dispatchers.IO) {
        TaskExecutionRegistry.mutexFor(taskId).withLock {
            val pendingSignal = BatchUploadEventBus.getControlSignal(taskId)
            if (pendingSignal == "cancel") {
                val existing = dao.getTaskById(taskId)
                if (existing != null) {
                    markTaskState(existing, "cancelled", 0, existing.completedFiles, 0, "Dibatalkan oleh pengguna", stage = "CANCELLED")
                }
                SafStagingManager.cleanupTaskStaging(context, taskId)
                return@withLock ExecutionOutcome.Cancelled
            }
            if (pendingSignal == "pause" && !triggeredByUserResume) {
                return@withLock ExecutionOutcome.Paused("Dijeda oleh pengguna")
            }

            if (triggeredByUserResume) {
                BatchUploadEventBus.clearPauseIfPresent(taskId)
            }

            val (recoveredTask, recoveredFiles) = recoverTaskFromManifestIfNeeded(taskId)
            val task = recoveredTask
                ?: return@withLock ExecutionOutcome.Failed("Task $taskId tidak ditemukan di Room DB maupun manifest staging.")

            if (task.status == "cancelled") {
                SafStagingManager.cleanupTaskStaging(context, taskId)
                return@withLock ExecutionOutcome.Cancelled
            }
            if (task.status == "paused" && task.errorCode == ERROR_CODE_USER_PAUSED && !triggeredByUserResume) {
                return@withLock ExecutionOutcome.Paused("Dijeda oleh pengguna")
            }
            if (task.status == "completed" && task.remoteVerified && !task.commitSha.isNullOrBlank()) {
                return@withLock ExecutionOutcome.Completed(task.commitSha, task.commitUrl.orEmpty())
            }

            // Clear pause flag once verified this run is genuinely resuming/starting
            BatchUploadEventBus.clearPauseIfPresent(taskId)

            val files = recoveredFiles
            if (files.isEmpty()) {
                val permTree = SafFileScanner.hasPersistedUriPermission(context, task.sourceTreeUri)
                val diag = SafStagingManager.formatDiagnostics(
                    taskId = taskId,
                    fileId = "<queue>",
                    uriString = task.sourceTreeUri,
                    stagingPath = SafStagingManager.getStagingTaskDir(context, taskId).absolutePath,
                    permissionGranted = permTree,
                    fileSize = task.totalBytes,
                    stage = "QUEUE_LOAD"
                )
                val msg = "Tidak ada file dalam antrean task $taskId. $diag"
                markTaskFailed(task, msg, ErrorCategory.UNKNOWN.name)
                return@withLock ExecutionOutcome.Failed(msg)
            }

            if (task.isDryRun) {
                return@withLock runDryRun(task, files.size, onNotificationProgress)
            }

            val token = tokenStore.getToken()
                ?: run {
                    val msg = "Token PAT tidak ditemukan di Keystore."
                    markTaskFailed(task, msg, ErrorCategory.AUTH_INVALID.name)
                    return@withLock ExecutionOutcome.Failed(msg)
                }

            if (!isNetworkSuitable(task.wifiOnly)) {
                val msg = if (task.wifiOnly) {
                    "Menunggu koneksi Wi-Fi (mode Wi-Fi Only aktif)."
                } else {
                    "Koneksi internet terputus. Menunggu jaringan kembali."
                }
                markTaskState(
                    task = task,
                    status = "paused",
                    pct = task.progressPercent.coerceAtMost(99),
                    completed = task.completedFiles,
                    failed = task.failedFiles,
                    phase = msg,
                    stage = "RETRY_WAIT",
                    errorCode = ERROR_CODE_RETRY_WAIT
                )
                SafStagingManager.saveTaskManifest(context, task.copy(status = "paused", errorCode = ERROR_CODE_RETRY_WAIT, currentPhase = msg), files)
                return@withLock ExecutionOutcome.RetryNeeded(msg)
            }

            val (batPct, charging) = readBatteryState()
            if (task.batterySaver && !charging && batPct < 10) {
                val msg = "Baterai di bawah 10% ($batPct%). Task dijeda untuk hemat daya."
                markTaskState(task, "paused", task.progressPercent.coerceAtMost(99), task.completedFiles, task.failedFiles, msg, errorCode = ERROR_CODE_RETRY_WAIT)
                SafStagingManager.saveTaskManifest(context, task.copy(status = "paused", errorCode = ERROR_CODE_RETRY_WAIT, currentPhase = msg), files)
                return@withLock ExecutionOutcome.Paused(msg)
            }

            val totalBytes = files.sumOf { it.size.coerceAtLeast(0L) }.coerceAtLeast(task.totalBytes)
            val initialUploaded = files.sumOf { f ->
                if (!f.blobSha.isNullOrBlank()) f.size.coerceAtLeast(0L) else 0L
            }
            val alreadyCompleted = files.count { !it.blobSha.isNullOrBlank() }
            val useLegacyBase64 = task.transportMode == "legacy_base64"

            // Pre-validate hard GitHub 100 MiB object limit and emit advisory warnings (>50 MiB)
            try {
                for (f in files) {
                    SafStagingManager.validateGitBlobSize(f.size, f.finalPath)
                    if (f.size > SafStagingManager.ADVISORY_LARGE_FILE_BYTES) {
                        val sizeMb = String.format("%.1f", f.size / (1024.0 * 1024.0))
                        BatchUploadEventBus.emit(
                            UploadBusEvent.Log(
                                "Peringatan ukuran besar: '${f.finalPath}' ($sizeMb MiB > 50 MiB). Memproses via streaming pipeline (batas keras GitHub 100 MiB).",
                                "warning"
                            )
                        )
                    }
                }
            } catch (limitErr: FileLimitExceededException) {
                val latest = dao.getTaskById(taskId) ?: task
                markTaskFailed(latest, limitErr.message ?: "Ukuran file melewati batas 100 MiB.", ErrorCategory.VALIDATION_OR_LIMIT.name)
                return@withLock ExecutionOutcome.Failed(limitErr.message ?: "Ukuran file melewati batas 100 MiB.")
            }

            val resumePct = if (totalBytes > 0L) {
                (3 + ((initialUploaded * 90L) / totalBytes)).toInt().coerceIn(3, 95)
            } else {
                maxOf(3, task.progressPercent.coerceAtMost(95))
            }

            val runningTask = task.copy(
                totalBytes = totalBytes,
                uploadedBytes = initialUploaded,
                errorCode = null,
                errorMessage = null
            )
            markTaskState(
                task = runningTask,
                status = "running",
                pct = resumePct,
                completed = alreadyCompleted,
                failed = 0,
                phase = if (useLegacyBase64) "Mengambil referensi Git (mode fallback)..." else "Mengambil referensi Git (streaming mode)...",
                stage = "VALIDATING",
                errorCode = null
            )
            SafStagingManager.saveTaskManifest(context, runningTask.copy(status = "running"), files)
            BatchUploadEventBus.emit(
                UploadBusEvent.Log(
                    "Memulai background batch upload (${files.size} file, ${formatMb(totalBytes)}) ke ${task.owner}/${task.repo}@${task.branch} [mode=${task.transportMode}]...",
                    "info"
                )
            )
            onNotificationProgress(resumePct, "${task.owner}/${task.repo}", "Memeriksa branch & koneksi GitHub...")

            var shouldCleanupStaging = false

            try {
                // Re-ensure persistable permission on sourceTreeUri if available
                task.sourceTreeUri?.takeIf { it.isNotBlank() }?.let { treeStr ->
                    try {
                        SafFileScanner.takePersistableReadPermission(context, android.net.Uri.parse(treeStr))
                    } catch (_: Exception) {
                        // Best-effort
                    }
                }

                // Pre-stage any files that lack persistable URI permissions while temporary grants are alive
                val executionFiles = if (!useLegacyBase64) {
                    preStageTransientUriFiles(runningTask, files)
                    dao.getFilesForTask(taskId).ifEmpty { files }
                } else {
                    files
                }

                val remoteState = withTransientRetry(runningTask, null) {
                    apiClient.getRemoteBranchState(token, task.owner, task.repo, task.branch)
                }
                val initialParentSha = remoteState.commitSha
                val baseTreeSha = remoteState.treeSha

                val concurrency = computeEffectiveConcurrency(runningTask)
                val semaphore = Semaphore(concurrency)
                val largeFileSemaphore = Semaphore(1)
                val totalCount = executionFiles.size

                val completedCounter = AtomicInteger(alreadyCompleted)
                val uploadedBytesCounter = AtomicLong(initialUploaded)
                val streamStartedAtMs = System.currentTimeMillis()
                val lastEmitAtMs = AtomicLong(0L)
                val treeRefs = ArrayList<TreeBlobRef>(totalCount)
                val lock = Any()

                fun computeSessionSpeedBps(uploaded: Long, nowMs: Long = System.currentTimeMillis()): Long {
                    val elapsedSec = ((nowMs - streamStartedAtMs).coerceAtLeast(500L)) / 1000.0
                    val netSessionBytes = (uploaded - initialUploaded).coerceAtLeast(0L)
                    return (netSessionBytes / elapsedSec).toLong().coerceAtLeast(0L)
                }

                fun publishByteProgress(phase: String, stage: String, force: Boolean = false) {
                    val now = System.currentTimeMillis()
                    val prev = lastEmitAtMs.get()
                    if (!force && now - prev < PROGRESS_EMIT_INTERVAL_MS) return
                    if (!force && !lastEmitAtMs.compareAndSet(prev, now)) return

                    val uploaded = uploadedBytesCounter.get().coerceIn(0L, totalBytes)
                    val done = completedCounter.get()
                    val speedBps = computeSessionSpeedBps(uploaded, now)
                    val remainingBytes = (totalBytes - uploaded).coerceAtLeast(0L)
                    val etaSeconds = if (speedBps > 0L && remainingBytes > 0L) remainingBytes / speedBps else null

                    val bytePct = if (totalBytes > 0L) {
                        5 + ((uploaded * 90L) / totalBytes).toInt()
                    } else {
                        5 + ((done * 90) / totalCount.coerceAtLeast(1))
                    }
                    val pct = bytePct.coerceIn(5, 95)

                    onNotificationProgress(pct, "${task.owner}/${task.repo}", phase)
                    BatchUploadEventBus.emit(
                        UploadBusEvent.TaskProgress(
                            taskId = taskId,
                            status = "running",
                            progressPercent = pct,
                            completedFiles = done,
                            failedFiles = 0,
                            currentPhase = phase,
                            uploadedBytes = uploaded,
                            totalBytes = totalBytes,
                            speedBytesPerSec = speedBps,
                            etaSeconds = etaSeconds,
                            remoteVerified = false,
                            stage = stage
                        )
                    )
                }

                coroutineScope {
                    val jobs = executionFiles.map { fileEntity ->
                        async {
                            val needsLargeLock = fileEntity.size >= LARGE_FILE_SERIALIZE_THRESHOLD_BYTES
                            if (needsLargeLock) {
                                largeFileSemaphore.withPermit {
                                    semaphore.withPermit {
                                        processSingleFile(
                                            task = runningTask,
                                            initialFileEntity = fileEntity,
                                            token = token,
                                            useLegacyBase64 = useLegacyBase64,
                                            completedCounter = completedCounter,
                                            uploadedBytesCounter = uploadedBytesCounter,
                                            totalCount = totalCount,
                                            treeRefs = treeRefs,
                                            lock = lock,
                                            computeSpeedBps = { uploaded -> computeSessionSpeedBps(uploaded) },
                                            publishProgress = { phase, stage, force -> publishByteProgress(phase, stage, force) }
                                        )
                                    }
                                }
                            } else {
                                semaphore.withPermit {
                                    processSingleFile(
                                        task = runningTask,
                                        initialFileEntity = fileEntity,
                                        token = token,
                                        useLegacyBase64 = useLegacyBase64,
                                        completedCounter = completedCounter,
                                        uploadedBytesCounter = uploadedBytesCounter,
                                        totalCount = totalCount,
                                        treeRefs = treeRefs,
                                        lock = lock,
                                        computeSpeedBps = { uploaded -> computeSessionSpeedBps(uploaded) },
                                        publishProgress = { phase, stage, force -> publishByteProgress(phase, stage, force) }
                                    )
                                }
                            }
                        }
                    }
                    jobs.awaitAll()
                }

                checkControlSignals(taskId, task.wifiOnly)

                // Reload authoritative DB files to guarantee 100% of files have blobSha before committing tree
                val persistedFilesAfterUpload = dao.getFilesForTask(taskId)
                val mergedRefs = LinkedHashMap<String, TreeBlobRef>(totalCount)
                for (ref in treeRefs) {
                    mergedRefs[ref.path] = ref
                }
                for (pf in persistedFilesAfterUpload) {
                    val sha = pf.blobSha
                    if (!sha.isNullOrBlank() && !mergedRefs.containsKey(pf.finalPath)) {
                        mergedRefs[pf.finalPath] = TreeBlobRef(pf.finalPath, sha)
                    }
                }
                val expectedUniquePaths = files.map { it.finalPath }.distinct().size
                if (mergedRefs.size < expectedUniquePaths) {
                    throw StagedFileMissingException(
                        "Sebagian blob belum siap untuk commit (${mergedRefs.size}/$expectedUniquePaths file, task=$taskId)."
                    )
                }

                // Reconcile pending commit or create commit + update ref idempotently
                val latestTaskBeforeCommit = dao.getTaskById(taskId) ?: runningTask
                val pendingSha = latestTaskBeforeCommit.pendingCommitSha

                val resolvedCommitSha: String = if (!pendingSha.isNullOrBlank()) {
                    val alreadyOnHead = try {
                        apiClient.verifyCommitAndBranchRef(token, task.owner, task.repo, task.branch, pendingSha)
                    } catch (_: Exception) {
                        null
                    }
                    if (alreadyOnHead?.verified != true) {
                        onNotificationProgress(97, "${task.owner}/${task.repo}", "Menyelesaikan update branch ref...")
                        markTaskState(
                            latestTaskBeforeCommit,
                            "running",
                            97,
                            totalCount,
                            0,
                            "Menyelesaikan update branch ref (${pendingSha.take(7)})...",
                            stage = "COMMITTING"
                        )
                        withTransientRetry(runningTask, null) {
                            apiClient.updateBranchRef(
                                token = token,
                                owner = task.owner,
                                repo = task.repo,
                                branch = task.branch,
                                commitSha = pendingSha,
                                hadParentCommit = !initialParentSha.isNullOrBlank(),
                                forcePush = task.forcePush
                            )
                        }
                    }
                    pendingSha
                } else {
                    val latestRemote = withTransientRetry(runningTask, null) {
                        apiClient.getRemoteBranchState(token, task.owner, task.repo, task.branch)
                    }
                    if (!task.forcePush && initialParentSha != null && latestRemote.commitSha != null && latestRemote.commitSha != initialParentSha) {
                        throw GitHubApiException(
                            statusCode = 409,
                            message = "Branch '${task.branch}' berubah di remote saat file sedang diunggah (${initialParentSha.take(7)} -> ${latestRemote.commitSha.take(7)}). Sinkronkan ulang atau aktifkan Force Push bila disengaja.",
                            isTransient = false,
                            category = ErrorCategory.CONFLICT
                        )
                    }

                    onNotificationProgress(97, "${task.owner}/${task.repo}", "Membangun Git Tree & Commit...")
                    markTaskState(
                        latestTaskBeforeCommit,
                        "running",
                        97,
                        totalCount,
                        0,
                        "Membangun Git Tree & Commit (${mergedRefs.size} objek)...",
                        stage = "COMMITTING"
                    )

                    val effectiveParentSha = latestRemote.commitSha ?: initialParentSha
                    val effectiveBaseTreeSha = latestRemote.treeSha ?: baseTreeSha

                    val uniqueTreeRefs = mergedRefs.values.toList()
                    val newCommitSha = withTransientRetry(runningTask, null) {
                        apiClient.createTreeAndCommit(
                            token = token,
                            owner = task.owner,
                            repo = task.repo,
                            commitMessage = task.commitMessage,
                            parentCommitSha = effectiveParentSha,
                            baseTreeSha = effectiveBaseTreeSha,
                            blobs = uniqueTreeRefs
                        )
                    }
                    dao.updatePendingCommitSha(taskId, newCommitSha, System.currentTimeMillis())

                    withTransientRetry(runningTask, null) {
                        apiClient.updateBranchRef(
                            token = token,
                            owner = task.owner,
                            repo = task.repo,
                            branch = task.branch,
                            commitSha = newCommitSha,
                            hadParentCommit = !effectiveParentSha.isNullOrBlank(),
                            forcePush = task.forcePush
                        )
                    }
                    newCommitSha
                }

                val commitSha = resolvedCommitSha

                // Cap progress at 99% until remote commit + branch HEAD verification succeeds
                onNotificationProgress(99, "${task.owner}/${task.repo}", "Memverifikasi commit di GitHub...")
                markTaskState(
                    dao.getTaskById(taskId) ?: runningTask,
                    "running",
                    99,
                    totalCount,
                    0,
                    "Memverifikasi commit & branch HEAD di remote...",
                    stage = "VERIFYING"
                )

                val verification = withTransientRetry(runningTask, null) {
                    apiClient.verifyCommitAndBranchRef(token, task.owner, task.repo, task.branch, commitSha)
                }
                if (!verification.verified) {
                    throw GitHubApiException(
                        statusCode = 409,
                        message = "Verifikasi remote gagal: ${verification.detail}",
                        isTransient = false,
                        category = ErrorCategory.CONFLICT
                    )
                }

                val finalFiles = dao.getFilesForTask(taskId)
                for (f in finalFiles) {
                    dao.updateFileDetailedProgress(
                        fileId = f.id,
                        status = "success",
                        stage = "SUCCEEDED",
                        message = "Terverifikasi remote ✓",
                        bytesUploaded = f.size,
                        errorCode = null,
                        blobSha = f.blobSha
                    )
                    BatchUploadEventBus.emit(
                        UploadBusEvent.FileStatus(
                            taskId = taskId,
                            fileId = f.effectiveSourceFileId(),
                            status = "success",
                            message = "Terverifikasi remote ✓",
                            blobSha = f.blobSha,
                            bytesUploaded = f.size,
                            stage = "SUCCEEDED",
                            checksumSha256 = f.checksumSha256
                        )
                    )
                }

                val commitUrl = "https://github.com/${URLEncoder.encode(task.owner, "UTF-8")}/" +
                    "${URLEncoder.encode(task.repo, "UTF-8")}/commit/$commitSha"

                val elapsedSecTotal = ((System.currentTimeMillis() - streamStartedAtMs).coerceAtLeast(1000L)) / 1000.0
                val avgSpeed = ((totalBytes - initialUploaded).coerceAtLeast(0L) / elapsedSecTotal).toLong().coerceAtLeast(0L)

                val completedEntity = (dao.getTaskById(taskId) ?: runningTask).copy(
                    status = "completed",
                    progressPercent = 100,
                    completedFiles = totalCount,
                    failedFiles = 0,
                    totalBytes = totalBytes,
                    uploadedBytes = totalBytes,
                    currentPhase = "Selesai & terverifikasi remote! Commit ${commitSha.take(7)} berhasil.",
                    commitSha = commitSha,
                    commitUrl = commitUrl,
                    pendingCommitSha = null,
                    remoteVerified = true,
                    averageSpeedBps = avgSpeed,
                    errorMessage = null,
                    errorCode = null,
                    wasRecoveredFromInterruption = false,
                    updatedAt = System.currentTimeMillis()
                )
                dao.upsertTask(completedEntity)
                shouldCleanupStaging = true

                BatchUploadEventBus.emit(
                    UploadBusEvent.TaskProgress(
                        taskId = taskId,
                        status = "completed",
                        progressPercent = 100,
                        completedFiles = totalCount,
                        failedFiles = 0,
                        currentPhase = completedEntity.currentPhase,
                        commitSha = commitSha,
                        commitUrl = commitUrl,
                        uploadedBytes = totalBytes,
                        totalBytes = totalBytes,
                        speedBytesPerSec = avgSpeed,
                        etaSeconds = 0L,
                        remoteVerified = true,
                        stage = "SUCCEEDED"
                    )
                )
                BatchUploadEventBus.emit(
                    UploadBusEvent.Log(
                        "SUKSES & TERVERIFIKASI! $totalCount file (${formatMb(totalBytes)}) di-commit ke ${task.owner}/${task.repo}@${task.branch} (SHA: ${commitSha.take(7)}).",
                        "success"
                    )
                )
                ExecutionOutcome.Completed(commitSha, commitUrl)
            } catch (_: PausedSignalException) {
                withContext(NonCancellable) {
                    persistPausedCheckpoint(
                        taskId = taskId,
                        fallbackTask = runningTask,
                        phase = "Dijeda oleh pengguna (cache & blob tersimpan)",
                        stage = "QUEUED",
                        errorCode = ERROR_CODE_USER_PAUSED,
                        wasRecovered = false
                    )
                }
                ExecutionOutcome.Paused("Dijeda oleh pengguna")
            } catch (e: TransientPauseException) {
                withContext(NonCancellable) {
                    val safeMsg = RetryPolicy.sanitizeDiagnosticText(e.message ?: "Menunggu koneksi")
                    persistPausedCheckpoint(
                        taskId = taskId,
                        fallbackTask = runningTask,
                        phase = safeMsg,
                        stage = "RETRY_WAIT",
                        errorCode = ERROR_CODE_RETRY_WAIT,
                        wasRecovered = false
                    )
                    ExecutionOutcome.RetryNeeded(safeMsg)
                }
            } catch (e: CancellationException) {
                withContext(NonCancellable) {
                    val explicitCancel = e is UserCancelledException || isExplicitUserCancel(taskId)
                    val latest = dao.getTaskById(taskId) ?: runningTask
                    if (explicitCancel) {
                        shouldCleanupStaging = true
                        markTaskState(latest, "cancelled", 0, latest.completedFiles, 0, "Dibatalkan oleh pengguna", stage = "CANCELLED")
                        ExecutionOutcome.Cancelled
                    } else if (BatchUploadEventBus.getControlSignal(taskId) == "pause") {
                        shouldCleanupStaging = false
                        persistPausedCheckpoint(
                            taskId = taskId,
                            fallbackTask = latest,
                            phase = "Dijeda oleh pengguna (cache & blob tersimpan)",
                            stage = "QUEUED",
                            errorCode = ERROR_CODE_USER_PAUSED,
                            wasRecovered = false
                        )
                        ExecutionOutcome.Paused("Dijeda oleh pengguna")
                    } else {
                        // Interrupted by WorkManager constraint change, service lifecycle stop, or system doze.
                        // Keep ALL staged .bin files, manifest.json & uploaded blob SHAs intact for seamless resume!
                        shouldCleanupStaging = false
                        val safePhase = "Eksekusi latar belakang terhenti — progress & staging tetap aman, siap dilanjutkan"
                        persistPausedCheckpoint(
                            taskId = taskId,
                            fallbackTask = latest,
                            phase = safePhase,
                            stage = "QUEUED",
                            errorCode = ERROR_CODE_INTERRUPTED,
                            wasRecovered = true
                        )
                        ExecutionOutcome.Paused(safePhase)
                    }
                }
            } catch (e: SafUriAccessException) {
                val latest = dao.getTaskById(taskId) ?: runningTask
                val safeMsg = RetryPolicy.sanitizeDiagnosticText(e.message)
                markTaskFailed(latest, safeMsg, e.category.name)
                saveCurrentManifestSnapshot(taskId)
                ExecutionOutcome.Failed(safeMsg)
            } catch (e: StagedFileMissingException) {
                val latest = dao.getTaskById(taskId) ?: runningTask
                val safeMsg = RetryPolicy.sanitizeDiagnosticText(e.message ?: "File staging tidak ditemukan dan tidak dapat dipulihkan dari SAF.")
                markTaskFailed(latest, safeMsg, ErrorCategory.STAGING_MISSING.name)
                saveCurrentManifestSnapshot(taskId)
                ExecutionOutcome.Failed(safeMsg)
            } catch (e: SourceFileChangedException) {
                val latest = dao.getTaskById(taskId) ?: runningTask
                val safeMsg = RetryPolicy.sanitizeDiagnosticText(e.message)
                markTaskFailed(latest, safeMsg, ErrorCategory.SOURCE_CHANGED.name)
                saveCurrentManifestSnapshot(taskId)
                ExecutionOutcome.Failed(safeMsg)
            } catch (e: FileLimitExceededException) {
                val latest = dao.getTaskById(taskId) ?: runningTask
                val safeMsg = RetryPolicy.sanitizeDiagnosticText(e.message)
                markTaskFailed(latest, safeMsg, ErrorCategory.VALIDATION_OR_LIMIT.name)
                saveCurrentManifestSnapshot(taskId)
                ExecutionOutcome.Failed(safeMsg)
            } catch (e: InsufficientStorageException) {
                val latest = dao.getTaskById(taskId) ?: runningTask
                val safeMsg = RetryPolicy.sanitizeDiagnosticText(e.message)
                markTaskFailed(latest, safeMsg, ErrorCategory.STORAGE_FULL.name)
                saveCurrentManifestSnapshot(taskId)
                ExecutionOutcome.Failed(safeMsg)
            } catch (e: GitHubApiException) {
                val latest = dao.getTaskById(taskId) ?: runningTask
                val safeMsg = RetryPolicy.sanitizeDiagnosticText(e.message)
                if (e.isTransient && latest.autoRetryOnReconnect && latest.retryCount < latest.maxRetries) {
                    dao.resetInFlightFilesOnPause(taskId, "paused", "RETRY_WAIT", "Dijadwalkan ulang untuk retry")
                    val freshFiles = dao.getFilesForTask(taskId)
                    val doneCount = freshFiles.count { !it.blobSha.isNullOrBlank() }
                    val uploadedBytes = freshFiles.sumOf { if (!it.blobSha.isNullOrBlank()) it.size.coerceAtLeast(0L) else 0L }
                    val nextTask = latest.copy(
                        status = "pending",
                        completedFiles = doneCount,
                        uploadedBytes = uploadedBytes,
                        retryCount = latest.retryCount + 1,
                        errorMessage = safeMsg,
                        errorCode = ERROR_CODE_RETRY_WAIT,
                        currentPhase = "Retry otomatis (${latest.retryCount + 1}/${latest.maxRetries})...",
                        updatedAt = System.currentTimeMillis()
                    )
                    dao.upsertTask(nextTask)
                    SafStagingManager.saveTaskManifest(context, nextTask, freshFiles)
                    ExecutionOutcome.RetryNeeded(safeMsg)
                } else {
                    markTaskFailed(latest, safeMsg, e.category.name)
                    saveCurrentManifestSnapshot(taskId)
                    ExecutionOutcome.Failed(safeMsg)
                }
            } catch (e: Exception) {
                val latest = dao.getTaskById(taskId) ?: runningTask
                val msg = RetryPolicy.sanitizeDiagnosticText(e.message ?: "Terjadi kesalahan saat upload")
                if (latest.autoRetryOnReconnect && (RetryPolicy.isTransientNetworkException(e) || !isNetworkSuitable(latest.wifiOnly)) && latest.retryCount < latest.maxRetries) {
                    val freshFiles = dao.getFilesForTask(taskId)
                    dao.resetInFlightFilesOnPause(taskId, "paused", "RETRY_WAIT", "Dijadwalkan ulang saat koneksi kembali")
                    val doneCount = freshFiles.count { !it.blobSha.isNullOrBlank() }
                    val uploadedBytes = freshFiles.sumOf { if (!it.blobSha.isNullOrBlank()) it.size.coerceAtLeast(0L) else 0L }
                    val nextTask = latest.copy(
                        status = "paused",
                        completedFiles = doneCount,
                        uploadedBytes = uploadedBytes,
                        retryCount = latest.retryCount + 1,
                        errorMessage = msg,
                        errorCode = ERROR_CODE_RETRY_WAIT,
                        currentPhase = "Koneksi terputus — dijadwalkan ulang via WorkManager",
                        updatedAt = System.currentTimeMillis()
                    )
                    dao.upsertTask(nextTask)
                    SafStagingManager.saveTaskManifest(context, nextTask, freshFiles)
                    ExecutionOutcome.RetryNeeded(msg)
                } else {
                    markTaskFailed(latest, msg, ErrorCategory.UNKNOWN.name)
                    saveCurrentManifestSnapshot(taskId)
                    ExecutionOutcome.Failed(msg)
                }
            } finally {
                if (shouldCleanupStaging) {
                    withContext(NonCancellable) {
                        SafStagingManager.cleanupTaskStaging(context, taskId)
                    }
                }
            }
        }
    }

    private suspend fun persistPausedCheckpoint(
        taskId: String,
        fallbackTask: UploadTaskEntity,
        phase: String,
        stage: String,
        errorCode: String,
        wasRecovered: Boolean
    ) {
        dao.resetInFlightFilesOnPause(taskId, "paused", stage, "Siap dilanjutkan")
        val latest = dao.getTaskById(taskId) ?: fallbackTask
        val currentFiles = dao.getFilesForTask(taskId)
        val completedCount = currentFiles.count { !it.blobSha.isNullOrBlank() }
        val uploadedBytes = currentFiles.sumOf { if (!it.blobSha.isNullOrBlank()) it.size.coerceAtLeast(0L) else 0L }
        val totalBytes = latest.totalBytes.coerceAtLeast(currentFiles.sumOf { it.size.coerceAtLeast(0L) })
        val pct = if (totalBytes > 0L) {
            (5 + ((uploadedBytes * 90L) / totalBytes)).toInt().coerceIn(0, 99)
        } else {
            latest.progressPercent.coerceAtMost(99)
        }
        val pausedEntity = latest.copy(
            status = "paused",
            completedFiles = completedCount,
            failedFiles = 0,
            totalBytes = totalBytes,
            uploadedBytes = uploadedBytes,
            progressPercent = pct,
            currentPhase = phase,
            errorCode = errorCode,
            wasRecoveredFromInterruption = wasRecovered,
            updatedAt = System.currentTimeMillis()
        )
        dao.upsertTask(pausedEntity)
        SafStagingManager.saveTaskManifest(context, pausedEntity, currentFiles)
        emitProgress(
            taskId = taskId,
            status = "paused",
            pct = pct,
            completed = completedCount,
            failed = 0,
            phase = phase,
            uploadedBytes = uploadedBytes,
            totalBytes = totalBytes,
            stage = stage,
            errorCode = errorCode
        )
    }

    private suspend fun saveCurrentManifestSnapshot(taskId: String) {
        try {
            val t = dao.getTaskById(taskId) ?: return
            val f = dao.getFilesForTask(taskId)
            if (f.isNotEmpty()) {
                SafStagingManager.saveTaskManifest(context, t, f)
            }
        } catch (_: Exception) {
            // Best-effort snapshot
        }
    }

    private suspend fun preStageTransientUriFiles(
        task: UploadTaskEntity,
        files: List<UploadFileEntity>
    ) {
        val candidates = files.filter { f ->
            f.blobSha.isNullOrBlank() &&
                !f.hasPersistablePermission &&
                !SafFileScanner.hasPersistedUriPermission(context, f.uriString, task.sourceTreeUri)
        }
        if (candidates.isEmpty()) return

        for (fileEntity in candidates) {
            checkControlSignals(task.id, task.wifiOnly)
            val sourceFileId = fileEntity.effectiveSourceFileId()
            val deterministic = SafStagingManager.deterministicBinFile(context, task.id, sourceFileId)
            if (SafStagingManager.verifyExistingStagedFile(deterministic, fileEntity.size, fileEntity.checksumSha256) != null) {
                continue
            }
            try {
                val staged = SafStagingManager.stageUriToCache(
                    context = context,
                    taskId = task.id,
                    fileId = sourceFileId,
                    uriString = fileEntity.uriString,
                    expectedSize = fileEntity.size,
                    previousSha256 = fileEntity.checksumSha256,
                    existingStagingPath = fileEntity.stagingPath,
                    sourceTreeUri = task.sourceTreeUri,
                    relativePath = fileEntity.finalPath,
                    isCancelled = { BatchUploadEventBus.getControlSignal(task.id) != null }
                )
                if (staged.resolvedUriString != null) {
                    dao.updateFileEntity(
                        fileEntity.copy(
                            uriString = staged.resolvedUriString,
                            stagingPath = staged.stagedFile.absolutePath,
                            checksumSha256 = staged.sha256Hex,
                            gitBlobSha = staged.gitBlobSha1Hex,
                            stage = "QUEUED",
                            message = "Cache staging siap"
                        )
                    )
                } else {
                    dao.updateFileStaged(
                        fileId = fileEntity.id,
                        stagingPath = staged.stagedFile.absolutePath,
                        checksumSha256 = staged.sha256Hex,
                        gitBlobSha = staged.gitBlobSha1Hex,
                        stage = "QUEUED",
                        message = "Cache staging siap"
                    )
                }
            } catch (t: Throwable) {
                checkControlSignals(task.id, task.wifiOnly)
                if (t is StagingAbortedException) {
                    throw PausedSignalException("Dijeda saat pre-staging")
                }
                if (t is InsufficientStorageException) {
                    // Storage is tight for eager pre-staging; defer remaining files to on-demand staging
                    break
                }
                throw t
            }
        }
        saveCurrentManifestSnapshot(task.id)
    }

    private suspend fun stageSingleFile(
        task: UploadTaskEntity,
        fileEntity: UploadFileEntity,
        sourceFileId: String
    ): com.hasyim56.batchuploader.saf.StagedFileResult {
        checkControlSignals(task.id, task.wifiOnly)

        dao.updateFileDetailedProgress(
            fileId = fileEntity.id,
            status = "uploading",
            stage = "STAGING",
            message = "Staging & checksum SHA-256...",
            bytesUploaded = 0L
        )
        BatchUploadEventBus.emit(
            UploadBusEvent.FileStatus(
                taskId = task.id,
                fileId = sourceFileId,
                status = "uploading",
                message = "Staging & checksum SHA-256...",
                bytesUploaded = 0L,
                stage = "STAGING"
            )
        )

        val staged = try {
            SafStagingManager.stageUriToCache(
                context = context,
                taskId = task.id,
                fileId = sourceFileId,
                uriString = fileEntity.uriString,
                expectedSize = fileEntity.size,
                previousSha256 = fileEntity.checksumSha256,
                existingStagingPath = fileEntity.stagingPath,
                sourceTreeUri = task.sourceTreeUri,
                relativePath = fileEntity.finalPath,
                isCancelled = { BatchUploadEventBus.getControlSignal(task.id) != null }
            )
        } catch (e: CancellationException) {
            throw e
        } catch (e: PausedSignalException) {
            throw e
        } catch (e: TransientPauseException) {
            throw e
        } catch (e: StagingAbortedException) {
            checkControlSignals(task.id, task.wifiOnly)
            throw PausedSignalException("Dijeda saat proses staging")
        } catch (e: Exception) {
            // Always prioritize control/network signals so Pause/Cancel/Offline never falsely marks a file as failed!
            checkControlSignals(task.id, task.wifiOnly)

            val code = when (e) {
                is SafUriAccessException -> e.category.name
                is StagedFileMissingException -> ErrorCategory.STAGING_MISSING.name
                is FileLimitExceededException -> ErrorCategory.VALIDATION_OR_LIMIT.name
                is InsufficientStorageException -> ErrorCategory.STORAGE_FULL.name
                is SourceFileChangedException -> ErrorCategory.SOURCE_CHANGED.name
                else -> ErrorCategory.UNKNOWN.name
            }
            val diag = SafStagingManager.formatDiagnostics(
                taskId = task.id,
                fileId = sourceFileId,
                uriString = fileEntity.uriString,
                stagingPath = fileEntity.stagingPath ?: SafStagingManager.deterministicBinFile(context, task.id, sourceFileId).absolutePath,
                permissionGranted = SafFileScanner.hasPersistedUriPermission(context, fileEntity.uriString, task.sourceTreeUri),
                fileSize = fileEntity.size,
                stage = "STAGING"
            )
            val safe = RetryPolicy.sanitizeDiagnosticText("${e.message ?: "Gagal staging file"} $diag")
            dao.updateFileDetailedProgress(
                fileId = fileEntity.id,
                status = "error",
                stage = "FAILED",
                message = safe,
                bytesUploaded = 0L,
                errorCode = code
            )
            BatchUploadEventBus.emit(
                UploadBusEvent.FileStatus(
                    taskId = task.id,
                    fileId = sourceFileId,
                    status = "error",
                    message = safe,
                    stage = "FAILED",
                    errorCode = code
                )
            )
            BatchUploadEventBus.emit(UploadBusEvent.Log("Error staging '${fileEntity.finalPath}': $safe", "error"))
            throw e
        }

        if (staged.resolvedUriString != null) {
            dao.updateFileEntity(
                fileEntity.copy(
                    uriString = staged.resolvedUriString,
                    stagingPath = staged.stagedFile.absolutePath,
                    checksumSha256 = staged.sha256Hex,
                    gitBlobSha = staged.gitBlobSha1Hex,
                    stage = "UPLOADING",
                    message = "Mengunggah stream (${formatMb(staged.actualBytes)})..."
                )
            )
        } else {
            dao.updateFileStaged(
                fileId = fileEntity.id,
                stagingPath = staged.stagedFile.absolutePath,
                checksumSha256 = staged.sha256Hex,
                gitBlobSha = staged.gitBlobSha1Hex,
                stage = "UPLOADING",
                message = "Mengunggah stream (${formatMb(staged.actualBytes)})..."
            )
        }
        BatchUploadEventBus.emit(
            UploadBusEvent.FileStatus(
                taskId = task.id,
                fileId = sourceFileId,
                status = "uploading",
                message = "Mengunggah stream (${formatMb(staged.actualBytes)})...",
                bytesUploaded = 0L,
                stage = "UPLOADING",
                checksumSha256 = staged.sha256Hex
            )
        )
        return staged
    }

    private suspend fun processSingleFile(
        task: UploadTaskEntity,
        initialFileEntity: UploadFileEntity,
        token: String,
        useLegacyBase64: Boolean,
        completedCounter: AtomicInteger,
        uploadedBytesCounter: AtomicLong,
        totalCount: Int,
        treeRefs: ArrayList<TreeBlobRef>,
        lock: Any,
        computeSpeedBps: (uploadedNow: Long) -> Long,
        publishProgress: (phase: String, stage: String, force: Boolean) -> Unit
    ) {
        checkControlSignals(task.id, task.wifiOnly)

        var fileEntity = initialFileEntity
        val sourceFileId = fileEntity.effectiveSourceFileId()
        val existingSha = fileEntity.blobSha
        if (!existingSha.isNullOrBlank()) {
            synchronized(lock) {
                treeRefs.add(TreeBlobRef(fileEntity.finalPath, existingSha))
            }
            val done = completedCounter.get()
            publishProgress("Melanjutkan blob ($done/$totalCount)...", "UPLOADING", false)
            return
        }

        if (useLegacyBase64) {
            processSingleFileLegacy(
                task, fileEntity, sourceFileId, token, completedCounter, uploadedBytesCounter,
                totalCount, treeRefs, lock, computeSpeedBps, publishProgress
            )
            return
        }

        var staged = stageSingleFile(task, fileEntity, sourceFileId)
        fileEntity = fileEntity.copy(
            stagingPath = staged.stagedFile.absolutePath,
            checksumSha256 = staged.sha256Hex,
            gitBlobSha = staged.gitBlobSha1Hex,
            uriString = staged.resolvedUriString ?: fileEntity.uriString
        )

        var restageAttempts = 0
        var lastFileSent = 0L

        val blobSha: String = try {
            var resolvedSha: String?
            while (true) {
                try {
                    resolvedSha = withTransientRetry(task, fileEntity) {
                        if (lastFileSent > 0L) {
                            uploadedBytesCounter.addAndGet(-lastFileSent)
                            lastFileSent = 0L
                        }
                        if (!staged.stagedFile.exists() || !staged.stagedFile.isFile) {
                            val diag = SafStagingManager.formatDiagnostics(
                                taskId = task.id,
                                fileId = sourceFileId,
                                uriString = fileEntity.uriString,
                                stagingPath = staged.stagedFile.absolutePath,
                                permissionGranted = SafFileScanner.hasPersistedUriPermission(context, fileEntity.uriString, task.sourceTreeUri),
                                fileSize = fileEntity.size,
                                stage = "UPLOADING"
                            )
                            throw StagedFileMissingException(
                                "File staging tidak ditemukan: ${staged.stagedFile.name} $diag"
                            )
                        }
                        apiClient.createBlobStreaming(
                            token = token,
                            owner = task.owner,
                            repo = task.repo,
                            stagedFile = staged.stagedFile,
                            isCancelled = { BatchUploadEventBus.getControlSignal(task.id) != null },
                            onProgress = { deltaRaw, sentRaw, totalRaw ->
                                if (deltaRaw > 0L) {
                                    lastFileSent += deltaRaw
                                    uploadedBytesCounter.addAndGet(deltaRaw)
                                }
                                publishProgress(
                                    "Mengunggah ${fileEntity.finalPath.substringAfterLast('/')} (${formatMb(sentRaw)} / ${formatMb(totalRaw)})...",
                                    "UPLOADING",
                                    false
                                )
                            }
                        )
                    }
                    break
                } catch (missing: StagedFileMissingException) {
                    if (lastFileSent > 0L) {
                        uploadedBytesCounter.addAndGet(-lastFileSent)
                        lastFileSent = 0L
                    }
                    checkControlSignals(task.id, task.wifiOnly)
                    if (restageAttempts >= MAX_STAGING_RECOVERY_RETRIES) {
                        val diag = SafStagingManager.formatDiagnostics(
                            taskId = task.id,
                            fileId = sourceFileId,
                            uriString = fileEntity.uriString,
                            stagingPath = staged.stagedFile.absolutePath,
                            permissionGranted = SafFileScanner.hasPersistedUriPermission(context, fileEntity.uriString, task.sourceTreeUri),
                            fileSize = fileEntity.size,
                            stage = "STAGING_RECOVERY"
                        )
                        val safe = RetryPolicy.sanitizeDiagnosticText("${missing.message} $diag")
                        dao.updateFileDetailedProgress(
                            fileId = fileEntity.id,
                            status = "error",
                            stage = "FAILED",
                            message = safe,
                            bytesUploaded = 0L,
                            errorCode = ErrorCategory.STAGING_MISSING.name
                        )
                        BatchUploadEventBus.emit(
                            UploadBusEvent.FileStatus(
                                taskId = task.id,
                                fileId = sourceFileId,
                                status = "error",
                                message = safe,
                                stage = "FAILED",
                                errorCode = ErrorCategory.STAGING_MISSING.name
                            )
                        )
                        BatchUploadEventBus.emit(UploadBusEvent.Log("Pemulihan staging gagal: $safe", "error"))
                        throw missing
                    }
                    restageAttempts += 1
                    BatchUploadEventBus.emit(
                        UploadBusEvent.Log(
                            "File staging hilang untuk '${fileEntity.finalPath}' [task=${task.id}, file=$sourceFileId], memulihkan ulang dari SAF ($restageAttempts/$MAX_STAGING_RECOVERY_RETRIES)...",
                            "warning"
                        )
                    )
                    // Refresh latest DB record in case uriString / checksum was updated
                    fileEntity = dao.getFilesForTask(task.id).find { it.id == fileEntity.id } ?: fileEntity
                    staged = stageSingleFile(task, fileEntity, sourceFileId)
                }
            }
            resolvedSha ?: throw StagedFileMissingException("Blob SHA kosong setelah upload.")
        } catch (t: Throwable) {
            if (lastFileSent > 0L) {
                uploadedBytesCounter.addAndGet(-lastFileSent)
                lastFileSent = 0L
            }
            throw t
        }

        // Normalize byte counter to exact actualBytes
        val deltaCorrection = staged.actualBytes - lastFileSent
        if (deltaCorrection != 0L) {
            uploadedBytesCounter.addAndGet(deltaCorrection)
        }

        dao.updateFileDetailedProgress(
            fileId = fileEntity.id,
            status = "success",
            stage = "UPLOADING",
            message = "Blob siap",
            bytesUploaded = staged.actualBytes,
            errorCode = null,
            blobSha = blobSha
        )
        BatchUploadEventBus.emit(
            UploadBusEvent.FileStatus(
                taskId = task.id,
                fileId = sourceFileId,
                status = "success",
                message = "Blob siap",
                blobSha = blobSha,
                bytesUploaded = staged.actualBytes,
                stage = "UPLOADING",
                checksumSha256 = staged.sha256Hex
            )
        )

        synchronized(lock) {
            treeRefs.add(TreeBlobRef(fileEntity.finalPath, blobSha))
        }

        val done = completedCounter.incrementAndGet()
        val uploadedNow = uploadedBytesCounter.get()
        val pct = if (task.totalBytes > 0L) (5 + ((uploadedNow * 90L) / task.totalBytes)).toInt().coerceIn(5, 95) else (5 + ((done * 90) / totalCount.coerceAtLeast(1)))
        val phase = "Mengunggah file ($done/$totalCount)..."
        val speedBps = computeSpeedBps(uploadedNow)
        dao.updateTaskByteProgress(
            taskId = task.id,
            status = "running",
            progressPercent = pct,
            completedFiles = done,
            failedFiles = 0,
            uploadedBytes = uploadedNow,
            averageSpeedBps = speedBps,
            phase = phase,
            updatedAt = System.currentTimeMillis()
        )
        publishProgress(phase, "UPLOADING", true)
    }

    private suspend fun processSingleFileLegacy(
        task: UploadTaskEntity,
        fileEntity: UploadFileEntity,
        sourceFileId: String,
        token: String,
        completedCounter: AtomicInteger,
        uploadedBytesCounter: AtomicLong,
        totalCount: Int,
        treeRefs: ArrayList<TreeBlobRef>,
        lock: Any,
        computeSpeedBps: (uploadedNow: Long) -> Long,
        publishProgress: (phase: String, stage: String, force: Boolean) -> Unit
    ) {
        dao.updateFileDetailedProgress(
            fileId = fileEntity.id,
            status = "uploading",
            stage = "UPLOADING",
            message = "Mengunggah blob (legacy)...",
            bytesUploaded = 0L
        )
        BatchUploadEventBus.emit(
            UploadBusEvent.FileStatus(
                taskId = task.id,
                fileId = sourceFileId,
                status = "uploading",
                message = "Mengunggah blob (legacy)...",
                stage = "UPLOADING"
            )
        )

        val blobSha = withTransientRetry(task, fileEntity) {
            val b64 = SafFileScanner.streamUriToBase64(context, fileEntity.uriString)
            apiClient.createBlob(token, task.owner, task.repo, b64)
        }

        uploadedBytesCounter.addAndGet(fileEntity.size.coerceAtLeast(0L))
        dao.updateFileDetailedProgress(
            fileId = fileEntity.id,
            status = "success",
            stage = "UPLOADING",
            message = "Blob siap",
            bytesUploaded = fileEntity.size,
            blobSha = blobSha
        )
        BatchUploadEventBus.emit(
            UploadBusEvent.FileStatus(
                taskId = task.id,
                fileId = sourceFileId,
                status = "success",
                message = "Blob siap",
                blobSha = blobSha,
                bytesUploaded = fileEntity.size,
                stage = "UPLOADING"
            )
        )

        synchronized(lock) {
            treeRefs.add(TreeBlobRef(fileEntity.finalPath, blobSha))
        }

        val done = completedCounter.incrementAndGet()
        val uploadedNow = uploadedBytesCounter.get()
        val pct = 5 + ((done * 90) / totalCount.coerceAtLeast(1)).coerceAtMost(95)
        val phase = "Mengunggah file ($done/$totalCount)..."
        val speedBps = computeSpeedBps(uploadedNow)
        dao.updateTaskByteProgress(
            taskId = task.id,
            status = "running",
            progressPercent = pct,
            completedFiles = done,
            failedFiles = 0,
            uploadedBytes = uploadedNow,
            averageSpeedBps = speedBps,
            phase = phase,
            updatedAt = System.currentTimeMillis()
        )
        publishProgress(phase, "UPLOADING", true)
    }

    private suspend fun <T> withTransientRetry(
        task: UploadTaskEntity,
        fileEntity: UploadFileEntity?,
        block: suspend () -> T
    ): T {
        val maxAttempts = (task.maxRetries.coerceIn(0, 5)) + 1
        var attempt = 0
        while (true) {
            checkControlSignals(task.id, task.wifiOnly)
            try {
                return block()
            } catch (e: PausedSignalException) {
                throw e
            } catch (e: TransientPauseException) {
                throw e
            } catch (e: CancellationException) {
                throw e
            } catch (e: StreamAbortedByControlException) {
                checkControlSignals(task.id, task.wifiOnly)
                throw PausedSignalException("Dijeda saat streaming")
            } catch (e: StagingAbortedException) {
                checkControlSignals(task.id, task.wifiOnly)
                throw PausedSignalException("Dijeda saat staging")
            } catch (e: SafUriAccessException) {
                throw e
            } catch (e: StagedFileMissingException) {
                throw e
            } catch (e: SourceFileChangedException) {
                throw e
            } catch (e: FileLimitExceededException) {
                throw e
            } catch (e: InsufficientStorageException) {
                throw e
            } catch (e: GitHubApiException) {
                checkControlSignals(task.id, task.wifiOnly)
                val canRetry = task.autoRetryOnReconnect && e.isTransient && attempt + 1 < maxAttempts
                if (!canRetry) throw e
                val waitMs = e.retryAfterMs ?: RetryPolicy.computeBackoffDelayMs(attempt)
                attempt += 1
                recordRetryState(task, fileEntity, attempt, maxAttempts - 1, waitMs, e.category.name, e.message)
                cooperativeSleep(task.id, task.wifiOnly, waitMs)
            } catch (e: Exception) {
                checkControlSignals(task.id, task.wifiOnly)
                val transient = RetryPolicy.isTransientNetworkException(e)
                val canRetry = task.autoRetryOnReconnect && transient && attempt + 1 < maxAttempts
                if (!canRetry) throw e
                val waitMs = RetryPolicy.computeBackoffDelayMs(attempt)
                attempt += 1
                val msg = RetryPolicy.sanitizeDiagnosticText(e.message ?: "Gangguan jaringan")
                recordRetryState(task, fileEntity, attempt, maxAttempts - 1, waitMs, ErrorCategory.NETWORK_TRANSIENT.name, msg)
                cooperativeSleep(task.id, task.wifiOnly, waitMs)
            }
        }
    }

    private suspend fun recordRetryState(
        task: UploadTaskEntity,
        fileEntity: UploadFileEntity?,
        attempt: Int,
        maxRetries: Int,
        waitMs: Long,
        errorCode: String,
        message: String
    ) {
        val waitSec = (waitMs / 1000L).coerceAtLeast(1L)
        val safeMsg = RetryPolicy.sanitizeDiagnosticText(message)
        if (fileEntity != null) {
            dao.incrementFileRetryCount(fileEntity.id)
            dao.updateFileDetailedProgress(
                fileId = fileEntity.id,
                status = "uploading",
                stage = "RETRY_WAIT",
                message = "Retry $attempt/$maxRetries dalam ${waitSec}s ($safeMsg)",
                bytesUploaded = 0L,
                errorCode = errorCode
            )
            BatchUploadEventBus.emit(
                UploadBusEvent.FileStatus(
                    taskId = task.id,
                    fileId = fileEntity.effectiveSourceFileId(),
                    status = "uploading",
                    message = "Retry $attempt/$maxRetries dalam ${waitSec}s",
                    stage = "RETRY_WAIT",
                    errorCode = errorCode
                )
            )
        }
        BatchUploadEventBus.emit(
            UploadBusEvent.Log(
                "Retry otomatis ($attempt/$maxRetries) setelah ${waitSec}s: $safeMsg",
                "warning"
            )
        )
    }

    private suspend fun runDryRun(
        task: UploadTaskEntity,
        totalCount: Int,
        onNotificationProgress: (percent: Int, title: String, subtitle: String) -> Unit
    ): ExecutionOutcome {
        val files = dao.getFilesForTask(task.id)
        markTaskState(task, "running", 5, 0, 0, "[DRY RUN] Memulai simulasi...")
        for ((index, f) in files.withIndex()) {
            val sig = BatchUploadEventBus.getControlSignal(task.id)
            if (sig == "cancel") {
                markTaskState(task, "cancelled", 0, index, 0, "Simulasi dibatalkan")
                return ExecutionOutcome.Cancelled
            }
            if (sig == "pause") {
                markTaskState(task, "paused", (index * 100) / totalCount, index, 0, "Simulasi dijeda", errorCode = ERROR_CODE_USER_PAUSED)
                return ExecutionOutcome.Paused("Dijeda")
            }
            delay(25)
            dao.updateFileStatus(f.id, "success", "Simulasi ✓")
            BatchUploadEventBus.emit(
                UploadBusEvent.FileStatus(
                    task.id,
                    f.effectiveSourceFileId(),
                    "success",
                    "Simulasi ✓",
                    bytesUploaded = f.size,
                    stage = "SUCCEEDED"
                )
            )
            val pct = ((index + 1) * 100) / totalCount
            val phase = "[DRY RUN] Memeriksa (${index + 1}/$totalCount)..."
            onNotificationProgress(pct, "Simulasi Dry Run", phase)
            emitProgress(task.id, "running", pct, index + 1, 0, phase)
        }
        markTaskState(task, "completed", 100, totalCount, 0, "[DRY RUN] Simulasi selesai untuk $totalCount file.")
        SafStagingManager.cleanupTaskStaging(context, task.id)
        return ExecutionOutcome.Completed("dry-run", "")
    }

    private suspend fun markTaskState(
        task: UploadTaskEntity,
        status: String,
        pct: Int,
        completed: Int,
        failed: Int,
        phase: String,
        stage: String? = null,
        errorCode: String? = task.errorCode
    ) {
        val updated = task.copy(
            status = status,
            progressPercent = pct,
            completedFiles = completed,
            failedFiles = failed,
            currentPhase = phase,
            errorCode = errorCode,
            wasRecoveredFromInterruption = false,
            updatedAt = System.currentTimeMillis()
        )
        dao.upsertTask(updated)
        emitProgress(
            taskId = task.id,
            status = status,
            pct = pct,
            completed = completed,
            failed = failed,
            phase = phase,
            uploadedBytes = updated.uploadedBytes,
            totalBytes = updated.totalBytes,
            stage = stage,
            errorCode = errorCode
        )
    }

    private suspend fun markTaskFailed(task: UploadTaskEntity, msg: String, errorCode: String? = null) {
        val safeMsg = RetryPolicy.sanitizeDiagnosticText(msg)
        val failed = task.copy(
            status = "failed",
            errorMessage = safeMsg,
            errorCode = errorCode,
            currentPhase = "Upload gagal",
            updatedAt = System.currentTimeMillis()
        )
        dao.upsertTask(failed)
        BatchUploadEventBus.emit(
            UploadBusEvent.TaskProgress(
                taskId = task.id,
                status = "failed",
                progressPercent = task.progressPercent.coerceAtMost(99),
                completedFiles = task.completedFiles,
                failedFiles = task.failedFiles,
                currentPhase = "Upload gagal",
                errorMessage = safeMsg,
                uploadedBytes = task.uploadedBytes,
                totalBytes = task.totalBytes,
                remoteVerified = false,
                stage = "FAILED",
                errorCode = errorCode
            )
        )
        BatchUploadEventBus.emit(UploadBusEvent.Log("Upload gagal: $safeMsg", "error"))
    }

    private fun emitProgress(
        taskId: String,
        status: String,
        pct: Int,
        completed: Int,
        failed: Int,
        phase: String,
        uploadedBytes: Long = 0L,
        totalBytes: Long = 0L,
        stage: String? = null,
        errorCode: String? = null
    ) {
        BatchUploadEventBus.emit(
            UploadBusEvent.TaskProgress(
                taskId = taskId,
                status = status,
                progressPercent = pct,
                completedFiles = completed,
                failedFiles = failed,
                currentPhase = phase,
                uploadedBytes = uploadedBytes,
                totalBytes = totalBytes,
                stage = stage,
                errorCode = errorCode
            )
        )
    }

    private fun formatMb(bytes: Long): String {
        val mb = bytes / (1024.0 * 1024.0)
        return if (mb >= 1.0) String.format("%.1f MiB", mb) else "${(bytes / 1024L).coerceAtLeast(1L)} KiB"
    }

    private class PausedSignalException(msg: String) : Exception(msg)
    private class TransientPauseException(msg: String) : Exception(msg)
    private class UserCancelledException(msg: String) : CancellationException(msg)
}
