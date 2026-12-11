package com.hasyim56.batchuploader.uploadmethod

enum class UploadMethodId(val wireId: String, val displayName: String) {
    LEGACY_DEFAULT("legacy_default", "Default Batch Upload (Legacy)"),
    GITHUB_BATCH_OCTOKIT_NET("github_batch_octokit_net", "GitHub Batch Upload (Octokit.NET)");

    companion object {
        fun fromWireId(raw: String?): UploadMethodId {
            return if (raw == GITHUB_BATCH_OCTOKIT_NET.wireId) {
                GITHUB_BATCH_OCTOKIT_NET
            } else {
                LEGACY_DEFAULT
            }
        }
    }
}

data class UploadMethodDescriptor(
    val id: UploadMethodId,
    val displayName: String,
    val runtimeNote: String,
    val isDefault: Boolean,
    val singleFileHardLimitBytes: Long = 100L * 1024L * 1024L,
    val recommendedBatchTargetBytes: Long = 100L * 1024L * 1024L
)

data class LfsCandidate(
    val finalPath: String,
    val sizeBytes: Long,
    val recommendedPattern: String
)

data class LfsAdvisoryReport(
    val totalFiles: Int,
    val eligibleRegularGitFiles: Int,
    val requiresLfsCount: Int,
    val totalBatchBytes: Long,
    val withinRegularGitBlobLimits: Boolean,
    val candidates: List<LfsCandidate>
)

data class OctokitBatchPolicy(
    val wifiOnly: Boolean = false,
    val batterySaver: Boolean = true,
    val autoRetryOnReconnect: Boolean = true,
    val maxRetries: Int = 4,
    val concurrency: Int = 3,
    val useForegroundService: Boolean = true
)

data class OctokitBatchFileRecord(
    val id: String,
    val uriString: String,
    val finalPath: String,
    val size: Long,
    val mimeType: String,
    val status: String = "ready", // ready | uploading | success | error | paused | cancelled
    val blobSha: String? = null,
    val encodingUsed: String? = null,
    val checksumSha256: String? = null,
    val bytesUploaded: Long = 0L,
    val retryCount: Int = 0,
    val hasPersistablePermission: Boolean = false,
    val sourceTreeUri: String? = null,
    val stagedTempFilePath: String? = null,
    val message: String = "Siap diantrekan"
)

data class OctokitBatchTask(
    val id: String,
    val methodId: UploadMethodId = UploadMethodId.GITHUB_BATCH_OCTOKIT_NET,
    val owner: String,
    val repo: String,
    val branch: String,
    val commitMessage: String,
    val forcePush: Boolean,
    val isDryRun: Boolean,
    val status: String = "pending", // pending | running | paused | completed | failed | cancelled
    val totalFiles: Int,
    val completedFiles: Int = 0,
    val failedFiles: Int = 0,
    val totalBytes: Long,
    val uploadedBytes: Long = 0L,
    val progressPercent: Int = 0,
    val currentPhase: String = "Menyiapkan antrean...",
    val createdAt: Long,
    val updatedAt: Long,
    val expectedParentSha: String? = null,
    val commitSha: String? = null,
    val commitUrl: String? = null,
    val errorMessage: String? = null,
    val retryCount: Int = 0,
    val speedBytesPerSec: Long = 0L,
    val etaSeconds: Long? = null,
    val remoteVerified: Boolean = false,
    val wasRecoveredFromInterruption: Boolean = false,
    val executionMode: String = "android_foreground_service",
    val policy: OctokitBatchPolicy = OctokitBatchPolicy(),
    val lfsReport: LfsAdvisoryReport? = null
)

data class OctokitStartScheduleResult(
    val task: OctokitBatchTask,
    val executionMode: String
)

interface IGitHubUploadProvider {
    val descriptor: UploadMethodDescriptor
    fun evaluateBatch(files: List<OctokitBatchFileRecord>): LfsAdvisoryReport
    suspend fun enqueueUpload(
        task: OctokitBatchTask,
        files: List<OctokitBatchFileRecord>
    ): OctokitStartScheduleResult
    suspend fun pauseTask(taskId: String): Boolean
    suspend fun resumeTask(taskId: String): Boolean
    suspend fun retryTask(taskId: String): Boolean
    suspend fun cancelTask(taskId: String): Boolean
    suspend fun listTasks(): List<OctokitBatchTask>
    suspend fun clearFinishedTasks()
}
