package com.hasyim56.batchuploader.uploadmethod

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap

class GitHubBatchUploadForegroundService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var wakeLock: PowerManager.WakeLock? = null
    private var activeTaskId: String? = null
    private var job: Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val taskId = intent?.getStringExtra(EXTRA_TASK_ID)
        if (taskId.isNullOrBlank()) {
            stopSelf(startId)
            return START_NOT_STICKY
        }

        activeTaskId = taskId
        activeTasks.add(taskId)
        val initialNotif = GitHubBatchNotificationHelper.buildProgressNotification(
            context = this,
            taskId = taskId,
            progress = 0,
            title = "GitHub Batch Upload (Octokit.NET)",
            subtitle = "Menyiapkan transfer batch di latar belakang..."
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this,
                GitHubBatchNotificationHelper.FOREGROUND_NOTIFICATION_ID,
                initialNotif,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(GitHubBatchNotificationHelper.FOREGROUND_NOTIFICATION_ID, initialNotif)
        }

        acquireWakeLock(taskId)
        job?.cancel()
        job = scope.launch {
            try {
                val runner = GitHubTaskRunner(applicationContext)
                val outcome = runner.runTask(taskId) { pct, title, subtitle ->
                    GitHubBatchNotificationHelper.updateProgressNotification(
                        context = applicationContext,
                        taskId = taskId,
                        progress = pct,
                        title = title,
                        subtitle = subtitle
                    )
                }
                if (outcome == RunnerOutcome.RETRY_LATER) {
                    val stateStore = GitHubUploadStateStore(applicationContext)
                    val task = stateStore.loadBundle(taskId)?.task
                    if (task != null) {
                        GitHubBackgroundWorker.schedule(applicationContext, task.id, task.policy)
                    }
                }
            } finally {
                activeTasks.remove(taskId)
                releaseWakeLock()
                GitHubBatchNotificationHelper.cancelProgressNotification(applicationContext)
                try {
                    ServiceCompat.stopForeground(this@GitHubBatchUploadForegroundService, ServiceCompat.STOP_FOREGROUND_REMOVE)
                } catch (_: Exception) {
                    // Ignore foreground detach errors on service teardown
                }
                stopSelf(startId)
            }
        }
        return START_REDELIVER_INTENT
    }

    override fun onDestroy() {
        activeTaskId?.let { activeTasks.remove(it) }
        job?.cancel()
        scope.cancel()
        releaseWakeLock()
        super.onDestroy()
    }

    private fun acquireWakeLock(taskId: String) {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            wakeLock?.let { if (it.isHeld) it.release() }
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BatchUploader:OctokitWakeLock").apply {
                setReferenceCounted(false)
                acquire(20 * 60 * 1000L) // bounded 20 minutes max per Android policy
            }
        } catch (_: Exception) {
            // Best effort
        }
    }

    private fun releaseWakeLock() {
        try {
            wakeLock?.let { if (it.isHeld) it.release() }
            wakeLock = null
        } catch (_: Exception) {
            // Ignore
        }
    }

    companion object {
        const val EXTRA_TASK_ID = "extra_octokit_fgs_task_id"
        private val activeTasks: MutableSet<String> =
            Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>())

        fun isTaskActive(taskId: String): Boolean = activeTasks.contains(taskId)

        fun start(context: Context, taskId: String) {
            val intent = Intent(context, GitHubBatchUploadForegroundService::class.java).apply {
                putExtra(EXTRA_TASK_ID, taskId)
            }
            ContextCompat.startForegroundService(context, intent)
        }
    }
}
