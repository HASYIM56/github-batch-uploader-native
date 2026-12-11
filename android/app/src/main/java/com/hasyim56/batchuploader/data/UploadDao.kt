package com.hasyim56.batchuploader.data

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Update

@Dao
interface UploadDao {

    @Query("SELECT * FROM upload_tasks ORDER BY createdAt DESC LIMIT 50")
    suspend fun getAllTasks(): List<UploadTaskEntity>

    @Query("SELECT * FROM upload_tasks WHERE id = :taskId LIMIT 1")
    suspend fun getTaskById(taskId: String): UploadTaskEntity?

    @Query("SELECT id FROM upload_tasks WHERE status IN ('pending', 'running', 'paused')")
    suspend fun getActiveTaskIds(): List<String>

    @Query("SELECT id FROM upload_tasks WHERE status IN ('pending', 'running', 'paused', 'failed')")
    suspend fun getRecoverableTaskIds(): List<String>

    @Query("SELECT id FROM upload_tasks WHERE status IN ('completed', 'failed', 'cancelled')")
    suspend fun getFinishedTaskIds(): List<String>

    @Query("SELECT * FROM upload_tasks WHERE status = 'running'")
    suspend fun getRunningTasks(): List<UploadTaskEntity>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertTaskIgnore(task: UploadTaskEntity): Long

    @Update
    suspend fun updateTaskEntity(task: UploadTaskEntity)

    /**
     * Safe upsert that updates an existing parent row in place without triggering
     * SQLite's DELETE+INSERT semantics (which would fire ForeignKey ON DELETE CASCADE
     * and wipe all rows in upload_files for this taskId).
     */
    @Transaction
    suspend fun upsertTask(task: UploadTaskEntity) {
        val insertedRowId = insertTaskIgnore(task)
        if (insertedRowId == -1L) {
            updateTaskEntity(task)
        }
    }

    @Transaction
    suspend fun insertTaskWithFiles(task: UploadTaskEntity, files: List<UploadFileEntity>) {
        upsertTask(task)
        upsertFiles(files)
    }

    @Query("DELETE FROM upload_tasks WHERE id = :taskId")
    suspend fun deleteTask(taskId: String)

    @Query("DELETE FROM upload_tasks WHERE status IN ('completed', 'failed', 'cancelled')")
    suspend fun deleteFinishedTasks()

    @Query(
        "UPDATE upload_tasks SET status = :status, currentPhase = :phase, " +
            "wasRecoveredFromInterruption = :wasRecovered, updatedAt = :updatedAt WHERE id = :taskId"
    )
    suspend fun updateTaskStatusOnly(
        taskId: String,
        status: String,
        phase: String,
        updatedAt: Long,
        wasRecovered: Boolean = false
    )

    @Query(
        "UPDATE upload_tasks SET status = :status, currentPhase = :phase, errorCode = :errorCode, " +
            "wasRecoveredFromInterruption = :wasRecovered, updatedAt = :updatedAt WHERE id = :taskId"
    )
    suspend fun updateTaskStatusAndCode(
        taskId: String,
        status: String,
        phase: String,
        errorCode: String?,
        updatedAt: Long,
        wasRecovered: Boolean = false
    )

    @Query(
        "UPDATE upload_tasks SET status = :status, progressPercent = :progressPercent, " +
            "completedFiles = :completedFiles, failedFiles = :failedFiles, " +
            "currentPhase = :phase, updatedAt = :updatedAt WHERE id = :taskId"
    )
    suspend fun updateTaskProgress(
        taskId: String,
        status: String,
        progressPercent: Int,
        completedFiles: Int,
        failedFiles: Int,
        phase: String,
        updatedAt: Long
    )

    @Query(
        "UPDATE upload_tasks SET status = :status, progressPercent = :progressPercent, " +
            "completedFiles = :completedFiles, failedFiles = :failedFiles, " +
            "uploadedBytes = :uploadedBytes, averageSpeedBps = :averageSpeedBps, " +
            "currentPhase = :phase, updatedAt = :updatedAt WHERE id = :taskId"
    )
    suspend fun updateTaskByteProgress(
        taskId: String,
        status: String,
        progressPercent: Int,
        completedFiles: Int,
        failedFiles: Int,
        uploadedBytes: Long,
        averageSpeedBps: Long,
        phase: String,
        updatedAt: Long
    )

    @Query(
        "UPDATE upload_tasks SET pendingCommitSha = :pendingCommitSha, updatedAt = :updatedAt WHERE id = :taskId"
    )
    suspend fun updatePendingCommitSha(
        taskId: String,
        pendingCommitSha: String?,
        updatedAt: Long
    )

    @Query(
        "UPDATE upload_tasks SET status = 'paused', wasRecoveredFromInterruption = 1, " +
            "currentPhase = 'Terhenti saat aplikasi ditutup — siap dilanjutkan', updatedAt = :now " +
            "WHERE status = 'running'"
    )
    suspend fun recoverStaleRunningTasks(now: Long): Int

    @Query("SELECT * FROM upload_files WHERE taskId = :taskId ORDER BY finalPath ASC")
    suspend fun getFilesForTask(taskId: String): List<UploadFileEntity>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertFilesIgnore(files: List<UploadFileEntity>): List<Long>

    @Update
    suspend fun updateFileEntity(file: UploadFileEntity)

    @Transaction
    suspend fun upsertFiles(files: List<UploadFileEntity>) {
        if (files.isEmpty()) return
        val results = insertFilesIgnore(files)
        for (i in files.indices) {
            if (results.getOrNull(i) == -1L) {
                updateFileEntity(files[i])
            }
        }
    }

    @Query(
        "UPDATE upload_files SET status = :status, message = :message, blobSha = COALESCE(:blobSha, blobSha) " +
            "WHERE id = :fileId"
    )
    suspend fun updateFileStatus(
        fileId: String,
        status: String,
        message: String,
        blobSha: String? = null
    )

    @Query(
        "UPDATE upload_files SET stagingPath = :stagingPath, checksumSha256 = :checksumSha256, " +
            "gitBlobSha = :gitBlobSha, stage = :stage, message = :message WHERE id = :fileId"
    )
    suspend fun updateFileStaged(
        fileId: String,
        stagingPath: String?,
        checksumSha256: String?,
        gitBlobSha: String?,
        stage: String,
        message: String
    )

    @Query(
        "UPDATE upload_files SET status = :status, stage = :stage, message = :message, " +
            "bytesUploaded = :bytesUploaded, errorCode = :errorCode, " +
            "blobSha = COALESCE(:blobSha, blobSha) WHERE id = :fileId"
    )
    suspend fun updateFileDetailedProgress(
        fileId: String,
        status: String,
        stage: String,
        message: String,
        bytesUploaded: Long,
        errorCode: String? = null,
        blobSha: String? = null
    )

    @Query(
        "UPDATE upload_files SET status = :status, stage = :stage, message = :message, bytesUploaded = 0 " +
            "WHERE taskId = :taskId AND (blobSha IS NULL OR blobSha = '') AND status = 'uploading'"
    )
    suspend fun resetInFlightFilesOnPause(
        taskId: String,
        status: String,
        stage: String,
        message: String
    )

    @Query("UPDATE upload_files SET retryCount = retryCount + 1 WHERE id = :fileId")
    suspend fun incrementFileRetryCount(fileId: String)
}
