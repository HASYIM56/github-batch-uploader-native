package com.hasyim56.batchuploader

import com.hasyim56.batchuploader.biometric.AuthAuditEventRecord
import com.hasyim56.batchuploader.biometric.AuthMetadataRecord
import com.hasyim56.batchuploader.biometric.BiometricAuthGateState
import com.hasyim56.batchuploader.biometric.BiometricCapabilityStatus
import com.hasyim56.batchuploader.biometric.BiometricKeystoreManager
import com.hasyim56.batchuploader.biometric.BiometricSessionManager
import com.hasyim56.batchuploader.biometric.FingerprintConfigRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BiometricSecurityUnitTest {

    @Test
    fun fingerprintConfig_canonicalSigningPayloadChangesWhenBooleanTampered() {
        val original = FingerprintConfigRecord(
            enabled = true,
            requireTwoStep = true,
            lockOnBackground = true,
            reauthGraceSeconds = 30L,
            keystoreKeyAlias = BiometricKeystoreManager.BIOMETRIC_AUTH_KEY_ALIAS,
            policyVersion = 1,
            policyHmacHex = "abc123",
            updatedAtMs = 1796647000000L
        )
        val tampered = original.copy(enabled = false)

        assertNotEquals(
            original.canonicalSigningPayload(),
            tampered.canonicalSigningPayload()
        )

        val roundTrip = FingerprintConfigRecord.fromJsonString(original.toJsonString())
        assertEquals(original.enabled, roundTrip.enabled)
        assertEquals(original.requireTwoStep, roundTrip.requireTwoStep)
        assertEquals(original.lockOnBackground, roundTrip.lockOnBackground)
        assertEquals(original.reauthGraceSeconds, roundTrip.reauthGraceSeconds)
        assertEquals(original.policyHmacHex, roundTrip.policyHmacHex)
    }

    @Test
    fun fingerprintConfig_graceSecondsClampedToSafeBounds() {
        val raw = """{"enabled":true,"reauthGraceSeconds":999999}"""
        val parsed = FingerprintConfigRecord.fromJsonString(raw)
        assertEquals(3600L, parsed.reauthGraceSeconds)

        val negativeRaw = """{"enabled":true,"reauthGraceSeconds":-50}"""
        val negativeParsed = FingerprintConfigRecord.fromJsonString(negativeRaw)
        assertEquals(0L, negativeParsed.reauthGraceSeconds)
    }

    @Test
    fun authMetadata_andAuditEventsSerializeWithoutBiometricTemplates() {
        val meta = AuthMetadataRecord(
            lastAuthEpochMs = 1796647000123L,
            lastAuthStageCompleted = 2,
            failedAttemptCount = 0,
            lockoutUntilMs = 0L,
            deviceCapabilityCode = BiometricCapabilityStatus.AVAILABLE.code,
            totalSuccessfulUnlocks = 4L,
            totalFailedAttempts = 1L,
            tamperEventsDetected = 0L,
            lastEventCode = "AUTH_STAGE_2_OK"
        )
        val decoded = AuthMetadataRecord.fromJsonString(meta.toJsonObject().toString())
        assertEquals(2, decoded.lastAuthStageCompleted)
        assertEquals(4L, decoded.totalSuccessfulUnlocks)
        assertEquals("AUTH_STAGE_2_OK", decoded.lastEventCode)

        val event = AuthAuditEventRecord(
            id = "evt-1",
            timestamp = 1796647000123L,
            eventCode = "AUTH_STAGE_1_OK",
            stage = 1,
            outcome = "success",
            message = "Verifikasi sidik jari tahap 1 berhasil."
        ).toJsonString()
        assertFalse(event.contains("fingerprint_template"))
        assertFalse(event.contains("minutiae"))
    }

    @Test
    fun sessionManager_promptSlotIsSingleFlightAndExternalActivityDepthBalances() {
        BiometricSessionManager.releasePromptSlot()
        assertFalse(BiometricSessionManager.isPromptInFlight())

        assertTrue(BiometricSessionManager.tryAcquirePromptSlot())
        assertTrue(BiometricSessionManager.isPromptInFlight())
        assertFalse(
            "Second concurrent prompt slot must be rejected to avoid prompt loops",
            BiometricSessionManager.tryAcquirePromptSlot()
        )
        BiometricSessionManager.releasePromptSlot()
        assertFalse(BiometricSessionManager.isPromptInFlight())

        BiometricSessionManager.clearExternalSystemActivity()
        BiometricSessionManager.pushExternalSystemActivity()
        BiometricSessionManager.popExternalSystemActivity()
        BiometricSessionManager.popExternalSystemActivity() // safe underflow check
    }

    @Test
    fun biometricGateStates_matchExpectedProtocolCodes() {
        assertEquals("unlocked", BiometricAuthGateState.UNLOCKED.code)
        assertEquals("locked_stage_1", BiometricAuthGateState.LOCKED_STAGE_1.code)
        assertEquals("locked_stage_2", BiometricAuthGateState.LOCKED_STAGE_2.code)
        assertEquals("tamper_locked", BiometricAuthGateState.TAMPER_LOCKED.code)
    }
}
