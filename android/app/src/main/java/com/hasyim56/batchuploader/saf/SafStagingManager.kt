package com.hasyim56.batchuploader.saf

import android.content.Context
import android.net.Uri
import android.os.StatFs
import com.hasyim56.batchuploader.data.UploadFileEntity
import com.hasyim56.batchuploader.data.UploadTaskEntity
import com.hasyim56.batchuploader.network.ErrorCategory
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write

data class StagingDigestResult(
    val actualBytes: Long,
    val sha256Hex: String,
    val gitBlobSha1Hex: String?
)

data class StagedFileResult(
    val stagedFile: File,
    val actualBytes: Long,
    val sha256Hex: String,
    val gitBlobSha1Hex: String,
    val resolvedUriString: String? = null
)

data class TaskManifestData(
    val task: UploadTaskEntity,
    val files: List<UploadFileEntity>
)

class FileLimitExceededException(message: String) : IOException(message)
class InsufficientStorageException(message: String) : IOException(message)
class SourceFileChangedException(message: String) : IOException(message)
class StagedFileMissingException(message: String, cause: Throwable? = null) : IOException(message, cause)
class StagingAbortedException(message: String) : IOException(message)
class SafUriAccessException(
    val category: ErrorCategory,
    message: String,
    cause: Throwable? = null
) : IOException(message, cause)

object GitBlobHasher {

    private val HEX_CHARS = "0123456789abcdef".toCharArray()

    fun bytesToHex(bytes: ByteArray): String {
        val out = CharArray(bytes.size * 2)
        for (i in bytes.indices) {
            val v = bytes[i].toInt() and 0xFF
            out[i * 2] = HEX_CHARS[v ushr 4]
            out[i * 2 + 1] = HEX_CHARS[v and 0x0F]
        }
        return String(out)
    }

    fun gitBlobHeader(byteLength: Long): ByteArray =
        "blob $byteLength\u0000".toByteArray(Charsets.US_ASCII)

    /**
     * Streams [input] in fixed [bufferSize] chunks to [outputFile] (optional) while computing
     * SHA-256 and, when [expectedGitSize] >= 0, single-pass Git Blob SHA-1.
     */
    fun streamAndDigest(
        input: InputStream,
        outputFile: File? = null,
        bufferSize: Int = SafStagingManager.STREAM_BUFFER_BYTES,
        expectedGitSize: Long = -1L,
        isCancelled: () -> Boolean = { false },
        onBytesRead: ((totalBytesRead: Long) -> Unit)? = null
    ): StagingDigestResult {
        val sha256 = MessageDigest.getInstance("SHA-256")
        val gitSha1 = if (expectedGitSize >= 0L) {
            MessageDigest.getInstance("SHA-1").apply {
                update(gitBlobHeader(expectedGitSize))
            }
        } else {
            null
        }

        val buffer = ByteArray(bufferSize.coerceAtLeast(8 * 1024))
        var total = 0L

        if (outputFile != null) {
            val parent = outputFile.parentFile
            if (parent != null && !parent.exists()) {
                parent.mkdirs()
            }
        }

        val fos = outputFile?.let { target ->
            try {
                FileOutputStream(target)
            } catch (fnf: FileNotFoundException) {
                target.parentFile?.mkdirs()
                try {
                    FileOutputStream(target)
                } catch (retryFnf: FileNotFoundException) {
                    throw StagedFileMissingException(
                        "Gagal membuka file staging sementara '${target.name}' (path=${target.absolutePath}): ${retryFnf.message}",
                        retryFnf
                    )
                }
            }
        }

        try {
            var read: Int
            while (input.read(buffer).also { read = it } != -1) {
                if (isCancelled()) {
                    throw StagingAbortedException("Proses staging dijeda/dibatalkan.")
                }
                if (read > 0) {
                    fos?.write(buffer, 0, read)
                    sha256.update(buffer, 0, read)
                    gitSha1?.update(buffer, 0, read)
                    total += read
                    onBytesRead?.invoke(total)
                }
            }
            fos?.flush()
            if (fos != null) {
                try {
                    fos.fd.sync()
                } catch (_: Exception) {
                    // Best-effort sync on devices/filesystems that may reject SyncFailedException
                }
            }
        } finally {
            fos?.close()
        }

        val sha256Hex = bytesToHex(sha256.digest())
        val gitSha1Hex = if (gitSha1 != null && total == expectedGitSize) {
            bytesToHex(gitSha1.digest())
        } else {
            null
        }
        return StagingDigestResult(
            actualBytes = total,
            sha256Hex = sha256Hex,
            gitBlobSha1Hex = gitSha1Hex
        )
    }

    fun computeGitBlobSha1(file: File, bufferSize: Int = SafStagingManager.STREAM_BUFFER_BYTES): String {
        val len = file.length()
        val digest = MessageDigest.getInstance("SHA-1")
        digest.update(gitBlobHeader(len))
        val buffer = ByteArray(bufferSize.coerceAtLeast(8 * 1024))
        FileInputStream(file).use { fis ->
            var read: Int
            while (fis.read(buffer).also { read = it } != -1) {
                if (read > 0) digest.update(buffer, 0, read)
            }
        }
        return bytesToHex(digest.digest())
    }

    fun computeSha256(file: File, bufferSize: Int = SafStagingManager.STREAM_BUFFER_BYTES): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(bufferSize.coerceAtLeast(8 * 1024))
        FileInputStream(file).use { fis ->
            var read: Int
            while (fis.read(buffer).also { read = it } != -1) {
                if (read > 0) digest.update(buffer, 0, read)
            }
        }
        return bytesToHex(digest.digest())
    }
}

object SafStagingManager {

    const val STREAM_BUFFER_BYTES = 64 * 1024
    const val SAFETY_STORAGE_MARGIN_BYTES = 16L * 1024L * 1024L
    const val ADVISORY_LARGE_FILE_BYTES = 50L * 1024L * 1024L
    const val HARD_MAX_GIT_BLOB_BYTES = 100L * 1024L * 1024L
    private const val STAGING_ROOT_DIR = "upload_staging"
    private const val MANIFEST_FILE_NAME = "manifest.json"

    private val fileLocks = ConcurrentHashMap<String, Any>()
    private val taskLocks = ConcurrentHashMap<String, ReentrantReadWriteLock>()

    private fun lockFor(taskId: String, fileId: String): Any {
        val key = "$taskId::$fileId"
        return fileLocks[key] ?: synchronized(fileLocks) {
            fileLocks[key] ?: Any().also { fileLocks[key] = it }
        }
    }

    private fun taskLockFor(taskId: String): ReentrantReadWriteLock {
        val key = sanitizeSegment(taskId)
        return taskLocks[key] ?: synchronized(taskLocks) {
            taskLocks[key] ?: ReentrantReadWriteLock().also { taskLocks[key] = it }
        }
    }

    private fun sanitizeSegment(raw: String): String =
        raw.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "unknown" }

    fun validateGitBlobSize(sizeBytes: Long, filePath: String) {
        if (sizeBytes >= HARD_MAX_GIT_BLOB_BYTES) {
            val sizeMb = String.format("%.2f", sizeBytes / (1024.0 * 1024.0))
            throw FileLimitExceededException(
                "File '$filePath' berukuran $sizeMb MiB dan mencapai/melampaui batas keras GitHub 100 MiB untuk objek Git biasa. Gunakan Git LFS atau GitHub Releases agar repository tidak korup."
            )
        }
    }

    /**
     * Stores staged artifacts under persistent [Context.getFilesDir] instead of volatile
     * [Context.getCacheDir] so the OS / OEM background cleaner does not evict `.bin`/`.part`
     * files while a batch task is running, paused, or queued in WorkManager.
     */
    fun getStagingRootDir(context: Context): File =
        File(context.filesDir, STAGING_ROOT_DIR).apply {
            if (!exists()) mkdirs()
        }

    fun getStagingTaskDir(context: Context, taskId: String): File {
        val safeTaskId = sanitizeSegment(taskId)
        return File(getStagingRootDir(context), safeTaskId).apply {
            if (!exists()) mkdirs()
        }
    }

    private fun peekStagingTaskDir(context: Context, taskId: String): File {
        val safeTaskId = sanitizeSegment(taskId)
        return File(File(context.filesDir, STAGING_ROOT_DIR), safeTaskId)
    }

    fun getLegacyCacheTaskDir(context: Context, taskId: String): File {
        val safeTaskId = sanitizeSegment(taskId)
        return File(File(context.cacheDir, STAGING_ROOT_DIR), safeTaskId)
    }

    fun deterministicBinFile(context: Context, taskId: String, fileId: String): File {
        val safeFileId = sanitizeSegment(fileId)
        return File(peekStagingTaskDir(context, taskId), "$safeFileId.bin")
    }

    fun ensureDiskSpace(dir: File, requiredBytes: Long) {
        if (requiredBytes <= 0L) return
        if (!dir.exists()) dir.mkdirs()
        val stat = StatFs(dir.absolutePath)
        val available = stat.availableBytes
        val needed = requiredBytes + SAFETY_STORAGE_MARGIN_BYTES
        if (available < needed) {
            val availMb = available / (1024 * 1024)
            val needMb = needed / (1024 * 1024)
            throw InsufficientStorageException(
                "Ruang penyimpanan internal tidak cukup untuk staging ($availMb MiB tersedia, butuh minimal $needMb MiB)."
            )
        }
    }

    fun verifyExistingStagedFile(
        file: File?,
        expectedSize: Long,
        expectedSha256: String?
    ): StagedFileResult? {
        if (file == null || !file.exists() || !file.isFile) return null
        val existingSize = file.length()
        if (expectedSize > 0L && existingSize != expectedSize) return null
        if (expectedSha256.isNullOrBlank()) return null

        val actualSha = try {
            GitBlobHasher.computeSha256(file)
        } catch (_: Exception) {
            return null
        }
        if (actualSha != expectedSha256) return null

        val gitSha = try {
            GitBlobHasher.computeGitBlobSha1(file)
        } catch (_: Exception) {
            return null
        }
        return StagedFileResult(file, existingSize, actualSha, gitSha)
    }

    fun redactUriForLog(uriString: String?): String {
        if (uriString.isNullOrBlank()) return "<empty-uri>"
        val withoutQuery = uriString.substringBefore('?').substringBefore('#')
        return try {
            val uri = Uri.parse(withoutQuery)
            val lastSeg = uri.lastPathSegment?.takeLast(40) ?: ""
            "${uri.scheme ?: "uri"}://${uri.authority ?: "provider"}/.../$lastSeg"
        } catch (_: Exception) {
            try {
                val jUri = java.net.URI(withoutQuery)
                val pathSeg = jUri.path?.trimEnd('/')?.substringAfterLast('/')?.takeLast(40) ?: ""
                "${jUri.scheme ?: "uri"}://${jUri.authority ?: "provider"}/.../$pathSeg"
            } catch (_: Exception) {
                withoutQuery.take(80)
            }
        }
    }

    fun formatDiagnostics(
        taskId: String,
        fileId: String,
        uriString: String?,
        stagingPath: String?,
        permissionGranted: Boolean?,
        fileSize: Long,
        stage: String
    ): String {
        val permStr = when (permissionGranted) {
            true -> "persisted_or_readable"
            false -> "missing_or_revoked"
            null -> "unknown"
        }
        return "[task=$taskId, file=$fileId, uri=${redactUriForLog(uriString)}, " +
            "staging=${stagingPath ?: "<none>"}, perm=$permStr, size=$fileSize, stage=$stage]"
    }

    fun stageUriToCache(
        context: Context,
        taskId: String,
        fileId: String,
        uriString: String,
        expectedSize: Long,
        previousSha256: String? = null,
        existingStagingPath: String? = null,
        sourceTreeUri: String? = null,
        relativePath: String? = null,
        isCancelled: () -> Boolean = { false },
        onBytesRead: ((Long) -> Unit)? = null
    ): StagedFileResult {
        val safeFileId = sanitizeSegment(fileId)
        val diagInitial = formatDiagnostics(
            taskId = taskId,
            fileId = fileId,
            uriString = uriString,
            stagingPath = existingStagingPath ?: deterministicBinFile(context, taskId, safeFileId).absolutePath,
            permissionGranted = SafFileScanner.hasPersistedUriPermission(context, uriString, sourceTreeUri),
            fileSize = expectedSize,
            stage = "STAGING"
        )

        if (uriString.isBlank() && sourceTreeUri.isNullOrBlank()) {
            throw SafUriAccessException(
                ErrorCategory.SOURCE_NOT_FOUND,
                "URI file SAF tidak tersedia $diagInitial"
            )
        }
        if (expectedSize >= HARD_MAX_GIT_BLOB_BYTES) {
            validateGitBlobSize(expectedSize, relativePath ?: fileId)
        }

        return taskLockFor(taskId).read {
            synchronized(lockFor(taskId, safeFileId)) {
                val taskDir = getStagingTaskDir(context, taskId)
                if (!taskDir.exists() && !taskDir.mkdirs()) {
                    throw StagedFileMissingException(
                        "Gagal membuat direktori staging task: ${taskDir.absolutePath} $diagInitial"
                    )
                }
                val finalFile = File(taskDir, "$safeFileId.bin")

                // 1. Reuse existing verified staged file (checks persistent filesDir + optional previous path)
                verifyExistingStagedFile(finalFile, expectedSize, previousSha256)?.let { return@synchronized it }
                if (!existingStagingPath.isNullOrBlank()) {
                    val prevFile = File(existingStagingPath)
                    verifyExistingStagedFile(prevFile, expectedSize, previousSha256)?.let { verified ->
                        if (prevFile.absolutePath != finalFile.absolutePath) {
                            if (!taskDir.exists()) taskDir.mkdirs()
                            if (!prevFile.renameTo(finalFile)) {
                                prevFile.copyTo(finalFile, overwrite = true)
                                prevFile.delete()
                            }
                            return@synchronized verified.copy(stagedFile = finalFile)
                        }
                        return@synchronized verified
                    }
                }

                ensureDiskSpace(taskDir, expectedSize.coerceAtLeast(0L))

                val (effectiveUriString, input) = openSafStreamWithTreeFallback(
                    context = context,
                    primaryUriString = uriString,
                    sourceTreeUri = sourceTreeUri,
                    relativePath = relativePath,
                    diagContext = diagInitial
                )

                // Clean only orphaned temp .part files for this specific fileId before creating a unique temp target
                taskDir.listFiles()?.forEach { child ->
                    if (child.isFile && child.name.startsWith("$safeFileId.") && child.name.endsWith(".part")) {
                        child.delete()
                    }
                }
                if (!taskDir.exists() && !taskDir.mkdirs()) {
                    input.close()
                    throw StagedFileMissingException(
                        "Direktori staging tidak tersedia untuk menulis .part: ${taskDir.absolutePath} $diagInitial"
                    )
                }

                val partFile = File(taskDir, "$safeFileId.${System.nanoTime()}.part")
                val digestResult = try {
                    input.use { stream ->
                        GitBlobHasher.streamAndDigest(
                            input = stream,
                            outputFile = partFile,
                            bufferSize = STREAM_BUFFER_BYTES,
                            expectedGitSize = if (expectedSize >= 0L) expectedSize else -1L,
                            isCancelled = isCancelled,
                            onBytesRead = onBytesRead
                        )
                    }
                } catch (t: Throwable) {
                    partFile.delete()
                    throw t
                }

                try {
                    val actual = digestResult.actualBytes
                    if (actual >= HARD_MAX_GIT_BLOB_BYTES) {
                        validateGitBlobSize(actual, relativePath ?: fileId)
                    }
                    if (expectedSize > 0L && actual != expectedSize) {
                        throw SourceFileChangedException(
                            "Ukuran file sumber berubah saat proses staging (tercatat $expectedSize byte, terbaca $actual byte) $diagInitial"
                        )
                    }
                    if (!previousSha256.isNullOrBlank() && digestResult.sha256Hex != previousSha256) {
                        throw SourceFileChangedException(
                            "Checksum file sumber (SHA-256) berubah selama antrean berlangsung $diagInitial"
                        )
                    }

                    if (!taskDir.exists() && !taskDir.mkdirs()) {
                        throw StagedFileMissingException(
                            "Direktori staging hilang sebelum finalisasi atomik: ${taskDir.absolutePath} $diagInitial"
                        )
                    }
                    // Atomic rename overwrites existing target directly without leaving a missing-file window
                    if (!partFile.renameTo(finalFile)) {
                        partFile.copyTo(finalFile, overwrite = true)
                        partFile.delete()
                    }
                    if (!finalFile.exists() || !finalFile.isFile || finalFile.length() != actual) {
                        throw StagedFileMissingException(
                            "Gagal memfinalisasi file staging atomik: ${finalFile.name} (expected=$actual, actual=${finalFile.length()}) $diagInitial"
                        )
                    }

                    val gitSha = digestResult.gitBlobSha1Hex ?: GitBlobHasher.computeGitBlobSha1(finalFile)
                    StagedFileResult(
                        stagedFile = finalFile,
                        actualBytes = actual,
                        sha256Hex = digestResult.sha256Hex,
                        gitBlobSha1Hex = gitSha,
                        resolvedUriString = effectiveUriString.takeIf { it != uriString }
                    )
                } catch (t: Throwable) {
                    partFile.delete()
                    throw t
                }
            }
        }
    }

    private fun openSafStreamWithTreeFallback(
        context: Context,
        primaryUriString: String,
        sourceTreeUri: String?,
        relativePath: String?,
        diagContext: String
    ): Pair<String, InputStream> {
        var primaryError: Throwable? = null
        if (primaryUriString.isNotBlank()) {
            try {
                val uri = Uri.parse(primaryUriString)
                val stream = context.contentResolver.openInputStream(uri)
                if (stream != null) {
                    return primaryUriString to stream
                }
            } catch (t: Throwable) {
                primaryError = t
            }
        }

        // Fallback: if child URI became stale/unreadable while persisted tree URI still exists, re-resolve by path
        if (!sourceTreeUri.isNullOrBlank() && !relativePath.isNullOrBlank()) {
            val resolvedUri = SafFileScanner.resolveDocumentUriFromTree(context, sourceTreeUri, relativePath)
            if (resolvedUri != null) {
                try {
                    val stream = context.contentResolver.openInputStream(resolvedUri)
                    if (stream != null) {
                        return resolvedUri.toString() to stream
                    }
                } catch (t: Throwable) {
                    primaryError = t
                }
            }
        }

        when (primaryError) {
            is SecurityException -> throw SafUriAccessException(
                ErrorCategory.URI_PERMISSION_REVOKED,
                "Izin akses Android SAF dicabut untuk ${redactUriForLog(primaryUriString)}. Pilih ulang folder atau file untuk melanjutkan. $diagContext",
                primaryError
            )
            is FileNotFoundException -> throw SafUriAccessException(
                ErrorCategory.SOURCE_NOT_FOUND,
                "File sumber Android SAF tidak ditemukan atau telah dihapus/dipindahkan (${redactUriForLog(primaryUriString)}) $diagContext",
                primaryError
            )
            else -> throw SafUriAccessException(
                ErrorCategory.SOURCE_NOT_FOUND,
                "Tidak dapat membuka stream file dari Android SAF (${redactUriForLog(primaryUriString)}). Pastikan file masih ada dan izin akses aktif. $diagContext",
                primaryError
            )
        }
    }

    /**
     * Stages from a raw [InputStream] into [taskDir] for JVM unit testing & direct callers.
     */
    internal fun stageStreamDirect(
        taskDir: File,
        fileId: String,
        inputProvider: () -> InputStream,
        expectedSize: Long,
        previousSha256: String? = null,
        isCancelled: () -> Boolean = { false }
    ): StagedFileResult {
        val safeFileId = sanitizeSegment(fileId)
        val finalFile = File(taskDir, "$safeFileId.bin")
        verifyExistingStagedFile(finalFile, expectedSize, previousSha256)?.let { return it }

        if (!taskDir.exists()) taskDir.mkdirs()
        val partFile = File(taskDir, "$safeFileId.${System.nanoTime()}.part")
        val digestResult = try {
            inputProvider().use { stream ->
                GitBlobHasher.streamAndDigest(
                    input = stream,
                    outputFile = partFile,
                    bufferSize = STREAM_BUFFER_BYTES,
                    expectedGitSize = if (expectedSize >= 0L) expectedSize else -1L,
                    isCancelled = isCancelled
                )
            }
        } catch (t: Throwable) {
            partFile.delete()
            throw t
        }

        try {
            if (expectedSize > 0L && digestResult.actualBytes != expectedSize) {
                throw SourceFileChangedException(
                    "Ukuran file berubah: expected=$expectedSize actual=${digestResult.actualBytes}"
                )
            }
            if (!previousSha256.isNullOrBlank() && digestResult.sha256Hex != previousSha256) {
                throw SourceFileChangedException("Checksum file sumber berubah")
            }
            if (!partFile.renameTo(finalFile)) {
                partFile.copyTo(finalFile, overwrite = true)
                partFile.delete()
            }
            val gitSha = digestResult.gitBlobSha1Hex ?: GitBlobHasher.computeGitBlobSha1(finalFile)
            return StagedFileResult(finalFile, digestResult.actualBytes, digestResult.sha256Hex, gitSha)
        } catch (t: Throwable) {
            partFile.delete()
            throw t
        }
    }

    fun saveTaskManifest(context: Context, task: UploadTaskEntity, files: List<UploadFileEntity>) {
        taskLockFor(task.id).read {
            try {
                val taskDir = getStagingTaskDir(context, task.id)
                saveTaskManifestToDir(taskDir, task, files)
            } catch (_: Exception) {
                // Best-effort secondary persistence; Room DB remains primary
            }
        }
    }

    fun loadTaskManifest(context: Context, taskId: String): TaskManifestData? {
        return taskLockFor(taskId).read {
            try {
                val taskDir = peekStagingTaskDir(context, taskId)
                loadTaskManifestFromDir(taskDir)
            } catch (_: Exception) {
                null
            }
        }
    }

    internal fun saveTaskManifestToDir(taskDir: File, task: UploadTaskEntity, files: List<UploadFileEntity>) {
        if (!taskDir.exists() && !taskDir.mkdirs()) return
        val json = JSONObject().apply {
            put("version", 1)
            put("task", JSONObject().apply {
                put("id", task.id)
                put("owner", task.owner)
                put("repo", task.repo)
                put("branch", task.branch)
                put("commitMessage", task.commitMessage)
                put("basePath", task.basePath)
                put("keepRootFolder", task.keepRootFolder)
                put("forcePush", task.forcePush)
                put("isDryRun", task.isDryRun)
                put("status", task.status)
                put("totalFiles", task.totalFiles)
                put("completedFiles", task.completedFiles)
                put("failedFiles", task.failedFiles)
                put("totalBytes", task.totalBytes)
                put("uploadedBytes", task.uploadedBytes)
                put("progressPercent", task.progressPercent)
                put("currentPhase", task.currentPhase)
                put("createdAt", task.createdAt)
                put("updatedAt", task.updatedAt)
                put("commitSha", task.commitSha ?: JSONObject.NULL)
                put("commitUrl", task.commitUrl ?: JSONObject.NULL)
                put("errorMessage", task.errorMessage ?: JSONObject.NULL)
                put("retryCount", task.retryCount)
                put("wasRecoveredFromInterruption", task.wasRecoveredFromInterruption)
                put("requestedConcurrency", task.requestedConcurrency)
                put("wifiOnly", task.wifiOnly)
                put("batterySaver", task.batterySaver)
                put("autoRetryOnReconnect", task.autoRetryOnReconnect)
                put("maxRetries", task.maxRetries)
                put("useForegroundService", task.useForegroundService)
                put("transportMode", task.transportMode)
                put("remoteVerified", task.remoteVerified)
                put("pendingCommitSha", task.pendingCommitSha ?: JSONObject.NULL)
                put("averageSpeedBps", task.averageSpeedBps)
                put("errorCode", task.errorCode ?: JSONObject.NULL)
                put("sourceTreeUri", task.sourceTreeUri ?: JSONObject.NULL)
            })
            val arr = JSONArray()
            for (f in files) {
                arr.put(JSONObject().apply {
                    put("id", f.id)
                    put("taskId", f.taskId)
                    put("uriString", f.uriString)
                    put("finalPath", f.finalPath)
                    put("size", f.size)
                    put("mimeType", f.mimeType)
                    put("status", f.status)
                    put("message", f.message)
                    put("blobSha", f.blobSha ?: JSONObject.NULL)
                    put("retryCount", f.retryCount)
                    put("stagingPath", f.stagingPath ?: JSONObject.NULL)
                    put("checksumSha256", f.checksumSha256 ?: JSONObject.NULL)
                    put("gitBlobSha", f.gitBlobSha ?: JSONObject.NULL)
                    put("bytesUploaded", f.bytesUploaded)
                    put("stage", f.stage)
                    put("errorCode", f.errorCode ?: JSONObject.NULL)
                    put("sourceFileId", f.sourceFileId)
                    put("hasPersistablePermission", f.hasPersistablePermission)
                })
            }
            put("files", arr)
        }
        val tmp = File(taskDir, "$MANIFEST_FILE_NAME.${System.nanoTime()}.tmp")
        val target = File(taskDir, MANIFEST_FILE_NAME)
        tmp.writeText(json.toString(), Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            tmp.copyTo(target, overwrite = true)
            tmp.delete()
        }
    }

    internal fun loadTaskManifestFromDir(taskDir: File): TaskManifestData? {
        val target = File(taskDir, MANIFEST_FILE_NAME)
        if (!target.exists() || !target.isFile) return null
        val root = JSONObject(target.readText(Charsets.UTF_8))
        val tObj = root.optJSONObject("task") ?: return null
        fun optNullableStr(obj: JSONObject, key: String): String? =
            if (!obj.has(key) || obj.isNull(key)) null else obj.optString(key).takeIf { it.isNotBlank() }

        val task = UploadTaskEntity(
            id = tObj.getString("id"),
            owner = tObj.optString("owner", ""),
            repo = tObj.optString("repo", ""),
            branch = tObj.optString("branch", "main"),
            commitMessage = tObj.optString("commitMessage", "Batch Upload"),
            basePath = tObj.optString("basePath", ""),
            keepRootFolder = tObj.optBoolean("keepRootFolder", true),
            forcePush = tObj.optBoolean("forcePush", false),
            isDryRun = tObj.optBoolean("isDryRun", false),
            status = tObj.optString("status", "paused"),
            totalFiles = tObj.optInt("totalFiles", 0),
            completedFiles = tObj.optInt("completedFiles", 0),
            failedFiles = tObj.optInt("failedFiles", 0),
            totalBytes = tObj.optLong("totalBytes", 0L),
            uploadedBytes = tObj.optLong("uploadedBytes", 0L),
            progressPercent = tObj.optInt("progressPercent", 0),
            currentPhase = tObj.optString("currentPhase", "Siap dilanjutkan"),
            createdAt = tObj.optLong("createdAt", System.currentTimeMillis()),
            updatedAt = tObj.optLong("updatedAt", System.currentTimeMillis()),
            commitSha = optNullableStr(tObj, "commitSha"),
            commitUrl = optNullableStr(tObj, "commitUrl"),
            errorMessage = optNullableStr(tObj, "errorMessage"),
            retryCount = tObj.optInt("retryCount", 0),
            wasRecoveredFromInterruption = tObj.optBoolean("wasRecoveredFromInterruption", false),
            requestedConcurrency = tObj.optInt("requestedConcurrency", 4),
            wifiOnly = tObj.optBoolean("wifiOnly", false),
            batterySaver = tObj.optBoolean("batterySaver", true),
            autoRetryOnReconnect = tObj.optBoolean("autoRetryOnReconnect", true),
            maxRetries = tObj.optInt("maxRetries", 3),
            useForegroundService = tObj.optBoolean("useForegroundService", true),
            transportMode = tObj.optString("transportMode", "streaming_rest"),
            remoteVerified = tObj.optBoolean("remoteVerified", false),
            pendingCommitSha = optNullableStr(tObj, "pendingCommitSha"),
            averageSpeedBps = tObj.optLong("averageSpeedBps", 0L),
            errorCode = optNullableStr(tObj, "errorCode"),
            sourceTreeUri = optNullableStr(tObj, "sourceTreeUri")
        )

        val arr = root.optJSONArray("files") ?: JSONArray()
        val files = ArrayList<UploadFileEntity>(arr.length())
        for (i in 0 until arr.length()) {
            val fObj = arr.optJSONObject(i) ?: continue
            files.add(
                UploadFileEntity(
                    id = fObj.getString("id"),
                    taskId = fObj.optString("taskId", task.id),
                    uriString = fObj.optString("uriString", ""),
                    finalPath = fObj.getString("finalPath"),
                    size = fObj.optLong("size", 0L),
                    mimeType = fObj.optString("mimeType", "application/octet-stream"),
                    status = fObj.optString("status", "ready"),
                    message = fObj.optString("message", "Siap diunggah"),
                    blobSha = optNullableStr(fObj, "blobSha"),
                    retryCount = fObj.optInt("retryCount", 0),
                    stagingPath = optNullableStr(fObj, "stagingPath"),
                    checksumSha256 = optNullableStr(fObj, "checksumSha256"),
                    gitBlobSha = optNullableStr(fObj, "gitBlobSha"),
                    bytesUploaded = fObj.optLong("bytesUploaded", 0L),
                    stage = fObj.optString("stage", "QUEUED"),
                    errorCode = optNullableStr(fObj, "errorCode"),
                    sourceFileId = fObj.optString("sourceFileId", ""),
                    hasPersistablePermission = fObj.optBoolean("hasPersistablePermission", false)
                )
            )
        }
        return TaskManifestData(task = task, files = files)
    }

    fun cleanupTaskStaging(context: Context, taskId: String) {
        taskLockFor(taskId).write {
            try {
                val dir = peekStagingTaskDir(context, taskId)
                if (dir.exists()) {
                    dir.deleteRecursively()
                }
                val legacyDir = getLegacyCacheTaskDir(context, taskId)
                if (legacyDir.exists()) {
                    legacyDir.deleteRecursively()
                }
            } catch (_: Exception) {
                // Best-effort temp cleanup
            }
        }
    }

    fun cleanupExpiredStaging(
        context: Context,
        maxAgeMs: Long = 24L * 60 * 60 * 1000L,
        activeTaskIds: Set<String> = emptySet()
    ) {
        val protectedSafeNames = activeTaskIds.map { sanitizeSegment(it) }.toSet()
        cleanupExpiredInRoot(
            root = File(context.filesDir, STAGING_ROOT_DIR),
            maxAgeMs = maxAgeMs,
            protectedDirNames = protectedSafeNames
        )
        cleanupExpiredInRoot(
            root = File(context.cacheDir, STAGING_ROOT_DIR),
            maxAgeMs = maxAgeMs,
            protectedDirNames = protectedSafeNames
        )
    }

    internal fun cleanupExpiredInRoot(
        root: File,
        maxAgeMs: Long,
        protectedDirNames: Set<String> = emptySet(),
        nowMs: Long = System.currentTimeMillis()
    ) {
        try {
            if (!root.exists() || !root.isDirectory) return
            val cutoff = nowMs - maxAgeMs
            root.listFiles()?.forEach { entry ->
                if (!protectedDirNames.contains(entry.name) && entry.lastModified() < cutoff) {
                    val lock = taskLocks[entry.name] ?: synchronized(taskLocks) {
                        taskLocks[entry.name] ?: ReentrantReadWriteLock().also { taskLocks[entry.name] = it }
                    }
                    if (lock.writeLock().tryLock()) {
                        try {
                            entry.deleteRecursively()
                        } finally {
                            lock.writeLock().unlock()
                        }
                    }
                }
            }
        } catch (_: Exception) {
            // Best-effort cleanup
        }
    }
}
