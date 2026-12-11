package com.hasyim56.batchuploader.service

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.ServiceCompat
import com.hasyim56.batchuploader.data.AppDatabase
import com.hasyim56.batchuploader.notification.AppNotificationManager
import com.hasyim56.batchuploader.notification.NotificationPolicy
import com.hasyim56.batchuploader.saf.SafStagingManager
import com.hasyim56.batchuploader.worker.BatchUploadWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap

class BatchUploadForegroundService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var wakeLock: PowerManager.WakeLock? = null
    private val activeTaskIds: MutableSet<String> =
        Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>())

    override fun onCreate() {
        super.onCreate()
        ensureChannel(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        val taskId = intent?.getStringExtra(EXTRA_TASK_ID)
        val triggeredByUserResume = intent?.getBooleanExtra(EXTRA_TRIGGERED_BY_USER_RESUME, true) ?: true

        when (action) {
            ACTION_PAUSE -> {
                if (!taskId.isNullOrBlank()) {
                    BatchUploadEventBus.requestPause(taskId)
                    BatchUploadWorker.cancel(applicationContext, taskId)
                    if (!activeTaskIds.contains(taskId)) {
                        serviceScope.launch(Dispatchers.IO) {
                            val dao = AppDatabase.getInstance(applicationContext).uploadDao()
                            val task = dao.getTaskById(taskId)
                            if (task != null && (task.status == "pending" || task.status == "running")) {
                                dao.updateTaskStatusAndCode(
                                    taskId = taskId,
                                    status = "paused",
                                    phase = "Dijeda oleh pengguna",
                                    errorCode = BatchUploadExecutor.ERROR_CODE_USER_PAUSED,
                                    updatedAt = System.currentTimeMillis()
                                )
                                val files = dao.getFilesForTask(taskId)
                                if (files.isNotEmpty()) {
                                    SafStagingManager.saveTaskManifest(
                                        applicationContext,
                                        task.copy(
                                            status = "paused",
                                            currentPhase = "Dijeda oleh pengguna",
                                            errorCode = BatchUploadExecutor.ERROR_CODE_USER_PAUSED,
                                            updatedAt = System.currentTimeMillis()
                                        ),
                                        files
                                    )
                                }
                                BatchUploadEventBus.emit(
                                    UploadBusEvent.TaskProgress(
                                        taskId = taskId,
                                        status = "paused",
                                        progressPercent = task.progressPercent,
                                        completedFiles = task.completedFiles,
                                        failedFiles = task.failedFiles,
                                        currentPhase = "Dijeda oleh pengguna",
                                        uploadedBytes = task.uploadedBytes,
                                        totalBytes = task.totalBytes,
                                        stage = "QUEUED",
                                        errorCode = BatchUploadExecutor.ERROR_CODE_USER_PAUSED
                                    )
                                )
                            }
                            if (activeTaskIds.isEmpty()) {
                                launch(Dispatchers.Main.immediate) { stopIfIdle() }
                            }
                        }
                    }
                }
                return START_NOT_STICKY
            }
            ACTION_CANCEL -> {
                if (!taskId.isNullOrBlank()) {
                    BatchUploadEventBus.requestCancel(taskId)
                    BatchUploadWorker.cancel(applicationContext, taskId)
                    if (!activeTaskIds.contains(taskId)) {
                        serviceScope.launch(Dispatchers.IO) {
                            val dao = AppDatabase.getInstance(applicationContext).uploadDao()
                            val task = dao.getTaskById(taskId)
                            if (task != null && task.status != "completed" && task.status != "cancelled") {
                                dao.updateTaskStatusAndCode(
                                    taskId = taskId,
                                    status = "cancelled",
                                    phase = "Dibatalkan oleh pengguna",
                                    errorCode = null,
                                    updatedAt = System.currentTimeMillis()
                                )
                                BatchUploadEventBus.emit(
                                    UploadBusEvent.TaskProgress(
                                        taskId = taskId,
                                        status = "cancelled",
                                        progressPercent = 0,
                                        completedFiles = task.completedFiles,
                                        failedFiles = task.failedFiles,
                                        currentPhase = "Dibatalkan oleh pengguna",
                                        uploadedBytes = task.uploadedBytes,
                                        totalBytes = task.totalBytes,
                                        stage = "CANCELLED"
                                    )
                                )
                            }
                            if (!TaskExecutionRegistry.isLocked(taskId)) {
                                SafStagingManager.cleanupTaskStaging(applicationContext, taskId)
                            }
                            if (activeTaskIds.isEmpty()) {
                                launch(Dispatchers.Main.immediate) { stopIfIdle() }
                            }
                        }
                    }
                }
                return START_NOT_STICKY
            }
        }

        if (taskId.isNullOrBlank()) {
            stopIfIdle()
            return START_NOT_STICKY
        }

        if (!activeTaskIds.add(taskId)) {
            // Task is already executing in this service instance; do not spawn a duplicate coroutine.
            return START_NOT_STICKY
        }
        globalActiveTaskIds.add(taskId)

        val initialNotif = buildNotification(
            context = this,
            taskId = taskId,
            progress = 0,
            title = "GitHub Batch Uploader",
            subtitle = "Memulai sinkronisasi latar belakang..."
        )

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    initialNotif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                startForeground(NOTIFICATION_ID, initialNotif)
            }
        } catch (_: Exception) {
            // Best-effort foreground promotion
        }

        acquireWakeLock()

        serviceScope.launch {
            try {
                val dao = AppDatabase.getInstance(applicationContext).uploadDao()
                val current = dao.getTaskById(taskId)
                if (current != null && (current.status == "cancelled" ||
                        (current.status == "completed" && current.remoteVerified))
                ) {
                    return@launch
                }

                val executor = BatchUploadExecutor(applicationContext)
                val outcome = executor.executeTask(
                    taskId = taskId,
                    triggeredByUserResume = triggeredByUserResume
                ) { pct, title, subtitle ->
                    notifyProgressSafe(taskId, pct, title, subtitle)
                }

                val repoLabel = current?.let { "${it.owner}/${it.repo}" } ?: "GitHub Repository"
                when (outcome) {
                    is ExecutionOutcome.Completed -> {
                        AppNotificationManager.notifyUploadCompleted(
                            context = applicationContext,
                            taskId = taskId,
                            repoLabel = repoLabel,
                            commitSha = outcome.commitSha,
                            commitUrl = outcome.commitUrl,
                            isDryRun = outcome.commitSha == "dry-run"
                        )
                    }
                    is ExecutionOutcome.RetryNeeded -> {
                        val task = dao.getTaskById(taskId)
                        if (task != null &&
                            task.status != "cancelled" &&
                            task.errorCode != BatchUploadExecutor.ERROR_CODE_USER_PAUSED
                        ) {
                            BatchUploadWorker.schedule(
                                context = applicationContext,
                                taskId = taskId,
                                wifiOnly = task.wifiOnly,
                                batterySaver = task.batterySaver,
                                replaceExisting = true,
                                triggeredByUserResume = false
                            )
                            AppNotificationManager.notifyUploadRetryWaiting(
                                context = applicationContext,
                                taskId = taskId,
                                repoLabel = "${task.owner}/${task.repo}",
                                reason = outcome.reason
                            )
                        }
                    }
                    is ExecutionOutcome.Failed -> {
                        AppNotificationManager.notifyUploadFailed(
                            context = applicationContext,
                            taskId = taskId,
                            repoLabel = repoLabel,
                            errorMessage = outcome.errorMessage
                        )
                    }
                    is ExecutionOutcome.Cancelled -> {
                        AppNotificationManager.cancelTaskNotifications(applicationContext, taskId)
                    }
                    else -> Unit
                }
            } finally {
                activeTaskIds.remove(taskId)
                globalActiveTaskIds.remove(taskId)
                stopIfIdle(startId)
            }
        }

        return START_REDELIVER_INTENT
    }

    @SuppressLint("MissingPermission")
    private fun notifyProgressSafe(taskId: String, pct: Int, title: String, subtitle: String) {
        if (!AppNotificationManager.hasPostNotificationPermission(applicationContext)) return
        try {
            val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            mgr.notify(
                NOTIFICATION_ID,
                buildNotification(applicationContext, taskId, pct, title, subtitle)
            )
        } catch (_: SecurityException) {
            // Ignore missing POST_NOTIFICATIONS runtime grant
        } catch (_: Exception) {
            // Ignore transient notification manager errors
        }
    }

    private fun stopIfIdle(startId: Int? = null) {
        if (activeTaskIds.isNotEmpty()) return
        releaseWakeLock()
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {
            // Ignore
        }
        if (startId != null) {
            stopSelf(startId)
        } else {
            stopSelf()
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        for (id in activeTaskIds) {
            globalActiveTaskIds.remove(id)
        }
        activeTaskIds.clear()
        releaseWakeLock()
        serviceScope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun acquireWakeLock() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BatchUploader:UploadWakeLock")
                wakeLock?.setReferenceCounted(false)
            }
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire(30 * 60 * 1000L) // 30-min bounded timeout for battery safety
            }
        } catch (_: Exception) {
            // Best-effort wake lock
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Exception) {
            // Ignore
        }
    }

    companion object {
        const val CHANNEL_ID = NotificationPolicy.PROGRESS_CHANNEL_ID
        const val NOTIFICATION_ID = NotificationPolicy.PROGRESS_FOREGROUND_ID
        const val EXTRA_TASK_ID = "extra_task_id"
        const val EXTRA_TRIGGERED_BY_USER_RESUME = "extra_triggered_by_user_resume"
        const val ACTION_PAUSE = "com.hasyim56.batchuploader.ACTION_PAUSE"
        const val ACTION_CANCEL = "com.hasyim56.batchuploader.ACTION_CANCEL"

        private val globalActiveTaskIds: MutableSet<String> =
            Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>())

        fun isTaskActive(taskId: String): Boolean = globalActiveTaskIds.contains(taskId)

        fun start(context: Context, taskId: String, triggeredByUserResume: Boolean = true) {
            BatchUploadWorker.cancel(context, taskId)
            AppNotificationManager.cancelAlertForTask(context, taskId)
            val intent = Intent(context, BatchUploadForegroundService::class.java).apply {
                putExtra(EXTRA_TASK_ID, taskId)
                putExtra(EXTRA_TRIGGERED_BY_USER_RESUME, triggeredByUserResume)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun ensureChannel(context: Context) {
            AppNotificationManager.ensureChannels(context)
        }

        fun buildNotification(
            context: Context,
            taskId: String,
            progress: Int,
            title: String,
            subtitle: String
        ): Notification {
            return AppNotificationManager.buildProgressNotification(
                context = context,
                taskId = taskId,
                progress = progress,
                title = title,
                subtitle = subtitle
            )
        }
    }
}
