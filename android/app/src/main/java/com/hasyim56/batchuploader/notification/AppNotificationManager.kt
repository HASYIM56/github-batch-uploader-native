package com.hasyim56.batchuploader.notification

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.hasyim56.batchuploader.MainActivity
import com.hasyim56.batchuploader.R
import com.hasyim56.batchuploader.biometric.GoLocalDatabaseBridge
import java.util.concurrent.ConcurrentHashMap

object AppNotificationManager {

    private val DEFAULT_ALERT_VIBRATION = longArrayOf(0L, 180L, 90L, 180L)
    private val GENTLE_STATUS_VIBRATION = longArrayOf(0L, 120L)

    // Active alert titles tracked for Android 7.0+ InboxStyle group summary
    private val activeAlertSummaries = ConcurrentHashMap<Int, String>()

    @Volatile
    private var pendingTapPayload: NotificationTapPayload? = null

    fun setPendingTapPayload(payload: NotificationTapPayload?) {
        pendingTapPayload = payload
    }

    fun consumePendingTapPayload(): NotificationTapPayload? {
        val current = pendingTapPayload
        pendingTapPayload = null
        return current
    }

    fun extractTapPayload(intent: Intent?): NotificationTapPayload? {
        if (intent == null) return null
        val taskId = intent.getStringExtra(NotificationPolicy.EXTRA_TASK_ID)
        val targetTab = intent.getStringExtra(NotificationPolicy.EXTRA_TARGET_TAB)
        val eventType = intent.getStringExtra(NotificationPolicy.EXTRA_EVENT_TYPE)
        if (taskId.isNullOrBlank() && targetTab.isNullOrBlank() && eventType.isNullOrBlank()) {
            return null
        }
        return NotificationTapPayload(
            taskId = taskId.orEmpty(),
            targetTab = targetTab ?: "workspace",
            eventType = eventType ?: "unknown",
            commitSha = intent.getStringExtra(NotificationPolicy.EXTRA_COMMIT_SHA),
            commitUrl = intent.getStringExtra(NotificationPolicy.EXTRA_COMMIT_URL)
        )
    }

    fun hasPostNotificationPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

        val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val audioAttributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        for (spec in NotificationPolicy.allChannelSpecs()) {
            val existing = mgr.getNotificationChannel(spec.id)
            if (existing == null) {
                val channel = NotificationChannel(spec.id, spec.name, spec.importanceLevel).apply {
                    description = spec.description
                    setShowBadge(spec.showBadge)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    if (spec.enableSound) {
                        setSound(soundUri, audioAttributes)
                    } else {
                        setSound(null, null)
                    }
                    enableVibration(spec.enableVibration)
                    if (spec.enableVibration) {
                        vibrationPattern = if (spec.id == NotificationPolicy.ALERTS_HIGH_CHANNEL_ID) {
                            DEFAULT_ALERT_VIBRATION
                        } else {
                            GENTLE_STATUS_VIBRATION
                        }
                    }
                    enableLights(spec.enableLights)
                    if (spec.enableLights) {
                        lightColor = Color.parseColor("#FFB000")
                    }
                }
                mgr.createNotificationChannel(channel)
            }
        }
    }

    fun getReadinessDiagnostics(context: Context): NotificationReadiness {
        ensureChannels(context)
        val sdkInt = Build.VERSION.SDK_INT
        val postGranted = hasPostNotificationPermission(context)
        val compat = NotificationManagerCompat.from(context)
        val appEnabled = compat.areNotificationsEnabled()

        val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        val alertsImp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && mgr != null) {
            mgr.getNotificationChannel(NotificationPolicy.ALERTS_HIGH_CHANNEL_ID)?.importance
                ?: NotificationPolicy.IMPORTANCE_HIGH
        } else {
            NotificationPolicy.IMPORTANCE_HIGH
        }
        val statusImp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && mgr != null) {
            mgr.getNotificationChannel(NotificationPolicy.STATUS_HIGH_CHANNEL_ID)?.importance
                ?: NotificationPolicy.IMPORTANCE_HIGH
        } else {
            NotificationPolicy.IMPORTANCE_HIGH
        }
        val progressImp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && mgr != null) {
            mgr.getNotificationChannel(NotificationPolicy.PROGRESS_CHANNEL_ID)?.importance
                ?: NotificationPolicy.IMPORTANCE_LOW
        } else {
            NotificationPolicy.IMPORTANCE_LOW
        }

        val dndActive = if (mgr != null) {
            val filter = mgr.currentInterruptionFilter
            filter != NotificationManager.INTERRUPTION_FILTER_ALL &&
                filter != NotificationManager.INTERRUPTION_FILTER_UNKNOWN
        } else {
            false
        }

        val ignoringBattery = try {
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.isIgnoringBatteryOptimizations(context.packageName) ?: false
        } catch (_: Exception) {
            false
        }

        return NotificationPolicy.evaluateReadiness(
            sdkInt = sdkInt,
            postNotificationsGranted = postGranted,
            areNotificationsEnabled = appEnabled,
            alertsChannelImportance = alertsImp,
            statusChannelImportance = statusImp,
            progressChannelImportance = progressImp,
            dndActive = dndActive,
            ignoringBatteryOptimizations = ignoringBattery
        )
    }

    fun buildOpenAppSettingsIntent(context: Context, channelId: String? = null): Intent {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (!channelId.isNullOrBlank()) {
                Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                    putExtra(Settings.EXTRA_CHANNEL_ID, channelId)
                }
            } else {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                }
            }
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = android.net.Uri.fromParts("package", context.packageName, null)
            }
        }
    }

    fun buildProgressNotification(
        context: Context,
        taskId: String,
        progress: Int,
        title: String,
        subtitle: String
    ): Notification {
        ensureChannels(context)
        val biometricProtected = isBiometricLockEnabled(context)

        val openPending = createOpenAppPendingIntent(
            context = context,
            taskId = taskId,
            kind = UploadNotificationKind.PROGRESS,
            salt = 1
        )
        val pausePending = createActionBroadcastPendingIntent(
            context = context,
            action = NotificationPolicy.ACTION_PAUSE_UPLOAD,
            taskId = taskId,
            salt = 2
        )
        val cancelPending = createActionBroadcastPendingIntent(
            context = context,
            action = NotificationPolicy.ACTION_CANCEL_UPLOAD,
            taskId = taskId,
            salt = 3
        )

        val safeTitle = if (biometricProtected) "Sinkronisasi GitHub Aktif" else title
        val safeSubtitle = if (biometricProtected) {
            "Mengunggah batch file (${progress.coerceIn(0, 100)}%)..."
        } else {
            subtitle
        }

        val publicVersion = buildPublicFallbackNotification(
            context = context,
            channelId = NotificationPolicy.PROGRESS_CHANNEL_ID,
            kind = UploadNotificationKind.PROGRESS,
            priority = NotificationCompat.PRIORITY_LOW,
            category = NotificationCompat.CATEGORY_PROGRESS
        )

        val builder = NotificationCompat.Builder(context, NotificationPolicy.PROGRESS_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_upload)
            .setColor(ContextCompat.getColor(context, R.color.ic_notification_color))
            .setContentTitle(safeTitle)
            .setContentText(safeSubtitle)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setVisibility(
                if (biometricProtected) NotificationCompat.VISIBILITY_PRIVATE
                else NotificationCompat.VISIBILITY_PUBLIC
            )
            .setPublicVersion(publicVersion)
            .setProgress(100, progress.coerceIn(0, 100), progress <= 0)
            .setContentIntent(openPending)
            .addAction(0, "Jeda", pausePending)
            .addAction(0, "Batal", cancelPending)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        }

        return builder.build()
    }

    fun notifyUploadCompleted(
        context: Context,
        taskId: String,
        repoLabel: String,
        commitSha: String,
        commitUrl: String,
        isDryRun: Boolean = false
    ) {
        val kind = UploadNotificationKind.COMPLETED
        val fingerprint = "$commitSha|$isDryRun"
        if (!NotificationPolicy.shouldPostAlert(taskId, kind, fingerprint)) return

        val title = if (isDryRun) "Simulasi Dry Run Selesai ✓" else "Upload GitHub Selesai ✓"
        val message = if (isDryRun) {
            "Simulasi upload ke $repoLabel selesai tanpa perubahan remote."
        } else {
            val shortSha = commitSha.take(7).ifBlank { "terverifikasi" }
            "Repository $repoLabel berhasil diperbarui (Commit $shortSha)."
        }

        postHeadsUpAlert(
            context = context,
            taskId = taskId,
            kind = kind,
            title = title,
            message = message,
            summarySubtext = repoLabel,
            category = NotificationCompat.CATEGORY_STATUS,
            commitSha = commitSha,
            commitUrl = commitUrl,
            includeRetryAction = false
        )
    }

    fun notifyUploadRetryWaiting(
        context: Context,
        taskId: String,
        repoLabel: String,
        reason: String
    ) {
        val kind = UploadNotificationKind.RETRY_WAIT
        val fingerprint = reason.take(80)
        if (!NotificationPolicy.shouldPostAlert(taskId, kind, fingerprint)) return

        postHeadsUpAlert(
            context = context,
            taskId = taskId,
            kind = kind,
            title = "Sinkronisasi Menunggu Jaringan",
            message = reason,
            summarySubtext = repoLabel,
            category = NotificationCompat.CATEGORY_STATUS,
            commitSha = null,
            commitUrl = null,
            includeRetryAction = true
        )
    }

    fun notifyUploadFailed(
        context: Context,
        taskId: String,
        repoLabel: String,
        errorMessage: String
    ) {
        val kind = UploadNotificationKind.FAILED
        val fingerprint = errorMessage.take(80)
        if (!NotificationPolicy.shouldPostAlert(taskId, kind, fingerprint)) return

        postHeadsUpAlert(
            context = context,
            taskId = taskId,
            kind = kind,
            title = "Upload GitHub Gagal",
            message = errorMessage,
            summarySubtext = repoLabel,
            category = NotificationCompat.CATEGORY_ERROR,
            commitSha = null,
            commitUrl = null,
            includeRetryAction = true
        )
    }

    fun sendTestHeadsUpNotification(context: Context): Boolean {
        ensureChannels(context)
        if (!hasPostNotificationPermission(context)) return false
        val testTaskId = "heads-up-test-${System.currentTimeMillis()}"
        postHeadsUpAlert(
            context = context,
            taskId = testTaskId,
            kind = UploadNotificationKind.TEST_HEADS_UP,
            title = "Tes Heads-Up Notification ✓",
            message = "Banner notifikasi aktif di bagian atas layar untuk status upload selesai, gagal, dan jaringan.",
            summarySubtext = "GitHub Batch Uploader",
            category = NotificationCompat.CATEGORY_STATUS,
            commitSha = null,
            commitUrl = null,
            includeRetryAction = false
        )
        return true
    }

    fun cancelAlertForTask(context: Context, taskId: String) {
        NotificationPolicy.clearAlertFingerprint(taskId)
        val notifId = NotificationPolicy.alertNotificationId(taskId)
        activeAlertSummaries.remove(notifId)
        NotificationManagerCompat.from(context).cancel(notifId)
        syncGroupSummary(context)
    }

    fun cancelTaskNotifications(context: Context, taskId: String) {
        cancelAlertForTask(context, taskId)
    }

    fun onAlertDismissed(context: Context, notificationId: Int) {
        activeAlertSummaries.remove(notificationId)
        syncGroupSummary(context)
    }

    private fun postHeadsUpAlert(
        context: Context,
        taskId: String,
        kind: UploadNotificationKind,
        title: String,
        message: String,
        summarySubtext: String,
        category: String,
        commitSha: String?,
        commitUrl: String?,
        includeRetryAction: Boolean
    ) {
        ensureChannels(context)
        if (!hasPostNotificationPermission(context)) return

        val channelId = NotificationPolicy.channelIdFor(kind)
        val notificationId = NotificationPolicy.alertNotificationId(taskId)
        val biometricProtected = isBiometricLockEnabled(context)

        val tapPending = createOpenAppPendingIntent(
            context = context,
            taskId = taskId,
            kind = kind,
            salt = 4,
            commitSha = commitSha,
            commitUrl = commitUrl
        )
        val dismissPending = createDismissBroadcastPendingIntent(
            context = context,
            notificationId = notificationId,
            taskId = taskId
        )

        val publicFallback = buildPublicFallbackNotification(
            context = context,
            channelId = channelId,
            kind = kind,
            priority = NotificationCompat.PRIORITY_HIGH,
            category = category
        )

        val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val vibration = if (kind == UploadNotificationKind.RETRY_WAIT) {
            GENTLE_STATUS_VIBRATION
        } else {
            DEFAULT_ALERT_VIBRATION
        }

        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_upload)
            .setColor(ContextCompat.getColor(context, R.color.ic_notification_color))
            .setContentTitle(title)
            .setContentText(message)
            .setStyle(
                NotificationCompat.BigTextStyle()
                    .bigText(message)
                    .setBigContentTitle(title)
                    .setSummaryText(summarySubtext)
            )
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(category)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setSound(soundUri)
            .setVibrate(vibration)
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)
            .setWhen(System.currentTimeMillis())
            .setShowWhen(true)
            .setBadgeIconType(NotificationCompat.BADGE_ICON_SMALL)
            .setNumber(1)
            .setVisibility(
                if (biometricProtected) NotificationCompat.VISIBILITY_PRIVATE
                else NotificationCompat.VISIBILITY_PUBLIC
            )
            .setPublicVersion(publicFallback)
            .setGroup(NotificationPolicy.GROUP_KEY_UPLOADS)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .setContentIntent(tapPending)
            .setDeleteIntent(dismissPending)

        if (kind == UploadNotificationKind.COMPLETED) {
            builder.addAction(0, "Buka Riwayat", tapPending)
        } else if (includeRetryAction && !biometricProtected) {
            val retryPending = createActionBroadcastPendingIntent(
                context = context,
                action = NotificationPolicy.ACTION_RETRY_UPLOAD,
                taskId = taskId,
                salt = 5
            )
            builder.addAction(0, "Coba Lagi", retryPending)
            builder.addAction(0, "Lihat Antrean", tapPending)
        } else if (includeRetryAction) {
            builder.addAction(0, "Buka & Lanjutkan", tapPending)
        }

        postSafe(context, notificationId, builder.build())
        activeAlertSummaries[notificationId] = "$title — $summarySubtext"
        syncGroupSummary(context)
    }

    private fun syncGroupSummary(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return
        if (!hasPostNotificationPermission(context)) return

        val mgr = NotificationManagerCompat.from(context)
        if (activeAlertSummaries.size < 2) {
            mgr.cancel(NotificationPolicy.ALERTS_SUMMARY_ID)
            return
        }

        val inbox = NotificationCompat.InboxStyle()
            .setBigContentTitle("${activeAlertSummaries.size} Pembaruan Upload GitHub")
            .setSummaryText("GitHub Batch Uploader")
        for (line in activeAlertSummaries.values.take(5)) {
            inbox.addLine(line)
        }

        val openPending = createOpenAppPendingIntent(
            context = context,
            taskId = "summary",
            kind = UploadNotificationKind.COMPLETED,
            salt = 6
        )

        val summary = NotificationCompat.Builder(context, NotificationPolicy.ALERTS_HIGH_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_upload)
            .setColor(ContextCompat.getColor(context, R.color.ic_notification_color))
            .setContentTitle("GitHub Batch Uploader")
            .setContentText("${activeAlertSummaries.size} pembaruan sinkronisasi")
            .setStyle(inbox)
            .setGroup(NotificationPolicy.GROUP_KEY_UPLOADS)
            .setGroupSummary(true)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openPending)
            .build()

        postSafe(context, NotificationPolicy.ALERTS_SUMMARY_ID, summary)
    }

    private fun buildPublicFallbackNotification(
        context: Context,
        channelId: String,
        kind: UploadNotificationKind,
        priority: Int,
        category: String
    ): Notification {
        val (pubTitle, pubText) = NotificationPolicy.buildLockscreenPublicCopy(kind)
        return NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_upload)
            .setColor(ContextCompat.getColor(context, R.color.ic_notification_color))
            .setContentTitle(pubTitle)
            .setContentText(pubText)
            .setPriority(priority)
            .setCategory(category)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .build()
    }

    private fun createOpenAppPendingIntent(
        context: Context,
        taskId: String,
        kind: UploadNotificationKind,
        salt: Int,
        commitSha: String? = null,
        commitUrl: String? = null
    ): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(NotificationPolicy.EXTRA_TASK_ID, taskId)
            putExtra(NotificationPolicy.EXTRA_TARGET_TAB, NotificationPolicy.targetTabFor(kind))
            putExtra(NotificationPolicy.EXTRA_EVENT_TYPE, kind.code)
            if (!commitSha.isNullOrBlank()) {
                putExtra(NotificationPolicy.EXTRA_COMMIT_SHA, commitSha)
            }
            if (!commitUrl.isNullOrBlank()) {
                putExtra(NotificationPolicy.EXTRA_COMMIT_URL, commitUrl)
            }
        }
        return PendingIntent.getActivity(
            context,
            NotificationPolicy.pendingIntentRequestCode(taskId, salt),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun createActionBroadcastPendingIntent(
        context: Context,
        action: String,
        taskId: String,
        salt: Int
    ): PendingIntent {
        val intent = Intent(context, UploadNotificationActionReceiver::class.java).apply {
            this.action = action
            putExtra(NotificationPolicy.EXTRA_TASK_ID, taskId)
        }
        return PendingIntent.getBroadcast(
            context,
            NotificationPolicy.pendingIntentRequestCode(taskId, salt),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun createDismissBroadcastPendingIntent(
        context: Context,
        notificationId: Int,
        taskId: String
    ): PendingIntent {
        val intent = Intent(context, UploadNotificationActionReceiver::class.java).apply {
            action = NotificationPolicy.ACTION_DISMISS_ALERT
            putExtra(NotificationPolicy.EXTRA_TASK_ID, taskId)
            putExtra(UploadNotificationActionReceiver.EXTRA_NOTIFICATION_ID, notificationId)
        }
        return PendingIntent.getBroadcast(
            context,
            NotificationPolicy.pendingIntentRequestCode(taskId, 7),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun isBiometricLockEnabled(context: Context): Boolean {
        return try {
            GoLocalDatabaseBridge.loadVerifiedConfig(context).config.enabled
        } catch (_: Exception) {
            false
        }
    }

    @SuppressLint("MissingPermission")
    private fun postSafe(context: Context, notificationId: Int, notification: Notification) {
        if (!hasPostNotificationPermission(context)) return
        try {
            NotificationManagerCompat.from(context).notify(notificationId, notification)
        } catch (_: SecurityException) {
            // Ignored gracefully if permission was revoked concurrently
        }
    }
}
