package com.hasyim56.batchuploader.notification

import java.util.concurrent.ConcurrentHashMap

enum class UploadNotificationKind(val code: String) {
    PROGRESS("progress"),
    COMPLETED("completed"),
    FAILED("failed"),
    RETRY_WAIT("retry"),
    TEST_HEADS_UP("test")
}

data class NotificationChannelSpec(
    val id: String,
    val name: String,
    val description: String,
    val importanceLevel: Int,
    val enableSound: Boolean,
    val enableVibration: Boolean,
    val enableLights: Boolean,
    val showBadge: Boolean
)

data class NotificationTapPayload(
    val taskId: String,
    val targetTab: String,
    val eventType: String,
    val commitSha: String? = null,
    val commitUrl: String? = null
)

data class NotificationReadiness(
    val sdkInt: Int,
    val postNotificationsGranted: Boolean,
    val areNotificationsEnabled: Boolean,
    val alertsChannelImportance: Int,
    val statusChannelImportance: Int,
    val progressChannelImportance: Int,
    val dndActive: Boolean,
    val ignoringBatteryOptimizations: Boolean,
    val headsUpReady: Boolean,
    val statusSummary: String
)

/**
 * Pure-Kotlin notification policy, deterministic ID allocation, deduplication,
 * privacy redaction, and Android version behavior rules.
 *
 * Kept free of Android framework runtime dependencies so all rules can be
 * thoroughly verified in JVM unit tests without Robolectric.
 */
object NotificationPolicy {

    const val PROGRESS_CHANNEL_ID = "gh_batch_upload_channel"
    const val ALERTS_HIGH_CHANNEL_ID = "gh_batch_upload_alerts_high_v1"
    const val STATUS_HIGH_CHANNEL_ID = "gh_batch_upload_status_v1"

    const val GROUP_KEY_UPLOADS = "com.hasyim56.batchuploader.UPLOAD_ALERTS"
    const val PROGRESS_FOREGROUND_ID = 5601
    const val ALERTS_SUMMARY_ID = 5699

    const val EXTRA_TASK_ID = "extra_notification_task_id"
    const val EXTRA_TARGET_TAB = "extra_notification_target_tab"
    const val EXTRA_EVENT_TYPE = "extra_notification_event_type"
    const val EXTRA_COMMIT_SHA = "extra_notification_commit_sha"
    const val EXTRA_COMMIT_URL = "extra_notification_commit_url"

    const val ACTION_PAUSE_UPLOAD = "com.hasyim56.batchuploader.notification.ACTION_PAUSE"
    const val ACTION_CANCEL_UPLOAD = "com.hasyim56.batchuploader.notification.ACTION_CANCEL"
    const val ACTION_RETRY_UPLOAD = "com.hasyim56.batchuploader.notification.ACTION_RETRY"
    const val ACTION_DISMISS_ALERT = "com.hasyim56.batchuploader.notification.ACTION_DISMISS"

    // Numeric importance constants matching android.app.NotificationManager
    const val IMPORTANCE_NONE = 0
    const val IMPORTANCE_MIN = 1
    const val IMPORTANCE_LOW = 2
    const val IMPORTANCE_DEFAULT = 3
    const val IMPORTANCE_HIGH = 4

    private const val ALERT_DEDUP_WINDOW_MS = 3500L

    private data class AlertFingerprint(
        val key: String,
        val timestampMs: Long
    )

    private val recentAlerts = ConcurrentHashMap<String, AlertFingerprint>()

    fun allChannelSpecs(): List<NotificationChannelSpec> = listOf(
        NotificationChannelSpec(
            id = PROGRESS_CHANNEL_ID,
            name = "Progress Sinkronisasi Upload",
            description = "Menampilkan progress upload file ke GitHub di latar belakang tanpa mengganggu aktivitas Anda.",
            importanceLevel = IMPORTANCE_LOW,
            enableSound = false,
            enableVibration = false,
            enableLights = false,
            showBadge = false
        ),
        NotificationChannelSpec(
            id = ALERTS_HIGH_CHANNEL_ID,
            name = "Hasil & Peringatan Upload (Heads-Up)",
            description = "Menampilkan banner notifikasi langsung di atas layar saat upload selesai, gagal, atau membutuhkan tindakan.",
            importanceLevel = IMPORTANCE_HIGH,
            enableSound = true,
            enableVibration = true,
            enableLights = true,
            showBadge = true
        ),
        NotificationChannelSpec(
            id = STATUS_HIGH_CHANNEL_ID,
            name = "Status Jaringan & Antrean (Heads-Up)",
            description = "Memberitahu secara langsung saat upload tertunda karena koneksi, mode Wi-Fi Only, atau hemat baterai.",
            importanceLevel = IMPORTANCE_HIGH,
            enableSound = true,
            enableVibration = true,
            enableLights = false,
            showBadge = true
        )
    )

    fun channelIdFor(kind: UploadNotificationKind): String = when (kind) {
        UploadNotificationKind.PROGRESS -> PROGRESS_CHANNEL_ID
        UploadNotificationKind.RETRY_WAIT -> STATUS_HIGH_CHANNEL_ID
        UploadNotificationKind.COMPLETED,
        UploadNotificationKind.FAILED,
        UploadNotificationKind.TEST_HEADS_UP -> ALERTS_HIGH_CHANNEL_ID
    }

    fun isHeadsUpKind(kind: UploadNotificationKind): Boolean =
        kind != UploadNotificationKind.PROGRESS

    fun alertNotificationId(taskId: String): Int {
        val safeHash = taskId.hashCode() and 0x7FFFFFFF
        return 40_000 + (safeHash % 20_000)
    }

    fun pendingIntentRequestCode(taskId: String, salt: Int): Int {
        val base = (taskId.hashCode() and 0x00FFFFFF) % 40_000
        return 10_000 + (base * 10) + (salt and 0x07)
    }

    fun targetTabFor(kind: UploadNotificationKind): String = when (kind) {
        UploadNotificationKind.COMPLETED -> "history"
        UploadNotificationKind.PROGRESS,
        UploadNotificationKind.FAILED,
        UploadNotificationKind.RETRY_WAIT,
        UploadNotificationKind.TEST_HEADS_UP -> "workspace"
    }

    /**
     * Suppresses rapid identical alert re-posts (e.g. duplicate Service/Worker edge callbacks)
     * while always allowing transitions between different statuses or kinds.
     */
    fun shouldPostAlert(
        taskId: String,
        kind: UploadNotificationKind,
        fingerprint: String,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val composite = "${kind.code}::$fingerprint"
        val prev = recentAlerts[taskId]
        if (prev != null && prev.key == composite && (nowMs - prev.timestampMs) < ALERT_DEDUP_WINDOW_MS) {
            return false
        }
        recentAlerts[taskId] = AlertFingerprint(composite, nowMs)
        return true
    }

    fun clearAlertFingerprint(taskId: String) {
        recentAlerts.remove(taskId)
    }

    fun resetDedupCacheForTesting() {
        recentAlerts.clear()
    }

    /**
     * Produces privacy-safe lockscreen public fallback copy when biometric lock is active,
     * preventing repository names or commit messages from leaking on locked screens.
     */
    fun buildLockscreenPublicCopy(kind: UploadNotificationKind): Pair<String, String> = when (kind) {
        UploadNotificationKind.PROGRESS ->
            "GitHub Batch Uploader" to "Sinkronisasi file sedang berlangsung di latar belakang."
        UploadNotificationKind.COMPLETED ->
            "Upload GitHub Selesai" to "Buka aplikasi untuk melihat detail commit."
        UploadNotificationKind.FAILED ->
            "Upload GitHub Membutuhkan Perhatian" to "Buka aplikasi untuk melihat detail error."
        UploadNotificationKind.RETRY_WAIT ->
            "Sinkronisasi GitHub Tertunda" to "Menunggu kondisi jaringan atau daya yang sesuai."
        UploadNotificationKind.TEST_HEADS_UP ->
            "Notifikasi Heads-Up Aktif" to "Banner notifikasi siap ditampilkan pada perangkat ini."
    }

    fun evaluateReadiness(
        sdkInt: Int,
        postNotificationsGranted: Boolean,
        areNotificationsEnabled: Boolean,
        alertsChannelImportance: Int,
        statusChannelImportance: Int,
        progressChannelImportance: Int,
        dndActive: Boolean,
        ignoringBatteryOptimizations: Boolean
    ): NotificationReadiness {
        val effectiveAlertsImportance = if (sdkInt >= 26) alertsChannelImportance else IMPORTANCE_HIGH
        val effectiveStatusImportance = if (sdkInt >= 26) statusChannelImportance else IMPORTANCE_HIGH
        val effectiveProgressImportance = if (sdkInt >= 26) progressChannelImportance else IMPORTANCE_LOW

        val permissionOk = if (sdkInt >= 33) postNotificationsGranted else true
        val headsUpReady = permissionOk &&
            areNotificationsEnabled &&
            effectiveAlertsImportance >= IMPORTANCE_HIGH

        val summary = when {
            !permissionOk ->
                "Izin POST_NOTIFICATIONS belum diberikan (Android 13+). Notifikasi dan Heads-Up diblokir sistem."
            !areNotificationsEnabled ->
                "Notifikasi aplikasi dinonaktifkan di Pengaturan Sistem Android."
            sdkInt >= 26 && effectiveAlertsImportance == IMPORTANCE_NONE ->
                "Channel 'Hasil & Peringatan Upload' dibisukan/dinonaktifkan pengguna."
            sdkInt >= 26 && effectiveAlertsImportance < IMPORTANCE_HIGH ->
                "Importance channel berada di bawah HIGH ($effectiveAlertsImportance). Banner Heads-Up tidak akan muncul di atas layar."
            dndActive ->
                "Heads-Up siap, namun mode Jangan Ganggu (Do Not Disturb) sedang aktif sehingga banner dapat ditahan sistem."
            else ->
                "Notifikasi & Heads-Up Banner aktif penuh (IMPORTANCE_HIGH)."
        }

        return NotificationReadiness(
            sdkInt = sdkInt,
            postNotificationsGranted = permissionOk,
            areNotificationsEnabled = areNotificationsEnabled,
            alertsChannelImportance = effectiveAlertsImportance,
            statusChannelImportance = effectiveStatusImportance,
            progressChannelImportance = effectiveProgressImportance,
            dndActive = dndActive,
            ignoringBatteryOptimizations = ignoringBatteryOptimizations,
            headsUpReady = headsUpReady,
            statusSummary = summary
        )
    }
}
