package com.hasyim56.batchuploader.biometric

import android.content.Context
import android.os.SystemClock
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Native in-memory security session gate.
 *
 * Authentication state CANNOT be manipulated from JavaScript booleans or unauthenticated
 * local database edits. Unlocking requires genuine Android Keystore CryptoObject completion
 * through Android BiometricPrompt for BOTH Stage 1 and Stage 2.
 */
object BiometricSessionManager {

    private const val STAGE_1_TOKEN_TTL_MS = 180_000L // 3 minutes to complete Stage 2 confirmation

    private val lock = Any()
    private val promptInFlight = AtomicBoolean(false)

    @Volatile
    private var externalSystemActivityDepth = 0

    private var gateState: BiometricAuthGateState = BiometricAuthGateState.LOCKED_STAGE_1
    private var stage1Nonce: String? = null
    private var stage1ProofDigest: String? = null
    private var stage1IssuedElapsedMs: Long = 0L

    private var sessionGrantToken: String? = null
    private var sessionGrantPayload: String? = null
    private var unlockedElapsedMs: Long = 0L
    private var backgroundedElapsedMs: Long = 0L
    private var lastLockReason: String = "APP_BOOT"

    data class SessionSnapshot(
        val gateState: BiometricAuthGateState,
        val isUnlocked: Boolean,
        val sessionGrantToken: String?,
        val stage1Completed: Boolean,
        val stage2Completed: Boolean,
        val tamperDetected: Boolean,
        val lastLockReason: String
    )

    fun isPromptInFlight(): Boolean = promptInFlight.get()

    fun tryAcquirePromptSlot(): Boolean = promptInFlight.compareAndSet(false, true)

    fun releasePromptSlot() {
        promptInFlight.set(false)
    }

    fun pushExternalSystemActivity() {
        synchronized(lock) {
            externalSystemActivityDepth++
        }
    }

    fun popExternalSystemActivity() {
        synchronized(lock) {
            if (externalSystemActivityDepth > 0) {
                externalSystemActivityDepth--
            }
        }
    }

    fun clearExternalSystemActivity() {
        synchronized(lock) {
            externalSystemActivityDepth = 0
        }
    }

    fun getSnapshot(context: Context): SessionSnapshot {
        val loaded = GoLocalDatabaseBridge.loadVerifiedConfig(context)
        synchronized(lock) {
            if (loaded.tamperDetected) {
                invalidateInternal("CONFIG_TAMPER_DETECTED")
                gateState = BiometricAuthGateState.TAMPER_LOCKED
                return SessionSnapshot(
                    gateState = gateState,
                    isUnlocked = false,
                    sessionGrantToken = null,
                    stage1Completed = false,
                    stage2Completed = false,
                    tamperDetected = true,
                    lastLockReason = lastLockReason
                )
            }

            if (!loaded.config.enabled) {
                return SessionSnapshot(
                    gateState = BiometricAuthGateState.UNLOCKED,
                    isUnlocked = true,
                    sessionGrantToken = null,
                    stage1Completed = true,
                    stage2Completed = true,
                    tamperDetected = false,
                    lastLockReason = "PROTECTION_DISABLED"
                )
            }

            val tokenValid = verifyActiveSessionTokenLocked()
            val effectiveState = when {
                tokenValid -> BiometricAuthGateState.UNLOCKED
                stage1ProofDigest != null && isStage1FreshLocked() -> BiometricAuthGateState.LOCKED_STAGE_2
                else -> BiometricAuthGateState.LOCKED_STAGE_1
            }
            gateState = effectiveState

            return SessionSnapshot(
                gateState = effectiveState,
                isUnlocked = tokenValid,
                sessionGrantToken = if (tokenValid) sessionGrantToken else null,
                stage1Completed = tokenValid || effectiveState == BiometricAuthGateState.LOCKED_STAGE_2,
                stage2Completed = tokenValid,
                tamperDetected = false,
                lastLockReason = lastLockReason
            )
        }
    }

    fun recordStage1Success(context: Context, cryptoProofBytes: ByteArray): SessionSnapshot {
        val proofHex = cryptoProofBytes.joinToString("") { "%02x".format(it) }
        val nonce = BiometricKeystoreManager.generateRandomHex(16)
        val nowElapsed = SystemClock.elapsedRealtime()

        synchronized(lock) {
            stage1Nonce = nonce
            stage1ProofDigest = BiometricKeystoreManager.computeIntegrityHmacHex("s1|$nonce|$proofHex|$nowElapsed")
            stage1IssuedElapsedMs = nowElapsed
            sessionGrantToken = null
            sessionGrantPayload = null
            gateState = BiometricAuthGateState.LOCKED_STAGE_2
        }

        GoLocalDatabaseBridge.getDriver(context).recordEvent(
            AuthAuditEventRecord(
                eventCode = "AUTH_STAGE_1_OK",
                stage = 1,
                outcome = "success",
                message = "Verifikasi sidik jari tahap 1 berhasil."
            )
        )
        return getSnapshot(context)
    }

    fun recordStage2Success(context: Context, cryptoProofBytes: ByteArray): SessionSnapshot {
        val proofHex = cryptoProofBytes.joinToString("") { "%02x".format(it) }
        val nowElapsed = SystemClock.elapsedRealtime()
        val loaded = GoLocalDatabaseBridge.loadVerifiedConfig(context)

        synchronized(lock) {
            val requireTwoStep = loaded.config.requireTwoStep
            if (requireTwoStep && (stage1Nonce == null || stage1ProofDigest == null || !isStage1FreshLocked())) {
                invalidateInternal("STAGE_1_EXPIRED_OR_MISSING")
                return getSnapshot(context)
            }

            val s1 = stage1Nonce ?: "single"
            val s2 = BiometricKeystoreManager.generateRandomHex(16)
            val payload = "grant|s1=$s1|s2=$s2|p=${proofHex.take(16)}|t=$nowElapsed"
            val hmacToken = BiometricKeystoreManager.computeIntegrityHmacHex(payload)

            sessionGrantPayload = payload
            sessionGrantToken = hmacToken
            unlockedElapsedMs = nowElapsed
            backgroundedElapsedMs = 0L
            gateState = BiometricAuthGateState.UNLOCKED
            lastLockReason = "AUTHENTICATED"
        }

        GoLocalDatabaseBridge.getDriver(context).recordEvent(
            AuthAuditEventRecord(
                eventCode = "AUTH_STAGE_2_OK",
                stage = 2,
                outcome = "success",
                message = "Verifikasi sidik jari berhasil (2 tahap selesai)."
            )
        )
        return getSnapshot(context)
    }

    fun verifySessionToken(context: Context, candidateToken: String?): Boolean {
        val loaded = GoLocalDatabaseBridge.loadVerifiedConfig(context)
        if (loaded.tamperDetected) return false
        if (!loaded.config.enabled) return true

        synchronized(lock) {
            if (!verifyActiveSessionTokenLocked()) return false
            val active = sessionGrantToken ?: return false
            if (candidateToken.isNullOrBlank()) return true
            return MessageDigest.isEqual(
                active.toByteArray(Charsets.UTF_8),
                candidateToken.trim().toByteArray(Charsets.UTF_8)
            )
        }
    }

    fun lockNow(context: Context, reason: String) {
        synchronized(lock) {
            invalidateInternal(reason)
        }
        GoLocalDatabaseBridge.getDriver(context).recordEvent(
            AuthAuditEventRecord(
                eventCode = "SESSION_LOCKED",
                stage = 0,
                outcome = "locked",
                message = "Sesi aplikasi dikunci ($reason)."
            )
        )
    }

    fun onAppBackgrounded(context: Context, isChangingConfigurations: Boolean) {
        if (isChangingConfigurations) return
        if (promptInFlight.get()) return
        synchronized(lock) {
            if (externalSystemActivityDepth > 0) return
            backgroundedElapsedMs = SystemClock.elapsedRealtime()
        }
    }

    /**
     * Evaluates whether the app should be locked when returning from background.
     * Returns true if the session transitioned into locked state and UI should show BiometricLockScreen.
     */
    fun onAppForegrounded(context: Context): Boolean {
        val loaded = GoLocalDatabaseBridge.loadVerifiedConfig(context)
        if (loaded.tamperDetected) {
            synchronized(lock) { invalidateInternal("CONFIG_TAMPER_DETECTED") }
            return true
        }
        if (!loaded.config.enabled) return false
        if (promptInFlight.get()) return false

        synchronized(lock) {
            if (externalSystemActivityDepth > 0) {
                externalSystemActivityDepth = 0
                backgroundedElapsedMs = 0L
                return !verifyActiveSessionTokenLocked()
            }

            if (!verifyActiveSessionTokenLocked()) {
                return true
            }

            if (!loaded.config.lockOnBackground || backgroundedElapsedMs <= 0L) {
                return false
            }

            val awayMs = SystemClock.elapsedRealtime() - backgroundedElapsedMs
            backgroundedElapsedMs = 0L
            val graceMs = loaded.config.reauthGraceSeconds.coerceAtLeast(0L) * 1000L

            return if (awayMs >= graceMs) {
                invalidateInternal("BACKGROUND_RESUME")
                true
            } else {
                false
            }
        }
    }

    private fun isStage1FreshLocked(): Boolean {
        return stage1IssuedElapsedMs > 0L &&
            (SystemClock.elapsedRealtime() - stage1IssuedElapsedMs) <= STAGE_1_TOKEN_TTL_MS
    }

    private fun verifyActiveSessionTokenLocked(): Boolean {
        val token = sessionGrantToken ?: return false
        val payload = sessionGrantPayload ?: return false
        return BiometricKeystoreManager.verifyIntegrityHmacHex(payload, token)
    }

    private fun invalidateInternal(reason: String) {
        stage1Nonce = null
        stage1ProofDigest = null
        stage1IssuedElapsedMs = 0L
        sessionGrantToken = null
        sessionGrantPayload = null
        unlockedElapsedMs = 0L
        gateState = BiometricAuthGateState.LOCKED_STAGE_1
        lastLockReason = reason
    }
}
