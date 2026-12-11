package com.hasyim56.batchuploader.biometric

import org.json.JSONObject

enum class BiometricCapabilityStatus(val code: String) {
    AVAILABLE("available"),
    NO_HARDWARE("no_hardware"),
    HW_UNAVAILABLE("hw_unavailable"),
    NONE_ENROLLED("none_enrolled"),
    SECURITY_UPDATE_REQUIRED("security_update_required"),
    UNSUPPORTED("unsupported")
}

data class BiometricCapabilityResult(
    val status: BiometricCapabilityStatus,
    val isSupported: Boolean,
    val isEnrolled: Boolean,
    val message: String
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("status", status.code)
        put("isSupported", isSupported)
        put("isEnrolled", isEnrolled)
        put("message", message)
    }
}

data class FingerprintConfigRecord(
    val enabled: Boolean = false,
    val requireTwoStep: Boolean = true,
    val lockOnBackground: Boolean = true,
    val reauthGraceSeconds: Long = 0L,
    val keystoreKeyAlias: String = BiometricKeystoreManager.BIOMETRIC_AUTH_KEY_ALIAS,
    val policyVersion: Int = 1,
    val policyHmacHex: String = "",
    val updatedAtMs: Long = 0L
) {
    fun canonicalSigningPayload(): String {
        return "v=$policyVersion|en=$enabled|two=$requireTwoStep|bg=$lockOnBackground|grace=$reauthGraceSeconds|alias=$keystoreKeyAlias|ts=$updatedAtMs"
    }

    fun toJsonString(): String = JSONObject().apply {
        put("enabled", enabled)
        put("requireTwoStep", requireTwoStep)
        put("lockOnBackground", lockOnBackground)
        put("reauthGraceSeconds", reauthGraceSeconds)
        put("keystoreKeyAlias", keystoreKeyAlias)
        put("policyVersion", policyVersion)
        put("policyHmacHex", policyHmacHex)
        put("updatedAtMs", updatedAtMs)
    }.toString()

    companion object {
        fun fromJsonString(raw: String?): FingerprintConfigRecord {
            if (raw.isNullOrBlank()) return FingerprintConfigRecord()
            return try {
                val obj = JSONObject(raw)
                FingerprintConfigRecord(
                    enabled = obj.optBoolean("enabled", false),
                    requireTwoStep = obj.optBoolean("requireTwoStep", true),
                    lockOnBackground = obj.optBoolean("lockOnBackground", true),
                    reauthGraceSeconds = obj.optLong("reauthGraceSeconds", 0L).coerceIn(0L, 3600L),
                    keystoreKeyAlias = obj.optString(
                        "keystoreKeyAlias",
                        BiometricKeystoreManager.BIOMETRIC_AUTH_KEY_ALIAS
                    ),
                    policyVersion = obj.optInt("policyVersion", 1).coerceAtLeast(1),
                    policyHmacHex = obj.optString("policyHmacHex", ""),
                    updatedAtMs = obj.optLong("updatedAtMs", 0L)
                )
            } catch (_: Exception) {
                FingerprintConfigRecord()
            }
        }
    }
}

data class AuthMetadataRecord(
    val lastAuthEpochMs: Long = 0L,
    val lastAuthStageCompleted: Int = 0,
    val failedAttemptCount: Int = 0,
    val lockoutUntilMs: Long = 0L,
    val deviceCapabilityCode: String = "UNKNOWN",
    val totalSuccessfulUnlocks: Long = 0L,
    val totalFailedAttempts: Long = 0L,
    val tamperEventsDetected: Long = 0L,
    val lastEventCode: String = "INIT"
) {
    fun toJsonObject(): JSONObject = JSONObject().apply {
        put("lastAuthEpochMs", lastAuthEpochMs)
        put("lastAuthStageCompleted", lastAuthStageCompleted)
        put("failedAttemptCount", failedAttemptCount)
        put("lockoutUntilMs", lockoutUntilMs)
        put("deviceCapabilityCode", deviceCapabilityCode)
        put("totalSuccessfulUnlocks", totalSuccessfulUnlocks)
        put("totalFailedAttempts", totalFailedAttempts)
        put("tamperEventsDetected", tamperEventsDetected)
        put("lastEventCode", lastEventCode)
    }

    companion object {
        fun fromJsonString(raw: String?): AuthMetadataRecord {
            if (raw.isNullOrBlank()) return AuthMetadataRecord()
            return try {
                val obj = JSONObject(raw)
                AuthMetadataRecord(
                    lastAuthEpochMs = obj.optLong("lastAuthEpochMs", 0L),
                    lastAuthStageCompleted = obj.optInt("lastAuthStageCompleted", 0),
                    failedAttemptCount = obj.optInt("failedAttemptCount", 0),
                    lockoutUntilMs = obj.optLong("lockoutUntilMs", 0L),
                    deviceCapabilityCode = obj.optString("deviceCapabilityCode", "UNKNOWN"),
                    totalSuccessfulUnlocks = obj.optLong("totalSuccessfulUnlocks", 0L),
                    totalFailedAttempts = obj.optLong("totalFailedAttempts", 0L),
                    tamperEventsDetected = obj.optLong("tamperEventsDetected", 0L),
                    lastEventCode = obj.optString("lastEventCode", "INIT")
                )
            } catch (_: Exception) {
                AuthMetadataRecord()
            }
        }
    }
}

data class AuthAuditEventRecord(
    val id: String = "",
    val timestamp: Long = System.currentTimeMillis(),
    val eventCode: String,
    val stage: Int = 0,
    val outcome: String,
    val message: String,
    val deviceInfo: String = ""
) {
    fun toJsonString(): String = JSONObject().apply {
        if (id.isNotBlank()) put("id", id)
        put("timestamp", timestamp)
        put("eventCode", eventCode)
        put("stage", stage)
        put("outcome", outcome)
        put("message", message)
        if (deviceInfo.isNotBlank()) put("deviceInfo", deviceInfo)
    }.toString()
}

enum class BiometricAuthGateState(val code: String) {
    UNLOCKED("unlocked"),
    LOCKED_STAGE_1("locked_stage_1"),
    LOCKED_STAGE_2("locked_stage_2"),
    TAMPER_LOCKED("tamper_locked")
}
