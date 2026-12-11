package com.hasyim56.batchuploader.uploadmethod

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

data class StoredOctokitTaskBundle(
    val task: OctokitBatchTask,
    val files: List<OctokitBatchFileRecord>
)

interface OctokitStatePersistence {
    fun saveBundle(task: OctokitBatchTask, files: List<OctokitBatchFileRecord>)
    fun loadBundle(taskId: String): StoredOctokitTaskBundle?
    fun loadAllTasks(): List<OctokitBatchTask>
    fun deleteTask(taskId: String)
    fun clearFinishedTasks()
}

/**
 * Completely isolated persistence store under filesDir/octokit_batch_state/
 * using atomic temp+rename writes. Never modifies or reads legacy Room AppDatabase.
 */
class GitHubUploadStateStore(
    private val stateRootDir: File?
) : OctokitStatePersistence {

    constructor(context: Context) : this(File(context.applicationContext.filesDir, "octokit_batch_state"))

    private val lock = Any()
    private val memoryCache = ConcurrentHashMap<String, StoredOctokitTaskBundle>()

    override fun saveBundle(task: OctokitBatchTask, files: List<OctokitBatchFileRecord>) {
        synchronized(lock) {
            memoryCache[task.id] = StoredOctokitTaskBundle(task, files)
            val root = stateRootDir ?: return
            if (!root.exists()) {
                root.mkdirs()
            }
            val target = File(root, "${safeFileKey(task.id)}.json")
            val tmp = File(root, "${safeFileKey(task.id)}.json.tmp")
            val payload = encodeBundleJson(task, files).toString(2)
            tmp.writeText(payload, Charsets.UTF_8)
            if (target.exists()) {
                target.delete()
            }
            if (!tmp.renameTo(target)) {
                target.writeText(payload, Charsets.UTF_8)
                tmp.delete()
            }
        }
    }

    override fun loadBundle(taskId: String): StoredOctokitTaskBundle? {
        synchronized(lock) {
            memoryCache[taskId]?.let { return it }
            val root = stateRootDir ?: return null
            val target = File(root, "${safeFileKey(taskId)}.json")
            if (!target.isFile) return null
            return try {
                val parsed = decodeBundleJson(JSONObject(target.readText(Charsets.UTF_8)))
                memoryCache[taskId] = parsed
                parsed
            } catch (_: Exception) {
                null
            }
        }
    }

    override fun loadAllTasks(): List<OctokitBatchTask> {
        synchronized(lock) {
            val root = stateRootDir
            if (root != null && root.isDirectory) {
                val jsonFiles = root.listFiles { f -> f.isFile && f.name.endsWith(".json") } ?: emptyArray()
                for (file in jsonFiles) {
                    try {
                        val bundle = decodeBundleJson(JSONObject(file.readText(Charsets.UTF_8)))
                        memoryCache[bundle.task.id] = bundle
                    } catch (_: Exception) {
                        // Skip corrupted partial file
                    }
                }
            }
            return memoryCache.values
                .map { recoverIfInterrupted(it.task) }
                .sortedByDescending { it.createdAt }
        }
    }

    override fun deleteTask(taskId: String) {
        synchronized(lock) {
            memoryCache.remove(taskId)
            val root = stateRootDir ?: return
            File(root, "${safeFileKey(taskId)}.json").delete()
            File(root, "${safeFileKey(taskId)}.json.tmp").delete()
        }
    }

    override fun clearFinishedTasks() {
        val current = loadAllTasks()
        for (task in current) {
            if (task.status == "completed" || task.status == "failed" || task.status == "cancelled") {
                deleteTask(task.id)
            }
        }
    }

    private fun recoverIfInterrupted(task: OctokitBatchTask): OctokitBatchTask {
        return if (task.status == "running" || task.status == "pending") {
            task.copy(
                status = "paused",
                wasRecoveredFromInterruption = true,
                currentPhase = "Terhenti saat proses berhenti — checkpoint tersimpan, siap dilanjutkan"
            )
        } else {
            task
        }
    }

    private fun safeFileKey(taskId: String): String =
        taskId.replace(Regex("[^A-Za-z0-9_-]"), "_")

    companion object {
        fun encodeBundleJson(task: OctokitBatchTask, files: List<OctokitBatchFileRecord>): JSONObject {
            val root = JSONObject()
            val tJson = JSONObject().apply {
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
                put("expectedParentSha", task.expectedParentSha)
                put("commitSha", task.commitSha)
                put("commitUrl", task.commitUrl)
                put("errorMessage", task.errorMessage)
                put("retryCount", task.retryCount)
                put("speedBytesPerSec", task.speedBytesPerSec)
                put("etaSeconds", task.etaSeconds)
                put("remoteVerified", task.remoteVerified)
                put("wasRecoveredFromInterruption", task.wasRecoveredFromInterruption)
                put("executionMode", task.executionMode)
                put("policy", JSONObject().apply {
                    put("wifiOnly", task.policy.wifiOnly)
                    put("batterySaver", task.policy.batterySaver)
                    put("autoRetryOnReconnect", task.policy.autoRetryOnReconnect)
                    put("maxRetries", task.policy.maxRetries)
                    put("concurrency", task.policy.concurrency)
                    put("useForegroundService", task.policy.useForegroundService)
                })
            }
            val filesArray = JSONArray()
            for (f in files) {
                filesArray.put(JSONObject().apply {
                    put("id", f.id)
                    put("uriString", f.uriString)
                    put("finalPath", f.finalPath)
                    put("size", f.size)
                    put("mimeType", f.mimeType)
                    put("status", f.status)
                    put("blobSha", f.blobSha)
                    put("encodingUsed", f.encodingUsed)
                    put("checksumSha256", f.checksumSha256)
                    put("bytesUploaded", f.bytesUploaded)
                    put("retryCount", f.retryCount)
                    put("hasPersistablePermission", f.hasPersistablePermission)
                    put("sourceTreeUri", f.sourceTreeUri)
                    put("stagedTempFilePath", f.stagedTempFilePath)
                    put("message", f.message)
                })
            }
            root.put("task", tJson)
            root.put("files", filesArray)
            return root
        }

        fun decodeBundleJson(root: JSONObject): StoredOctokitTaskBundle {
            val tJson = root.getJSONObject("task")
            val pJson = tJson.optJSONObject("policy")
            val policy = OctokitBatchPolicy(
                wifiOnly = pJson?.optBoolean("wifiOnly", false) ?: false,
                batterySaver = pJson?.optBoolean("batterySaver", true) ?: true,
                autoRetryOnReconnect = pJson?.optBoolean("autoRetryOnReconnect", true) ?: true,
                maxRetries = pJson?.optInt("maxRetries", 4) ?: 4,
                concurrency = pJson?.optInt("concurrency", 3) ?: 3,
                useForegroundService = pJson?.optBoolean("useForegroundService", true) ?: true
            )
            val task = OctokitBatchTask(
                id = tJson.getString("id"),
                methodId = UploadMethodId.fromWireId(tJson.optString("methodId")),
                owner = tJson.optString("owner"),
                repo = tJson.optString("repo"),
                branch = tJson.optString("branch", "main"),
                commitMessage = tJson.optString("commitMessage"),
                forcePush = tJson.optBoolean("forcePush", false),
                isDryRun = tJson.optBoolean("isDryRun", false),
                status = tJson.optString("status", "pending"),
                totalFiles = tJson.optInt("totalFiles", 0),
                completedFiles = tJson.optInt("completedFiles", 0),
                failedFiles = tJson.optInt("failedFiles", 0),
                totalBytes = tJson.optLong("totalBytes", 0L),
                uploadedBytes = tJson.optLong("uploadedBytes", 0L),
                progressPercent = tJson.optInt("progressPercent", 0),
                currentPhase = tJson.optString("currentPhase"),
                createdAt = tJson.optLong("createdAt", System.currentTimeMillis()),
                updatedAt = tJson.optLong("updatedAt", System.currentTimeMillis()),
                expectedParentSha = tJson.optString("expectedParentSha").takeIf { it.isNotBlank() },
                commitSha = tJson.optString("commitSha").takeIf { it.isNotBlank() },
                commitUrl = tJson.optString("commitUrl").takeIf { it.isNotBlank() },
                errorMessage = tJson.optString("errorMessage").takeIf { it.isNotBlank() },
                retryCount = tJson.optInt("retryCount", 0),
                speedBytesPerSec = tJson.optLong("speedBytesPerSec", 0L),
                etaSeconds = if (tJson.has("etaSeconds") && !tJson.isNull("etaSeconds")) tJson.optLong("etaSeconds") else null,
                remoteVerified = tJson.optBoolean("remoteVerified", false),
                wasRecoveredFromInterruption = tJson.optBoolean("wasRecoveredFromInterruption", false),
                executionMode = tJson.optString("executionMode", "android_foreground_service"),
                policy = policy
            )

            val filesArr = root.optJSONArray("files") ?: JSONArray()
            val files = ArrayList<OctokitBatchFileRecord>(filesArr.length())
            for (i in 0 until filesArr.length()) {
                val f = filesArr.getJSONObject(i)
                files.add(
                    OctokitBatchFileRecord(
                        id = f.getString("id"),
                        uriString = f.optString("uriString"),
                        finalPath = f.optString("finalPath"),
                        size = f.optLong("size", 0L),
                        mimeType = f.optString("mimeType", "application/octet-stream"),
                        status = f.optString("status", "ready"),
                        blobSha = f.optString("blobSha").takeIf { it.isNotBlank() },
                        encodingUsed = f.optString("encodingUsed").takeIf { it.isNotBlank() },
                        checksumSha256 = f.optString("checksumSha256").takeIf { it.isNotBlank() },
                        bytesUploaded = f.optLong("bytesUploaded", 0L),
                        retryCount = f.optInt("retryCount", 0),
                        hasPersistablePermission = f.optBoolean("hasPersistablePermission", false),
                        sourceTreeUri = f.optString("sourceTreeUri").takeIf { it.isNotBlank() },
                        stagedTempFilePath = f.optString("stagedTempFilePath").takeIf { it.isNotBlank() },
                        message = f.optString("message", "Siap diantrekan")
                    )
                )
            }
            return StoredOctokitTaskBundle(task, files)
        }
    }
}
