package com.hasyim56.batchuploader.notification

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.hasyim56.batchuploader.biometric.GoLocalDatabaseBridge
import com.hasyim56.batchuploader.data.AppDatabase
import com.hasyim56.batchuploader.saf.SafStagingManager
import com.hasyim56.batchuploader.service.BatchUploadEventBus
import com.hasyim56.batchuploader.service.BatchUploadExecutor
import com.hasyim56.batchuploader.service.BatchUploadForegroundService
import com.hasyim56.batchuploader.service.TaskExecutionRegistry
import com.hasyim56.batchuploader.service.UploadBusEvent
import com.hasyim56.batchuploader.worker.BatchUploadWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Handles notification action buttons (Pause, Cancel, Retry, Dismiss) reliably across
 * Android 6–15+ without triggering Android 12+ BackgroundServiceStartNotAllowedException.
 */
class UploadNotificationActionReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val taskId = intent.getStringExtra(NotificationPolicy.EXTRA_TASK_ID)

        if (action == NotificationPolicy.ACTION_DISMISS_ALERT) {
            val notifId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, -1)
            if (notifId != -1) {
                AppNotificationManager.onAlertDismissed(context.applicationContext, notifId)
            }
            return
        }

        if (taskId.isNullOrBlank()) return
        val appContext = context.applicationContext
        val pendingResult = goAsync()

        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                when (action) {
                    NotificationPolicy.ACTION_PAUSE_UPLOAD -> handlePause(appContext, taskId)
                    NotificationPolicy.ACTION_CANCEL_UPLOAD -> handleCancel(appContext, taskId)
                    NotificationPolicy.ACTION_RETRY_UPLOAD -> handleRetry(appContext, taskId)
                }
            } finally {
                pendingResult.finish()
            }
        }
    }

    private suspend fun handlePause(context: Context, taskId: String) {
        BatchUploadEventBus.requestPause(taskId)
        BatchUploadWorker.cancel(context, taskId)
        if (!BatchUploadForegroundService.isTaskActive(taskId) && !TaskExecutionRegistry.isLocked(taskId)) {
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
    }

    private suspend fun handleCancel(context: Context, taskId: String) {
        BatchUploadEventBus.requestCancel(taskId)
        BatchUploadWorker.cancel(context, taskId)
        AppNotificationManager.cancelTaskNotifications(context, taskId)
        if (!BatchUploadForegroundService.isTaskActive(taskId) && !TaskExecutionRegistry.isLocked(taskId)) {
            val dao = AppDatabase.getInstance(context).uploadDao()
            val task = dao.getTaskById(taskId)
            if (task != null && task.status != "completed" && task.status != "cancelled") {
                dao.updateTaskStatusAndCode(
                    taskId = taskId,
                    status = "cancelled",
                    phase = "Dibatalkan oleh pengguna",
                    errorCode = null,
                    updatedAt = System.currentTimeMillis()
                )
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
            SafStagingManager.cleanupTaskStaging(context, taskId)
        }
    }

    private suspend fun handleRetry(context: Context, taskId: String) {
        // Respect biometric protection: do not auto-start uploads from a notification button if locked
        val bioEnabled = try {
            GoLocalDatabaseBridge.loadVerifiedConfig(context).config.enabled
        } catch (_: Exception) {
            false
        }
        if (bioEnabled) return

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
        if (task == null || queuedFiles.isEmpty()) return
        if (task.status == "cancelled" || (task.status == "completed" && task.remoteVerified)) return

        AppNotificationManager.cancelAlertForTask(context, taskId)
        BatchUploadEventBus.clearPauseIfPresent(taskId)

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

        if (task.useForegroundService) {
            try {
                BatchUploadForegroundService.start(context, taskId, triggeredByUserResume = true)
            } catch (_: Exception) {
                BatchUploadWorker.schedule(
                    context = context,
                    taskId = taskId,
                    wifiOnly = task.wifiOnly,
                    batterySaver = task.batterySaver,
                    replaceExisting = true,
                    triggeredByUserResume = true
                )
            }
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
    }

    companion object {
        const val EXTRA_NOTIFICATION_ID = "extra_notification_id"
    }
}
