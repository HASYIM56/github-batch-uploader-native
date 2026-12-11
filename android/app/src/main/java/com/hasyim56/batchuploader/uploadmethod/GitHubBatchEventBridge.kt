package com.hasyim56.batchuploader.uploadmethod

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.sync.Mutex
import java.util.concurrent.ConcurrentHashMap

sealed class OctokitBusEvent {
    data class TaskProgress(val task: OctokitBatchTask) : OctokitBusEvent()
    data class FileStatus(
        val taskId: String,
        val fileId: String,
        val status: String,
        val message: String,
        val blobSha: String? = null,
        val checksumSha256: String? = null,
        val bytesUploaded: Long = 0L
    ) : OctokitBusEvent()

    data class Log(val message: String, val type: String) : OctokitBusEvent()
}

object GitHubBatchEventBridge {
    private val _events = MutableSharedFlow<OctokitBusEvent>(
        extraBufferCapacity = 512,
        onBufferOverflow = BufferOverflow.DROP_OLDEST
    )
    val events = _events.asSharedFlow()

    private val controlFlags = ConcurrentHashMap<String, String>()
    private val taskMutexes = ConcurrentHashMap<String, Mutex>()

    fun emit(event: OctokitBusEvent) {
        _events.tryEmit(event)
    }

    fun requestPause(taskId: String) {
        controlFlags[taskId] = "pause"
    }

    fun requestCancel(taskId: String) {
        controlFlags[taskId] = "cancel"
    }

    fun clearControl(taskId: String) {
        controlFlags.remove(taskId)
    }

    fun clearPauseIfPresent(taskId: String) {
        controlFlags.remove(taskId, "pause")
    }

    fun getControlSignal(taskId: String): String? = controlFlags[taskId]

    fun mutexFor(taskId: String): Mutex =
        taskMutexes[taskId] ?: synchronized(taskMutexes) {
            taskMutexes[taskId] ?: Mutex().also { taskMutexes[taskId] = it }
        }
}
