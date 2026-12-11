package com.hasyim56.batchuploader.uploadmethod

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import com.hasyim56.batchuploader.notification.AppNotificationManager
import com.hasyim56.batchuploader.security.SecureTokenStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

enum class RunnerOutcome {
    SUCCESS,
    PAUSED,
    CANCELLED,
    RETRY_LATER,
    FAILURE
}

/**
 * Isolated execution pipeline for "GitHub Batch Upload (Octokit.NET)" on Android.
 * Invoked by either GitHubBatchUploadForegroundService or GitHubBackgroundWorker.
 */
class GitHubTaskRunner(
    private val context: Context,
    private val stateStore: GitHubUploadStateStore = GitHubUploadStateStore(context),
    private val queue: GitHubUploadQueue = GitHubUploadQueue(),
    private val commitService: GitHubCommitService = GitHubCommitService(),
    private val tokenStore: SecureTokenStore = SecureTokenStore(context)
) {

    suspend fun runTask(
        taskId: String,
        onProgressNotification: (progress: Int, title: String, subtitle: String) -> Unit
    ): RunnerOutcome {
        val mutex = GitHubBatchEventBridge.mutexFor(taskId)
        return mutex.withLock {
            val bundle = stateStore.loadBundle(taskId) ?: return@withLock RunnerOutcome.FAILURE
            var task = bundle.task
            val files = bundle.files.toMutableList()
            if (task.status == "cancelled") return@withLock RunnerOutcome.CANCELLED
            if (task.status == "completed" && task.remoteVerified) return@withLock RunnerOutcome.SUCCESS

            GitHubBatchEventBridge.clearPauseIfPresent(taskId)

            val token = tokenStore.getToken().orEmpty()
            if (!task.isDryRun && token.isBlank()) {
                val errTask = task.copy(
                    status = "failed",
                    errorMessage = "Token PAT tidak ditemukan di SecureTokenStore.",
                    currentPhase = "Autentikasi dibutuhkan",
                    updatedAt = System.currentTimeMillis()
                )
                stateStore.saveBundle(errTask, files)
                GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(errTask))
                AppNotificationManager.notifyUploadFailed(
                    context,
                    task.id,
                    "${task.owner}/${task.repo}",
                    errTask.errorMessage ?: "PAT kosong"
                )
                return@withLock RunnerOutcome.FAILURE
            }

            if (!task.isDryRun) {
                val constraintIssue = checkConstraints(task.policy)
                if (constraintIssue != null) {
                    val waitingTask = task.copy(
                        status = "paused",
                        currentPhase = constraintIssue,
                        updatedAt = System.currentTimeMillis()
                    )
                    stateStore.saveBundle(waitingTask, files)
                    GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(waitingTask))
                    return@withLock RunnerOutcome.RETRY_LATER
                }
            }

            val repoLabel = "${task.owner}/${task.repo}@${task.branch}"
            task = task.copy(
                status = "running",
                wasRecoveredFromInterruption = false,
                errorMessage = null,
                currentPhase = if (task.isDryRun) {
                    "[DRY RUN] Memeriksa antrean Octokit.NET..."
                } else {
                    "Memvalidasi permission & HEAD branch..."
                },
                updatedAt = System.currentTimeMillis()
            )
            stateStore.saveBundle(task, files)
            GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(task))
            onProgressNotification(2, "Octokit.NET Batch: $repoLabel", task.currentPhase)

            val startedMs = System.currentTimeMillis()
            val bytesByFile = ConcurrentHashMap<String, Long>()
            for (f in files) {
                if (!f.blobSha.isNullOrBlank()) {
                    bytesByFile[f.id] = f.size
                }
            }

            fun publishProgress(phase: String, pctOverride: Int? = null, completedCount: Int) {
                val uploaded = bytesByFile.values.sum().coerceAtMost(task.totalBytes)
                val elapsedSec = ((System.currentTimeMillis() - startedMs) / 1000.0).coerceAtLeast(0.25)
                val speed = (uploaded / elapsedSec).toLong()
                val remaining = (task.totalBytes - uploaded).coerceAtLeast(0L)
                val eta = if (speed > 0L) remaining / speed else null
                val pct = pctOverride ?: if (task.totalBytes > 0L) {
                    ((uploaded.toDouble() / task.totalBytes.toDouble()) * 80.0).toInt().coerceIn(5, 85)
                } else {
                    ((completedCount.toDouble() / files.size.coerceAtLeast(1).toDouble()) * 80.0).toInt().coerceIn(5, 85)
                }

                task = task.copy(
                    completedFiles = completedCount,
                    uploadedBytes = uploaded,
                    progressPercent = pct,
                    speedBytesPerSec = speed,
                    etaSeconds = eta,
                    currentPhase = phase,
                    updatedAt = System.currentTimeMillis()
                )
                GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(task))
                onProgressNotification(pct, "Octokit.NET: $repoLabel", phase)
            }

            try {
                if (task.isDryRun) {
                    for (idx in files.indices) {
                        checkControlSignal(taskId)
                        val item = files[idx]
                        files[idx] = item.copy(status = "success", bytesUploaded = item.size, message = "[DRY RUN] Valid ✓")
                        bytesByFile[item.id] = item.size
                        GitHubBatchEventBridge.emit(
                            OctokitBusEvent.FileStatus(
                                taskId = taskId,
                                fileId = item.id,
                                status = "success",
                                message = "[DRY RUN] Valid ✓",
                                bytesUploaded = item.size
                            )
                        )
                        val pct = (((idx + 1).toDouble() / files.size.coerceAtLeast(1)) * 100.0).toInt()
                        publishProgress("[DRY RUN] Memeriksa (${idx + 1}/${files.size})", pct, idx + 1)
                    }
                    val done = task.copy(
                        status = "completed",
                        progressPercent = 100,
                        completedFiles = files.size,
                        uploadedBytes = task.totalBytes,
                        commitSha = "dry-run",
                        currentPhase = "[DRY RUN] Simulasi selesai (${files.size} file valid).",
                        updatedAt = System.currentTimeMillis()
                    )
                    stateStore.saveBundle(done, files)
                    GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(done))
                    AppNotificationManager.notifyUploadCompleted(context, task.id, repoLabel, "dry-run", "", isDryRun = true)
                    return@withLock RunnerOutcome.SUCCESS
                }

                val repoReport = commitService.executeWithBackoff(
                    maxAttempts = task.policy.maxRetries.coerceAtLeast(2),
                    getControlSignal = { GitHubBatchEventBridge.getControlSignal(taskId) },
                    onRetryWait = { attempt, delayMs, reason ->
                        GitHubBatchEventBridge.emit(
                            OctokitBusEvent.Log(
                                "[Octokit.NET Retry $attempt] Validasi repo menunggu ${delayMs / 1000}d: $reason",
                                "warn"
                            )
                        )
                    }
                ) {
                    commitService.validateRepositoryAndPermissions(token, task.owner, task.repo, task.branch)
                }

                task = task.copy(expectedParentSha = repoReport.headCommitSha)
                stateStore.saveBundle(task, files)

                val completedCounter = AtomicInteger(files.count { !it.blobSha.isNullOrBlank() })
                val semaphore = Semaphore(task.policy.concurrency.coerceIn(1, 4))

                coroutineScope {
                    val jobs = files.indices.map { idx ->
                        async(Dispatchers.IO) {
                            semaphore.withPermit {
                                checkControlSignal(taskId)
                                val current = files[idx]
                                if (!current.blobSha.isNullOrBlank()) {
                                    bytesByFile[current.id] = current.size
                                    return@withPermit
                                }

                                GitHubBatchEventBridge.emit(
                                    OctokitBusEvent.FileStatus(
                                        taskId = taskId,
                                        fileId = current.id,
                                        status = "uploading",
                                        message = "Staging SAF & membuat Git Blob..."
                                    )
                                )

                                val (stagedFile, sha256) = queue.stageSafUriStreaming(
                                    context = context,
                                    taskId = taskId,
                                    record = current,
                                    isAborted = { GitHubBatchEventBridge.getControlSignal(taskId) != null }
                                )

                                val (blobSha, encodingUsed) = commitService.executeWithBackoff(
                                    maxAttempts = task.policy.maxRetries.coerceAtLeast(2),
                                    getControlSignal = { GitHubBatchEventBridge.getControlSignal(taskId) },
                                    onRetryWait = { attempt, delayMs, reason ->
                                        GitHubBatchEventBridge.emit(
                                            OctokitBusEvent.Log(
                                                "[Octokit.NET Retry $attempt] ${current.finalPath} menunggu ${delayMs / 1000}d: $reason",
                                                "warn"
                                            )
                                        )
                                    }
                                ) {
                                    commitService.createBlobFromStagedFile(
                                        token = token,
                                        owner = task.owner,
                                        repo = task.repo,
                                        stagedFile = stagedFile,
                                        mimeType = current.mimeType,
                                        finalPath = current.finalPath,
                                        isCancelledOrPaused = { GitHubBatchEventBridge.getControlSignal(taskId) != null },
                                        onBytesSent = { sent, _ ->
                                            bytesByFile[current.id] = sent
                                            publishProgress(
                                                "Blob (${completedCounter.get() + 1}/${files.size}): ${current.finalPath}",
                                                completedCount = completedCounter.get()
                                            )
                                        }
                                    )
                                }

                                files[idx] = current.copy(
                                    status = "success",
                                    blobSha = blobSha,
                                    encodingUsed = encodingUsed,
                                    checksumSha256 = sha256,
                                    stagedTempFilePath = stagedFile.absolutePath,
                                    bytesUploaded = current.size,
                                    message = "Blob ($encodingUsed) ✓"
                                )
                                bytesByFile[current.id] = current.size
                                val countNow = completedCounter.incrementAndGet()
                                stateStore.saveBundle(task.copy(completedFiles = countNow), files)
                                GitHubBatchEventBridge.emit(
                                    OctokitBusEvent.FileStatus(
                                        taskId = taskId,
                                        fileId = current.id,
                                        status = "success",
                                        message = "Blob ($encodingUsed) ✓",
                                        blobSha = blobSha,
                                        checksumSha256 = sha256,
                                        bytesUploaded = current.size
                                    )
                                )
                                publishProgress("Blob $countNow/${files.size} selesai", completedCount = countNow)
                            }
                        }
                    }
                    jobs.awaitAll()
                }

                checkControlSignal(taskId)
                publishProgress("Memeriksa konflik branch remote...", 88, files.size)
                val conflict = commitService.checkBranchConflict(
                    token = token,
                    owner = task.owner,
                    repo = task.repo,
                    branch = task.branch,
                    expectedParentSha = repoReport.headCommitSha,
                    forcePush = task.forcePush
                )
                if (conflict.hasConflict) {
                    throw IllegalStateException(conflict.reason ?: "Konflik branch remote terdeteksi.")
                }

                publishProgress("Menyusun Git Tree...", 91, files.size)
                val treeEntries = files.map { OctokitTreeEntry(it.finalPath, requireNotNull(it.blobSha)) }
                val newTreeSha = commitService.createChunkedTree(
                    token = token,
                    owner = task.owner,
                    repo = task.repo,
                    entries = treeEntries,
                    initialBaseTreeSha = repoReport.baseTreeSha
                )

                publishProgress("Membuat Git Commit...", 95, files.size)
                val (commitSha, commitUrl) = commitService.createCommit(
                    token = token,
                    owner = task.owner,
                    repo = task.repo,
                    message = task.commitMessage,
                    treeSha = newTreeSha,
                    parentSha = repoReport.headCommitSha
                )

                publishProgress("Memperbarui reference heads/${task.branch}...", 97, files.size)
                commitService.updateOrCreateReference(
                    token = token,
                    owner = task.owner,
                    repo = task.repo,
                    branch = task.branch,
                    commitSha = commitSha,
                    branchExists = repoReport.branchExists,
                    forcePush = task.forcePush
                )

                publishProgress("Memverifikasi commit di GitHub...", 99, files.size)
                val verified = commitService.verifyRemoteCommit(token, task.owner, task.repo, task.branch, commitSha)

                val doneTask = task.copy(
                    status = "completed",
                    progressPercent = 100,
                    completedFiles = files.size,
                    uploadedBytes = task.totalBytes,
                    commitSha = commitSha,
                    commitUrl = commitUrl,
                    remoteVerified = verified,
                    currentPhase = "Selesai & terverifikasi! Commit ${commitSha.take(7)} berhasil.",
                    updatedAt = System.currentTimeMillis()
                )
                stateStore.saveBundle(doneTask, files)
                queue.cleanupTaskStagingDir(context, taskId)
                GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(doneTask))
                GitHubBatchEventBridge.emit(
                    OctokitBusEvent.Log(
                        "[Octokit.NET] SUKSES! ${files.size} file di-commit ke $repoLabel (${commitSha.take(7)}).",
                        "success"
                    )
                )
                AppNotificationManager.notifyUploadCompleted(context, task.id, repoLabel, commitSha, commitUrl)
                RunnerOutcome.SUCCESS
            } catch (ex: OctokitPauseException) {
                val paused = task.copy(
                    status = "paused",
                    currentPhase = "Dijeda (checkpoint blob tersimpan)",
                    updatedAt = System.currentTimeMillis()
                )
                stateStore.saveBundle(paused, files)
                GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(paused))
                RunnerOutcome.PAUSED
            } catch (ex: OctokitCancelException) {
                val cancelled = task.copy(
                    status = "cancelled",
                    progressPercent = 0,
                    currentPhase = "Dibatalkan oleh pengguna",
                    updatedAt = System.currentTimeMillis()
                )
                stateStore.saveBundle(cancelled, files)
                queue.cleanupTaskStagingDir(context, taskId)
                GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(cancelled))
                RunnerOutcome.CANCELLED
            } catch (ex: CancellationException) {
                throw ex
            } catch (ex: Throwable) {
                val msg = ex.message ?: ex.javaClass.simpleName
                val failed = task.copy(
                    status = "failed",
                    errorMessage = msg,
                    currentPhase = "Gagal — checkpoint tersimpan, siap dicoba ulang",
                    updatedAt = System.currentTimeMillis()
                )
                stateStore.saveBundle(failed, files)
                GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(failed))
                GitHubBatchEventBridge.emit(OctokitBusEvent.Log("[Octokit.NET Error] $msg", "error"))
                AppNotificationManager.notifyUploadFailed(context, task.id, repoLabel, msg)
                RunnerOutcome.FAILURE
            } finally {
                GitHubBatchEventBridge.clearControl(taskId)
            }
        }
    }

    private fun checkControlSignal(taskId: String) {
        when (GitHubBatchEventBridge.getControlSignal(taskId)) {
            "cancel" -> throw OctokitCancelException()
            "pause" -> throw OctokitPauseException()
        }
    }

    private fun checkConstraints(policy: OctokitBatchPolicy): String? {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        val isConnected: Boolean
        val isWifi: Boolean
        if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val caps = cm.activeNetwork?.let { cm.getNetworkCapabilities(it) }
            isConnected = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
            isWifi = caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
        } else {
            @Suppress("DEPRECATION")
            val info = cm?.activeNetworkInfo
            @Suppress("DEPRECATION")
            isConnected = info?.isConnected == true
            @Suppress("DEPRECATION")
            isWifi = info?.type == ConnectivityManager.TYPE_WIFI
        }

        if (!isConnected) return "Menunggu koneksi internet tersedia..."
        if (policy.wifiOnly && !isWifi) return "Menunggu jaringan Wi-Fi (kebijakan Wi-Fi Only aktif)..."

        if (policy.batterySaver) {
            val batIntent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val level = batIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, 100) ?: 100
            val scale = batIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
            val status = batIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
            val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
            val pct = if (scale > 0) (level * 100) / scale else 100
            if (pct <= 15 && !charging) {
                return "Ditunda karena baterai rendah ($pct% & tidak sedang mengisi daya)."
            }
        }
        return null
    }
}
