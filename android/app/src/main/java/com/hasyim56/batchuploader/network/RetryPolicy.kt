package com.hasyim56.batchuploader.network

import com.hasyim56.batchuploader.saf.FileLimitExceededException
import com.hasyim56.batchuploader.saf.InsufficientStorageException
import com.hasyim56.batchuploader.saf.SafUriAccessException
import com.hasyim56.batchuploader.saf.SourceFileChangedException
import com.hasyim56.batchuploader.saf.StagedFileMissingException
import com.hasyim56.batchuploader.saf.StagingAbortedException
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import kotlin.math.min
import kotlin.math.pow

enum class ErrorCategory {
    AUTH_INVALID,
    PERMISSION_DENIED,
    RATE_LIMITED,
    NOT_FOUND,
    CONFLICT,
    VALIDATION_OR_LIMIT,
    SERVER_TRANSIENT,
    NETWORK_TRANSIENT,
    SOURCE_CHANGED,
    STORAGE_FULL,
    STAGING_MISSING,
    URI_PERMISSION_REVOKED,
    SOURCE_NOT_FOUND,
    UNKNOWN
}

data class GitHubErrorInfo(
    val statusCode: Int,
    val category: ErrorCategory,
    val friendlyMessage: String,
    val isTransient: Boolean,
    val retryAfterMs: Long?,
    val requestId: String?
)

object RetryPolicy {

    private val SECRET_PATTERNS = listOf(
        Regex("""gh[pousr]_[A-Za-z0-9_]{8,}"""),
        Regex("""github_pat_[A-Za-z0-9_]{12,}"""),
        Regex("""(?i)(Bearer|Basic|token)\s+[A-Za-z0-9._+/=-]{8,}"""),
        Regex("""https?://[^/\s:@]+:[^/\s@]+@""")
    )

    private val HTTP_DATE_PATTERNS = listOf(
        "EEE, dd MMM yyyy HH:mm:ss zzz",
        "EEEE, dd-MMM-yy HH:mm:ss zzz",
        "EEE MMM d HH:mm:ss yyyy"
    )

    fun sanitizeDiagnosticText(raw: String?): String {
        val initial = raw?.takeIf { it.isNotBlank() } ?: return ""
        var clean: String = initial
        for (pattern in SECRET_PATTERNS) {
            clean = clean.replace(pattern) { match ->
                if (match.value.startsWith("http")) "https://[REDACTED]@" else "[REDACTED]"
            }
        }
        return clean.take(600)
    }

    private fun parseHttpDateEpochMs(raw: String): Long? {
        for (pattern in HTTP_DATE_PATTERNS) {
            try {
                val fmt = SimpleDateFormat(pattern, Locale.US).apply {
                    timeZone = TimeZone.getTimeZone("GMT")
                    isLenient = true
                }
                val parsed = fmt.parse(raw)
                if (parsed != null) return parsed.time
            } catch (_: Exception) {
                // Try next HTTP-date format
            }
        }
        return null
    }

    fun parseRetryAfterMs(
        retryAfterHeader: String?,
        rateRemaining: Int?,
        rateResetEpochSec: Long?,
        nowMs: Long = System.currentTimeMillis()
    ): Long? {
        val header = retryAfterHeader?.trim()
        if (!header.isNullOrEmpty()) {
            val seconds = header.toLongOrNull()
            if (seconds != null && seconds >= 0L) {
                return (seconds * 1000L).coerceAtMost(5 * 60 * 1000L)
            }
            val dateEpochMs = parseHttpDateEpochMs(header)
            if (dateEpochMs != null) {
                val diffMs = (dateEpochMs - nowMs).coerceAtLeast(1000L)
                return diffMs.coerceAtMost(5 * 60 * 1000L)
            }
        }
        if (rateRemaining != null && rateRemaining <= 0 && rateResetEpochSec != null && rateResetEpochSec > 0L) {
            val waitMs = (rateResetEpochSec * 1000L) - nowMs + 1000L
            if (waitMs > 0L) {
                return waitMs.coerceAtMost(5 * 60 * 1000L)
            }
        }
        return null
    }

    fun computeBackoffDelayMs(
        attempt: Int,
        baseMs: Long = 1500L,
        maxMs: Long = 60_000L,
        jitterFactor: Double = 0.25,
        randomUnit: Double = Math.random()
    ): Long {
        val safeAttempt = attempt.coerceIn(0, 10)
        val rawExp = (baseMs.toDouble() * 2.0.pow(safeAttempt.toDouble())).toLong()
        val capped = min(maxMs, rawExp)
        val clampedJitter = jitterFactor.coerceIn(0.0, 0.5)
        val unit = randomUnit.coerceIn(0.0, 1.0)
        val jitterOffset = ((unit * 2.0 - 1.0) * capped * clampedJitter).toLong()
        return (capped + jitterOffset).coerceIn(500L, maxMs)
    }

    fun classifyHttpError(
        statusCode: Int,
        apiMessage: String,
        retryAfterHeader: String?,
        rateRemaining: Int?,
        rateResetEpochSec: Long?,
        requestId: String?
    ): GitHubErrorInfo {
        val safeMsg = sanitizeDiagnosticText(apiMessage)
        val lower = safeMsg.lowercase()
        val retryAfterMs = parseRetryAfterMs(retryAfterHeader, rateRemaining, rateResetEpochSec)
        val reqSuffix = if (!requestId.isNullOrBlank()) " [Req: $requestId]" else ""

        return when (statusCode) {
            401 -> GitHubErrorInfo(
                statusCode = 401,
                category = ErrorCategory.AUTH_INVALID,
                friendlyMessage = "Token PAT tidak valid atau kedaluwarsa (401 Unauthorized). Perbarui token sebelum mencoba lagi.$reqSuffix",
                isTransient = false,
                retryAfterMs = null,
                requestId = requestId
            )
            403 -> {
                val isRateLimit = (rateRemaining != null && rateRemaining <= 0) ||
                    retryAfterMs != null ||
                    lower.contains("rate limit") ||
                    lower.contains("secondary rate limit") ||
                    lower.contains("retry later") ||
                    lower.contains("abuse") ||
                    lower.contains("too many requests")
                if (isRateLimit) {
                    GitHubErrorInfo(
                        statusCode = 403,
                        category = ErrorCategory.RATE_LIMITED,
                        friendlyMessage = "GitHub API rate limit tercapai (403). Menunggu jendela reset sebelum retry.$reqSuffix",
                        isTransient = true,
                        retryAfterMs = retryAfterMs ?: 30_000L,
                        requestId = requestId
                    )
                } else {
                    GitHubErrorInfo(
                        statusCode = 403,
                        category = ErrorCategory.PERMISSION_DENIED,
                        friendlyMessage = "Akses ditolak (403): Pastikan PAT memiliki izin tulis (repo / Contents: write) dan tidak diblokir branch protection. ($safeMsg)$reqSuffix",
                        isTransient = false,
                        retryAfterMs = null,
                        requestId = requestId
                    )
                }
            }
            404 -> GitHubErrorInfo(
                statusCode = 404,
                category = ErrorCategory.NOT_FOUND,
                friendlyMessage = "Repository, branch, atau objek Git tidak ditemukan (404).$reqSuffix",
                isTransient = false,
                retryAfterMs = null,
                requestId = requestId
            )
            409 -> GitHubErrorInfo(
                statusCode = 409,
                category = ErrorCategory.CONFLICT,
                friendlyMessage = "Konflik branch/ref (409): Branch remote telah berubah atau menolak non-fast-forward. Lakukan sinkronisasi atau aktifkan Force Push bila disengaja. ($safeMsg)$reqSuffix",
                isTransient = false,
                retryAfterMs = null,
                requestId = requestId
            )
            413 -> GitHubErrorInfo(
                statusCode = 413,
                category = ErrorCategory.VALIDATION_OR_LIMIT,
                friendlyMessage = "Payload terlalu besar ditolak server (413).$reqSuffix",
                isTransient = false,
                retryAfterMs = null,
                requestId = requestId
            )
            422 -> GitHubErrorInfo(
                statusCode = 422,
                category = ErrorCategory.VALIDATION_OR_LIMIT,
                friendlyMessage = "Validasi GitHub gagal (422): Kemungkinan objek melebihi batas ukuran GitHub (100 MiB) atau ref/fast-forward tidak valid. ($safeMsg)$reqSuffix",
                isTransient = false,
                retryAfterMs = null,
                requestId = requestId
            )
            429 -> GitHubErrorInfo(
                statusCode = 429,
                category = ErrorCategory.RATE_LIMITED,
                friendlyMessage = "Terlalu banyak permintaan ke GitHub (429 Rate Limit). Menunggu Retry-After.$reqSuffix",
                isTransient = true,
                retryAfterMs = retryAfterMs ?: 30_000L,
                requestId = requestId
            )
            408, 500, 502, 503, 504 -> GitHubErrorInfo(
                statusCode = statusCode,
                category = ErrorCategory.SERVER_TRANSIENT,
                friendlyMessage = "Gangguan sementara server GitHub ($statusCode): $safeMsg$reqSuffix",
                isTransient = true,
                retryAfterMs = retryAfterMs,
                requestId = requestId
            )
            else -> GitHubErrorInfo(
                statusCode = statusCode,
                category = ErrorCategory.UNKNOWN,
                friendlyMessage = "GitHub API Error ($statusCode): $safeMsg$reqSuffix",
                isTransient = false,
                retryAfterMs = null,
                requestId = requestId
            )
        }
    }

    fun isTransientNetworkException(error: Throwable): Boolean {
        val chain = generateSequence(error) { it.cause }.take(6).toList()
        for (item in chain) {
            if (item is StagedFileMissingException ||
                item is SafUriAccessException ||
                item is FileLimitExceededException ||
                item is InsufficientStorageException ||
                item is SourceFileChangedException ||
                item is StreamAbortedByControlException ||
                item is StagingAbortedException ||
                item is FileNotFoundException ||
                item is SecurityException ||
                item is GitHubApiException
            ) {
                return false
            }
        }
        return chain.any { item ->
            item is SocketTimeoutException ||
                item is InterruptedIOException ||
                item is ConnectException ||
                item is UnknownHostException ||
                (item is IOException &&
                    item.message?.contains("dibatalkan", ignoreCase = true) != true &&
                    item.message?.contains("dijeda", ignoreCase = true) != true &&
                    item.message?.contains("aborted", ignoreCase = true) != true &&
                    item.message?.contains("ENOENT", ignoreCase = true) != true)
        }
    }
}
