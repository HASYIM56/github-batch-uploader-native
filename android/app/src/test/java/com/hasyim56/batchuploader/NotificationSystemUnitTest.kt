package com.hasyim56.batchuploader

import com.hasyim56.batchuploader.notification.NotificationPolicy
import com.hasyim56.batchuploader.notification.UploadNotificationKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

class NotificationSystemUnitTest {

    @Before
    fun resetDedupCache() {
        NotificationPolicy.resetDedupCacheForTesting()
    }

    private fun resolveMainSrcDir(): File {
        val candidates = listOf(
            File("src/main"),
            File("app/src/main"),
            File("android/app/src/main")
        )
        return candidates.firstOrNull { it.isDirectory }
            ?: error("Unable to locate Android src/main directory from ${File(".").absolutePath}")
    }

    private fun resolveAppModuleDir(): File {
        return resolveMainSrcDir().absoluteFile.parentFile?.parentFile
            ?: error("Unable to locate Android :app module directory from ${File(".").absolutePath}")
    }

    @Test
    fun channelsDefineDistinctHighImportanceHeadsUpAndLowImportanceProgress() {
        val specs = NotificationPolicy.allChannelSpecs()
        assertEquals(3, specs.size)

        val progress = specs.first { it.id == NotificationPolicy.PROGRESS_CHANNEL_ID }
        assertEquals(NotificationPolicy.IMPORTANCE_LOW, progress.importanceLevel)
        assertFalse(progress.enableSound)
        assertFalse(progress.enableVibration)
        assertFalse(progress.showBadge)

        val alerts = specs.first { it.id == NotificationPolicy.ALERTS_HIGH_CHANNEL_ID }
        assertEquals(NotificationPolicy.IMPORTANCE_HIGH, alerts.importanceLevel)
        assertTrue(alerts.enableSound)
        assertTrue(alerts.enableVibration)
        assertTrue(alerts.enableLights)
        assertTrue(alerts.showBadge)

        val status = specs.first { it.id == NotificationPolicy.STATUS_HIGH_CHANNEL_ID }
        assertEquals(NotificationPolicy.IMPORTANCE_HIGH, status.importanceLevel)
        assertTrue(status.enableSound)
        assertTrue(status.enableVibration)
        assertTrue(status.showBadge)

        assertEquals(
            NotificationPolicy.ALERTS_HIGH_CHANNEL_ID,
            NotificationPolicy.channelIdFor(UploadNotificationKind.COMPLETED)
        )
        assertEquals(
            NotificationPolicy.ALERTS_HIGH_CHANNEL_ID,
            NotificationPolicy.channelIdFor(UploadNotificationKind.FAILED)
        )
        assertEquals(
            NotificationPolicy.STATUS_HIGH_CHANNEL_ID,
            NotificationPolicy.channelIdFor(UploadNotificationKind.RETRY_WAIT)
        )
        assertFalse(NotificationPolicy.isHeadsUpKind(UploadNotificationKind.PROGRESS))
        assertTrue(NotificationPolicy.isHeadsUpKind(UploadNotificationKind.COMPLETED))
        assertTrue(NotificationPolicy.isHeadsUpKind(UploadNotificationKind.FAILED))
    }

    @Test
    fun alertIdsAndPendingIntentRequestCodesNeverCollideWithForegroundOrSummary() {
        val sampleIds = listOf("task-1", "task-2", "upload-alpha-999", "heads-up-test-1790000")
        for (taskId in sampleIds) {
            val alertId = NotificationPolicy.alertNotificationId(taskId)
            assertTrue(alertId in 40_000..59_999)
            assertNotEquals(NotificationPolicy.PROGRESS_FOREGROUND_ID, alertId)
            assertNotEquals(NotificationPolicy.ALERTS_SUMMARY_ID, alertId)

            val codes = (1..7).map { salt ->
                NotificationPolicy.pendingIntentRequestCode(taskId, salt)
            }
            assertEquals("Each action/tap PendingIntent must have a distinct request code", 7, codes.toSet().size)
        }
    }

    @Test
    fun deduplicationSuppressesIdenticalRapidAlertsButAllowsStatusTransitions() {
        val taskId = "task-dedup-01"
        assertTrue(
            NotificationPolicy.shouldPostAlert(
                taskId = taskId,
                kind = UploadNotificationKind.COMPLETED,
                fingerprint = "sha123|false",
                nowMs = 1_000L
            )
        )
        assertFalse(
            NotificationPolicy.shouldPostAlert(
                taskId = taskId,
                kind = UploadNotificationKind.COMPLETED,
                fingerprint = "sha123|false",
                nowMs = 2_000L
            )
        )
        assertTrue(
            NotificationPolicy.shouldPostAlert(
                taskId = taskId,
                kind = UploadNotificationKind.COMPLETED,
                fingerprint = "sha123|false",
                nowMs = 5_000L
            )
        )
        assertTrue(
            NotificationPolicy.shouldPostAlert(
                taskId = taskId,
                kind = UploadNotificationKind.FAILED,
                fingerprint = "Network error",
                nowMs = 5_100L
            )
        )

        NotificationPolicy.clearAlertFingerprint(taskId)
        assertTrue(
            NotificationPolicy.shouldPostAlert(
                taskId = taskId,
                kind = UploadNotificationKind.FAILED,
                fingerprint = "Network error",
                nowMs = 5_200L
            )
        )
    }

    @Test
    fun targetTabsAndLockscreenRedactionCopyAreSafeAndAccurate() {
        assertEquals("history", NotificationPolicy.targetTabFor(UploadNotificationKind.COMPLETED))
        assertEquals("workspace", NotificationPolicy.targetTabFor(UploadNotificationKind.FAILED))
        assertEquals("workspace", NotificationPolicy.targetTabFor(UploadNotificationKind.RETRY_WAIT))

        for (kind in UploadNotificationKind.values()) {
            val (pubTitle, pubBody) = NotificationPolicy.buildLockscreenPublicCopy(kind)
            assertTrue(pubTitle.isNotBlank())
            assertTrue(pubBody.isNotBlank())
            assertFalse("Lockscreen public copy must not mention token strings", pubBody.contains("ghp_"))
        }
    }

    @Test
    fun readinessEvaluatesAndroidVersionsPermissionsChannelDowngradesAndDnd() {
        val legacyOk = NotificationPolicy.evaluateReadiness(
            sdkInt = 25,
            postNotificationsGranted = false,
            areNotificationsEnabled = true,
            alertsChannelImportance = NotificationPolicy.IMPORTANCE_LOW,
            statusChannelImportance = NotificationPolicy.IMPORTANCE_LOW,
            progressChannelImportance = NotificationPolicy.IMPORTANCE_LOW,
            dndActive = false,
            ignoringBatteryOptimizations = false
        )
        assertTrue(legacyOk.postNotificationsGranted)
        assertTrue(legacyOk.headsUpReady)

        val android13MissingPerm = NotificationPolicy.evaluateReadiness(
            sdkInt = 33,
            postNotificationsGranted = false,
            areNotificationsEnabled = true,
            alertsChannelImportance = NotificationPolicy.IMPORTANCE_HIGH,
            statusChannelImportance = NotificationPolicy.IMPORTANCE_HIGH,
            progressChannelImportance = NotificationPolicy.IMPORTANCE_LOW,
            dndActive = false,
            ignoringBatteryOptimizations = true
        )
        assertFalse(android13MissingPerm.postNotificationsGranted)
        assertFalse(android13MissingPerm.headsUpReady)
        assertTrue(android13MissingPerm.statusSummary.contains("POST_NOTIFICATIONS"))

        val channelDowngraded = NotificationPolicy.evaluateReadiness(
            sdkInt = 34,
            postNotificationsGranted = true,
            areNotificationsEnabled = true,
            alertsChannelImportance = NotificationPolicy.IMPORTANCE_DEFAULT,
            statusChannelImportance = NotificationPolicy.IMPORTANCE_HIGH,
            progressChannelImportance = NotificationPolicy.IMPORTANCE_LOW,
            dndActive = false,
            ignoringBatteryOptimizations = true
        )
        assertFalse(channelDowngraded.headsUpReady)
        assertTrue(channelDowngraded.statusSummary.contains("HIGH"))

        val readyWithDnd = NotificationPolicy.evaluateReadiness(
            sdkInt = 35,
            postNotificationsGranted = true,
            areNotificationsEnabled = true,
            alertsChannelImportance = NotificationPolicy.IMPORTANCE_HIGH,
            statusChannelImportance = NotificationPolicy.IMPORTANCE_HIGH,
            progressChannelImportance = NotificationPolicy.IMPORTANCE_LOW,
            dndActive = true,
            ignoringBatteryOptimizations = true
        )
        assertTrue(readyWithDnd.headsUpReady)
        assertTrue(readyWithDnd.dndActive)
        assertTrue(readyWithDnd.statusSummary.contains("Do Not Disturb"))
    }

    @Test
    fun manifestProguardAndNativeComponentsRegisterHeadsUpArchitecture() {
        val mainDir = resolveMainSrcDir()
        val manifest = File(mainDir, "AndroidManifest.xml").readText(Charsets.UTF_8)
        assertTrue(manifest.contains("android.permission.POST_NOTIFICATIONS"))
        assertTrue(manifest.contains(".notification.UploadNotificationActionReceiver"))
        assertTrue(manifest.contains("android:launchMode=\"singleTask\""))

        val appModuleDir = resolveAppModuleDir()
        val proguardFile = File(appModuleDir, "proguard-rules.pro")
        assertTrue("proguard-rules.pro must exist at ${proguardFile.absolutePath}", proguardFile.isFile)
        val proguard = proguardFile.readText(Charsets.UTF_8)
        assertTrue(proguard.contains("com.hasyim56.batchuploader.notification.**"))

        val managerSrc = File(mainDir, "java/com/hasyim56/batchuploader/notification/AppNotificationManager.kt").readText(Charsets.UTF_8)
        assertTrue(managerSrc.contains("PRIORITY_HIGH"))
        assertTrue(managerSrc.contains("NotificationCompat.DEFAULT_ALL"))
        assertTrue(managerSrc.contains("NotificationCompat.BigTextStyle"))
        assertTrue(managerSrc.contains("NotificationCompat.InboxStyle"))
        assertTrue(managerSrc.contains("FOREGROUND_SERVICE_IMMEDIATE"))
        assertTrue(managerSrc.contains("VISIBILITY_PRIVATE"))

        val mainActivitySrc = File(mainDir, "java/com/hasyim56/batchuploader/MainActivity.kt").readText(Charsets.UTF_8)
        assertTrue(mainActivitySrc.contains("override fun onNewIntent"))
        assertTrue(mainActivitySrc.contains("handleNotificationIntent"))
    }
}
