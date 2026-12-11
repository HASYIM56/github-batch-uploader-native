package com.hasyim56.batchuploader.gitreset

import android.content.Context
import android.content.SharedPreferences

interface GitResetConfigRepository {
    fun loadConfig(): GitHistoryResetConfig
    fun setEnabled(enabled: Boolean): GitHistoryResetConfig
    fun updateConfig(
        enabled: Boolean? = null,
        targetBranch: String? = null,
        commitMessage: String? = null,
        localRepoPath: String? = null
    ): GitHistoryResetConfig
    fun recordLastReset(commitSha: String, summary: String): GitHistoryResetConfig
}

/**
 * Persists the Enable/Disable switch and preferences for Complete Git Commit History Reset.
 * Default state is strictly DISABLED (`enabled = false`) so existing batch uploader behavior
 * never changes unless explicitly enabled by the user.
 */
class GitHistoryResetConfigStore(context: Context) : GitResetConfigRepository {

    private val prefs: SharedPreferences = context.applicationContext.getSharedPreferences(
        PREF_NAME,
        Context.MODE_PRIVATE
    )

    @Synchronized
    override fun loadConfig(): GitHistoryResetConfig {
        val rawTarget = prefs.getString(KEY_TARGET_BRANCH, GitHistoryResetConfig.DEFAULT_TARGET_BRANCH)
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?: GitHistoryResetConfig.DEFAULT_TARGET_BRANCH
        val rawOrphan = prefs.getString(KEY_ORPHAN_BRANCH, GitHistoryResetConfig.DEFAULT_ORPHAN_BRANCH)
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?: GitHistoryResetConfig.DEFAULT_ORPHAN_BRANCH
        val rawCommitMsg = prefs.getString(KEY_COMMIT_MESSAGE, GitHistoryResetConfig.DEFAULT_COMMIT_MESSAGE)
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?: GitHistoryResetConfig.DEFAULT_COMMIT_MESSAGE

        return GitHistoryResetConfig(
            enabled = prefs.getBoolean(KEY_ENABLED, false),
            targetBranch = rawTarget,
            orphanBranchName = rawOrphan,
            commitMessage = rawCommitMsg,
            localRepoPath = prefs.getString(KEY_LOCAL_REPO_PATH, "").orEmpty(),
            lastUpdatedAt = prefs.getLong(KEY_LAST_UPDATED_AT, 0L),
            lastResetCommitSha = prefs.getString(KEY_LAST_RESET_SHA, null),
            lastResetAt = prefs.getLong(KEY_LAST_RESET_AT, 0L).takeIf { it > 0L },
            lastResetSummary = prefs.getString(KEY_LAST_RESET_SUMMARY, null)
        )
    }

    @Synchronized
    override fun setEnabled(enabled: Boolean): GitHistoryResetConfig {
        val now = System.currentTimeMillis()
        prefs.edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putLong(KEY_LAST_UPDATED_AT, now)
            .commit()
        return loadConfig()
    }

    @Synchronized
    override fun updateConfig(
        enabled: Boolean?,
        targetBranch: String?,
        commitMessage: String?,
        localRepoPath: String?
    ): GitHistoryResetConfig {
        val now = System.currentTimeMillis()
        val editor = prefs.edit().putLong(KEY_LAST_UPDATED_AT, now)
        if (enabled != null) {
            editor.putBoolean(KEY_ENABLED, enabled)
        }
        if (targetBranch != null) {
            val cleanBranch = targetBranch.trim().ifEmpty { GitHistoryResetConfig.DEFAULT_TARGET_BRANCH }
            editor.putString(KEY_TARGET_BRANCH, cleanBranch)
        }
        if (commitMessage != null) {
            val cleanMsg = commitMessage.trim().ifEmpty { GitHistoryResetConfig.DEFAULT_COMMIT_MESSAGE }
            editor.putString(KEY_COMMIT_MESSAGE, cleanMsg)
        }
        if (localRepoPath != null) {
            editor.putString(KEY_LOCAL_REPO_PATH, localRepoPath.trim())
        }
        editor.commit()
        return loadConfig()
    }

    @Synchronized
    override fun recordLastReset(commitSha: String, summary: String): GitHistoryResetConfig {
        val now = System.currentTimeMillis()
        prefs.edit()
            .putString(KEY_LAST_RESET_SHA, commitSha)
            .putLong(KEY_LAST_RESET_AT, now)
            .putString(KEY_LAST_RESET_SUMMARY, summary)
            .putLong(KEY_LAST_UPDATED_AT, now)
            .commit()
        return loadConfig()
    }

    companion object {
        private const val PREF_NAME = "gh_batch_uploader_git_reset_prefs"
        private const val KEY_ENABLED = "git_orphan_reset_enabled"
        private const val KEY_TARGET_BRANCH = "git_orphan_target_branch"
        private const val KEY_ORPHAN_BRANCH = "git_orphan_branch_name"
        private const val KEY_COMMIT_MESSAGE = "git_orphan_commit_message"
        private const val KEY_LOCAL_REPO_PATH = "git_orphan_local_repo_path"
        private const val KEY_LAST_UPDATED_AT = "git_orphan_last_updated_at"
        private const val KEY_LAST_RESET_SHA = "git_orphan_last_reset_sha"
        private const val KEY_LAST_RESET_AT = "git_orphan_last_reset_at"
        private const val KEY_LAST_RESET_SUMMARY = "git_orphan_last_reset_summary"
    }
}
