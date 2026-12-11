package com.hasyim56.batchuploader.biometric

import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity

/**
 * Coordinates Android BiometricPrompt with an Android Keystore CryptoObject.
 * Ensures every prompt is single-flight (no uncontrolled loops) and maps OS results
 * to clear Indonesian security messages without logging sensitive biometric data.
 */
object BiometricPromptCoordinator {

    sealed class Outcome {
        data class Success(val cryptoProofBytes: ByteArray) : Outcome()
        data class Cancelled(val message: String) : Outcome()
        data class Error(val code: String, val message: String) : Outcome()
        data class KeyInvalidated(val message: String) : Outcome()
        data object Busy : Outcome()
    }

    fun authenticateWithCryptoObject(
        activity: FragmentActivity,
        title: String,
        subtitle: String,
        description: String,
        negativeButtonText: String = "Batal",
        onAttemptFailed: () -> Unit = {},
        onResult: (Outcome) -> Unit
    ) {
        if (!BiometricSessionManager.tryAcquirePromptSlot()) {
            onResult(Outcome.Busy)
            return
        }

        val challenge = BiometricKeystoreManager.generateRandomChallenge(32)

        activity.runOnUiThread {
            val cipherResult = BiometricKeystoreManager.prepareBiometricCipher(regenerateIfMissing = true)
            val cipher = when (cipherResult) {
                is BiometricKeystoreManager.CipherInitResult.Ready -> cipherResult.cipher
                is BiometricKeystoreManager.CipherInitResult.KeyInvalidated -> {
                    BiometricSessionManager.releasePromptSlot()
                    onResult(Outcome.KeyInvalidated(cipherResult.reason))
                    return@runOnUiThread
                }
                is BiometricKeystoreManager.CipherInitResult.Failed -> {
                    BiometricSessionManager.releasePromptSlot()
                    onResult(Outcome.Error("KEYSTORE_ERROR", cipherResult.reason))
                    return@runOnUiThread
                }
            }

            val executor = ContextCompat.getMainExecutor(activity)
            val callback = object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    super.onAuthenticationSucceeded(result)
                    val unlockedCipher = result.cryptoObject?.cipher
                    if (unlockedCipher == null) {
                        BiometricSessionManager.releasePromptSlot()
                        onResult(
                            Outcome.Error(
                                "CRYPTO_OBJECT_MISSING",
                                "Validasi kriptografi Android Keystore tidak tersedia."
                            )
                        )
                        return
                    }

                    try {
                        val proof = BiometricKeystoreManager.sealChallengeWithUnlockedCipher(
                            unlockedCipher,
                            challenge
                        )
                        BiometricSessionManager.releasePromptSlot()
                        onResult(Outcome.Success(proof))
                    } catch (e: Exception) {
                        BiometricSessionManager.releasePromptSlot()
                        onResult(
                            Outcome.Error(
                                "CRYPTO_SEAL_FAILED",
                                e.message ?: "Gagal memvalidasi kunci kriptografi Android Keystore."
                            )
                        )
                    }
                }

                override fun onAuthenticationFailed() {
                    super.onAuthenticationFailed()
                    // Note: BiometricPrompt keeps the system sheet open for user retry until
                    // max attempts (ERROR_LOCKOUT) or user cancellation. Record sanitized attempt.
                    GoLocalDatabaseBridge.getDriver(activity.applicationContext).recordEvent(
                        AuthAuditEventRecord(
                            eventCode = "AUTH_FAILED",
                            stage = 0,
                            outcome = "failed",
                            message = "Sidik jari tidak dikenali. Silakan coba kembali"
                        )
                    )
                    onAttemptFailed()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    super.onAuthenticationError(errorCode, errString)
                    BiometricSessionManager.releasePromptSlot()

                    when (errorCode) {
                        BiometricPrompt.ERROR_USER_CANCELED,
                        BiometricPrompt.ERROR_NEGATIVE_BUTTON,
                        BiometricPrompt.ERROR_CANCELED -> {
                            GoLocalDatabaseBridge.getDriver(activity.applicationContext).recordEvent(
                                AuthAuditEventRecord(
                                    eventCode = "AUTH_CANCELLED",
                                    stage = 0,
                                    outcome = "cancelled",
                                    message = "Autentikasi dibatalkan"
                                )
                            )
                            onResult(Outcome.Cancelled("Autentikasi dibatalkan"))
                        }

                        BiometricPrompt.ERROR_LOCKOUT,
                        BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> {
                            GoLocalDatabaseBridge.getDriver(activity.applicationContext).recordEvent(
                                AuthAuditEventRecord(
                                    eventCode = "AUTH_LOCKOUT",
                                    stage = 0,
                                    outcome = "lockout",
                                    message = "Terlalu banyak percobaan sidik jari gagal. Coba lagi nanti."
                                )
                            )
                            onResult(
                                Outcome.Error(
                                    if (errorCode == BiometricPrompt.ERROR_LOCKOUT_PERMANENT) {
                                        "LOCKOUT_PERMANENT"
                                    } else {
                                        "LOCKOUT"
                                    },
                                    if (errorCode == BiometricPrompt.ERROR_LOCKOUT_PERMANENT) {
                                        "Sensor sidik jari terkunci permanen oleh sistem. Buka kunci layar perangkat Anda terlebih dahulu."
                                    } else {
                                        "Terlalu banyak percobaan gagal. Silakan tunggu 30 detik lalu coba kembali."
                                    }
                                )
                            )
                        }

                        BiometricPrompt.ERROR_NO_BIOMETRICS -> {
                            onResult(
                                Outcome.Error(
                                    "NONE_ENROLLED",
                                    "Belum ada sidik jari yang terdaftar di perangkat ini."
                                )
                            )
                        }

                        BiometricPrompt.ERROR_HW_NOT_PRESENT,
                        BiometricPrompt.ERROR_HW_UNAVAILABLE -> {
                            onResult(
                                Outcome.Error(
                                    "HW_UNAVAILABLE",
                                    "Sensor sidik jari tidak tersedia pada perangkat ini."
                                )
                            )
                        }

                        else -> {
                            onResult(
                                Outcome.Error(
                                    "BIOMETRIC_ERROR_$errorCode",
                                    errString.toString().ifBlank { "Autentikasi sidik jari gagal." }
                                )
                            )
                        }
                    }
                }
            }

            try {
                val promptInfo = BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setSubtitle(subtitle)
                    .setDescription(description)
                    .setNegativeButtonText(negativeButtonText)
                    .setAllowedAuthenticators(BIOMETRIC_STRONG)
                    .setConfirmationRequired(true)
                    .build()

                val biometricPrompt = BiometricPrompt(activity, executor, callback)
                biometricPrompt.authenticate(promptInfo, BiometricPrompt.CryptoObject(cipher))
            } catch (e: Exception) {
                BiometricSessionManager.releasePromptSlot()
                onResult(
                    Outcome.Error(
                        "PROMPT_LAUNCH_FAILED",
                        e.message ?: "Gagal membuka dialog BiometricPrompt Android."
                    )
                )
            }
        }
    }
}
