package com.hasyim56.batchuploader.biometric

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey

/**
 * Manages cryptographic keys exclusively inside Android Keystore.
 *
 * 1) [BIOMETRIC_AUTH_KEY_ALIAS]: AES-256-GCM key bound to BIOMETRIC_STRONG user authentication
 *    with zero validity window so every BiometricPrompt CryptoObject verification requires a live
 *    hardware/OS biometric authentication event.
 * 2) [POLICY_HMAC_KEY_ALIAS]: HMAC-SHA256 key inside Android Keystore used to sign and verify
 *    local database configuration records and active session grant tokens, preventing boolean
 *    tampering from JavaScript or modified local database files.
 */
object BiometricKeystoreManager {

    const val ANDROID_KEYSTORE_PROVIDER = "AndroidKeyStore"
    const val BIOMETRIC_AUTH_KEY_ALIAS = "com.hasyim56.batchuploader.biometric.auth_key"
    const val POLICY_HMAC_KEY_ALIAS = "com.hasyim56.batchuploader.biometric.integrity_hmac_key"

    private const val AES_TRANSFORMATION =
        "${KeyProperties.KEY_ALGORITHM_AES}/${KeyProperties.BLOCK_MODE_GCM}/${KeyProperties.ENCRYPTION_PADDING_NONE}"

    private val secureRandom = SecureRandom()

    sealed class CipherInitResult {
        data class Ready(val cipher: Cipher) : CipherInitResult()
        data class KeyInvalidated(val reason: String) : CipherInitResult()
        data class Failed(val reason: String) : CipherInitResult()
    }

    @Synchronized
    fun prepareBiometricCipher(regenerateIfMissing: Boolean = true): CipherInitResult {
        return try {
            val keyStore = loadKeyStore()
            if (!keyStore.containsAlias(BIOMETRIC_AUTH_KEY_ALIAS)) {
                if (!regenerateIfMissing) {
                    return CipherInitResult.Failed("Kunci biometrik Android Keystore tidak ditemukan.")
                }
                generateBiometricAuthKey()
            }

            val secretKey = keyStore.getKey(BIOMETRIC_AUTH_KEY_ALIAS, null) as? SecretKey
                ?: run {
                    generateBiometricAuthKey()
                    loadKeyStore().getKey(BIOMETRIC_AUTH_KEY_ALIAS, null) as SecretKey
                }

            val cipher = Cipher.getInstance(AES_TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, secretKey)
            CipherInitResult.Ready(cipher)
        } catch (_: KeyPermanentlyInvalidatedException) {
            CipherInitResult.KeyInvalidated(
                "Data sidik jari pada perangkat telah berubah. Verifikasi ulang atau daftarkan kembali keamanan biometrik."
            )
        } catch (e: Exception) {
            CipherInitResult.Failed(
                e.message ?: "Gagal menyiapkan Android Keystore CryptoObject."
            )
        }
    }

    @Synchronized
    fun resetBiometricAuthKey(): Boolean {
        return try {
            val keyStore = loadKeyStore()
            if (keyStore.containsAlias(BIOMETRIC_AUTH_KEY_ALIAS)) {
                keyStore.deleteEntry(BIOMETRIC_AUTH_KEY_ALIAS)
            }
            generateBiometricAuthKey()
            true
        } catch (_: Exception) {
            false
        }
    }

    fun isBiometricKeyPresent(): Boolean {
        return try {
            loadKeyStore().containsAlias(BIOMETRIC_AUTH_KEY_ALIAS)
        } catch (_: Exception) {
            false
        }
    }

    fun sealChallengeWithUnlockedCipher(unlockedCipher: Cipher, challengeBytes: ByteArray): ByteArray {
        val ciphertext = unlockedCipher.doFinal(challengeBytes)
        val iv = unlockedCipher.iv ?: ByteArray(0)
        // Return combined non-secret ciphertext digest for session proof correlation
        return MessageDigest.getInstance("SHA-256").digest(iv + ciphertext)
    }

    fun generateRandomChallenge(sizeBytes: Int = 32): ByteArray {
        val bytes = ByteArray(sizeBytes)
        secureRandom.nextBytes(bytes)
        return bytes
    }

    fun generateRandomHex(sizeBytes: Int = 16): String {
        return toHex(generateRandomChallenge(sizeBytes))
    }

    @Synchronized
    fun computeIntegrityHmacHex(canonicalPayload: String): String {
        val macKey = getOrCreateIntegrityHmacKey()
        val mac = Mac.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256)
        mac.init(macKey)
        val digest = mac.doFinal(canonicalPayload.toByteArray(StandardCharsets.UTF_8))
        return toHex(digest)
    }

    fun verifyIntegrityHmacHex(canonicalPayload: String, expectedHex: String): Boolean {
        if (expectedHex.isBlank()) return false
        return try {
            val computed = computeIntegrityHmacHex(canonicalPayload)
            MessageDigest.isEqual(
                computed.lowercase().toByteArray(StandardCharsets.UTF_8),
                expectedHex.trim().lowercase().toByteArray(StandardCharsets.UTF_8)
            )
        } catch (_: Exception) {
            false
        }
    }

    private fun loadKeyStore(): KeyStore {
        return KeyStore.getInstance(ANDROID_KEYSTORE_PROVIDER).apply {
            load(null)
        }
    }

    private fun generateBiometricAuthKey() {
        val keyGenerator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            ANDROID_KEYSTORE_PROVIDER
        )
        val builder = KeyGenParameterSpec.Builder(
            BIOMETRIC_AUTH_KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setUserAuthenticationParameters(
                0,
                KeyProperties.AUTH_BIOMETRIC_STRONG
            )
        } else {
            @Suppress("DEPRECATION")
            builder.setUserAuthenticationValidityDurationSeconds(-1)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            builder.setInvalidatedByBiometricEnrollment(true)
        }

        keyGenerator.init(builder.build())
        keyGenerator.generateKey()
    }

    private fun getOrCreateIntegrityHmacKey(): SecretKey {
        val keyStore = loadKeyStore()
        if (!keyStore.containsAlias(POLICY_HMAC_KEY_ALIAS)) {
            val keyGenerator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_HMAC_SHA256,
                ANDROID_KEYSTORE_PROVIDER
            )
            val spec = KeyGenParameterSpec.Builder(
                POLICY_HMAC_KEY_ALIAS,
                KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY
            ).build()
            keyGenerator.init(spec)
            keyGenerator.generateKey()
        }
        return keyStore.getKey(POLICY_HMAC_KEY_ALIAS, null) as SecretKey
    }

    private fun toHex(bytes: ByteArray): String {
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            sb.append(String.format("%02x", b.toInt() and 0xff))
        }
        return sb.toString()
    }
}
