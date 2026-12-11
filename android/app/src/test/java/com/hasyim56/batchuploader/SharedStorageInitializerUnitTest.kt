package com.hasyim56.batchuploader

import com.hasyim56.batchuploader.storage.SharedStorageInitializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class SharedStorageInitializerUnitTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun createsDirectoryAndDummyFileWithExactTextWhenMissing() {
        val rootDir = tempFolder.newFolder("emulated_0")

        val status = SharedStorageInitializer.ensureDirectoryAndFileIdempotent(rootDir)
        assertEquals(SharedStorageInitializer.ProvisionStatus.CREATED_DIRECT, status)

        val expectedDir = File(rootDir, "HASYIM56-Batch-Github-Uploader")
        val expectedFile = File(expectedDir, "pesan.txt")

        assertTrue(expectedDir.isDirectory)
        assertTrue(expectedFile.isFile)
        assertEquals(
            "Gunakan seperlunya, tetap semangat ~HASYIM56",
            expectedFile.readText(Charsets.UTF_8)
        )
    }

    @Test
    fun isStrictlyIdempotentAndNeverOverwritesExistingUserContent() {
        val rootDir = tempFolder.newFolder("emulated_0")
        val targetDir = File(rootDir, "HASYIM56-Batch-Github-Uploader")
        assertTrue(targetDir.mkdirs())

        val userFile = File(targetDir, "pesan.txt")
        val customContent = "Catatan pengguna tersimpan"
        userFile.writeText(customContent, Charsets.UTF_8)

        val siblingFile = File(targetDir, "data.txt")
        siblingFile.writeText("important", Charsets.UTF_8)

        val status = SharedStorageInitializer.ensureDirectoryAndFileIdempotent(rootDir)
        assertEquals(SharedStorageInitializer.ProvisionStatus.ALREADY_EXISTS_DIRECT, status)
        assertEquals(customContent, userFile.readText(Charsets.UTF_8))
        assertEquals("important", siblingFile.readText(Charsets.UTF_8))
        assertEquals(2, targetDir.listFiles()?.size)
    }

    @Test
    fun skipsSafelyWhenTargetDirectoryPathIsOccupiedByFile() {
        val rootDir = tempFolder.newFolder("emulated_0")
        val conflictingFile = File(rootDir, "HASYIM56-Batch-Github-Uploader")
        conflictingFile.writeText("keep-me", Charsets.UTF_8)

        val status = SharedStorageInitializer.ensureDirectoryAndFileIdempotent(rootDir)
        assertEquals(SharedStorageInitializer.ProvisionStatus.SKIPPED_CONFLICT, status)
        assertTrue(conflictingFile.isFile)
        assertEquals("keep-me", conflictingFile.readText(Charsets.UTF_8))
    }
}
