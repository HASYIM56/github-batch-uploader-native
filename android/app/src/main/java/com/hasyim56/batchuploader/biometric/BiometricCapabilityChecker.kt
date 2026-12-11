package com.hasyim56.batchuploader.biometric

import android.content.Context
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG

/**
 * Checks device biometric hardware availability and fingerprint enrollment status
 * using official AndroidX BiometricManager APIs.
 */
object BiometricCapabilityChecker {

    fun check(context: Context): BiometricCapabilityResult {
        val manager = BiometricManager.from(context)
        return when (manager.canAuthenticate(BIOMETRIC_STRONG)) {
            BiometricManager.BIOMETRIC_SUCCESS -> BiometricCapabilityResult(
                status = BiometricCapabilityStatus.AVAILABLE,
                isSupported = true,
                isEnrolled = true,
                message = "Sensor sidik jari aktif dan siap digunakan."
            )

            BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE -> BiometricCapabilityResult(
                status = BiometricCapabilityStatus.NO_HARDWARE,
                isSupported = false,
                isEnrolled = false,
                message = "Perangkat tidak memiliki sensor sidik jari atau perangkat keras biometrik."
            )

            BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE -> BiometricCapabilityResult(
                status = BiometricCapabilityStatus.HW_UNAVAILABLE,
                isSupported = true,
                isEnrolled = false,
                message = "Sensor sidik jari sedang tidak tersedia. Silakan coba beberapa saat lagi."
            )

            BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> BiometricCapabilityResult(
                status = BiometricCapabilityStatus.NONE_ENROLLED,
                isSupported = true,
                isEnrolled = false,
                message = "Belum ada sidik jari yang terdaftar pada perangkat ini. Daftarkan sidik jari di Pengaturan Perangkat."
            )

            BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED -> BiometricCapabilityResult(
                status = BiometricCapabilityStatus.SECURITY_UPDATE_REQUIRED,
                isSupported = false,
                isEnrolled = false,
                message = "Pembaruan keamanan sistem Android diperlukan sebelum memakai autentikasi biometrik."
            )

            else -> BiometricCapabilityResult(
                status = BiometricCapabilityStatus.UNSUPPORTED,
                isSupported = false,
                isEnrolled = false,
                message = "Autentikasi biometrik tidak didukung pada perangkat ini."
            )
        }
    }
}
