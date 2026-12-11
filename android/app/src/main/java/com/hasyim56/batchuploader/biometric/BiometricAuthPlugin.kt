package com.hasyim56.batchuploader.biometric

import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.hasyim56.batchuploader.MainActivity
import com.hasyim56.batchuploader.security.SecureTokenStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Capacitor 7 Native Plugin exposing Android BiometricPrompt + Android Keystore +
 * Go Local Database Engine (bbolt) security controls to TypeScript/React.
 */
@CapacitorPlugin(name = "BiometricAuthNative")
class BiometricAuthPlugin : Plugin() {

    private val pluginScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun load() {
        super.load()
        instance = this
    }

    override fun handleOnDestroy() {
        if (instance === this) {
            instance = null
        }
        pluginScope.cancel()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun getCapability(call: PluginCall) {
        val cap = BiometricCapabilityChecker.check(context)
        call.resolve(JSObject(cap.toJson().toString()))
    }

    @PluginMethod
    fun getSecurityState(call: PluginCall) {
        pluginScope.launch(Dispatchers.IO) {
            val state = buildSecurityStateObject()
            call.resolve(state)
        }
    }

    @PluginMethod
    fun authenticateStep(call: PluginCall) {
        val stage = call.getInt("stage", 1) ?: 1
        if (stage != 1 && stage != 2) {
            call.reject("Stage verifikasi sidik jari harus 1 atau 2.")
            return
        }

        val hostActivity = activity as? MainActivity
        if (hostActivity == null) {
            call.reject("Activity utama tidak tersedia untuk BiometricPrompt.")
            return
        }

        val capability = BiometricCapabilityChecker.check(context)
        if (capability.status != BiometricCapabilityStatus.AVAILABLE) {
            call.resolve(
                JSObject()
                    .put("verified", false)
                    .put("stage", stage)
                    .put("outcome", capability.status.code)
                    .put("message", capability.message)
                    .put("capability", JSObject(capability.toJson().toString()))
            )
            return
        }

        val snapshotBefore = BiometricSessionManager.getSnapshot(context)
        if (stage == 2 && !snapshotBefore.stage1Completed) {
            call.resolve(
                JSObject()
                    .put("verified", false)
                    .put("stage", 2)
                    .put("outcome", "stage_1_required")
                    .put("message", "Verifikasi Tahap 1 wajib diselesaikan terlebih dahulu.")
            )
            return
        }

        val title = if (stage == 1) {
            "Verifikasi Sidik Jari (Tahap 1/2)"
        } else {
            "Konfirmasi Akses Utama (Tahap 2/2)"
        }
        val subtitle = if (stage == 1) {
            "Aplikasi ini dilindungi dengan sidik jari. Gunakan sidik jari Anda untuk verifikasi."
        } else {
            "Konfirmasi tahap kedua sebelum membuka halaman utama"
        }
        val description = "Letakkan jari Anda pada sensor sidik jari"

        BiometricPromptCoordinator.authenticateWithCryptoObject(
            activity = hostActivity,
            title = title,
            subtitle = subtitle,
            description = description,
            negativeButtonText = "Batal",
            onAttemptFailed = {
                notifyListeners(
                    "biometricAttemptFailed",
                    JSObject()
                        .put("stage", stage)
                        .put("message", "Sidik jari tidak dikenali. Silakan coba kembali")
                )
            }
        ) { outcome ->
            when (outcome) {
                is BiometricPromptCoordinator.Outcome.Success -> {
                    val snapshotAfter = if (stage == 1) {
                        BiometricSessionManager.recordStage1Success(context, outcome.cryptoProofBytes)
                    } else {
                        BiometricSessionManager.recordStage2Success(context, outcome.cryptoProofBytes)
                    }
                    val payload = JSObject()
                        .put("verified", true)
                        .put("stage", stage)
                        .put("outcome", "success")
                        .put("message", "Verifikasi sidik jari berhasil")
                        .put("state", buildSecurityStateObject(snapshotAfter))
                    notifyStatusChanged(snapshotAfter)
                    call.resolve(payload)
                }

                is BiometricPromptCoordinator.Outcome.Cancelled -> {
                    call.resolve(
                        JSObject()
                            .put("verified", false)
                            .put("stage", stage)
                            .put("outcome", "cancelled")
                            .put("message", "Autentikasi dibatalkan")
                    )
                }

                is BiometricPromptCoordinator.Outcome.KeyInvalidated -> {
                    GoLocalDatabaseBridge.getDriver(context).recordEvent(
                        AuthAuditEventRecord(
                            eventCode = "KEY_INVALIDATED",
                            stage = stage,
                            outcome = "invalidated",
                            message = outcome.message
                        )
                    )
                    call.resolve(
                        JSObject()
                            .put("verified", false)
                            .put("stage", stage)
                            .put("outcome", "key_invalidated")
                            .put("message", outcome.message)
                    )
                }

                is BiometricPromptCoordinator.Outcome.Error -> {
                    val userMsg = if (outcome.code == "LOCKOUT" || outcome.code == "LOCKOUT_PERMANENT") {
                        outcome.message
                    } else {
                        "Sidik jari tidak dikenali. Silakan coba kembali (${outcome.message})"
                    }
                    call.resolve(
                        JSObject()
                            .put("verified", false)
                            .put("stage", stage)
                            .put("outcome", outcome.code.lowercase())
                            .put("message", userMsg)
                    )
                }

                BiometricPromptCoordinator.Outcome.Busy -> {
                    call.resolve(
                        JSObject()
                            .put("verified", false)
                            .put("stage", stage)
                            .put("outcome", "busy")
                            .put("message", "Dialog sidik jari sedang aktif.")
                    )
                }
            }
        }
    }

    @PluginMethod
    fun verifySession(call: PluginCall) {
        val candidateToken = call.getString("sessionGrantToken")
        val valid = BiometricSessionManager.verifySessionToken(context, candidateToken)
        val state = buildSecurityStateObject()
        call.resolve(
            JSObject()
                .put("valid", valid)
                .put("state", state)
        )
    }

    @PluginMethod
    fun lockNow(call: PluginCall) {
        val reason = call.getString("reason", "USER_LOCK") ?: "USER_LOCK"
        BiometricSessionManager.lockNow(context, reason)
        val state = buildSecurityStateObject()
        notifyLockRequired(reason, state)
        call.resolve(JSObject().put("locked", true).put("state", state))
    }

    /**
     * Enables or disables fingerprint security.
     * Security invariant: ALWAYS requires a live Android BiometricPrompt CryptoObject verification
     * BEFORE toggling protection ON or OFF.
     */
    @PluginMethod
    fun setFingerprintEnabled(call: PluginCall) {
        val desiredEnabled = call.getBoolean("enabled") ?: run {
            call.reject("Parameter 'enabled' wajib diisi.")
            return
        }
        val hostActivity = activity as? MainActivity ?: run {
            call.reject("Activity utama tidak tersedia.")
            return
        }

        val capability = BiometricCapabilityChecker.check(context)
        if (capability.status != BiometricCapabilityStatus.AVAILABLE) {
            call.resolve(
                JSObject()
                    .put("updated", false)
                    .put("outcome", capability.status.code)
                    .put("message", capability.message)
                    .put("state", buildSecurityStateObject())
            )
            return
        }

        // Regenerate biometric key if enabling fresh or if previously invalidated
        if (desiredEnabled && !BiometricKeystoreManager.isBiometricKeyPresent()) {
            BiometricKeystoreManager.resetBiometricAuthKey()
        }

        val subtitle = if (desiredEnabled) {
            "Konfirmasi sidik jari untuk mengaktifkan kunci keamanan 2 tahap"
        } else {
            "Konfirmasi sidik jari untuk menonaktifkan perlindungan aplikasi"
        }

        BiometricPromptCoordinator.authenticateWithCryptoObject(
            activity = hostActivity,
            title = if (desiredEnabled) "Aktifkan Kunci Sidik Jari" else "Nonaktifkan Kunci Sidik Jari",
            subtitle = subtitle,
            description = "Letakkan jari Anda pada sensor sidik jari",
            negativeButtonText = "Batal"
        ) { outcome ->
            when (outcome) {
                is BiometricPromptCoordinator.Outcome.Success -> {
                    pluginScope.launch(Dispatchers.IO) {
                        val currentLoad = GoLocalDatabaseBridge.loadVerifiedConfig(context)
                        val lockOnBg = call.getBoolean("lockOnBackground", currentLoad.config.lockOnBackground)
                            ?: currentLoad.config.lockOnBackground
                        val graceSec = call.getInt("reauthGraceSeconds", currentLoad.config.reauthGraceSeconds.toInt())
                            ?.toLong() ?: currentLoad.config.reauthGraceSeconds

                        val nextConfig = currentLoad.config.copy(
                            enabled = desiredEnabled,
                            requireTwoStep = true,
                            lockOnBackground = lockOnBg,
                            reauthGraceSeconds = graceSec.coerceIn(0L, 3600L)
                        )
                        GoLocalDatabaseBridge.saveSignedConfig(context, nextConfig)

                        val driver = GoLocalDatabaseBridge.getDriver(context)
                        driver.recordEvent(
                            AuthAuditEventRecord(
                                eventCode = if (desiredEnabled) "CONFIG_ENABLED" else "CONFIG_DISABLED",
                                stage = 0,
                                outcome = "success",
                                message = if (desiredEnabled) {
                                    "Perlindungan sidik jari 2-tahap diaktifkan."
                                } else {
                                    "Perlindungan sidik jari dinonaktifkan."
                                }
                            )
                        )

                        val snapshot = if (desiredEnabled) {
                            // Keep current session unlocked right after explicit live verification
                            BiometricSessionManager.recordStage1Success(context, outcome.cryptoProofBytes)
                            BiometricSessionManager.recordStage2Success(context, outcome.cryptoProofBytes)
                        } else {
                            BiometricSessionManager.getSnapshot(context)
                        }

                        val stateObj = buildSecurityStateObject(snapshot)
                        hostActivity.syncWindowSecureFlag()
                        notifyStatusChanged(snapshot)
                        call.resolve(
                            JSObject()
                                .put("updated", true)
                                .put("outcome", "success")
                                .put("message", "Verifikasi sidik jari berhasil")
                                .put("state", stateObj)
                        )
                    }
                }

                is BiometricPromptCoordinator.Outcome.Cancelled -> {
                    call.resolve(
                        JSObject()
                            .put("updated", false)
                            .put("outcome", "cancelled")
                            .put("message", "Autentikasi dibatalkan")
                            .put("state", buildSecurityStateObject())
                    )
                }

                is BiometricPromptCoordinator.Outcome.KeyInvalidated -> {
                    BiometricKeystoreManager.resetBiometricAuthKey()
                    call.resolve(
                        JSObject()
                            .put("updated", false)
                            .put("outcome", "key_invalidated")
                            .put("message", "Kunci Keystore diperbarui karena perubahan sidik jari. Silakan coba lagi.")
                            .put("state", buildSecurityStateObject())
                    )
                }

                is BiometricPromptCoordinator.Outcome.Error -> {
                    call.resolve(
                        JSObject()
                            .put("updated", false)
                            .put("outcome", outcome.code.lowercase())
                            .put("message", "Sidik jari tidak dikenali. Silakan coba kembali (${outcome.message})")
                            .put("state", buildSecurityStateObject())
                    )
                }

                BiometricPromptCoordinator.Outcome.Busy -> {
                    call.resolve(
                        JSObject()
                            .put("updated", false)
                            .put("outcome", "busy")
                            .put("message", "Dialog sidik jari sedang aktif.")
                            .put("state", buildSecurityStateObject())
                    )
                }
            }
        }
    }

    @PluginMethod
    fun updateSecurityPolicy(call: PluginCall) {
        pluginScope.launch(Dispatchers.IO) {
            val loaded = GoLocalDatabaseBridge.loadVerifiedConfig(context)
            if (loaded.config.enabled && !BiometricSessionManager.verifySessionToken(context, null)) {
                call.resolve(
                    JSObject()
                        .put("updated", false)
                        .put("message", "Sesi terverifikasi sidik jari diperlukan untuk mengubah kebijakan keamanan.")
                        .put("state", buildSecurityStateObject())
                )
                return@launch
            }

            val lockOnBg = call.getBoolean("lockOnBackground", loaded.config.lockOnBackground)
                ?: loaded.config.lockOnBackground
            val graceSec = call.getInt("reauthGraceSeconds", loaded.config.reauthGraceSeconds.toInt())
                ?.toLong() ?: loaded.config.reauthGraceSeconds

            val next = loaded.config.copy(
                lockOnBackground = lockOnBg,
                reauthGraceSeconds = graceSec.coerceIn(0L, 3600L)
            )
            GoLocalDatabaseBridge.saveSignedConfig(context, next)
            GoLocalDatabaseBridge.getDriver(context).recordEvent(
                AuthAuditEventRecord(
                    eventCode = "POLICY_UPDATED",
                    stage = 0,
                    outcome = "success",
                    message = "Kebijakan keamanan diperbarui (lockOnBackground=$lockOnBg, grace=${graceSec}s)."
                )
            )

            val stateObj = buildSecurityStateObject()
            call.resolve(
                JSObject()
                    .put("updated", true)
                    .put("state", stateObj)
            )
        }
    }

    @PluginMethod
    fun openBiometricEnrollSettings(call: PluginCall) {
        BiometricSessionManager.pushExternalSystemActivity()
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Intent(Settings.ACTION_BIOMETRIC_ENROLL).apply {
                putExtra(Settings.EXTRA_BIOMETRIC_AUTHENTICATORS_ALLOWED, BIOMETRIC_STRONG)
            }
        } else {
            Intent(Settings.ACTION_SECURITY_SETTINGS)
        }
        try {
            startActivityForResult(call, intent, "handleEnrollSettingsResult")
        } catch (_: Exception) {
            BiometricSessionManager.popExternalSystemActivity()
            try {
                BiometricSessionManager.pushExternalSystemActivity()
                startActivityForResult(call, Intent(Settings.ACTION_SECURITY_SETTINGS), "handleEnrollSettingsResult")
            } catch (e: Exception) {
                BiometricSessionManager.popExternalSystemActivity()
                call.reject(e.message ?: "Tidak dapat membuka pengaturan keamanan perangkat.")
            }
        }
    }

    @ActivityCallback
    private fun handleEnrollSettingsResult(call: PluginCall?, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        BiometricSessionManager.popExternalSystemActivity()
        if (call == null) return
        call.resolve(
            JSObject()
                .put("returned", true)
                .put("capability", JSObject(BiometricCapabilityChecker.check(context).toJson().toString()))
                .put("state", buildSecurityStateObject())
        )
    }

    @PluginMethod
    fun getAuditLogs(call: PluginCall) {
        val limit = call.getInt("limit", 25) ?: 25
        pluginScope.launch(Dispatchers.IO) {
            val arr = GoLocalDatabaseBridge.getDriver(context).getAuditEvents(limit)
            call.resolve(JSObject().put("events", JSArray(arr.toString())))
        }
    }

    /**
     * Recovery escape hatch ONLY when device biometric enrollment was removed or Keystore key was
     * permanently invalidated. Wipes the stored GitHub PAT first so protected secrets are never leaked.
     */
    @PluginMethod
    fun emergencyResetLockWithDataWipe(call: PluginCall) {
        pluginScope.launch(Dispatchers.IO) {
            val capability = BiometricCapabilityChecker.check(context)
            val keyValid = when (BiometricKeystoreManager.prepareBiometricCipher(regenerateIfMissing = false)) {
                is BiometricKeystoreManager.CipherInitResult.Ready -> true
                else -> false
            }

            if (capability.status == BiometricCapabilityStatus.AVAILABLE && keyValid) {
                call.resolve(
                    JSObject()
                        .put("reset", false)
                        .put("message", "Sensor sidik jari aktif. Gunakan verifikasi sidik jari untuk menonaktifkan kunci.")
                        .put("state", buildSecurityStateObject())
                )
                return@launch
            }

            // Clear sensitive PAT token before resetting lock
            SecureTokenStore(context).clearToken()
            BiometricKeystoreManager.resetBiometricAuthKey()

            val loaded = GoLocalDatabaseBridge.loadVerifiedConfig(context)
            val resetConfig = loaded.config.copy(enabled = false)
            GoLocalDatabaseBridge.saveSignedConfig(context, resetConfig)
            GoLocalDatabaseBridge.getDriver(context).recordEvent(
                AuthAuditEventRecord(
                    eventCode = "EMERGENCY_RESET_WITH_PAT_WIPE",
                    stage = 0,
                    outcome = "reset",
                    message = "Kunci sidik jari direset karena perubahan biometrik OS; token PAT dibersihkan."
                )
            )
            BiometricSessionManager.lockNow(context, "EMERGENCY_RESET")
            (activity as? MainActivity)?.syncWindowSecureFlag()
            val stateObj = buildSecurityStateObject()
            call.resolve(
                JSObject()
                    .put("reset", true)
                    .put("message", "Kunci biometrik direset dan PAT tersimpan telah dibersihkan demi keamanan.")
                    .put("state", stateObj)
            )
        }
    }

    fun emitBackgroundLockIfNeeded(reason: String) {
        val snapshot = BiometricSessionManager.getSnapshot(context)
        if (!snapshot.isUnlocked) {
            notifyLockRequired(reason, buildSecurityStateObject(snapshot))
        }
    }

    private fun notifyLockRequired(reason: String, stateObj: JSObject) {
        notifyListeners(
            "biometricLockRequired",
            JSObject()
                .put("reason", reason)
                .put("state", stateObj)
        )
    }

    private fun notifyStatusChanged(snapshot: BiometricSessionManager.SessionSnapshot) {
        notifyListeners("biometricStatusChanged", buildSecurityStateObject(snapshot))
    }

    private fun buildSecurityStateObject(
        existingSnapshot: BiometricSessionManager.SessionSnapshot? = null
    ): JSObject {
        val capability = BiometricCapabilityChecker.check(context)
        val loaded = GoLocalDatabaseBridge.loadVerifiedConfig(context)
        val metadata = GoLocalDatabaseBridge.getDriver(context).getMetadata()
        val snapshot = existingSnapshot ?: BiometricSessionManager.getSnapshot(context)

        return JSObject().apply {
            put("enabled", loaded.config.enabled)
            put("requireTwoStep", loaded.config.requireTwoStep)
            put("lockOnBackground", loaded.config.lockOnBackground)
            put("reauthGraceSeconds", loaded.config.reauthGraceSeconds)
            put("keystoreKeyAlias", loaded.config.keystoreKeyAlias)
            put("keystoreKeyPresent", BiometricKeystoreManager.isBiometricKeyPresent())
            put("integrityValid", loaded.integrityValid)
            put("tamperDetected", loaded.tamperDetected)
            put("storageEngine", loaded.engineName)
            put("gateState", snapshot.gateState.code)
            put("isUnlocked", snapshot.isUnlocked)
            put("stage1Completed", snapshot.stage1Completed)
            put("stage2Completed", snapshot.stage2Completed)
            put("lastLockReason", snapshot.lastLockReason)
            snapshot.sessionGrantToken?.let { put("sessionGrantToken", it) }
            put("capability", JSObject(capability.toJson().toString()))
            put("metadata", JSObject(metadata.toJsonObject().toString()))
        }
    }

    companion object {
        @Volatile
        private var instance: BiometricAuthPlugin? = null

        fun getActiveInstance(): BiometricAuthPlugin? = instance
    }
}
