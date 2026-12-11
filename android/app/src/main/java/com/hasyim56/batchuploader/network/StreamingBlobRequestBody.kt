package com.hasyim56.batchuploader.network

import android.util.Base64
import com.hasyim56.batchuploader.saf.StagedFileMissingException
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okio.BufferedSink
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.IOException

class StreamAbortedByControlException(message: String) : IOException(message)

/**
 * Repeatable OkHttp RequestBody that streams a staged binary/text file directly
 * into a GitHub Git Blobs JSON payload (`{"encoding":"base64","content":"..."}`)
 * using fixed 48 KiB (multiple of 3) chunks so peak heap memory stays O(1) (~256 KiB)
 * even for 30 MB - 99 MB files.
 */
class StreamingBlobRequestBody(
    private val file: File,
    private val chunkSizeBytes: Int = DEFAULT_CHUNK_BYTES,
    private val isCancelled: () -> Boolean = { false },
    private val base64NoWrapEncoder: (ByteArray, Int, Int) -> ByteArray = { buf, offset, len ->
        Base64.encode(buf, offset, len, Base64.NO_WRAP)
    },
    private val onProgress: ((deltaRawBytes: Long, sentRawBytes: Long, totalRawBytes: Long) -> Unit)? = null
) : RequestBody() {

    init {
        require(chunkSizeBytes > 0 && chunkSizeBytes % 3 == 0) {
            "chunkSizeBytes must be a positive multiple of 3 for padding-free Base64 streaming"
        }
    }

    override fun contentType(): MediaType = JSON_MEDIA_TYPE

    override fun isOneShot(): Boolean = false

    override fun contentLength(): Long {
        if (!file.exists() || !file.isFile) {
            return -1L
        }
        val rawLen = file.length()
        val b64Len = ((rawLen + 2L) / 3L) * 4L
        return JSON_PREFIX.size.toLong() + b64Len + JSON_SUFFIX.size.toLong()
    }

    override fun writeTo(sink: BufferedSink) {
        if (!file.exists() || !file.isFile) {
            throw StagedFileMissingException(
                "File staging tidak ditemukan: ${file.name} (path=${file.absolutePath})"
            )
        }
        val totalRaw = file.length()

        val rawBuf = ByteArray(chunkSizeBytes)
        var sentRaw = 0L

        val fis = try {
            FileInputStream(file)
        } catch (fnf: FileNotFoundException) {
            throw StagedFileMissingException(
                "File staging tidak dapat dibuka (ENOENT): ${file.name} (path=${file.absolutePath})",
                fnf
            )
        }

        sink.write(JSON_PREFIX)
        fis.use { stream ->
            while (true) {
                if (isCancelled()) {
                    throw StreamAbortedByControlException("Upload dijeda/dibatalkan saat streaming payload.")
                }

                // Fill up to chunkSizeBytes (or EOF) so intermediate reads are multiples of 3
                var offset = 0
                while (offset < rawBuf.size) {
                    val read = stream.read(rawBuf, offset, rawBuf.size - offset)
                    if (read == -1) break
                    offset += read
                }
                if (offset == 0) break

                val encoded = base64NoWrapEncoder(rawBuf, 0, offset)
                sink.write(encoded)
                sentRaw += offset
                onProgress?.invoke(offset.toLong(), sentRaw, totalRaw)
            }
        }

        sink.write(JSON_SUFFIX)
        sink.flush()
    }

    companion object {
        // 48 KiB = 49,152 bytes (exact multiple of 3 -> no mid-stream '=' Base64 padding)
        const val DEFAULT_CHUNK_BYTES = 48 * 1024
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private val JSON_PREFIX = """{"encoding":"base64","content":"""".toByteArray(Charsets.UTF_8)
        private val JSON_SUFFIX = """"}""".toByteArray(Charsets.UTF_8)
    }
}
