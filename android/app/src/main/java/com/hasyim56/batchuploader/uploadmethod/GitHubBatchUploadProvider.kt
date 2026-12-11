package com.hasyim56.batchuploader.uploadmethod

import android.content.Context
import android.net.Uri
import com.hasyim56.batchuploader.saf.SafFileScanner
import com.hasyim56.batchuploader.security.SecureTokenStore

/**
 * Isolated IGitHubUploadProvider implementation for "GitHub Batch Upload (Octokit.NET)"
 * on Android Native. Schedules active foreground transfers via GitHubBatchUploadForegroundService
 * with WorkManager (GitHubBackgroundWorker) recovery fallback under OS background restrictions.
 */
class GitHubBatchUploadProvider(
    private val context: Context,
    private val stateStore: GitHubUploadStateStore = GitHubUploadStateStore(context),
    private val queue: GitHubUploadQueue = GitHubUploadQueue(),
    private val tokenStore: SecureTokenStore = SecureTokenStore(context)
) : IGitHubUploadProvider {

    override val descriptor: UploadMethodDescriptor = UploadMethodResolver.OCTOKIT_NET_DESCRIPTOR

    override fun evaluateBatch(files: List<OctokitBatchFileRecord>): LfsAdvisoryReport {
        return queue.evaluateBatch(files)
    }

    override suspend fun enqueueUpload(
        task: OctokitBatchTask,
        files: List<OctokitBatchFileRecord>
    ): OctokitStartScheduleResult {
        val (eligible, oversized, report) = queue.prepareEligibleAndLfsPartition(files)

        for (item in eligible) {
            try {
                if (item.uriString.isNotBlank()) {
                    SafFileScanner.takePersistableReadPermission(context, Uri.parse(item.uriString))
                }
                if (!item.sourceTreeUri.isNullOrBlank()) {
                    SafFileScanner.takePersistableReadPermission(context, Uri.parse(item.sourceTreeUri))
                }
            } catch (_: Exception) {
                // Best effort persistable URI retention
            }
        }

        if (oversized.isNotEmpty()) {
            GitHubBatchEventBridge.emit(
                OctokitBusEvent.Log(
                    "[Octokit.NET LFS Guard] ${oversized.size} file >= 100 MiB melewati batas blob Git reguler dan memerlukan Git LFS.",
                    "warn"
                )
            )
        }

        require(eligible.isNotEmpty()) {
            "Tidak ada file valid (< 100 MiB) untuk diproses oleh GitHub Batch Upload (Octokit.NET)."
        }

        val enrichedTask = task.copy(
            totalFiles = eligible.size,
            failedFiles = oversized.size,
            totalBytes = eligible.sumOf { it.size.coerceAtLeast(0L) },
            lfsReport = report,
            updatedAt = System.currentTimeMillis()
        )
        stateStore.saveBundle(enrichedTask, eligible)

        val mode = startBackgroundExecution(enrichedTask)
        val savedTask = enrichedTask.copy(executionMode = mode)
        stateStore.saveBundle(savedTask, eligible)
        GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(savedTask))

        return OctokitStartScheduleResult(task = savedTask, executionMode = mode)
    }

    override suspend fun pauseTask(taskId: String): Boolean {
        GitHubBatchEventBridge.requestPause(taskId)
        GitHubBackgroundWorker.cancel(context, taskId)
        val bundle = stateStore.loadBundle(taskId)
        if (bundle != null && !GitHubBatchUploadForegroundService.isTaskActive(taskId)) {
            val paused = bundle.task.copy(
                status = "paused",
                currentPhase = "Dijeda oleh pengguna",
                updatedAt = System.currentTimeMillis()
            )
            stateStore.saveBundle(paused, bundle.files)
            GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(paused))
        }
        return true
    }

    override suspend fun resumeTask(taskId: String): Boolean {
        val bundle = stateStore.loadBundle(taskId) ?: return false
        if (bundle.task.status == "cancelled" || (bundle.task.status == "completed" && bundle.task.remoteVerified)) {
            return false
        }
        GitHubBatchEventBridge.clearPauseIfPresent(taskId)
        val resumed = bundle.task.copy(
            status = "pending",
            wasRecoveredFromInterruption = false,
            errorMessage = null,
            currentPhase = "Melanjutkan antrean GitHub Batch Upload (Octokit.NET)...",
            updatedAt = System.currentTimeMillis()
        )
        stateStore.saveBundle(resumed, bundle.files)
        startBackgroundExecution(resumed)
        return true
    }

    override suspend fun retryTask(taskId: String): Boolean {
        val bundle = stateStore.loadBundle(taskId) ?: return false
        GitHubBatchEventBridge.clearControl(taskId)
        val retried = bundle.task.copy(
            status = "pending",
            retryCount = bundle.task.retryCount + 1,
            wasRecoveredFromInterruption = false,
            errorMessage = null,
            currentPhase = "Mencoba ulang antrean GitHub Batch Upload (Octokit.NET)...",
            updatedAt = System.currentTimeMillis()
        )
        stateStore.saveBundle(retried, bundle.files)
        startBackgroundExecution(retried)
        return true
    }

    override suspend fun cancelTask(taskId: String): Boolean {
        GitHubBatchEventBridge.requestCancel(taskId)
        GitHubBackgroundWorker.cancel(context, taskId)
        GitHubBatchNotificationHelper.cancelProgressNotification(context)
        val bundle = stateStore.loadBundle(taskId)
        if (bundle != null && !GitHubBatchUploadForegroundService.isTaskActive(taskId)) {
            val cancelled = bundle.task.copy(
                status = "cancelled",
                progressPercent = 0,
                currentPhase = "Dibatalkan oleh pengguna",
                updatedAt = System.currentTimeMillis()
            )
            stateStore.saveBundle(cancelled, bundle.files)
            queue.cleanupTaskStagingDir(context, taskId)
            GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(cancelled))
        }
        return true
    }

    override suspend fun listTasks(): List<OctokitBatchTask> {
        return stateStore.loadAllTasks()
    }

    override suspend fun clearFinishedTasks() {
        stateStore.clearFinishedTasks()
    }

    fun saveTokenSecureIfProvided(token: String?) {
        if (!token.isNullOrBlank()) {
            tokenStore.saveToken(token)
        }
    }

    private fun startBackgroundExecution(task: OctokitBatchTask): String {
        if (task.policy.useForegroundService) {
            return try {
                GitHubBatchUploadForegroundService.start(context, task.id)
                "foreground_service"
            } catch (_: Exception) {
                GitHubBackgroundWorker.schedule(context, task.id, task.policy)
                "workmanager"
            }
        }
        GitHubBackgroundWorker.schedule(context, task.id, task.policy)
        return "workmanager"
    }
}
