package com.hasyim56.batchuploader.gitreset

enum class GitResetStage {
    IDLE,
    VALIDATING,
    CHECKOUT_ORPHAN,
    STAGING_ALL,
    COMMITTING,
    VALIDATING_COMMIT,
    DELETING_OLD_BRANCH,
    RENAMING_BRANCH,
    AWAITING_CONFIRMATION,
    PUSHING_FORCE_WITH_LEASE,
    VERIFYING_REMOTE,
    COMPLETED,
    FAILED,
    CANCELLED
}

enum class GitHistoryResetErrorCode {
    SWITCH_DISABLED,
    ALREADY_RUNNING,
    INVALID_REPOSITORY,
    EMPTY_WORKING_TREE,
    MERGE_CONFLICT_ACTIVE,
    MISSING_REMOTE_ORIGIN,
    AUTH_FAILED,
    REMOTE_CONFLICT,
    BRANCH_MIGRATION_FAILED,
    CONFIRMATION_REQUIRED,
    CONFIRMATION_MISMATCH,
    ORPHAN_BRANCH_EXISTS,
    GIT_COMMAND_FAILED
}

class GitHistoryResetException(
    val errorCode: GitHistoryResetErrorCode,
    override val message: String,
    cause: Throwable? = null
) : RuntimeException(message, cause)

data class GitAuthCredentials(
    val username: String = "x-access-token",
    val token: String
)

data class GitHistoryResetConfig(
    val enabled: Boolean = false,
    val targetBranch: String = DEFAULT_TARGET_BRANCH,
    val orphanBranchName: String = DEFAULT_ORPHAN_BRANCH,
    val commitMessage: String = DEFAULT_COMMIT_MESSAGE,
    val localRepoPath: String = "",
    val lastUpdatedAt: Long = 0L,
    val lastResetCommitSha: String? = null,
    val lastResetAt: Long? = null,
    val lastResetSummary: String? = null
) {
    companion object {
        const val DEFAULT_TARGET_BRANCH = "main"
        const val DEFAULT_ORPHAN_BRANCH = "latest_branch"
        const val DEFAULT_COMMIT_MESSAGE = "chore: initial commit (reset total riwayat Git)"
    }
}

data class GitRepoInspectionReport(
    val repositoryPath: String,
    val isValidGitRepo: Boolean,
    val isBare: Boolean,
    val currentBranch: String?,
    val headCommitSha: String?,
    val hasMainBranch: Boolean,
    val mainBranchSha: String?,
    val hasOrphanBranchCollision: Boolean,
    val workingTreeFileCount: Int,
    val uncommittedChangesCount: Int,
    val untrackedCount: Int,
    val conflictingCount: Int,
    val hasRemoteOrigin: Boolean,
    val remoteOriginUrl: String?,
    val remoteAccessible: Boolean?,
    val remoteMainSha: String?,
    val hasAuthenticationToken: Boolean,
    val canProceed: Boolean,
    val warnings: List<String>,
    val blockingReasons: List<String>
)

data class GitPreparedResetSession(
    val sessionId: String,
    val confirmationToken: String,
    val repositoryPath: String,
    val orphanBranchName: String,
    val targetBranch: String,
    val remoteOriginUrl: String,
    val oldLocalMainSha: String?,
    val oldHeadBranch: String?,
    val oldHeadSha: String?,
    val expectedRemoteMainSha: String?,
    val newCommitSha: String,
    val stagedFilesCount: Int,
    val workingTreeFilesBefore: Int,
    val workingTreeFilesAfter: Int,
    val mainBranchExisted: Boolean,
    val uncommittedMergedCount: Int,
    val createdAtMs: Long
)

data class GitResetExecutionResult(
    val success: Boolean,
    val stage: GitResetStage,
    val sessionId: String,
    val repositoryPath: String,
    val targetBranch: String,
    val orphanBranchName: String,
    val previousMainSha: String?,
    val newCommitSha: String?,
    val remoteOriginUrl: String?,
    val remoteVerified: Boolean,
    val filesPreservedCount: Int,
    val logs: List<String>,
    val message: String
)

data class GitResetStatusSnapshot(
    val enabled: Boolean,
    val isRunning: Boolean,
    val stage: GitResetStage,
    val progressPercent: Int,
    val currentMessage: String,
    val pendingConfirmation: GitPreparedResetSession?,
    val lastErrorCode: GitHistoryResetErrorCode?,
    val lastErrorMessage: String?
)
