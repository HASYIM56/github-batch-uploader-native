package com.hasyim56.batchuploader

import com.hasyim56.batchuploader.data.UploadFileEntity
import com.hasyim56.batchuploader.data.UploadTaskEntity
import com.hasyim56.batchuploader.network.ErrorCategory
import com.hasyim56.batchuploader.network.RetryPolicy
import com.hasyim56.batchuploader.network.StreamAbortedByControlException
import com.hasyim56.batchuploader.network.StreamingBlobRequestBody
import com.hasyim56.batchuploader.saf.GitBlobHasher
import com.hasyim56.batchuploader.saf.SafStagingManager
import com.hasyim56.batchuploader.saf.SafUriAccessException
import com.hasyim56.batchuploader.saf.StagedFileMissingException
import com.hasyim56.batchuploader.saf.StagingAbortedException
import com.hasyim56.batchuploader.service.BatchUploadEventBus
import com.hasyim56.batchuploader.service.TaskExecutionRegistry
import okio.Buffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.nio.file.Files
import java.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

class SafStagingAndRecoveryUnitTest {

    @Test
    fun uploadFileEntity_isolatesPrimaryKeyPerTaskAndPreservesSourceFileId() {
        val rawId = "1796522099049-bf1thkz"
        val taskA = "task-1796522122564-qv4at"
        val taskB = "task-1796522356783-abcde"

        val entityA = UploadFileEntity(
            id = "$taskA::$rawId",
            taskId = taskA,
            uriString = "content://com.android.externalstorage.documents/document/a.txt",
            finalPath = "src/a.txt",
            size = 128L,
            mimeType = "text/plain",
            status = "ready",
            message = "Siap",
            blobSha = null,
            retryCount = 0,
            sourceFileId = rawId
        )
        val entityB = entityA.copy(
            id = "$taskB::$rawId",
            taskId = taskB
        )

        assertFalse("Primary keys across tasks must differ", entityA.id == entityB.id)
        assertEquals(rawId, entityA.effectiveSourceFileId())
        assertEquals(rawId, entityB.effectiveSourceFileId())

        // Legacy migrated row with empty sourceFileId and composite or plain PK
        val legacyPlain = entityA.copy(id = rawId, sourceFileId = "")
        assertEquals(rawId, legacyPlain.effectiveSourceFileId())
    }

    @Test
    fun stageStreamDirect_writesAtomicBinRemovesPartSupportsZeroBytesAndRestagesAfterMissingBin() {
        val rootDir = Files.createTempDirectory("staging-recovery-test-").toFile()
        try {
            val taskDir = File(rootDir, "task-1796522122564-qv4at")

            // 1. Zero-byte file staging
            val emptyRes = SafStagingManager.stageStreamDirect(
                taskDir = taskDir,
                fileId = "zero-byte-file",
                inputProvider = { ByteArrayInputStream(ByteArray(0)) },
                expectedSize = 0L
            )
            assertTrue(emptyRes.stagedFile.exists())
            assertEquals(0L, emptyRes.actualBytes)

            // 2. Non-empty file staging + verification + cache hit without re-reading provider
            val payload = ByteArray(140_005) { idx -> ((idx * 19 + 3) and 0xFF).toByte() }
            val openCount = AtomicInteger(0)
            val firstRes = SafStagingManager.stageStreamDirect(
                taskDir = taskDir,
                fileId = "1796522099049-bf1thkz",
                inputProvider = {
                    openCount.incrementAndGet()
                    ByteArrayInputStream(payload)
                },
                expectedSize = payload.size.toLong()
            )
            assertEquals(1, openCount.get())
            assertTrue(firstRes.stagedFile.exists())
            assertTrue(firstRes.stagedFile.name.endsWith(".bin"))
            assertEquals(0, taskDir.listFiles()?.count { it.name.endsWith(".part") } ?: 0)

            // Cache reuse when file exists and checksum matches
            val reusedRes = SafStagingManager.stageStreamDirect(
                taskDir = taskDir,
                fileId = "1796522099049-bf1thkz",
                inputProvider = {
                    openCount.incrementAndGet()
                    ByteArrayInputStream(payload)
                },
                expectedSize = payload.size.toLong(),
                previousSha256 = firstRes.sha256Hex
            )
            assertEquals(1, openCount.get())
            assertEquals(firstRes.sha256Hex, reusedRes.sha256Hex)

            // 3. Simulate missing .bin (e.g., background eviction) -> verifyExisting returns null and stage recovers it
            assertTrue(firstRes.stagedFile.delete())
            assertNull(
                SafStagingManager.verifyExistingStagedFile(
                    firstRes.stagedFile,
                    payload.size.toLong(),
                    firstRes.sha256Hex
                )
            )
            val recoveredRes = SafStagingManager.stageStreamDirect(
                taskDir = taskDir,
                fileId = "1796522099049-bf1thkz",
                inputProvider = {
                    openCount.incrementAndGet()
                    ByteArrayInputStream(payload)
                },
                expectedSize = payload.size.toLong(),
                previousSha256 = firstRes.sha256Hex
            )
            assertEquals(2, openCount.get())
            assertTrue(recoveredRes.stagedFile.exists())
            assertArrayEquals(payload, recoveredRes.stagedFile.readBytes())
        } finally {
            rootDir.deleteRecursively()
        }
    }

    @Test
    fun stageStreamDirect_abortRemovesPartFileAndPreservesExistingValidBin() {
        val rootDir = Files.createTempDirectory("staging-abort-test-").toFile()
        try {
            val taskDir = File(rootDir, "task-abort-preserve")
            val payload = "valid-existing-content".toByteArray()
            val firstRes = SafStagingManager.stageStreamDirect(
                taskDir = taskDir,
                fileId = "keep-me",
                inputProvider = { ByteArrayInputStream(payload) },
                expectedSize = payload.size.toLong()
            )
            assertTrue(firstRes.stagedFile.exists())

            // Trigger an aborted re-staging without previousSha256 (forcing re-stream)
            var aborted: Throwable? = null
            try {
                SafStagingManager.stageStreamDirect(
                    taskDir = taskDir,
                    fileId = "keep-me-2",
                    inputProvider = { ByteArrayInputStream(ByteArray(32_768) { 7 }) },
                    expectedSize = 32_768L,
                    isCancelled = { true }
                )
            } catch (t: Throwable) {
                aborted = t
            }
            assertTrue(aborted is StagingAbortedException)
            assertTrue("Original .bin must stay intact", firstRes.stagedFile.exists())
            assertEquals(0, taskDir.listFiles()?.count { it.name.endsWith(".part") } ?: 0)
        } finally {
            rootDir.deleteRecursively()
        }
    }

    @Test
    fun streamingBlobRequestBody_throwsStagedFileMissingAndNotMisclassifiedAsNetworkTransient() {
        val missingFile = File("/tmp/nonexistent-staging-${System.nanoTime()}-3bm0b72.bin")
        val body = StreamingBlobRequestBody(
            file = missingFile,
            base64NoWrapEncoder = { buf, offset, len ->
                val slice = if (offset == 0 && len == buf.size) buf else buf.copyOfRange(offset, offset + len)
                Base64.getEncoder().encode(slice)
            }
        )

        assertEquals(-1L, body.contentLength())

        var thrown: Throwable? = null
        try {
            body.writeTo(Buffer())
        } catch (t: Throwable) {
            thrown = t
        }

        assertNotNull(thrown)
        assertTrue(thrown is StagedFileMissingException)
        assertTrue(thrown!!.message!!.contains("File staging tidak ditemukan"))

        assertFalse(RetryPolicy.isTransientNetworkException(thrown))
        assertFalse(RetryPolicy.isTransientNetworkException(IOException("Wrapped failure", thrown)))
        assertFalse(RetryPolicy.isTransientNetworkException(StreamAbortedByControlException("Paused by user")))
        assertFalse(RetryPolicy.isTransientNetworkException(StagingAbortedException("Staging aborted")))
        assertFalse(
            RetryPolicy.isTransientNetworkException(
                SafUriAccessException(ErrorCategory.URI_PERMISSION_REVOKED, "Permission revoked")
            )
        )
        assertFalse(RetryPolicy.isTransientNetworkException(FileNotFoundException("ENOENT")))
        assertFalse(RetryPolicy.isTransientNetworkException(IOException("open failed: ENOENT (No such file or directory)")))
        assertFalse(RetryPolicy.isTransientNetworkException(SecurityException("Revoked")))
        assertTrue(RetryPolicy.isTransientNetworkException(SocketTimeoutException("timeout")))
        assertTrue(RetryPolicy.isTransientNetworkException(IOException("wrapped", UnknownHostException("offline"))))
    }

    @Test
    fun taskManifest_persistsAndRecovers239FileBatchWithPartialCheckpointsAtomically() {
        val rootDir = Files.createTempDirectory("manifest-recovery-test-").toFile()
        try {
            val taskId = "task-1796522122564-qv4at"
            val taskDir = File(rootDir, taskId)

            val files = (1..239).map { idx ->
                val rawId = "1796522099049-file-$idx"
                val done = idx <= 180
                UploadFileEntity(
                    id = "$taskId::$rawId",
                    taskId = taskId,
                    uriString = "content://com.android.externalstorage.documents/tree/primary%3AProject/document/primary%3AProject%2Ffile-$idx.kt",
                    finalPath = "Project/src/file-$idx.kt",
                    size = 2048L,
                    mimeType = "text/plain",
                    status = if (done) "success" else "paused",
                    message = if (done) "Blob siap" else "Siap dilanjutkan",
                    blobSha = if (done) "blob-sha-$idx" else null,
                    retryCount = if (idx == 181) 1 else 0,
                    stagingPath = File(taskDir, "$rawId.bin").absolutePath,
                    checksumSha256 = "sha256-$idx",
                    gitBlobSha = "gitsha-$idx",
                    bytesUploaded = if (done) 2048L else 0L,
                    stage = if (done) "SUCCEEDED" else "QUEUED",
                    errorCode = null,
                    sourceFileId = rawId,
                    hasPersistablePermission = true
                )
            }

            val task = UploadTaskEntity(
                id = taskId,
                owner = "hasyim56",
                repo = "demo",
                branch = "main",
                commitMessage = "Batch 239 files",
                basePath = "",
                keepRootFolder = true,
                forcePush = false,
                isDryRun = false,
                status = "paused",
                totalFiles = 239,
                completedFiles = 180,
                failedFiles = 0,
                totalBytes = 239L * 2048L,
                uploadedBytes = 180L * 2048L,
                progressPercent = 73,
                currentPhase = "Koneksi terputus — dijadwalkan ulang",
                createdAt = 1796522122564L,
                updatedAt = 1796522200000L,
                commitSha = null,
                commitUrl = null,
                errorMessage = null,
                retryCount = 1,
                wasRecoveredFromInterruption = true,
                requestedConcurrency = 4,
                wifiOnly = false,
                batterySaver = true,
                autoRetryOnReconnect = true,
                maxRetries = 3,
                useForegroundService = true,
                transportMode = "streaming_rest",
                remoteVerified = false,
                pendingCommitSha = null,
                averageSpeedBps = 512000L,
                errorCode = "RETRY_WAIT",
                sourceTreeUri = "content://com.android.externalstorage.documents/tree/primary%3AProject"
            )

            SafStagingManager.saveTaskManifestToDir(taskDir, task, files)
            assertTrue(File(taskDir, "manifest.json").exists())
            assertEquals(0, taskDir.listFiles()?.count { it.name.endsWith(".tmp") } ?: 0)

            val loaded = SafStagingManager.loadTaskManifestFromDir(taskDir)
            assertNotNull(loaded)
            assertEquals(taskId, loaded!!.task.id)
            assertEquals("RETRY_WAIT", loaded.task.errorCode)
            assertEquals(task.sourceTreeUri, loaded.task.sourceTreeUri)
            assertEquals(239, loaded.files.size)
            assertEquals(180, loaded.files.count { !it.blobSha.isNullOrBlank() })
            assertEquals(59, loaded.files.count { it.blobSha.isNullOrBlank() })
            assertEquals("blob-sha-180", loaded.files[179].blobSha)
            assertNull(loaded.files[180].blobSha)
            assertTrue(loaded.files[180].hasPersistablePermission)
        } finally {
            rootDir.deleteRecursively()
        }
    }

    @Test
    fun formatDiagnostics_redactsSensitiveTokensAndEmitsStructuredFields() {
        val diag = SafStagingManager.formatDiagnostics(
            taskId = "task-1796522122564-qv4at",
            fileId = "1796522099049-bf1thkz",
            uriString = "content://com.android.externalstorage.documents/tree/primary%3AFolder/document/secret-file.kt?access_token=ghp_1234567890",
            stagingPath = "/data/user/0/com.hasyim56.batchuploader/files/saf_staging/task-1/file.bin",
            permissionGranted = true,
            fileSize = 4096L,
            stage = "STAGING"
        )
        assertTrue(diag.contains("task=task-1796522122564-qv4at"))
        assertTrue(diag.contains("file=1796522099049-bf1thkz"))
        assertTrue(diag.contains("perm=persisted_or_readable"))
        assertTrue(diag.contains("size=4096"))
        assertTrue(diag.contains("stage=STAGING"))
        assertTrue(diag.contains("uri=content://com.android.externalstorage.documents/.../secret-file.kt"))
        assertFalse(diag.contains("access_token"))
        assertFalse(diag.contains("ghp_1234567890"))

        val revokedDiag = SafStagingManager.formatDiagnostics(
            taskId = "task-2",
            fileId = "f-2",
            uriString = "content://provider/doc?token=secret_123",
            stagingPath = null,
            permissionGranted = false,
            fileSize = 0L,
            stage = "STAGING"
        )
        assertTrue(revokedDiag.contains("perm=missing_or_revoked"))
        assertFalse(revokedDiag.contains("secret_123"))
    }

    @Test
    fun cleanupExpiredInRoot_preservesProtectedActiveAndPausedTaskDirectories() {
        val rootDir = Files.createTempDirectory("staging-ttl-test-").toFile()
        try {
            val pausedActiveDir = File(rootDir, "task-paused-keep").apply { mkdirs() }
            val activeBin = File(pausedActiveDir, "keep.bin").apply { writeText("keep") }
            val expiredDoneDir = File(rootDir, "task-done-purge").apply { mkdirs() }
            File(expiredDoneDir, "old.bin").writeText("purge")

            val oldTimestamp = System.currentTimeMillis() - (48L * 60L * 60L * 1000L)
            pausedActiveDir.setLastModified(oldTimestamp)
            expiredDoneDir.setLastModified(oldTimestamp)

            SafStagingManager.cleanupExpiredInRoot(
                root = rootDir,
                maxAgeMs = 24L * 60 * 60 * 1000L,
                protectedDirNames = setOf("task-paused-keep")
            )

            assertTrue("Protected paused task staging dir must never be purged", pausedActiveDir.exists())
            assertTrue("Protected paused task staging file must remain", activeBin.exists())
            assertFalse("Expired inactive task dir must be cleaned up", expiredDoneDir.exists())
        } finally {
            rootDir.deleteRecursively()
        }
    }

    @Test
    fun controlBus_clearPauseIfPresentDoesNotClobberPendingCancelAndRegistryIsIsolatedPerTask() {
        val taskPause = "task-control-pause-${System.nanoTime()}"
        val taskCancel = "task-control-cancel-${System.nanoTime()}"

        BatchUploadEventBus.requestPause(taskPause)
        assertEquals("pause", BatchUploadEventBus.getControlSignal(taskPause))
        BatchUploadEventBus.clearPauseIfPresent(taskPause)
        assertNull(BatchUploadEventBus.getControlSignal(taskPause))

        BatchUploadEventBus.requestCancel(taskCancel)
        BatchUploadEventBus.clearPauseIfPresent(taskCancel)
        assertEquals("cancel", BatchUploadEventBus.getControlSignal(taskCancel))
        BatchUploadEventBus.clearControl(taskCancel)

        assertFalse(TaskExecutionRegistry.isLocked(taskCancel))
        val m1 = TaskExecutionRegistry.mutexFor(taskCancel)
        val m2 = TaskExecutionRegistry.mutexFor(taskCancel)
        assertTrue(m1 === m2)
    }

    @Test
    fun concurrentStagingWorkers_neverCorruptSharedTaskDirectoryOrLeavePartFiles() {
        val rootDir = Files.createTempDirectory("staging-concurrent-").toFile()
        try {
            val taskDir = File(rootDir, "task-concurrent")
            val pool = Executors.newFixedThreadPool(4)
            val fileCount = 24
            val latch = CountDownLatch(fileCount)
            val failures = AtomicInteger(0)

            for (i in 0 until fileCount) {
                pool.submit {
                    try {
                        val data = "payload-$i-${"x".repeat(4096)}".toByteArray()
                        val res = SafStagingManager.stageStreamDirect(
                            taskDir = taskDir,
                            fileId = "1796522356783-file-$i",
                            inputProvider = { ByteArrayInputStream(data) },
                            expectedSize = data.size.toLong()
                        )
                        assertEquals(GitBlobHasher.computeSha256(res.stagedFile), res.sha256Hex)
                    } catch (_: Throwable) {
                        failures.incrementAndGet()
                    } finally {
                        latch.countDown()
                    }
                }
            }
            latch.await()
            pool.shutdownNow()

            assertEquals(0, failures.get())
            assertEquals(fileCount, taskDir.listFiles()?.count { it.name.endsWith(".bin") } ?: 0)
            assertEquals(0, taskDir.listFiles()?.count { it.name.endsWith(".part") } ?: 0)
        } finally {
            rootDir.deleteRecursively()
        }
    }
}
