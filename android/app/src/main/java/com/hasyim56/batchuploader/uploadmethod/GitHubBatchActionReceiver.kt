package com.hasyim56.batchuploader.uploadmethod

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class GitHubBatchActionReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val taskId = intent.getStringExtra(GitHubBatchNotificationHelper.EXTRA_TASK_ID) ?: return
        val appContext = context.applicationContext
        val pendingResult = goAsync()

        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                val stateStore = GitHubUploadStateStore(appContext)
                when (action) {
                    GitHubBatchNotificationHelper.ACTION_OCTOKIT_PAUSE -> {
                        GitHubBatchEventBridge.requestPause(taskId)
                        GitHubBackgroundWorker.cancel(appContext, taskId)
                        if (!GitHubBatchUploadForegroundService.isTaskActive(taskId)) {
                            stateStore.loadBundle(taskId)?.let { bundle ->
                                val updated = bundle.task.copy(
                                    status = "paused",
                                    currentPhase = "Dijeda oleh pengguna",
                                    updatedAt = System.currentTimeMillis()
                                )
                                stateStore.saveBundle(updated, bundle.files)
                                GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(updated))
                            }
                        }
                    }
                    GitHubBatchNotificationHelper.ACTION_OCTOKIT_CANCEL -> {
                        GitHubBatchEventBridge.requestCancel(taskId)
                        GitHubBackgroundWorker.cancel(appContext, taskId)
                        GitHubBatchNotificationHelper.cancelProgressNotification(appContext)
                        if (!GitHubBatchUploadForegroundService.isTaskActive(taskId)) {
                            stateStore.loadBundle(taskId)?.let { bundle ->
                                val updated = bundle.task.copy(
                                    status = "cancelled",
                                    progressPercent = 0,
                                    currentPhase = "Dibatalkan oleh pengguna",
                                    updatedAt = System.currentTimeMillis()
                                )
                                stateStore.saveBundle(updated, bundle.files)
                                GitHubUploadQueue().cleanupTaskStagingDir(appContext, taskId)
                                GitHubBatchEventBridge.emit(OctokitBusEvent.TaskProgress(updated))
                            }
                        }
                    }
                }
            } finally {
                pendingResult.finish()
            }
        }
    }
}
