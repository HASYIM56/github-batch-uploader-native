package com.hasyim56.batchuploader.worker

import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.hasyim56.batchuploader.data.AppDatabase
import com.hasyim56.batchuploader.notification.AppNotificationManager
import com.hasyim56.batchuploader.saf.SafStagingManager
import com.hasyim56.batchuploader.service.BatchUploadEventBus
import com.hasyim56.batchuploader.service.BatchUploadExecutor
import com.hasyim56.batchuploader.service.BatchUploadForegroundService
import com.hasyim56.batchuploader.service.ExecutionOutcome
import java.util.concurrent.TimeUnit

class BatchUploadWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val taskId = inputData.getString(KEY_TASK_ID) ?: return Result.failure()
        val triggeredByUserResume = inputData.getBoolean(KEY_TRIGGERED_BY_USER_RESUME, false)

        val pendingSignal = BatchUploadEventBus.getControlSignal(taskId)
        if (pendingSignal == "cancel") {
            SafStagingManager.cleanupTaskStaging(applicationContext, taskId)
            return Result.success()
        }
        if (pendingSignal == "pause" && !triggeredByUserResume) {
            return Result.success()
        }

        if (BatchUploadForegroundService.isTaskActive(taskId)) {
            return Result.success()
        }

        val dao = AppDatabase.getInstance(applicationContext).uploadDao()
        var existingTask = dao.getTaskById(taskId)
        if (existingTask == null || dao.getFilesForTask(taskId).isEmpty()) {
            val manifest = SafStagingManager.loadTaskManifest(applicationContext, taskId)
            if (manifest != null && manifest.files.isNotEmpty()) {
                val restoredTask = existingTask ?: manifest.task
                dao.insertTaskWithFiles(restoredTask, manifest.files)
                existingTask = dao.getTaskById(taskId) ?: restoredTask
            }
        }

        if (existingTask == null ||
            existingTask.status == "cancelled" ||
            (existingTask.status == "completed" && existingTask.remoteVerified)
        ) {
            return Result.success()
        }

        if (existingTask.status == "paused" &&
            existingTask.errorCode == BatchUploadExecutor.ERROR_CODE_USER_PAUSED &&
            !triggeredByUserResume
        ) {
            return Result.success()
        }

        AppNotificationManager.ensureChannels(applicationContext)

        try {
            setForeground(
                createForegroundInfo(
                    taskId,
                    existingTask.progressPercent.coerceIn(0, 99),
                    "GitHub Batch Uploader",
                    "Menjalankan sinkronisasi terjadwal..."
                )
            )
        } catch (_: Exception) {
            // Android 12+ may restrict ForegroundService promotion from background constraints;
            // continue executing inside WorkManager's coroutine worker cleanly.
        }

        val repoLabel = "${existingTask.owner}/${existingTask.repo}"
        val executor = BatchUploadExecutor(applicationContext)
        return when (
            val outcome = executor.executeTask(
                taskId = taskId,
                triggeredByUserResume = triggeredByUserResume
            ) { pct, title, subtitle ->
                try {
                    setForegroundAsync(createForegroundInfo(taskId, pct, title, subtitle))
                } catch (_: Exception) {
                    // Best-effort notification progress update
                }
            }
        ) {
            is ExecutionOutcome.Completed -> {
                AppNotificationManager.notifyUploadCompleted(
                    context = applicationContext,
                    taskId = taskId,
                    repoLabel = repoLabel,
                    commitSha = outcome.commitSha,
                    commitUrl = outcome.commitUrl,
                    isDryRun = outcome.commitSha == "dry-run"
                )
                Result.success()
            }
            is ExecutionOutcome.Cancelled -> {
                AppNotificationManager.cancelTaskNotifications(applicationContext, taskId)
                Result.success()
            }
            is ExecutionOutcome.Paused -> Result.success()
            is ExecutionOutcome.RetryNeeded -> {
                val latest = dao.getTaskById(taskId)
                if (latest == null ||
                    latest.status == "cancelled" ||
                    latest.errorCode == BatchUploadExecutor.ERROR_CODE_USER_PAUSED
                ) {
                    Result.success()
                } else {
                    AppNotificationManager.notifyUploadRetryWaiting(
                        context = applicationContext,
                        taskId = taskId,
                        repoLabel = repoLabel,
                        reason = outcome.reason
                    )
                    Result.retry()
                }
            }
            is ExecutionOutcome.Failed -> {
                AppNotificationManager.notifyUploadFailed(
                    context = applicationContext,
                    taskId = taskId,
                    repoLabel = repoLabel,
                    errorMessage = outcome.errorMessage
                )
                Result.failure()
            }
        }
    }

    override suspend fun getForegroundInfo(): ForegroundInfo {
        val taskId = inputData.getString(KEY_TASK_ID).orEmpty()
        return createForegroundInfo(taskId, 0, "GitHub Batch Uploader", "Menyiapkan upload latar belakang...")
    }

    private fun createForegroundInfo(
        taskId: String,
        progress: Int,
        title: String,
        subtitle: String
    ): ForegroundInfo {
        val notification = BatchUploadForegroundService.buildNotification(
            context = applicationContext,
            taskId = taskId,
            progress = progress,
            title = title,
            subtitle = subtitle
        )
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(
                BatchUploadForegroundService.NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            ForegroundInfo(BatchUploadForegroundService.NOTIFICATION_ID, notification)
        }
    }

    companion object {
        private const val KEY_TASK_ID = "task_id"
        private const val KEY_TRIGGERED_BY_USER_RESUME = "triggered_by_user_resume"

        fun schedule(
            context: Context,
            taskId: String,
            wifiOnly: Boolean,
            batterySaver: Boolean,
            replaceExisting: Boolean = false,
            triggeredByUserResume: Boolean = false
        ) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                .setRequiresBatteryNotLow(batterySaver)
                .build()

            val request = OneTimeWorkRequestBuilder<BatchUploadWorker>()
                .setConstraints(constraints)
                .setInputData(
                    Data.Builder()
                        .putString(KEY_TASK_ID, taskId)
                        .putBoolean(KEY_TRIGGERED_BY_USER_RESUME, triggeredByUserResume)
                        .build()
                )
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                .addTag("batch_upload_$taskId")
                .build()

            WorkManager.getInstance(context).enqueueUniqueWork(
                "batch_upload_$taskId",
                if (replaceExisting) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP,
                request
            )
        }

        fun cancel(context: Context, taskId: String) {
            WorkManager.getInstance(context).cancelUniqueWork("batch_upload_$taskId")
        }
    }
}
