package com.hasyim56.batchuploader.service

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.sync.Mutex
import java.util.concurrent.ConcurrentHashMap

sealed class UploadBusEvent {
    data class TaskProgress(
        val taskId: String,
        val status: String,
        val progressPercent: Int,
        val completedFiles: Int,
        val failedFiles: Int,
        val currentPhase: String,
        val commitSha: String? = null,
        val commitUrl: String? = null,
        val errorMessage: String? = null,
        val uploadedBytes: Long = 0L,
        val totalBytes: Long = 0L,
        val speedBytesPerSec: Long = 0L,
        val etaSeconds: Long? = null,
        val remoteVerified: Boolean = false,
        val stage: String? = null,
        val errorCode: String? = null
    ) : UploadBusEvent()

    data class FileStatus(
        val taskId: String,
        val fileId: String,
        val status: String,
        val message: String,
        val blobSha: String? = null,
        val bytesUploaded: Long = 0L,
        val stage: String? = null,
        val checksumSha256: String? = null,
        val errorCode: String? = null
    ) : UploadBusEvent()

    data class Log(
        val message: String,
        val type: String
    ) : UploadBusEvent()

    data class GitResetProgress(
        val sessionId: String,
        val stage: String,
        val progressPercent: Int,
        val message: String,
        val newCommitSha: String? = null,
        val targetBranch: String = "main",
        val awaitingConfirmation: Boolean = false,
        val confirmationToken: String? = null,
        val errorCode: String? = null
    ) : UploadBusEvent()
}

object BatchUploadEventBus {
    private val _events = MutableSharedFlow<UploadBusEvent>(
        extraBufferCapacity = 1024,
        onBufferOverflow = BufferOverflow.DROP_OLDEST
    )
    val events = _events.asSharedFlow()

    // Cooperative control flags checked by background executor
    private val controlFlags = ConcurrentHashMap<String, String>() // "pause" or "cancel"

    fun emit(event: UploadBusEvent) {
        _events.tryEmit(event)
    }

    fun requestPause(taskId: String) {
        controlFlags[taskId] = "pause"
    }

    fun requestCancel(taskId: String) {
        controlFlags[taskId] = "cancel"
    }

    fun clearPauseIfPresent(taskId: String) {
        controlFlags.remove(taskId, "pause")
    }

    fun clearControl(taskId: String) {
        controlFlags.remove(taskId)
    }

    fun getControlSignal(taskId: String): String? = controlFlags[taskId]
}

object TaskExecutionRegistry {
    private val mutexes = ConcurrentHashMap<String, Mutex>()

    fun mutexFor(taskId: String): Mutex =
        mutexes[taskId] ?: synchronized(mutexes) {
            mutexes[taskId] ?: Mutex().also { mutexes[taskId] = it }
        }

    fun isLocked(taskId: String): Boolean =
        mutexes[taskId]?.isLocked == true
}
