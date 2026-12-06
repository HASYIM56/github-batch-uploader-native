package com.hasyim56.batchuploader.data

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "upload_tasks")
data class UploadTaskEntity(
    @PrimaryKey val id: String,
    val owner: String,
    val repo: String,
    val branch: String,
    val commitMessage: String,
    val basePath: String,
    val keepRootFolder: Boolean,
    val forcePush: Boolean,
    val isDryRun: Boolean,
    val status: String, // pending, running, paused, completed, failed, cancelled
    val totalFiles: Int,
    val completedFiles: Int,
    val failedFiles: Int,
    val totalBytes: Long,
    val uploadedBytes: Long,
    val progressPercent: Int,
    val currentPhase: String,
    val createdAt: Long,
    val updatedAt: Long,
    val commitSha: String?,
    val commitUrl: String?,
    val errorMessage: String?,
    val retryCount: Int,
    val wasRecoveredFromInterruption: Boolean,
    val requestedConcurrency: Int,
    val wifiOnly: Boolean,
    val batterySaver: Boolean,
    val autoRetryOnReconnect: Boolean,
    val maxRetries: Int,
    val useForegroundService: Boolean,
    @ColumnInfo(defaultValue = "streaming_rest") val transportMode: String = "streaming_rest",
    @ColumnInfo(defaultValue = "0") val remoteVerified: Boolean = false,
    val pendingCommitSha: String? = null,
    @ColumnInfo(defaultValue = "0") val averageSpeedBps: Long = 0L,
    val errorCode: String? = null,
    val sourceTreeUri: String? = null
)

@Entity(
    tableName = "upload_files",
    foreignKeys = [
        ForeignKey(
            entity = UploadTaskEntity::class,
            parentColumns = ["id"],
            childColumns = ["taskId"],
            onDelete = ForeignKey.CASCADE
        )
    ],
    indices = [Index(value = ["taskId"])]
)
data class UploadFileEntity(
    @PrimaryKey val id: String,
    val taskId: String,
    val uriString: String,
    val finalPath: String,
    val size: Long,
    val mimeType: String,
    val status: String, // ready, uploading, success, error, paused, cancelled
    val message: String,
    val blobSha: String?,
    val retryCount: Int,
    val stagingPath: String? = null,
    val checksumSha256: String? = null,
    val gitBlobSha: String? = null,
    @ColumnInfo(defaultValue = "0") val bytesUploaded: Long = 0L,
    @ColumnInfo(defaultValue = "QUEUED") val stage: String = "QUEUED",
    val errorCode: String? = null,
    @ColumnInfo(defaultValue = "") val sourceFileId: String = "",
    @ColumnInfo(defaultValue = "0") val hasPersistablePermission: Boolean = false
) {
    fun effectiveSourceFileId(): String =
        sourceFileId.ifBlank { id.substringAfter("::", id) }
}
