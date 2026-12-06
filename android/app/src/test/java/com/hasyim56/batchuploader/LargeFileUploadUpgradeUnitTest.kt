package com.hasyim56.batchuploader

import com.hasyim56.batchuploader.network.ErrorCategory
import com.hasyim56.batchuploader.network.GitHubApiClient
import com.hasyim56.batchuploader.network.RetryPolicy
import com.hasyim56.batchuploader.network.StreamingBlobRequestBody
import com.hasyim56.batchuploader.network.TreeBlobRef
import com.hasyim56.batchuploader.saf.FileLimitExceededException
import com.hasyim56.batchuploader.saf.GitBlobHasher
import com.hasyim56.batchuploader.saf.SafStagingManager
import okio.Buffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File
import java.util.Base64

class LargeFileUploadUpgradeUnitTest {

    @Test
    fun streamingBlobRequestBody_matchesExactContentLengthAndValidJsonBase64() {
        // 150,002 bytes: spans multiple 48 KiB chunks and is not divisible by 3
        val sample = ByteArray(150_002) { idx -> ((idx * 31 + 7) and 0xFF).toByte() }
        val tmp = File.createTempFile("streaming-test-", ".bin")
        try {
            tmp.writeBytes(sample)
            val body = StreamingBlobRequestBody(
                file = tmp,
                chunkSizeBytes = 48 * 1024,
                base64NoWrapEncoder = { buf, offset, len ->
                    val slice = if (offset == 0 && len == buf.size) buf else buf.copyOfRange(offset, offset + len)
                    Base64.getEncoder().encode(slice)
                }
            )

            assertFalse("RequestBody must be repeatable for retries", body.isOneShot())

            val buffer = Buffer()
            body.writeTo(buffer)
            val writtenBytes = buffer.readByteArray()

            assertEquals(body.contentLength(), writtenBytes.size.toLong())

            val jsonText = String(writtenBytes, Charsets.UTF_8)
            assertTrue(jsonText.startsWith("""{"encoding":"base64","content":""""))
            assertTrue(jsonText.endsWith(""""}"""))

            val base64Content = jsonText.substringAfter(""""content":"""").removeSuffix(""""}""")
            val decoded = Base64.getDecoder().decode(base64Content)
            assertArrayEquals(sample, decoded)
        } finally {
            tmp.delete()
        }
    }

    @Test
    fun gitBlobHasher_computesCanonicalGitSha1AndSha256() {
        // Canonical Git test vector: "hello world\n" -> blob 12\0hello world\n
        val payload = "hello world\n".toByteArray(Charsets.UTF_8)
        val res = GitBlobHasher.streamAndDigest(
            input = ByteArrayInputStream(payload),
            expectedGitSize = payload.size.toLong()
        )
        assertEquals(12L, res.actualBytes)
        assertEquals("3b18e512dba79e4c8300dd08aeb37f8e728b8dad", res.gitBlobSha1Hex)
        assertEquals("a948904f2f0f479b8f8197694b30184b0d2ed1c1cd2a1ec0fb85d299a192a447", res.sha256Hex)
    }

    @Test
    fun safStagingManager_allowsUpTo99MibAndRejects100Mib() {
        val ninetyNineMib = 99L * 1024L * 1024L
        SafStagingManager.validateGitBlobSize(ninetyNineMib, "assets/model_99mb.bin")

        val hundredMib = 100L * 1024L * 1024L
        var rejected = false
        try {
            SafStagingManager.validateGitBlobSize(hundredMib, "assets/archive_100mb.zip")
        } catch (e: FileLimitExceededException) {
            rejected = true
            assertTrue(e.message!!.contains("Git LFS"))
        }
        assertTrue("Expected >= 100 MiB file to throw FileLimitExceededException", rejected)
    }

    @Test
    fun retryPolicy_redactsSecretsAndClassifiesHttpResponses() {
        val leaked = "Authorization Bearer ghp_1234567890abcdefghij and github_pat_11AAAAAAbbbbbbccccccdd"
        val clean = RetryPolicy.sanitizeDiagnosticText(leaked)
        assertFalse(clean.contains("ghp_1234567890"))
        assertFalse(clean.contains("github_pat_11AAAAAA"))
        assertTrue(clean.contains("[REDACTED]"))

        val auth401 = RetryPolicy.classifyHttpError(401, "Bad credentials", null, null, null, "req-1")
        assertFalse(auth401.isTransient)
        assertEquals(ErrorCategory.AUTH_INVALID, auth401.category)

        val perm403 = RetryPolicy.classifyHttpError(403, "Resource not accessible by integration", null, 4500, null, "req-2")
        assertFalse(perm403.isTransient)
        assertEquals(ErrorCategory.PERMISSION_DENIED, perm403.category)

        val rate403 = RetryPolicy.classifyHttpError(403, "API rate limit exceeded", "12", 0, null, "req-3")
        assertTrue(rate403.isTransient)
        assertEquals(ErrorCategory.RATE_LIMITED, rate403.category)
        assertEquals(12_000L, rate403.retryAfterMs)

        val conflict409 = RetryPolicy.classifyHttpError(409, "Update is not a fast forward", null, null, null, "req-4")
        assertFalse(conflict409.isTransient)
        assertEquals(ErrorCategory.CONFLICT, conflict409.category)

        val gateway502 = RetryPolicy.classifyHttpError(502, "Bad Gateway", null, null, null, "req-5")
        assertTrue(gateway502.isTransient)
        assertEquals(ErrorCategory.SERVER_TRANSIENT, gateway502.category)

        val delayMin = RetryPolicy.computeBackoffDelayMs(attempt = 1, baseMs = 2000L, maxMs = 60_000L, jitterFactor = 0.25, randomUnit = 0.0)
        val delayMax = RetryPolicy.computeBackoffDelayMs(attempt = 1, baseMs = 2000L, maxMs = 60_000L, jitterFactor = 0.25, randomUnit = 1.0)
        assertEquals(3000L, delayMin)
        assertEquals(5000L, delayMax)
        assertNotNull(RetryPolicy.parseRetryAfterMs("5", null, null))

        val httpDateMs = RetryPolicy.parseRetryAfterMs("Sat, 05 Dec 2026 10:00:30 GMT", null, null, nowMs = 1796464800000L)
        assertEquals(30_000L, httpDateMs)

        val secondary403 = RetryPolicy.classifyHttpError(403, "You have exceeded a secondary rate limit. Please retry later.", null, 4500, null, "req-sec")
        assertTrue(secondary403.isTransient)
        assertEquals(ErrorCategory.RATE_LIMITED, secondary403.category)
    }

    @Test
    fun gitHubApiClient_partitionsTreeBlobsAndParsesGitTreesJson() {
        val refs = listOf(
            TreeBlobRef("src/a.kt", "sha-old"),
            TreeBlobRef("src/a.kt", "sha-latest"),
            TreeBlobRef("src/b.kt", "sha-b"),
            TreeBlobRef("src/c.kt", "sha-c")
        )
        val chunks = GitHubApiClient.partitionTreeBlobs(refs, maxEntriesPerChunk = 2, maxBytesPerChunk = 10_000L)
        assertEquals(2, chunks.size)
        assertEquals(2, chunks[0].size)
        assertEquals("sha-latest", chunks[0][0].sha)
        assertEquals(1, chunks[1].size)
        assertEquals("src/c.kt", chunks[1][0].path)

        val sampleJson = """
            {
              "sha": "tree-root-1",
              "truncated": true,
              "tree": [
                {"path": "README.md", "mode": "100644", "type": "blob", "sha": "s1", "size": 120},
                {"path": "src", "mode": "040000", "type": "tree", "sha": "s2"}
              ]
            }
        """.trimIndent()
        val (sha, truncated, entries) = GitHubApiClient.parseTreeEntriesJson(sampleJson)
        assertEquals("tree-root-1", sha)
        assertTrue(truncated)
        assertEquals(2, entries.size)
        assertEquals("README.md", entries[0].path)
        assertEquals(120L, entries[0].size)
        assertEquals("tree", entries[1].type)
        assertEquals(100_000, GitHubApiClient.MAX_TREE_ENTRIES)
        assertEquals(7L * 1024L * 1024L, GitHubApiClient.MAX_TREE_RESPONSE_BYTES)
    }
}
