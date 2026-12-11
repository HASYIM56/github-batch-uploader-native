package com.hasyim56.batchuploader.uploadmethod

import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

@CapacitorPlugin(name = "OctokitBatchUploadNative")
class OctokitBatchUploadPlugin : Plugin() {

    private val pluginScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var resolver: UploadMethodResolver
    private lateinit var provider: GitHubBatchUploadProvider

    override fun load() {
        super.load()
        resolver = UploadMethodResolver(context)
        provider = GitHubBatchUploadProvider(context)
        resolver.registerProvider(provider)

        pluginScope.launch {
            GitHubBatchEventBridge.events.collect { event ->
                when (event) {
                    is OctokitBusEvent.TaskProgress -> {
                        notifyListeners("octokitTaskProgress", JSObject().apply {
                            put("task", taskToJs(event.task))
                        })
                    }
                    is OctokitBusEvent.FileStatus -> {
                        notifyListeners("octokitFileStatus", JSObject().apply {
                            put("taskId", event.taskId)
                            put("fileId", event.fileId)
                            put("status", event.status)
                            put("message", event.message)
                            event.blobSha?.let { put("blobSha", it) }
                            event.checksumSha256?.let { put("checksumSha256", it) }
                            put("bytesUploaded", event.bytesUploaded)
                        })
                    }
                    is OctokitBusEvent.Log -> {
                        notifyListeners("octokitLogEvent", JSObject().apply {
                            put("message", event.message)
                            put("type", event.type)
                        })
                    }
                }
            }
        }
    }

    override fun handleOnDestroy() {
        pluginScope.cancel()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun getSelectedUploadMethod(call: PluginCall) {
        call.resolve(JSObject().apply {
            put("methodId", resolver.getSelectedMethodId().wireId)
        })
    }

    @PluginMethod
    fun setSelectedUploadMethod(call: PluginCall) {
        val raw = call.getString("methodId")
        val saved = resolver.setSelectedMethodId(UploadMethodId.fromWireId(raw))
        call.resolve(JSObject().apply {
            put("methodId", saved.wireId)
        })
    }

    @PluginMethod
    fun enqueueOctokitBatchUpload(call: PluginCall) {
        val taskId = call.getString("taskId") ?: return call.reject("taskId wajib diisi")
        val owner = call.getString("owner") ?: return call.reject("owner wajib diisi")
        val repo = call.getString("repo") ?: return call.reject("repo wajib diisi")
        val branch = call.getString("branch") ?: "main"
        val commitMessage = call.getString("commitMessage") ?: "Upload via GitHub Batch Upload (Octokit.NET)"
        val forcePush = call.getBoolean("forcePush") ?: false
        val isDryRun = call.getBoolean("isDryRun") ?: false
        val token = call.getString("token")
        val sourceTreeUri = call.getString("sourceTreeUri")
        val policyObj = call.getObject("policy")
        val filesArr = call.getArray("files") ?: JSArray()

        val policy = OctokitBatchPolicy(
            wifiOnly = policyObj?.optBoolean("wifiOnly", false) ?: false,
            batterySaver = policyObj?.optBoolean("batterySaver", true) ?: true,
            autoRetryOnReconnect = policyObj?.optBoolean("autoRetryOnReconnect", true) ?: true,
            maxRetries = policyObj?.optInt("maxRetries", 4) ?: 4,
            concurrency = policyObj?.optInt("concurrency", 3) ?: 3,
            useForegroundService = policyObj?.optBoolean("useForegroundService", true) ?: true
        )

        val records = ArrayList<OctokitBatchFileRecord>(filesArr.length())
        for (i in 0 until filesArr.length()) {
            val obj = filesArr.optJSONObject(i) ?: continue
            records.add(
                OctokitBatchFileRecord(
                    id = obj.optString("id", "f-$i"),
                    uriString = obj.optString("uri"),
                    finalPath = obj.optString("finalPath"),
                    size = obj.optLong("size", 0L),
                    mimeType = obj.optString("mimeType", "application/octet-stream"),
                    blobSha = obj.optString("blobSha").takeIf { it.isNotBlank() },
                    hasPersistablePermission = obj.optBoolean("hasPersistablePermission", false),
                    sourceTreeUri = obj.optString("sourceTreeUri").takeIf { it.isNotBlank() } ?: sourceTreeUri
                )
            )
        }

        pluginScope.launch(Dispatchers.IO) {
            try {
                provider.saveTokenSecureIfProvided(token)
                val now = System.currentTimeMillis()
                val task = OctokitBatchTask(
                    id = taskId,
                    methodId = UploadMethodId.GITHUB_BATCH_OCTOKIT_NET,
                    owner = owner,
                    repo = repo,
                    branch = branch,
                    commitMessage = commitMessage,
                    forcePush = forcePush,
                    isDryRun = isDryRun,
                    status = "pending",
                    totalFiles = records.size,
                    totalBytes = records.sumOf { it.size.coerceAtLeast(0L) },
                    createdAt = now,
                    updatedAt = now,
                    policy = policy
                )
                val res = provider.enqueueUpload(task, records)
                call.resolve(JSObject().apply {
                    put("scheduled", true)
                    put("mode", res.executionMode)
                })
            } catch (ex: Exception) {
                call.reject(ex.message ?: "Gagal menjadwalkan upload Octokit.NET")
            }
        }
    }

    @PluginMethod
    fun pauseTask(call: PluginCall) {
        val taskId = call.getString("taskId") ?: return call.resolve(JSObject().put("ok", false))
        pluginScope.launch(Dispatchers.IO) {
            val ok = provider.pauseTask(taskId)
            call.resolve(JSObject().put("ok", ok))
        }
    }

    @PluginMethod
    fun resumeTask(call: PluginCall) {
        val taskId = call.getString("taskId") ?: return call.resolve(JSObject().put("ok", false))
        val token = call.getString("token")
        pluginScope.launch(Dispatchers.IO) {
            provider.saveTokenSecureIfProvided(token)
            val ok = provider.resumeTask(taskId)
            call.resolve(JSObject().apply {
                put("ok", ok)
                if (!ok) put("error", "Task tidak dapat dilanjutkan.")
            })
        }
    }

    @PluginMethod
    fun retryTask(call: PluginCall) {
        val taskId = call.getString("taskId") ?: return call.resolve(JSObject().put("ok", false))
        val token = call.getString("token")
        pluginScope.launch(Dispatchers.IO) {
            provider.saveTokenSecureIfProvided(token)
            val ok = provider.retryTask(taskId)
            call.resolve(JSObject().apply {
                put("ok", ok)
                if (!ok) put("error", "Task tidak ditemukan.")
            })
        }
    }

    @PluginMethod
    fun cancelTask(call: PluginCall) {
        val taskId = call.getString("taskId") ?: return call.resolve(JSObject().put("ok", false))
        pluginScope.launch(Dispatchers.IO) {
            val ok = provider.cancelTask(taskId)
            call.resolve(JSObject().put("ok", ok))
        }
    }

    @PluginMethod
    fun getTasks(call: PluginCall) {
        pluginScope.launch(Dispatchers.IO) {
            val list = provider.listTasks()
            val arr = JSArray()
            for (t in list) arr.put(taskToJs(t))
            call.resolve(JSObject().put("tasks", arr))
        }
    }

    @PluginMethod
    fun clearFinishedTasks(call: PluginCall) {
        pluginScope.launch(Dispatchers.IO) {
            provider.clearFinishedTasks()
            call.resolve(JSObject().put("ok", true))
        }
    }

    private fun taskToJs(task: OctokitBatchTask): JSObject = JSObject().apply {
        put("id", task.id)
        put("methodId", task.methodId.wireId)
        put("owner", task.owner)
        put("repo", task.repo)
        put("branch", task.branch)
        put("commitMessage", task.commitMessage)
        put("forcePush", task.forcePush)
        put("isDryRun", task.isDryRun)
        put("status", task.status)
        put("totalFiles", task.totalFiles)
        put("completedFiles", task.completedFiles)
        put("failedFiles", task.failedFiles)
        put("totalBytes", task.totalBytes)
        put("uploadedBytes", task.uploadedBytes)
        put("progressPercent", task.progressPercent)
        put("currentPhase", task.currentPhase)
        put("createdAt", task.createdAt)
        put("updatedAt", task.updatedAt)
        task.expectedParentSha?.let { put("expectedParentSha", it) }
        task.commitSha?.let { put("commitSha", it) }
        task.commitUrl?.let { put("commitUrl", it) }
        task.errorMessage?.let { put("errorMessage", it) }
        put("retryCount", task.retryCount)
        put("speedBytesPerSec", task.speedBytesPerSec)
        task.etaSeconds?.let { put("etaSeconds", it) }
        put("remoteVerified", task.remoteVerified)
        put("wasRecoveredFromInterruption", task.wasRecoveredFromInterruption)
        put("executionMode", task.executionMode)
    }
}
