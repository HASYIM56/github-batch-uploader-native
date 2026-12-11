package com.hasyim56.batchuploader.plugin

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.core.app.ActivityCompat
import androidx.work.WorkInfo
import androidx.work.WorkManager
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.hasyim56.batchuploader.MainActivity
import com.hasyim56.batchuploader.biometric.BiometricSessionManager
import com.hasyim56.batchuploader.data.AppDatabase
import com.hasyim56.batchuploader.data.UploadFileEntity
import com.hasyim56.batchuploader.data.UploadTaskEntity
import com.hasyim56.batchuploader.gitreset.GitAuthCredentials
import com.hasyim56.batchuploader.gitreset.GitHistoryResetConfig
import com.hasyim56.batchuploader.gitreset.GitHistoryResetConfigStore
import com.hasyim56.batchuploader.gitreset.GitHistoryResetErrorCode
import com.hasyim56.batchuploader.gitreset.GitHistoryResetException
import com.hasyim56.batchuploader.gitreset.GitHistoryResetService
import com.hasyim56.batchuploader.gitreset.GitPreparedResetSession
import com.hasyim56.batchuploader.gitreset.GitRepoInspectionReport
import com.hasyim56.batchuploader.gitreset.GitResetStatusSnapshot
import com.hasyim56.batchuploader.notification.AppNotificationManager
import com.hasyim56.batchuploader.notification.NotificationPolicy
import com.hasyim56.batchuploader.notification.NotificationReadiness
import com.hasyim56.batchuploader.notification.NotificationTapPayload
import com.hasyim56.batchuploader.saf.InsufficientStorageException
import com.hasyim56.batchuploader.saf.SafFileScanner
import com.hasyim56.batchuploader.saf.SafStagingManager
import com.hasyim56.batchuploader.security.SecureTokenStore
import com.hasyim56.batchuploader.service.BatchUploadEventBus
import com.hasyim56.batchuploader.service.BatchUploadExecutor
import com.hasyim56.batchuploader.service.BatchUploadForegroundService
import com.hasyim56.batchuploader.service.TaskExecutionRegistry
import com.hasyim56.batchuploader.service.UploadBusEvent
import com.hasyim56.batchuploader.worker.BatchUploadWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File

@CapacitorPlugin(name = "BatchUploaderNative")
class BatchUploaderPlugin : Plugin() {

    private val pluginScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val gitHistoryResetService: GitHistoryResetService by lazy {
        GitHistoryResetService(GitHistoryResetConfigStore(context))
    }

    override fun load() {
        super.load()
        activeInstance = this
        AppNotificationManager.ensureChannels(context)
        pluginScope.launch {
            // Recover ONLY genuinely orphaned running tasks (without clobbering active ForegroundService or WorkManager tasks)
            withContext(Dispatchers.IO) {
                val dao = AppDatabase.getInstance(context).uploadDao()
                val runningTasks = dao.getRunningTasks()
                for (t in runningTasks) {
                    val isLocked = TaskExecutionRegistry.isLocked(t.id)
                    val serviceActive = BatchUploadForegroundService.isTaskActive(t.id)
                    val workerRunning = try {
                        WorkManager.getInstance(context)
                            .getWorkInfosForUniqueWork("batch_upload_${t.id}")
                            .get()
                            .any { it.state == WorkInfo.State.RUNNING }
                    } catch (_: Exception) {
                        false
                    }
                    if (!isLocked && !serviceActive && !workerRunning) {
                        val now = System.currentTimeMillis()
                        dao.updateTaskStatusAndCode(
                            taskId = t.id,
                            status = "paused",
                            phase = "Terhenti saat aplikasi ditutup — siap dilanjutkan",
                            errorCode = BatchUploadExecutor.ERROR_CODE_INTERRUPTED,
                            updatedAt = now,
                            wasRecovered = true
                        )
                        dao.resetInFlightFilesOnPause(t.id, "paused", "QUEUED", "Siap dilanjutkan")
                        val updatedTask = dao.getTaskById(t.id)
                        val taskFiles = dao.getFilesForTask(t.id)
                        if (updatedTask != null && taskFiles.isNotEmpty()) {
                            SafStagingManager.saveTaskManifest(context, updatedTask, taskFiles)
                        }
                    }
                }
                val recoverableIds = dao.getRecoverableTaskIds().toSet()
                SafStagingManager.cleanupExpiredStaging(context, activeTaskIds = recoverableIds)
            }

            BatchUploadEventBus.events.collect { event ->
                when (event) {
                    is UploadBusEvent.TaskProgress -> {
                        val js = JSObject().apply {
                            put("taskId", event.taskId)
                            put("status", event.status)
                            put("progressPercent", event.progressPercent)
                            put("completedFiles", event.completedFiles)
                            put("failedFiles", event.failedFiles)
                            put("currentPhase", event.currentPhase)
                            put("uploadedBytes", event.uploadedBytes)
                            put("totalBytes", event.totalBytes)
                            put("speedBytesPerSec", event.speedBytesPerSec)
                            put("remoteVerified", event.remoteVerified)
                            event.etaSeconds?.let { put("etaSeconds", it) }
                            event.stage?.let { put("stage", it) }
                            event.errorCode?.let { put("errorCode", it) }
                            event.commitSha?.let { put("commitSha", it) }
                            event.commitUrl?.let { put("commitUrl", it) }
                            event.errorMessage?.let { put("errorMessage", it) }
                        }
                        notifyListeners("taskProgress", js)
                    }
                    is UploadBusEvent.FileStatus -> {
                        val js = JSObject().apply {
                            put("taskId", event.taskId)
                            put("fileId", event.fileId)
                            put("status", event.status)
                            put("message", event.message)
                            put("bytesUploaded", event.bytesUploaded)
                            event.blobSha?.let { put("blobSha", it) }
                            event.stage?.let { put("stage", it) }
                            event.checksumSha256?.let { put("checksumSha256", it) }
                            event.errorCode?.let { put("errorCode", it) }
                        }
                        notifyListeners("fileStatus", js)
                    }
                    is UploadBusEvent.Log -> {
                        val js = JSObject().apply {
                            put("message", event.message)
                            put("type", event.type)
                        }
                        notifyListeners("logEvent", js)
                    }
                    is UploadBusEvent.GitResetProgress -> {
                        val js = JSObject().apply {
                            put("sessionId", event.sessionId)
                            put("stage", event.stage)
                            put("progressPercent", event.progressPercent)
                            put("message", event.message)
                            put("targetBranch", event.targetBranch)
                            put("awaitingConfirmation", event.awaitingConfirmation)
                            event.newCommitSha?.let { put("newCommitSha", it) }
                            event.confirmationToken?.let { put("confirmationToken", it) }
                            event.errorCode?.let { put("errorCode", it) }
                        }
                        notifyListeners("gitResetProgress", js)
                    }
                }
            }
        }
    }

    override fun handleOnDestroy() {
        if (activeInstance === this) {
            activeInstance = null
        }
        pluginScope.cancel()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun savePatSecure(call: PluginCall) {
        if (!BiometricSessionManager.verifySessionToken(context, null)) {
            call.reject("Aplikasi terkunci. Verifikasi sidik jari 2 tahap diperlukan sebelum menyimpan kredensial.")
            return
        }
        val token = call.getString("token")?.trim().orEmpty()
        if (token.isEmpty()) {
            call.reject("Token tidak boleh kosong.")
            return
        }
        SecureTokenStore(context).saveToken(token)
        call.resolve(JSObject().put("saved", true))
    }

    @PluginMethod
    fun getPatStatus(call: PluginCall) {
        val store = SecureTokenStore(context)
        call.resolve(
            JSObject()
                .put("hasToken", store.hasToken())
                .put("maskedPreview", store.getMaskedPreview())
        )
    }

    @PluginMethod
    fun getPatSecure(call: PluginCall) {
        if (!BiometricSessionManager.verifySessionToken(context, null)) {
            call.reject("Aplikasi terkunci. Verifikasi sidik jari 2 tahap diperlukan sebelum mengakses kredensial.")
            return
        }
        val store = SecureTokenStore(context)
        val token = store.getToken().orEmpty()
        call.resolve(
            JSObject()
                .put("hasToken", token.isNotEmpty())
                .put("token", token)
                .put("maskedPreview", store.getMaskedPreview())
        )
    }

    @PluginMethod
    fun clearPatSecure(call: PluginCall) {
        if (!BiometricSessionManager.verifySessionToken(context, null)) {
            call.reject("Aplikasi terkunci. Verifikasi sidik jari 2 tahap diperlukan.")
            return
        }
        SecureTokenStore(context).clearToken()
        call.resolve(JSObject().put("cleared", true))
    }

    @PluginMethod
    fun pickFolderSaf(call: PluginCall) {
        BiometricSessionManager.pushExternalSystemActivity()
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        startActivityForResult(call, intent, "handleSafFolderResult")
    }

    @ActivityCallback
    private fun handleSafFolderResult(call: PluginCall?, result: ActivityResult) {
        BiometricSessionManager.popExternalSystemActivity()
        if (call == null) return
        val treeUri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || treeUri == null) {
            call.resolve(JSObject().put("cancelled", true).put("files", JSArray()))
            return
        }

        val ignoreHidden = call.getBoolean("ignoreHidden", true) ?: true
        val patterns = extractPatterns(call.getArray("customIgnorePatterns"))
        val grantedFlags = result.data?.flags ?: Intent.FLAG_GRANT_READ_URI_PERMISSION

        pluginScope.launch(Dispatchers.IO) {
            try {
                val scanned = SafFileScanner.scanTreeUri(context, treeUri, ignoreHidden, patterns, grantedFlags)
                val arr = JSArray()
                for (f in scanned) {
                    arr.put(
                        JSObject()
                            .put("id", f.id)
                            .put("uri", f.uriString)
                            .put("name", f.name)
                            .put("rawPath", f.rawPath)
                            .put("hasRootFolder", f.hasRootFolder)
                            .put("size", f.size)
                            .put("mimeType", f.mimeType)
                            .put("hasPersistablePermission", f.hasPersistablePermission)
                            .put("sourceTreeUri", f.sourceTreeUri)
                    )
                }
                call.resolve(
                    JSObject()
                        .put("cancelled", false)
                        .put("sourceTreeUri", treeUri.toString())
                        .put("files", arr)
                )
            } catch (e: Exception) {
                call.reject(e.message ?: "Gagal memindai folder Android SAF")
            }
        }
    }

    @PluginMethod
    fun pickFilesSaf(call: PluginCall) {
        BiometricSessionManager.pushExternalSystemActivity()
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        startActivityForResult(call, intent, "handleSafFilesResult")
    }

    @ActivityCallback
    private fun handleSafFilesResult(call: PluginCall?, result: ActivityResult) {
        BiometricSessionManager.popExternalSystemActivity()
        if (call == null) return
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
            call.resolve(JSObject().put("cancelled", true).put("files", JSArray()))
            return
        }

        val uris = mutableListOf<Uri>()
        data.clipData?.let { clip ->
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i).uri?.let { uris.add(it) }
            }
        } ?: data.data?.let { uris.add(it) }

        val ignoreHidden = call.getBoolean("ignoreHidden", true) ?: true
        val patterns = extractPatterns(call.getArray("customIgnorePatterns"))
        val grantedFlags = data.flags

        pluginScope.launch(Dispatchers.IO) {
            try {
                val scanned = SafFileScanner.scanSingleUris(context, uris, ignoreHidden, patterns, grantedFlags)
                val arr = JSArray()
                for (f in scanned) {
                    arr.put(
                        JSObject()
                            .put("id", f.id)
                            .put("uri", f.uriString)
                            .put("name", f.name)
                            .put("rawPath", f.rawPath)
                            .put("hasRootFolder", f.hasRootFolder)
                            .put("size", f.size)
                            .put("mimeType", f.mimeType)
                            .put("hasPersistablePermission", f.hasPersistablePermission)
                            .put("sourceTreeUri", f.sourceTreeUri)
                    )
                }
                call.resolve(JSObject().put("cancelled", false).put("files", arr))
            } catch (e: Exception) {
                call.reject(e.message ?: "Gagal membaca file Android SAF")
            }
        }
    }

    @PluginMethod
    fun readPreviewText(call: PluginCall) {
        val uriString = call.getString("uri") ?: return call.reject("Missing URI")
        val maxBytes = call.getInt("maxBytes", 512 * 1024) ?: (512 * 1024)

        pluginScope.launch(Dispatchers.IO) {
            try {
                val uri = Uri.parse(uriString)
                val mime = context.contentResolver.getType(uri) ?: "application/octet-stream"
                val bytes = context.contentResolver.openInputStream(uri)?.use { input ->
                    val out = ByteArrayOutputStream()
                    val buf = ByteArray(16 * 1024)
                    var read: Int
                    var total = 0
                    while (input.read(buf).also { read = it } != -1) {
                        total += read
                        if (total > maxBytes) {
                            return@launch call.resolve(
                                JSObject().put("mimeType", mime).put("tooLarge", true)
                            )
                        }
                        out.write(buf, 0, read)
                    }
                    out.toByteArray()
                } ?: ByteArray(0)

                if (mime.startsWith("image/")) {
                    val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                    call.resolve(JSObject().put("mimeType", mime).put("base64Image", b64))
                } else {
                    val text = bytes.toString(Charsets.UTF_8)
                    val sample = text.take(500)
                    val isBinary = sample.any { ch -> ch.code < 0x20 && ch != '\n' && ch != '\r' && ch != '\t' }
                    if (isBinary) {
                        call.resolve(JSObject().put("mimeType", mime).put("isBinary", true))
                    } else {
                        call.resolve(JSObject().put("mimeType", mime).put("text", text))
                    }
                }
            } catch (e: Exception) {
                call.reject(e.message ?: "Gagal membaca file URI")
            }
        }
    }

    @PluginMethod
    fun enqueueBatchUpload(call: PluginCall) {
        if (!BiometricSessionManager.verifySessionToken(context, null)) {
            call.reject("Aplikasi terkunci. Selesaikan verifikasi sidik jari 2 tahap sebelum memulai upload.")
            return
        }
        val taskId = call.getString("taskId") ?: return call.reject("Missing taskId")
        val owner = call.getString("owner").orEmpty()
        val repo = call.getString("repo").orEmpty()
        val branch = call.getString("branch", "main") ?: "main"
        val commitMessage = call.getString("commitMessage", "Batch Upload") ?: "Batch Upload"
        val basePath = call.getString("basePath").orEmpty()
        val keepRootFolder = call.getBoolean("keepRootFolder", true) ?: true
        val forcePush = call.getBoolean("forcePush", false) ?: false
        val isDryRun = call.getBoolean("isDryRun", false) ?: false

        val policyObj = call.getObject("policy") ?: JSObject()
        val wifiOnly = policyObj.optBoolean("wifiOnly", false)
        val batterySaver = policyObj.optBoolean("batterySaver", true)
        val autoRetryOnReconnect = policyObj.optBoolean("autoRetryOnReconnect", true)
        val maxRetries = policyObj.optInt("maxRetries", 3)
        val concurrency = policyObj.optInt("concurrency", 4)
        val useForegroundService = policyObj.optBoolean("useForegroundService", true)
        val rawTransportMode = policyObj.optString("transportMode", "streaming_rest").trim()
        val transportMode = if (rawTransportMode == "legacy_base64") "legacy_base64" else "streaming_rest"

        val sourceTreeUri = call.getString("sourceTreeUri")?.takeIf { it.isNotBlank() }
        val filesArr = call.getArray("files") ?: JSArray()
        val fileEntities = mutableListOf<UploadFileEntity>()
        var totalBytes = 0L

        for (i in 0 until filesArr.length()) {
            val obj = filesArr.getJSONObject(i)
            val size = obj.optLong("size", 0L)
            val rawFileId = obj.getString("id")
            val uriStr = obj.optString("uri", "")
            val hasPerm = if (obj.has("hasPersistablePermission")) {
                obj.optBoolean("hasPersistablePermission", false) ||
                    SafFileScanner.hasPersistedUriPermission(context, uriStr, sourceTreeUri)
            } else {
                SafFileScanner.hasPersistedUriPermission(context, uriStr, sourceTreeUri)
            }
            totalBytes += size
            fileEntities.add(
                UploadFileEntity(
                    id = "$taskId::$rawFileId",
                    taskId = taskId,
                    uriString = uriStr,
                    finalPath = obj.getString("finalPath"),
                    size = size,
                    mimeType = obj.optString("mimeType", "application/octet-stream"),
                    status = "ready",
                    message = "Siap diunggah",
                    blobSha = obj.optString("blobSha").takeIf { it.isNotBlank() },
                    retryCount = 0,
                    sourceFileId = rawFileId,
                    hasPersistablePermission = hasPerm
                )
            )
        }

        val now = System.currentTimeMillis()
        val taskEntity = UploadTaskEntity(
            id = taskId,
            owner = owner,
            repo = repo,
            branch = branch,
            commitMessage = commitMessage,
            basePath = basePath,
            keepRootFolder = keepRootFolder,
            forcePush = forcePush,
            isDryRun = isDryRun,
            status = "pending",
            totalFiles = fileEntities.size,
            completedFiles = 0,
            failedFiles = 0,
            totalBytes = totalBytes,
            uploadedBytes = 0L,
            progressPercent = 0,
            currentPhase = "Menyiapkan eksekusi latar belakang...",
            createdAt = now,
            updatedAt = now,
            commitSha = null,
            commitUrl = null,
            errorMessage = null,
            retryCount = 0,
            wasRecoveredFromInterruption = false,
            requestedConcurrency = concurrency,
            wifiOnly = wifiOnly,
            batterySaver = batterySaver,
            autoRetryOnReconnect = autoRetryOnReconnect,
            maxRetries = maxRetries,
            useForegroundService = useForegroundService,
            transportMode = transportMode,
            sourceTreeUri = sourceTreeUri
        )

        pluginScope.launch(Dispatchers.IO) {
            try {
                if (sourceTreeUri != null) {
                    try {
                        SafFileScanner.takePersistableReadPermission(context, Uri.parse(sourceTreeUri))
                    } catch (_: Exception) {
                        // Best-effort permission check
                    }
                }

                val dao = AppDatabase.getInstance(context).uploadDao()
                dao.insertTaskWithFiles(taskEntity, fileEntities)
                SafStagingManager.saveTaskManifest(context, taskEntity, fileEntities)

                // Eagerly copy files with temporary (non-persistable) SAF grants into internal staging while activity grant is alive
                if (!isDryRun && transportMode != "legacy_base64") {
                    val updatedList = fileEntities.toMutableList()
                    var anyStaged = false
                    for (idx in updatedList.indices) {
                        val f = updatedList[idx]
                        if (!f.hasPersistablePermission &&
                            !SafFileScanner.hasPersistedUriPermission(context, f.uriString, sourceTreeUri)
                        ) {
                            try {
                                val res = SafStagingManager.stageUriToCache(
                                    context = context,
                                    taskId = taskId,
                                    fileId = f.effectiveSourceFileId(),
                                    uriString = f.uriString,
                                    expectedSize = f.size,
                                    sourceTreeUri = sourceTreeUri,
                                    relativePath = f.finalPath
                                )
                                val patched = f.copy(
                                    uriString = res.resolvedUriString ?: f.uriString,
                                    stagingPath = res.stagedFile.absolutePath,
                                    checksumSha256 = res.sha256Hex,
                                    gitBlobSha = res.gitBlobSha1Hex,
                                    message = "Cache staging siap"
                                )
                                updatedList[idx] = patched
                                dao.updateFileEntity(patched)
                                anyStaged = true
                            } catch (_: InsufficientStorageException) {
                                break
                            } catch (_: Exception) {
                                // Worker/Service will attempt recovery during execution
                            }
                        }
                    }
                    if (anyStaged) {
                        SafStagingManager.saveTaskManifest(context, taskEntity, updatedList)
                    }
                }

                if (useForegroundService) {
                    BatchUploadForegroundService.start(context, taskId, triggeredByUserResume = true)
                    call.resolve(JSObject().put("scheduled", true).put("mode", "foreground_service"))
                } else {
                    AppNotificationManager.cancelAlertForTask(context, taskId)
                    BatchUploadWorker.schedule(
                        context = context,
                        taskId = taskId,
                        wifiOnly = wifiOnly,
                        batterySaver = batterySaver,
                        replaceExisting = true,
                        triggeredByUserResume = true
                    )
                    call.resolve(JSObject().put("scheduled", true).put("mode", "workmanager"))
                }
            } catch (e: Exception) {
                call.reject(e.message ?: "Gagal menjadwalkan batch upload")
            }
        }
    }

    @PluginMethod
    fun pauseTask(call: PluginCall) {
        val taskId = call.getString("taskId") ?: return call.reject("Missing taskId")
        BatchUploadEventBus.requestPause(taskId)
        BatchUploadWorker.cancel(context, taskId)
        pluginScope.launch(Dispatchers.IO) {
            if (!TaskExecutionRegistry.isLocked(taskId)) {
                val dao = AppDatabase.getInstance(context).uploadDao()
                val task = dao.getTaskById(taskId)
                if (task != null && (task.status == "pending" || task.status == "running")) {
                    val now = System.currentTimeMillis()
                    dao.updateTaskStatusAndCode(
                        taskId = taskId,
                        status = "paused",
                        phase = "Dijeda oleh pengguna",
                        errorCode = BatchUploadExecutor.ERROR_CODE_USER_PAUSED,
                        updatedAt = now
                    )
                    val files = dao.getFilesForTask(taskId)
                    if (files.isNotEmpty()) {
                        SafStagingManager.saveTaskManifest(
                            context,
                            task.copy(
                                status = "paused",
                                currentPhase = "Dijeda oleh pengguna",
                                errorCode = BatchUploadExecutor.ERROR_CODE_USER_PAUSED,
                                updatedAt = now
                            ),
                            files
                        )
                    }
                    BatchUploadEventBus.emit(
                        UploadBusEvent.TaskProgress(
                            taskId = taskId,
                            status = "paused",
                            progressPercent = task.progressPercent,
                            completedFiles = task.completedFiles,
                            failedFiles = task.failedFiles,
                            currentPhase = "Dijeda oleh pengguna",
                            uploadedBytes = task.uploadedBytes,
                            totalBytes = task.totalBytes,
                            stage = "QUEUED",
                            errorCode = BatchUploadExecutor.ERROR_CODE_USER_PAUSED
                        )
                    )
                }
            }
            call.resolve(JSObject().put("ok", true))
        }
    }

    @PluginMethod
    fun resumeTask(call: PluginCall) {
        val taskId = call.getString("taskId") ?: return call.reject("Missing taskId")
        pluginScope.launch(Dispatchers.IO) {
            try {
                val dao = AppDatabase.getInstance(context).uploadDao()
                var task = dao.getTaskById(taskId)
                var queuedFiles = if (task != null) dao.getFilesForTask(taskId) else emptyList()

                if (task == null || queuedFiles.isEmpty()) {
                    val manifest = SafStagingManager.loadTaskManifest(context, taskId)
                    if (manifest != null && manifest.files.isNotEmpty()) {
                        val restoredTask = task ?: manifest.task
                        dao.insertTaskWithFiles(restoredTask, manifest.files)
                        task = dao.getTaskById(taskId) ?: restoredTask
                        queuedFiles = dao.getFilesForTask(taskId).ifEmpty { manifest.files }
                    }
                }

                if (task == null) {
                    call.resolve(JSObject().put("ok", false).put("error", "Task $taskId tidak ditemukan di Room DB maupun manifest staging."))
                    return@launch
                }
                if (task.status == "cancelled" || (task.status == "completed" && task.remoteVerified)) {
                    call.resolve(JSObject().put("ok", false))
                    return@launch
                }
                if (queuedFiles.isEmpty()) {
                    val diag = SafStagingManager.formatDiagnostics(
                        taskId = taskId,
                        fileId = "<queue>",
                        uriString = task.sourceTreeUri,
                        stagingPath = SafStagingManager.getStagingTaskDir(context, taskId).absolutePath,
                        permissionGranted = SafFileScanner.hasPersistedUriPermission(context, task.sourceTreeUri),
                        fileSize = task.totalBytes,
                        stage = "RESUME"
                    )
                    call.resolve(JSObject().put("ok", false).put("error", "Tidak ada file dalam antrean task $taskId. $diag"))
                    return@launch
                }

                BatchUploadEventBus.clearPauseIfPresent(taskId)
                AppNotificationManager.cancelAlertForTask(context, taskId)
                if (task.status == "paused" || task.status == "failed") {
                    val now = System.currentTimeMillis()
                    dao.updateTaskStatusAndCode(
                        taskId = taskId,
                        status = "pending",
                        phase = "Melanjutkan antrean upload...",
                        errorCode = null,
                        updatedAt = now
                    )
                    SafStagingManager.saveTaskManifest(
                        context,
                        task.copy(
                            status = "pending",
                            currentPhase = "Melanjutkan antrean upload...",
                            errorCode = null,
                            updatedAt = now
                        ),
                        queuedFiles
                    )
                }
                if (task.useForegroundService) {
                    BatchUploadForegroundService.start(context, taskId, triggeredByUserResume = true)
                } else {
                    BatchUploadWorker.schedule(
                        context = context,
                        taskId = taskId,
                        wifiOnly = task.wifiOnly,
                        batterySaver = task.batterySaver,
                        replaceExisting = true,
                        triggeredByUserResume = true
                    )
                }
                call.resolve(JSObject().put("ok", true))
            } catch (e: Exception) {
                call.reject(e.message ?: "Gagal melanjutkan task")
            }
        }
    }

    @PluginMethod
    fun retryTask(call: PluginCall) {
        resumeTask(call)
    }

    @PluginMethod
    fun cancelTask(call: PluginCall) {
        val taskId = call.getString("taskId") ?: return call.reject("Missing taskId")
        BatchUploadEventBus.requestCancel(taskId)
        BatchUploadWorker.cancel(context, taskId)
        AppNotificationManager.cancelTaskNotifications(context, taskId)
        pluginScope.launch(Dispatchers.IO) {
            val dao = AppDatabase.getInstance(context).uploadDao()
            val task = dao.getTaskById(taskId)
            dao.updateTaskStatusAndCode(
                taskId = taskId,
                status = "cancelled",
                phase = "Dibatalkan oleh pengguna",
                errorCode = null,
                updatedAt = System.currentTimeMillis()
            )
            if (task != null) {
                BatchUploadEventBus.emit(
                    UploadBusEvent.TaskProgress(
                        taskId = taskId,
                        status = "cancelled",
                        progressPercent = 0,
                        completedFiles = task.completedFiles,
                        failedFiles = task.failedFiles,
                        currentPhase = "Dibatalkan oleh pengguna",
                        uploadedBytes = task.uploadedBytes,
                        totalBytes = task.totalBytes,
                        stage = "CANCELLED"
                    )
                )
            }
            if (!TaskExecutionRegistry.isLocked(taskId)) {
                SafStagingManager.cleanupTaskStaging(context, taskId)
            }
            call.resolve(JSObject().put("ok", true))
        }
    }

    @PluginMethod
    fun clearFinishedTasks(call: PluginCall) {
        pluginScope.launch(Dispatchers.IO) {
            val dao = AppDatabase.getInstance(context).uploadDao()
            val finishedIds = dao.getFinishedTaskIds()
            dao.deleteFinishedTasks()
            for (id in finishedIds) {
                if (!TaskExecutionRegistry.isLocked(id)) {
                    SafStagingManager.cleanupTaskStaging(context, id)
                }
            }
            call.resolve(JSObject().put("ok", true))
        }
    }

    @PluginMethod
    fun getTasks(call: PluginCall) {
        pluginScope.launch(Dispatchers.IO) {
            try {
                val tasks = AppDatabase.getInstance(context).uploadDao().getAllTasks()
                val arr = JSArray()
                for (t in tasks) {
                    arr.put(
                        JSObject()
                            .put("id", t.id)
                            .put("owner", t.owner)
                            .put("repo", t.repo)
                            .put("branch", t.branch)
                            .put("commitMessage", t.commitMessage)
                            .put("basePath", t.basePath)
                            .put("keepRootFolder", t.keepRootFolder)
                            .put("forcePush", t.forcePush)
                            .put("isDryRun", t.isDryRun)
                            .put("status", t.status)
                            .put("totalFiles", t.totalFiles)
                            .put("completedFiles", t.completedFiles)
                            .put("failedFiles", t.failedFiles)
                            .put("totalBytes", t.totalBytes)
                            .put("uploadedBytes", t.uploadedBytes)
                            .put("progressPercent", t.progressPercent)
                            .put("currentPhase", t.currentPhase)
                            .put("createdAt", t.createdAt)
                            .put("updatedAt", t.updatedAt)
                            .put("commitSha", t.commitSha)
                            .put("commitUrl", t.commitUrl)
                            .put("errorMessage", t.errorMessage)
                            .put("retryCount", t.retryCount)
                            .put("wasRecoveredFromInterruption", t.wasRecoveredFromInterruption)
                            .put("transportMode", t.transportMode)
                            .put("remoteVerified", t.remoteVerified)
                            .put("averageSpeedBps", t.averageSpeedBps)
                            .put("errorCode", t.errorCode)
                    )
                }
                call.resolve(JSObject().put("tasks", arr))
            } catch (e: Exception) {
                call.reject(e.message ?: "Gagal mengambil daftar task")
            }
        }
    }

    @PluginMethod
    fun getBatterySnapshot(call: PluginCall) {
        val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, 100) ?: 100
        val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val pct = if (scale > 0) (level * 100) / scale else 100
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
            status == BatteryManager.BATTERY_STATUS_FULL
        call.resolve(
            JSObject()
                .put("levelPercent", pct)
                .put("isCharging", charging)
        )
    }

    @PluginMethod
    fun saveLogToDownloads(call: PluginCall) {
        val filename = call.getString("filename", "github-uploader-log.txt") ?: "github-uploader-log.txt"
        val content = call.getString("content").orEmpty()

        pluginScope.launch(Dispatchers.IO) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, filename)
                        put(MediaStore.Downloads.MIME_TYPE, "text/plain")
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    }
                    val resolver = context.contentResolver
                    val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    if (uri != null) {
                        resolver.openOutputStream(uri)?.use { os ->
                            os.write(content.toByteArray(Charsets.UTF_8))
                        }
                        call.resolve(JSObject().put("saved", true).put("uri", uri.toString()))
                        return@launch
                    }
                }
                call.resolve(JSObject().put("saved", false))
            } catch (e: Exception) {
                call.reject(e.message ?: "Gagal menyimpan log")
            }
        }
    }

    @PluginMethod
    fun notifyAppReady(call: PluginCall) {
        (activity as? MainActivity)?.dismissNativeSplash()
        call.resolve(JSObject().put("dismissed", true))
    }

    @PluginMethod
    fun setThemePreference(call: PluginCall) {
        val rawTheme = call.getString("theme")?.trim()?.lowercase().orEmpty()
        val theme = when (rawTheme) {
            "light", "crimson-oneui", "noir", "nocturne", "dark" -> rawTheme
            else -> "dark"
        }
        (activity as? MainActivity)?.updateThemePreference(theme)
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun getNotificationDiagnostics(call: PluginCall) {
        val diag = AppNotificationManager.getReadinessDiagnostics(context)
        call.resolve(diagnosticsToJsObject(diag))
    }

    @PluginMethod
    fun requestNotificationPermission(call: PluginCall) {
        val hostActivity = activity as? MainActivity
        if (hostActivity == null) {
            val diag = AppNotificationManager.getReadinessDiagnostics(context)
            call.resolve(
                diagnosticsToJsObject(diag)
                    .put("granted", diag.postNotificationsGranted)
                    .put("openSettingsRecommended", !diag.postNotificationsGranted)
            )
            return
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            AppNotificationManager.hasPostNotificationPermission(context)
        ) {
            val diag = AppNotificationManager.getReadinessDiagnostics(context)
            call.resolve(
                diagnosticsToJsObject(diag)
                    .put("granted", true)
                    .put("openSettingsRecommended", !diag.areNotificationsEnabled || !diag.headsUpReady)
            )
            return
        }

        val canShowRationaleBefore = ActivityCompat.shouldShowRequestPermissionRationale(
            hostActivity,
            android.Manifest.permission.POST_NOTIFICATIONS
        )
        hostActivity.requestNotificationPermissionFromPlugin { granted ->
            val diag = AppNotificationManager.getReadinessDiagnostics(context)
            val canShowRationaleAfter = ActivityCompat.shouldShowRequestPermissionRationale(
                hostActivity,
                android.Manifest.permission.POST_NOTIFICATIONS
            )
            val openSettingsRecommended = !granted && !canShowRationaleBefore && !canShowRationaleAfter
            call.resolve(
                diagnosticsToJsObject(diag)
                    .put("granted", granted)
                    .put("openSettingsRecommended", openSettingsRecommended)
            )
        }
    }

    @PluginMethod
    fun openNotificationSettings(call: PluginCall) {
        val requestedChannel = call.getString("channelId")?.takeIf { it.isNotBlank() }
            ?: NotificationPolicy.ALERTS_HIGH_CHANNEL_ID
        val intent = AppNotificationManager.buildOpenAppSettingsIntent(context, requestedChannel)
        BiometricSessionManager.pushExternalSystemActivity()
        try {
            startActivityForResult(call, intent, "handleNotificationSettingsResult")
        } catch (_: Exception) {
            BiometricSessionManager.popExternalSystemActivity()
            try {
                BiometricSessionManager.pushExternalSystemActivity()
                startActivityForResult(
                    call,
                    AppNotificationManager.buildOpenAppSettingsIntent(context, null),
                    "handleNotificationSettingsResult"
                )
            } catch (e: Exception) {
                BiometricSessionManager.popExternalSystemActivity()
                call.reject(e.message ?: "Tidak dapat membuka pengaturan notifikasi sistem.")
            }
        }
    }

    @ActivityCallback
    private fun handleNotificationSettingsResult(call: PluginCall?, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        BiometricSessionManager.popExternalSystemActivity()
        if (call == null) return
        val diag = AppNotificationManager.getReadinessDiagnostics(context)
        call.resolve(diagnosticsToJsObject(diag))
    }

    @PluginMethod
    fun openBatteryOptimizationSettings(call: PluginCall) {
        BiometricSessionManager.pushExternalSystemActivity()
        val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        try {
            startActivityForResult(call, intent, "handleBatterySettingsResult")
        } catch (_: Exception) {
            BiometricSessionManager.popExternalSystemActivity()
            try {
                BiometricSessionManager.pushExternalSystemActivity()
                val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", context.packageName, null)
                }
                startActivityForResult(call, fallback, "handleBatterySettingsResult")
            } catch (e: Exception) {
                BiometricSessionManager.popExternalSystemActivity()
                call.reject(e.message ?: "Tidak dapat membuka pengaturan baterai perangkat.")
            }
        }
    }

    @ActivityCallback
    private fun handleBatterySettingsResult(call: PluginCall?, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        BiometricSessionManager.popExternalSystemActivity()
        if (call == null) return
        val diag = AppNotificationManager.getReadinessDiagnostics(context)
        call.resolve(diagnosticsToJsObject(diag))
    }

    @PluginMethod
    fun sendTestHeadsUpNotification(call: PluginCall) {
        val sent = AppNotificationManager.sendTestHeadsUpNotification(context)
        val diag = AppNotificationManager.getReadinessDiagnostics(context)
        call.resolve(
            JSObject()
                .put("sent", sent)
                .put("diagnostics", diagnosticsToJsObject(diag))
        )
    }

    @PluginMethod
    fun getPendingNotificationAction(call: PluginCall) {
        val pending = AppNotificationManager.consumePendingTapPayload()
        if (pending == null) {
            call.resolve(JSObject().put("hasPending", false))
        } else {
            call.resolve(
                tapPayloadToJsObject(pending)
                    .put("hasPending", true)
            )
        }
    }

    fun emitNotificationOpened(payload: NotificationTapPayload) {
        notifyListeners("notificationOpened", tapPayloadToJsObject(payload))
    }

    private fun tapPayloadToJsObject(payload: NotificationTapPayload): JSObject {
        return JSObject()
            .put("taskId", payload.taskId)
            .put("targetTab", payload.targetTab)
            .put("eventType", payload.eventType)
            .apply {
                payload.commitSha?.let { put("commitSha", it) }
                payload.commitUrl?.let { put("commitUrl", it) }
            }
    }

    private fun diagnosticsToJsObject(diag: NotificationReadiness): JSObject {
        return JSObject()
            .put("sdkInt", diag.sdkInt)
            .put("postNotificationsGranted", diag.postNotificationsGranted)
            .put("areNotificationsEnabled", diag.areNotificationsEnabled)
            .put("alertsChannelImportance", diag.alertsChannelImportance)
            .put("statusChannelImportance", diag.statusChannelImportance)
            .put("progressChannelImportance", diag.progressChannelImportance)
            .put("dndActive", diag.dndActive)
            .put("ignoringBatteryOptimizations", diag.ignoringBatteryOptimizations)
            .put("headsUpReady", diag.headsUpReady)
            .put("statusSummary", diag.statusSummary)
            .put("alertsChannelId", NotificationPolicy.ALERTS_HIGH_CHANNEL_ID)
            .put("statusChannelId", NotificationPolicy.STATUS_HIGH_CHANNEL_ID)
            .put("progressChannelId", NotificationPolicy.PROGRESS_CHANNEL_ID)
            .put("manufacturer", Build.MANUFACTURER ?: "unknown")
    }

    private fun extractPatterns(arr: JSArray?): List<String> {
        if (arr == null) return emptyList()
        val out = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val s = arr.optString(i, "").trim()
            if (s.isNotEmpty()) out.add(s)
        }
        return out
    }

    // =========================================================================
    // Complete Git Commit History Reset / Orphan Branch Migration Endpoints
    // =========================================================================

    @PluginMethod
    fun getGitHistoryResetConfig(call: PluginCall) {
        val cfg = gitHistoryResetService.getConfig()
        val status = gitHistoryResetService.getStatusSnapshot()
        call.resolve(
            JSObject()
                .put("config", gitResetConfigToJsObject(cfg))
                .put("status", gitResetStatusToJsObject(status))
        )
    }

    @PluginMethod
    fun setGitHistoryResetEnabled(call: PluginCall) {
        if (!BiometricSessionManager.verifySessionToken(context, null)) {
            call.reject("Aplikasi terkunci. Verifikasi sidik jari 2 tahap diperlukan sebelum mengubah pengaturan reset history.")
            return
        }
        val enabled = call.getBoolean("enabled") ?: return call.reject("Parameter 'enabled' wajib diisi.")
        val cfg = gitHistoryResetService.setEnabled(enabled)
        val status = gitHistoryResetService.getStatusSnapshot()
        call.resolve(
            JSObject()
                .put("config", gitResetConfigToJsObject(cfg))
                .put("status", gitResetStatusToJsObject(status))
        )
    }

    @PluginMethod
    fun updateGitHistoryResetConfig(call: PluginCall) {
        if (!BiometricSessionManager.verifySessionToken(context, null)) {
            call.reject("Aplikasi terkunci. Verifikasi sidik jari 2 tahap diperlukan.")
            return
        }
        val enabled = if (call.data.has("enabled")) call.getBoolean("enabled") else null
        val targetBranch = if (call.data.has("targetBranch")) call.getString("targetBranch") else null
        val commitMessage = if (call.data.has("commitMessage")) call.getString("commitMessage") else null
        val localRepoPath = if (call.data.has("localRepoPath")) call.getString("localRepoPath") else null

        val cfg = gitHistoryResetService.updateConfig(
            enabled = enabled,
            targetBranch = targetBranch,
            commitMessage = commitMessage,
            localRepoPath = localRepoPath
        )
        call.resolve(
            JSObject()
                .put("config", gitResetConfigToJsObject(cfg))
                .put("status", gitResetStatusToJsObject(gitHistoryResetService.getStatusSnapshot()))
        )
    }

    @PluginMethod
    fun getGitHistoryResetStatus(call: PluginCall) {
        val status = gitHistoryResetService.getStatusSnapshot()
        call.resolve(gitResetStatusToJsObject(status))
    }

    @PluginMethod
    fun pickGitRepoDirectorySaf(call: PluginCall) {
        BiometricSessionManager.pushExternalSystemActivity()
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        startActivityForResult(call, intent, "handleGitRepoDirSafResult")
    }

    @ActivityCallback
    private fun handleGitRepoDirSafResult(call: PluginCall?, result: ActivityResult) {
        BiometricSessionManager.popExternalSystemActivity()
        if (call == null) return
        val treeUri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || treeUri == null) {
            call.resolve(JSObject().put("cancelled", true))
            return
        }
        val resolvedPath = resolveSafTreeUriToLocalPath(treeUri)
        val hasDotGit = resolvedPath != null && File(resolvedPath, ".git").isDirectory
        if (!resolvedPath.isNullOrBlank()) {
            gitHistoryResetService.updateConfig(localRepoPath = resolvedPath)
        }
        call.resolve(
            JSObject()
                .put("cancelled", false)
                .put("treeUri", treeUri.toString())
                .put("resolvedPath", resolvedPath ?: "")
                .put("hasDotGit", hasDotGit)
        )
    }

    @PluginMethod
    fun inspectGitRepositoryForReset(call: PluginCall) {
        if (!BiometricSessionManager.verifySessionToken(context, null)) {
            call.reject("Aplikasi terkunci. Verifikasi sidik jari 2 tahap diperlukan.")
            return
        }
        val mode = call.getString("mode", "local") ?: "local"
        val localRepoPath = call.getString("localRepoPath").orEmpty().trim()
        val owner = call.getString("owner").orEmpty().trim()
        val repo = call.getString("repo").orEmpty().trim()
        val explicitToken = call.getString("token")?.trim()?.takeIf { it.isNotEmpty() }

        pluginScope.launch(Dispatchers.IO) {
            try {
                val cfg = gitHistoryResetService.getConfig()
                if (!cfg.enabled) {
                    throw GitHistoryResetException(
                        GitHistoryResetErrorCode.SWITCH_DISABLED,
                        "Switch Reset Total Git Commit History sedang NONAKTIF."
                    )
                }
                val creds = resolveGitAuthCredentials(explicitToken, owner)
                val targetDir = resolveResetRepositoryDir(mode, localRepoPath, owner, repo, creds)
                val report = gitHistoryResetService.inspectRepository(
                    repoDir = targetDir,
                    authCredentials = creds,
                    checkRemote = true
                )
                call.resolve(gitRepoInspectionToJsObject(report))
            } catch (e: GitHistoryResetException) {
                call.reject(e.message, e.errorCode.name)
            } catch (e: Exception) {
                call.reject(e.message ?: "Gagal memeriksa repository Git.", GitHistoryResetErrorCode.GIT_COMMAND_FAILED.name)
            }
        }
    }

    @PluginMethod
    fun prepareGitHistoryReset(call: PluginCall) {
        if (!BiometricSessionManager.verifySessionToken(context, null)) {
            call.reject("Aplikasi terkunci. Selesaikan verifikasi sidik jari 2 tahap terlebih dahulu.")
            return
        }
        val mode = call.getString("mode", "local") ?: "local"
        val localRepoPath = call.getString("localRepoPath").orEmpty().trim()
        val owner = call.getString("owner").orEmpty().trim()
        val repo = call.getString("repo").orEmpty().trim()
        val commitMessage = call.getString("commitMessage")?.trim()
        val explicitToken = call.getString("token")?.trim()?.takeIf { it.isNotEmpty() }

        pluginScope.launch(Dispatchers.IO) {
            try {
                val cfg = gitHistoryResetService.getConfig()
                if (!cfg.enabled) {
                    throw GitHistoryResetException(
                        GitHistoryResetErrorCode.SWITCH_DISABLED,
                        "Switch Reset Total Git Commit History sedang NONAKTIF. Aktifkan switch sebelum menyiapkan reset."
                    )
                }
                val creds = resolveGitAuthCredentials(explicitToken, owner)
                val targetDir = resolveResetRepositoryDir(mode, localRepoPath, owner, repo, creds)
                val prepared = gitHistoryResetService.prepareOrphanHistoryReset(
                    repoDir = targetDir,
                    authCredentials = creds,
                    commitMessageOverride = commitMessage
                )
                call.resolve(gitPreparedSessionToJsObject(prepared))
            } catch (e: GitHistoryResetException) {
                call.reject(e.message, e.errorCode.name)
            } catch (e: Exception) {
                call.reject(e.message ?: "Gagal menyiapkan orphan branch.", GitHistoryResetErrorCode.GIT_COMMAND_FAILED.name)
            }
        }
    }

    @PluginMethod
    fun confirmGitHistoryResetPush(call: PluginCall) {
        if (!BiometricSessionManager.verifySessionToken(context, null)) {
            call.reject("Aplikasi terkunci. Verifikasi sidik jari 2 tahap diperlukan sebelum force push.")
            return
        }
        val confirmationToken = call.getString("confirmationToken").orEmpty().trim()
        val explicitToken = call.getString("token")?.trim()?.takeIf { it.isNotEmpty() }
        val owner = call.getString("owner").orEmpty().trim()

        pluginScope.launch(Dispatchers.IO) {
            try {
                val creds = resolveGitAuthCredentials(explicitToken, owner)
                val result = gitHistoryResetService.confirmAndForcePushWithLease(
                    confirmationToken = confirmationToken,
                    authCredentials = creds
                )
                val logsArr = JSArray()
                for (entry in result.logs) logsArr.put(entry)
                call.resolve(
                    JSObject()
                        .put("success", result.success)
                        .put("stage", result.stage.name)
                        .put("sessionId", result.sessionId)
                        .put("repositoryPath", result.repositoryPath)
                        .put("targetBranch", result.targetBranch)
                        .put("orphanBranchName", result.orphanBranchName)
                        .put("previousMainSha", result.previousMainSha)
                        .put("newCommitSha", result.newCommitSha)
                        .put("remoteOriginUrl", result.remoteOriginUrl)
                        .put("remoteVerified", result.remoteVerified)
                        .put("filesPreservedCount", result.filesPreservedCount)
                        .put("logs", logsArr)
                        .put("message", result.message)
                )
            } catch (e: GitHistoryResetException) {
                call.reject(e.message, e.errorCode.name)
            } catch (e: Exception) {
                call.reject(e.message ?: "Gagal menjalankan git push --force-with-lease.", GitHistoryResetErrorCode.GIT_COMMAND_FAILED.name)
            }
        }
    }

    @PluginMethod
    fun cancelGitHistoryReset(call: PluginCall) {
        pluginScope.launch(Dispatchers.IO) {
            try {
                val status = gitHistoryResetService.cancelPreparedReset()
                call.resolve(gitResetStatusToJsObject(status))
            } catch (e: GitHistoryResetException) {
                call.reject(e.message, e.errorCode.name)
            } catch (e: Exception) {
                call.reject(e.message ?: "Gagal membatalkan sesi reset history.")
            }
        }
    }

    private fun resolveGitAuthCredentials(explicitToken: String?, ownerHint: String): GitAuthCredentials? {
        val token = explicitToken?.takeIf { it.isNotBlank() }
            ?: SecureTokenStore(context).getToken()?.takeIf { it.isNotBlank() }
            ?: return null
        val username = ownerHint.trim().ifEmpty { "x-access-token" }
        return GitAuthCredentials(username = username, token = token)
    }

    private suspend fun resolveResetRepositoryDir(
        mode: String,
        localRepoPath: String,
        owner: String,
        repo: String,
        creds: GitAuthCredentials?
    ): File {
        if (mode == "connected_remote") {
            if (owner.isBlank() || repo.isBlank()) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.INVALID_REPOSITORY,
                    "Owner dan Nama Repository GitHub wajib diisi untuk mode repository terhubung."
                )
            }
            val safeOwner = owner.replace(Regex("[^A-Za-z0-9._-]"), "_")
            val safeRepo = repo.replace(Regex("[^A-Za-z0-9._-]"), "_")
            val mirrorDir = File(context.filesDir, "git_reset_workspaces/${safeOwner}__${safeRepo}")
            val remoteUrl = "https://github.com/$owner/$repo.git"
            return gitHistoryResetService.prepareRemoteWorkspaceMirror(
                workspaceDir = mirrorDir,
                remoteUrl = remoteUrl,
                authCredentials = creds
            )
        }

        val resolvedPath = localRepoPath.ifEmpty { gitHistoryResetService.getConfig().localRepoPath }
        if (resolvedPath.isBlank()) {
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.INVALID_REPOSITORY,
                "Path repository Git lokal belum diisi. Pilih folder repository lokal (.git) atau gunakan mode Repository Terhubung."
            )
        }
        return File(resolvedPath)
    }

    private fun resolveSafTreeUriToLocalPath(treeUri: Uri): String? {
        return try {
            val docId = DocumentsContract.getTreeDocumentId(treeUri) ?: return null
            val parts = docId.split(":", limit = 2)
            if (parts.size == 2 && parts[0].equals("primary", ignoreCase = true)) {
                @Suppress("DEPRECATION")
                val root = Environment.getExternalStorageDirectory().absolutePath
                val rel = parts[1].trimStart('/')
                if (rel.isEmpty()) root else "$root/$rel"
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun gitResetConfigToJsObject(cfg: GitHistoryResetConfig): JSObject {
        return JSObject()
            .put("enabled", cfg.enabled)
            .put("targetBranch", cfg.targetBranch)
            .put("orphanBranchName", cfg.orphanBranchName)
            .put("commitMessage", cfg.commitMessage)
            .put("localRepoPath", cfg.localRepoPath)
            .put("lastUpdatedAt", cfg.lastUpdatedAt)
            .put("lastResetCommitSha", cfg.lastResetCommitSha)
            .put("lastResetAt", cfg.lastResetAt)
            .put("lastResetSummary", cfg.lastResetSummary)
    }

    private fun gitResetStatusToJsObject(status: GitResetStatusSnapshot): JSObject {
        return JSObject()
            .put("enabled", status.enabled)
            .put("isRunning", status.isRunning)
            .put("stage", status.stage.name)
            .put("progressPercent", status.progressPercent)
            .put("currentMessage", status.currentMessage)
            .put("lastErrorCode", status.lastErrorCode?.name)
            .put("lastErrorMessage", status.lastErrorMessage)
            .apply {
                status.pendingConfirmation?.let { put("pendingConfirmation", gitPreparedSessionToJsObject(it)) }
            }
    }

    private fun gitRepoInspectionToJsObject(report: GitRepoInspectionReport): JSObject {
        val warningsArr = JSArray().apply { report.warnings.forEach { put(it) } }
        val blockersArr = JSArray().apply { report.blockingReasons.forEach { put(it) } }
        return JSObject()
            .put("repositoryPath", report.repositoryPath)
            .put("isValidGitRepo", report.isValidGitRepo)
            .put("isBare", report.isBare)
            .put("currentBranch", report.currentBranch)
            .put("headCommitSha", report.headCommitSha)
            .put("hasMainBranch", report.hasMainBranch)
            .put("mainBranchSha", report.mainBranchSha)
            .put("hasOrphanBranchCollision", report.hasOrphanBranchCollision)
            .put("workingTreeFileCount", report.workingTreeFileCount)
            .put("uncommittedChangesCount", report.uncommittedChangesCount)
            .put("untrackedCount", report.untrackedCount)
            .put("conflictingCount", report.conflictingCount)
            .put("hasRemoteOrigin", report.hasRemoteOrigin)
            .put("remoteOriginUrl", report.remoteOriginUrl)
            .put("remoteAccessible", report.remoteAccessible)
            .put("remoteMainSha", report.remoteMainSha)
            .put("hasAuthenticationToken", report.hasAuthenticationToken)
            .put("canProceed", report.canProceed)
            .put("warnings", warningsArr)
            .put("blockingReasons", blockersArr)
    }

    private fun gitPreparedSessionToJsObject(session: GitPreparedResetSession): JSObject {
        return JSObject()
            .put("sessionId", session.sessionId)
            .put("confirmationToken", session.confirmationToken)
            .put("repositoryPath", session.repositoryPath)
            .put("orphanBranchName", session.orphanBranchName)
            .put("targetBranch", session.targetBranch)
            .put("remoteOriginUrl", session.remoteOriginUrl)
            .put("oldLocalMainSha", session.oldLocalMainSha)
            .put("oldHeadBranch", session.oldHeadBranch)
            .put("oldHeadSha", session.oldHeadSha)
            .put("expectedRemoteMainSha", session.expectedRemoteMainSha)
            .put("newCommitSha", session.newCommitSha)
            .put("stagedFilesCount", session.stagedFilesCount)
            .put("workingTreeFilesBefore", session.workingTreeFilesBefore)
            .put("workingTreeFilesAfter", session.workingTreeFilesAfter)
            .put("mainBranchExisted", session.mainBranchExisted)
            .put("uncommittedMergedCount", session.uncommittedMergedCount)
            .put("createdAtMs", session.createdAtMs)
    }


    companion object {
        @Volatile
        private var activeInstance: BatchUploaderPlugin? = null

        fun getActiveInstance(): BatchUploaderPlugin? = activeInstance
    }
}
