package com.hasyim56.batchuploader.uploadmethod

import android.content.Context
import android.net.Uri
import com.hasyim56.batchuploader.saf.SafFileScanner
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

/**
 * Prepares and stages file queues for the isolated Octokit.NET upload method,
 * preserving directory hierarchies, evaluating GitHub's 100 MiB blob ceiling (Git LFS advisory),
 * and verifying SAF URI read permissions & SHA-256 digests via streaming chunks.
 */
class GitHubUploadQueue {

    fun normalizeFinalPath(raw: String): String {
        return raw.replace('\\', '/')
            .trim('/')
            .split('/')
            .filter { it.isNotBlank() && it != "." && it != ".." }
            .joinToString("/")
    }

    fun buildLfsPattern(finalPath: String): String {
        val name = finalPath.substringAfterLast('/')
        val dot = name.lastIndexOf('.')
        return if (dot > 0 && dot < name.length - 1) "*${name.substring(dot)}" else finalPath
    }

    fun evaluateBatch(files: List<OctokitBatchFileRecord>): LfsAdvisoryReport {
        val candidates = mutableListOf<LfsCandidate>()
        var totalBytes = 0L
        var eligible = 0

        for (item in files) {
            val safeSize = item.size.coerceAtLeast(0L)
            totalBytes += safeSize
            if (safeSize >= REGULAR_GIT_BLOB_HARD_LIMIT_BYTES) {
                candidates.add(
                    LfsCandidate(
                        finalPath = normalizeFinalPath(item.finalPath).ifBlank { item.finalPath },
                        sizeBytes = safeSize,
                        recommendedPattern = buildLfsPattern(item.finalPath)
                    )
                )
            } else {
                eligible++
            }
        }

        return LfsAdvisoryReport(
            totalFiles = files.size,
            eligibleRegularGitFiles = eligible,
            requiresLfsCount = candidates.size,
            totalBatchBytes = totalBytes,
            withinRegularGitBlobLimits = candidates.isEmpty(),
            candidates = candidates
        )
    }

    fun prepareEligibleAndLfsPartition(
        files: List<OctokitBatchFileRecord>
    ): Triple<List<OctokitBatchFileRecord>, List<OctokitBatchFileRecord>, LfsAdvisoryReport> {
        val deduped = LinkedHashMap<String, OctokitBatchFileRecord>()
        for (item in files) {
            val normalized = normalizeFinalPath(item.finalPath).ifBlank { item.id }
            deduped[normalized] = item.copy(finalPath = normalized)
        }
        val normalizedList = deduped.values.toList()
        val report = evaluateBatch(normalizedList)
        val eligible = mutableListOf<OctokitBatchFileRecord>()
        val oversized = mutableListOf<OctokitBatchFileRecord>()

        for (item in normalizedList) {
            if (item.size >= REGULAR_GIT_BLOB_HARD_LIMIT_BYTES) {
                oversized.add(
                    item.copy(
                        status = "error",
                        message = "Ukuran >= 100 MiB: wajib Git LFS (git lfs track \"${buildLfsPattern(item.finalPath)}\")"
                    )
                )
            } else {
                eligible.add(item)
            }
        }
        return Triple(eligible, oversized, report)
    }

    /**
     * Stages an Android SAF URI into a bounded app-private temp file via 64 KiB streaming reads
     * while computing SHA-256 checksum, ensuring resilient retries even if SAF provider transiently resets.
     */
    fun stageSafUriStreaming(
        context: Context,
        taskId: String,
        record: OctokitBatchFileRecord,
        isAborted: () -> Boolean
    ): Pair<File, String> {
        val existingTemp = record.stagedTempFilePath?.let { File(it) }
        if (existingTemp != null && existingTemp.isFile && existingTemp.length() == record.size) {
            val existingHash = record.checksumSha256 ?: computeFileSha256(existingTemp)
            return existingTemp to existingHash
        }

        val uri = resolveReadableUri(context, record)
        val dir = File(context.applicationContext.cacheDir, "octokit_staging/$taskId")
        if (!dir.exists()) dir.mkdirs()

        val stagedFile = File(dir, "${record.id.replace(Regex("[^A-Za-z0-9_-]"), "_")}.bin")
        val tmpFile = File(dir, "${stagedFile.name}.tmp")
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(64 * 1024)

        val input = context.contentResolver.openInputStream(uri)
            ?: throw IllegalStateException("Tidak dapat membuka SAF input stream untuk ${record.finalPath}")

        input.use { inStream ->
            FileOutputStream(tmpFile).use { out ->
                while (true) {
                    if (isAborted()) {
                        tmpFile.delete()
                        throw InterruptedException("Staging SAF dibatalkan/dijeda.")
                    }
                    val read = inStream.read(buffer)
                    if (read == -1) break
                    digest.update(buffer, 0, read)
                    out.write(buffer, 0, read)
                }
                out.flush()
            }
        }

        if (stagedFile.exists()) stagedFile.delete()
        if (!tmpFile.renameTo(stagedFile)) {
            tmpFile.copyTo(stagedFile, overwrite = true)
            tmpFile.delete()
        }
        val sha256Hex = digest.digest().joinToString("") { "%02x".format(it) }
        return stagedFile to sha256Hex
    }

    fun cleanupTaskStagingDir(context: Context, taskId: String) {
        try {
            File(context.applicationContext.cacheDir, "octokit_staging/$taskId").deleteRecursively()
        } catch (_: Exception) {
            // Ignore cleanup failure
        }
    }

    private fun resolveReadableUri(context: Context, record: OctokitBatchFileRecord): Uri {
        val primary = Uri.parse(record.uriString)
        if (SafFileScanner.isUriReadable(context, record.uriString)) {
            return primary
        }
        val fallback = SafFileScanner.resolveDocumentUriFromTree(
            context = context,
            sourceTreeUri = record.sourceTreeUri,
            relativeOrFinalPath = record.finalPath
        )
        return fallback ?: primary
    }

    private fun computeFileSha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(64 * 1024)
        file.inputStream().use { stream ->
            while (true) {
                val read = stream.read(buf)
                if (read == -1) break
                digest.update(buf, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    companion object {
        const val REGULAR_GIT_BLOB_HARD_LIMIT_BYTES = 100L * 1024L * 1024L
        const val UTF8_FAST_TEXT_MAX_BYTES = 1024L * 1024L
    }
}
