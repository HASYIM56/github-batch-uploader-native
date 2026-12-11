package com.hasyim56.batchuploader.uploadmethod

import android.annotation.SuppressLint
import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.hasyim56.batchuploader.MainActivity
import com.hasyim56.batchuploader.R
import com.hasyim56.batchuploader.notification.AppNotificationManager
import com.hasyim56.batchuploader.notification.NotificationPolicy

object GitHubBatchNotificationHelper {

    const val FOREGROUND_NOTIFICATION_ID = 5701
    const val ACTION_OCTOKIT_PAUSE = "com.hasyim56.batchuploader.uploadmethod.ACTION_PAUSE"
    const val ACTION_OCTOKIT_CANCEL = "com.hasyim56.batchuploader.uploadmethod.ACTION_CANCEL"
    const val EXTRA_TASK_ID = "extra_octokit_task_id"

    fun buildProgressNotification(
        context: Context,
        taskId: String,
        progress: Int,
        title: String,
        subtitle: String
    ): Notification {
        AppNotificationManager.ensureChannels(context)
        val openPending = PendingIntent.getActivity(
            context,
            (taskId.hashCode() and 0x0FFF) + 21_000,
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(NotificationPolicy.EXTRA_TASK_ID, taskId)
                putExtra(NotificationPolicy.EXTRA_TARGET_TAB, "workspace")
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val pausePending = PendingIntent.getBroadcast(
            context,
            (taskId.hashCode() and 0x0FFF) + 22_000,
            Intent(context, GitHubBatchActionReceiver::class.java).apply {
                action = ACTION_OCTOKIT_PAUSE
                putExtra(EXTRA_TASK_ID, taskId)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val cancelPending = PendingIntent.getBroadcast(
            context,
            (taskId.hashCode() and 0x0FFF) + 23_000,
            Intent(context, GitHubBatchActionReceiver::class.java).apply {
                action = ACTION_OCTOKIT_CANCEL
                putExtra(EXTRA_TASK_ID, taskId)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, NotificationPolicy.PROGRESS_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_upload)
            .setColor(ContextCompat.getColor(context, R.color.ic_notification_color))
            .setContentTitle(title)
            .setContentText(subtitle)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setProgress(100, progress.coerceIn(0, 100), progress <= 0)
            .setContentIntent(openPending)
            .addAction(0, "Jeda", pausePending)
            .addAction(0, "Batal", cancelPending)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        }
        return builder.build()
    }

    @SuppressLint("MissingPermission")
    fun updateProgressNotification(
        context: Context,
        taskId: String,
        progress: Int,
        title: String,
        subtitle: String
    ) {
        if (!AppNotificationManager.hasPostNotificationPermission(context)) return
        try {
            NotificationManagerCompat.from(context).notify(
                FOREGROUND_NOTIFICATION_ID,
                buildProgressNotification(context, taskId, progress, title, subtitle)
            )
        } catch (_: SecurityException) {
            // Ignore permission revocation during background execution
        }
    }

    fun cancelProgressNotification(context: Context) {
        try {
            NotificationManagerCompat.from(context).cancel(FOREGROUND_NOTIFICATION_ID)
        } catch (_: Exception) {
            // Ignore
        }
    }
}
