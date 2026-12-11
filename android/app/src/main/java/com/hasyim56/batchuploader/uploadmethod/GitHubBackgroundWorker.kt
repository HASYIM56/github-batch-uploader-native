package com.hasyim56.batchuploader.uploadmethod

import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import java.util.concurrent.TimeUnit

class GitHubBackgroundWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val taskId = inputData.getString(KEY_TASK_ID) ?: return Result.failure()
        try {
            val initial = GitHubBatchNotificationHelper.buildProgressNotification(
                context = applicationContext,
                taskId = taskId,
                progress = 0,
                title = "GitHub Batch Upload (Octokit.NET)",
                subtitle = "Menjalankan background worker..."
            )
            val fgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ForegroundInfo(
                    GitHubBatchNotificationHelper.FOREGROUND_NOTIFICATION_ID,
                    initial,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                ForegroundInfo(GitHubBatchNotificationHelper.FOREGROUND_NOTIFICATION_ID, initial)
            }
            setForeground(fgInfo)
        } catch (_: Exception) {
            // WorkManager expedited/foreground fallback handled safely
        }

        val runner = GitHubTaskRunner(applicationContext)
        return when (runner.runTask(taskId) { pct, title, subtitle ->
            GitHubBatchNotificationHelper.updateProgressNotification(
                context = applicationContext,
                taskId = taskId,
                progress = pct,
                title = title,
                subtitle = subtitle
            )
        }) {
            RunnerOutcome.SUCCESS, RunnerOutcome.PAUSED, RunnerOutcome.CANCELLED -> {
                GitHubBatchNotificationHelper.cancelProgressNotification(applicationContext)
                Result.success()
            }
            RunnerOutcome.RETRY_LATER -> Result.retry()
            RunnerOutcome.FAILURE -> {
                GitHubBatchNotificationHelper.cancelProgressNotification(applicationContext)
                Result.failure()
            }
        }
    }

    companion object {
        private const val KEY_TASK_ID = "octokit_task_id"

        fun uniqueWorkName(taskId: String): String = "octokit-batch-upload-$taskId"

        fun schedule(
            context: Context,
            taskId: String,
            policy: OctokitBatchPolicy,
            expedited: Boolean = true
        ) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(if (policy.wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                .setRequiresBatteryNotLow(policy.batterySaver)
                .build()

            val reqBuilder = OneTimeWorkRequestBuilder<GitHubBackgroundWorker>()
                .setInputData(workDataOf(KEY_TASK_ID to taskId))
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)

            if (expedited) {
                reqBuilder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            }

            WorkManager.getInstance(context.applicationContext)
                .enqueueUniqueWork(uniqueWorkName(taskId), ExistingWorkPolicy.REPLACE, reqBuilder.build())
        }

        fun cancel(context: Context, taskId: String) {
            WorkManager.getInstance(context.applicationContext)
                .cancelUniqueWork(uniqueWorkName(taskId))
        }
    }
}
