package com.hasyim56.batchuploader

import com.hasyim56.batchuploader.uploadmethod.GitHubCommitService
import com.hasyim56.batchuploader.uploadmethod.GitHubUploadQueue
import com.hasyim56.batchuploader.uploadmethod.GitHubUploadStateStore
import com.hasyim56.batchuploader.uploadmethod.OctokitBatchFileRecord
import com.hasyim56.batchuploader.uploadmethod.OctokitBatchTask
import com.hasyim56.batchuploader.uploadmethod.OctokitTreeEntry
import com.hasyim56.batchuploader.uploadmethod.UploadMethodId
import com.hasyim56.batchuploader.uploadmethod.UploadMethodResolver
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.net.ServerSocket
import java.nio.file.Files
import kotlin.concurrent.thread

class OctokitBatchUploadProviderUnitTest {

    @Test
    fun uploadMethodResolverKeepsLegacyDefaultAndSupportsOctokitMethod() {
        val resolver = UploadMethodResolver(context = null)
        val descriptors = resolver.listDescriptors()

        assertEquals(2, descriptors.size)
        assertEquals(UploadMethodId.LEGACY_DEFAULT, descriptors[0].id)
        assertTrue(descriptors[0].isDefault)
        assertEquals(UploadMethodId.GITHUB_BATCH_OCTOKIT_NET, descriptors[1].id)
        assertEquals("GitHub Batch Upload (Octokit.NET)", descriptors[1].displayName)
        assertEquals(UploadMethodId.LEGACY_DEFAULT, resolver.getSelectedMethodId())
        assertEquals(UploadMethodId.GITHUB_BATCH_OCTOKIT_NET, UploadMethodId.fromWireId("github_batch_octokit_net"))
        assertEquals(UploadMethodId.LEGACY_DEFAULT, UploadMethodId.fromWireId("unknown"))
    }

    @Test
    fun queueNormalizesPathsSupports100MbMultiFileBatchAndFlagsLfsFiles() {
        val queue = GitHubUploadQueue()
        val files = listOf(
            OctokitBatchFileRecord("1", "content://a", "/root/../app//chunk1.bin", 60L * 1024L * 1024L, "application/octet-stream"),
            OctokitBatchFileRecord("2", "content://b", "app/chunk2.bin", 60L * 1024L * 1024L, "application/octet-stream"),
            OctokitBatchFileRecord("3", "content://c", "media/huge.iso", 105L * 1024L * 1024L, "application/octet-stream")
        )

        val (eligible, oversized, report) = queue.prepareEligibleAndLfsPartition(files)
        assertEquals(3, report.totalFiles)
        assertEquals(2, report.eligibleRegularGitFiles)
        assertEquals(1, report.requiresLfsCount)
        assertTrue(report.totalBatchBytes > 100L * 1024L * 1024L)
        assertFalse(report.withinRegularGitBlobLimits)
        assertEquals(2, eligible.size)
        assertEquals("root/app/chunk1.bin", eligible[0].finalPath)
        assertEquals(1, oversized.size)
        assertEquals("*.iso", report.candidates[0].recommendedPattern)
    }

    @Test
    fun stateStorePersistsAtomicallyAndRecoversInterruptedRunningTasks() {
        val tempDir = Files.createTempDirectory("octokit-state-test").toFile()
        try {
            val store = GitHubUploadStateStore(tempDir)
            val task = OctokitBatchTask(
                id = "octokit-task-1",
                owner = "octocat",
                repo = "demo",
                branch = "main",
                commitMessage = "feat: checkpoint",
                forcePush = false,
                isDryRun = false,
                status = "running",
                totalFiles = 2,
                completedFiles = 1,
                totalBytes = 2048L,
                uploadedBytes = 1024L,
                progressPercent = 50,
                currentPhase = "Uploading blobs",
                createdAt = 1000L,
                updatedAt = 2000L
            )
            val files = listOf(
                OctokitBatchFileRecord("f1", "content://1", "a.txt", 1024L, "text/plain", status = "success", blobSha = "sha-a"),
                OctokitBatchFileRecord("f2", "content://2", "b.txt", 1024L, "text/plain", status = "ready")
            )

            store.saveBundle(task, files)
            val loadedBundle = store.loadBundle("octokit-task-1")
            assertNotNull(loadedBundle)
            assertEquals("sha-a", loadedBundle!!.files[0].blobSha)

            val freshStore = GitHubUploadStateStore(tempDir)
            val recoveredList = freshStore.loadAllTasks()
            assertEquals(1, recoveredList.size)
            assertEquals("paused", recoveredList[0].status)
            assertTrue(recoveredList[0].wasRecoveredFromInterruption)
            assertNull(freshStore.loadBundle("missing-task"))
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun commitServicePartitionsHugeTreesAndValidatesPermissionsAndConflictsAgainstLocalServer() {
        val entries = (1..4_300).map { i ->
            OctokitTreeEntry(path = "src/dir-$i/file-$i.kt", sha = "a".repeat(40))
        }
        val chunks = GitHubCommitService.partitionTreeEntries(entries)
        assertTrue(chunks.size >= 3)
        assertEquals(4_300, chunks.sumOf { it.size })

        ServerSocket(0).use { server ->
            val port = server.localPort
            val serverThread = thread {
                repeat(4) {
                    server.accept().use { sock ->
                        val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
                        val requestLine = reader.readLine().orEmpty()
                        while (true) {
                            val line = reader.readLine() ?: break
                            if (line.isEmpty()) break
                        }
                        val body = when {
                            requestLine.contains("/repos/octocat/demo/git/ref/heads/main") ->
                                """{"object":{"sha":"remote-sha-999"}}"""
                            requestLine.contains("/git/commits/remote-sha-999") ->
                                """{"tree":{"sha":"tree-sha-888"}}"""
                            else ->
                                """{"private":false,"default_branch":"main","permissions":{"push":true}}"""
                        }
                        val response = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.toByteArray().size}\r\nConnection: close\r\n\r\n$body"
                        sock.getOutputStream().write(response.toByteArray())
                        sock.getOutputStream().flush()
                    }
                }
            }

            val svc = GitHubCommitService(apiBaseUrl = "http://127.0.0.1:$port")
            val validation = svc.validateRepositoryAndPermissions("dummy-token", "octocat", "demo", "main")
            assertTrue(validation.canPush)
            assertTrue(validation.branchExists)
            assertEquals("remote-sha-999", validation.headCommitSha)
            assertEquals("tree-sha-888", validation.baseTreeSha)

            val conflict = svc.checkBranchConflict("dummy-token", "octocat", "demo", "main", "older-sha-111", forcePush = false)
            assertTrue(conflict.hasConflict)
            serverThread.join(2000)
        }
    }
}
