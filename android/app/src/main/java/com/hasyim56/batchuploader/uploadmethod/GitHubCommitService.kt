package com.hasyim56.batchuploader.uploadmethod

import com.hasyim56.batchuploader.network.GitHubApiException
import com.hasyim56.batchuploader.network.RetryPolicy
import com.hasyim56.batchuploader.network.StreamingBlobRequestBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.concurrent.TimeUnit

data class OctokitRepoPermissionReport(
    val owner: String,
    val repo: String,
    val branch: String,
    val defaultBranch: String,
    val isPrivate: Boolean,
    val canPush: Boolean,
    val branchExists: Boolean,
    val headCommitSha: String?,
    val baseTreeSha: String?
)

data class OctokitBranchConflictResult(
    val hasConflict: Boolean,
    val currentRemoteSha: String?,
    val reason: String? = null
)

data class OctokitTreeEntry(
    val path: String,
    val sha: String
)

class OctokitPauseException(message: String = "Dijeda dengan checkpoint tersimpan.") : Exception(message)
class OctokitCancelException(message: String = "Dibatalkan oleh pengguna.") : Exception(message)

/**
 * Isolated GitHub Git Database API client modeled after Octokit.NET workflows
 * (Permissions -> Ref -> Blobs [UTF-8 or Base64] -> Trees -> Commits -> References -> Verify),
 * using OkHttp streaming payloads (`StreamingBlobRequestBody`) for O(1) heap footprint on Android.
 */
class GitHubCommitService(
    private val client: OkHttpClient = defaultHttpClient(),
    private val apiBaseUrl: String = "https://api.github.com"
) {

    fun validateRepositoryAndPermissions(
        token: String,
        owner: String,
        repo: String,
        branch: String
    ): OctokitRepoPermissionReport {
        val repoJson = executeJsonRequest(
            token = token,
            method = "GET",
            path = "/repos/${encodeSegment(owner)}/${encodeSegment(repo)}"
        )
        val perms = repoJson.optJSONObject("permissions")
        val canPush = if (perms != null) {
            perms.optBoolean("push", false) ||
                perms.optBoolean("admin", false) ||
                perms.optBoolean("maintain", false)
        } else {
            true
        }
        if (!canPush) {
            throw GitHubApiException(
                statusCode = 403,
                message = "Token tidak memiliki izin tulis ke $owner/$repo."
            )
        }

        var branchExists = false
        var headCommitSha: String? = null
        var baseTreeSha: String? = null

        try {
            val refJson = executeJsonRequest(
                token = token,
                method = "GET",
                path = "/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/git/ref/heads/${encodeSegment(branch)}"
            )
            val sha = refJson.optJSONObject("object")?.optString("sha")?.takeIf { it.isNotBlank() }
            if (sha != null) {
                branchExists = true
                headCommitSha = sha
                val commitJson = executeJsonRequest(
                    token = token,
                    method = "GET",
                    path = "/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/git/commits/$sha"
                )
                baseTreeSha = commitJson.optJSONObject("tree")?.optString("sha")?.takeIf { it.isNotBlank() }
            }
        } catch (ex: GitHubApiException) {
            if (ex.statusCode == 404 || ex.statusCode == 409) {
                branchExists = false
            } else {
                throw ex
            }
        }

        return OctokitRepoPermissionReport(
            owner = owner,
            repo = repo,
            branch = branch,
            defaultBranch = repoJson.optString("default_branch", "main"),
            isPrivate = repoJson.optBoolean("private", false),
            canPush = canPush,
            branchExists = branchExists,
            headCommitSha = headCommitSha,
            baseTreeSha = baseTreeSha
        )
    }

    fun checkBranchConflict(
        token: String,
        owner: String,
        repo: String,
        branch: String,
        expectedParentSha: String?,
        forcePush: Boolean
    ): OctokitBranchConflictResult {
        if (forcePush) {
            return OctokitBranchConflictResult(hasConflict = false, currentRemoteSha = expectedParentSha)
        }
        return try {
            val refJson = executeJsonRequest(
                token = token,
                method = "GET",
                path = "/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/git/ref/heads/${encodeSegment(branch)}"
            )
            val remoteSha = refJson.optJSONObject("object")?.optString("sha")?.takeIf { it.isNotBlank() }
            when {
                expectedParentSha == null && remoteSha != null -> OctokitBranchConflictResult(
                    hasConflict = true,
                    currentRemoteSha = remoteSha,
                    reason = "Branch '$branch' sudah memiliki commit baru di remote (${remoteSha.take(7)})."
                )
                expectedParentSha != null && remoteSha != null && expectedParentSha != remoteSha -> OctokitBranchConflictResult(
                    hasConflict = true,
                    currentRemoteSha = remoteSha,
                    reason = "Konflik fast-forward pada branch '$branch': lokal ${expectedParentSha.take(7)} vs remote ${remoteSha.take(7)}."
                )
                else -> OctokitBranchConflictResult(hasConflict = false, currentRemoteSha = remoteSha)
            }
        } catch (ex: GitHubApiException) {
            if (ex.statusCode == 404 || ex.statusCode == 409) {
                OctokitBranchConflictResult(hasConflict = false, currentRemoteSha = null)
            } else {
                throw ex
            }
        }
    }

    /**
     * Uploads a staged file via GitHub Create Git Blob API (`POST /git/blobs`).
     * Clean small text files use `"encoding":"utf-8"`, while binary/large files stream via
     * chunked Base64 JSON (`StreamingBlobRequestBody`) in 48 KiB slices.
     */
    fun createBlobFromStagedFile(
        token: String,
        owner: String,
        repo: String,
        stagedFile: File,
        mimeType: String,
        finalPath: String,
        isCancelledOrPaused: () -> Boolean,
        onBytesSent: (sentBytes: Long, totalBytes: Long) -> Unit
    ): Pair<String, String> {
        val path = "/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/git/blobs"
        val cleanText = tryReadSmallCleanUtf8Text(stagedFile, mimeType, finalPath)
        if (cleanText != null) {
            val bodyJson = JSONObject()
                .put("content", cleanText)
                .put("encoding", "utf-8")
                .toString()
            val resp = executeJsonRequest(
                token = token,
                method = "POST",
                path = path,
                rawJsonBody = bodyJson
            )
            onBytesSent(stagedFile.length(), stagedFile.length())
            return resp.getString("sha") to "utf-8"
        }

        val streamingBody = StreamingBlobRequestBody(
            file = stagedFile,
            isCancelled = isCancelledOrPaused,
            onProgress = { _, sent, total -> onBytesSent(sent, total) }
        )
        val req = Request.Builder()
            .url("$apiBaseUrl$path")
            .post(streamingBody)
            .header("Accept", "application/vnd.github+json")
            .header("Authorization", "Bearer ${token.trim()}")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .build()

        client.newCall(req).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                throw mapHttpException(res.code, raw, res)
            }
            val json = JSONObject(raw)
            return json.getString("sha") to "base64"
        }
    }

    fun createChunkedTree(
        token: String,
        owner: String,
        repo: String,
        entries: List<OctokitTreeEntry>,
        initialBaseTreeSha: String?
    ): String {
        val chunks = partitionTreeEntries(entries)
        var baseTree = initialBaseTreeSha
        for (chunk in chunks) {
            val arr = JSONArray()
            for (item in chunk) {
                arr.put(
                    JSONObject()
                        .put("path", item.path)
                        .put("mode", "100644")
                        .put("type", "blob")
                        .put("sha", item.sha)
                )
            }
            val payload = JSONObject().put("tree", arr)
            if (!baseTree.isNullOrBlank()) {
                payload.put("base_tree", baseTree)
            }
            val resp = executeJsonRequest(
                token = token,
                method = "POST",
                path = "/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/git/trees",
                rawJsonBody = payload.toString()
            )
            baseTree = resp.getString("sha")
        }
        return requireNotNull(baseTree) { "Root tree SHA kosong dari GitHub API." }
    }

    fun createCommit(
        token: String,
        owner: String,
        repo: String,
        message: String,
        treeSha: String,
        parentSha: String?
    ): Pair<String, String> {
        val parentsArr = JSONArray()
        if (!parentSha.isNullOrBlank()) {
            parentsArr.put(parentSha)
        }
        val payload = JSONObject()
            .put("message", message)
            .put("tree", treeSha)
            .put("parents", parentsArr)

        val resp = executeJsonRequest(
            token = token,
            method = "POST",
            path = "/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/git/commits",
            rawJsonBody = payload.toString()
        )
        val sha = resp.getString("sha")
        val url = resp.optString("html_url").ifBlank { "https://github.com/$owner/$repo/commit/$sha" }
        return sha to url
    }

    fun updateOrCreateReference(
        token: String,
        owner: String,
        repo: String,
        branch: String,
        commitSha: String,
        branchExists: Boolean,
        forcePush: Boolean
    ) {
        if (branchExists) {
            val body = JSONObject().put("sha", commitSha).put("force", forcePush).toString()
            executeJsonRequest(
                token = token,
                method = "PATCH",
                path = "/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/git/refs/heads/${encodeSegment(branch)}",
                rawJsonBody = body
            )
            return
        }
        val createBody = JSONObject()
            .put("ref", "refs/heads/$branch")
            .put("sha", commitSha)
            .toString()
        try {
            executeJsonRequest(
                token = token,
                method = "POST",
                path = "/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/git/refs",
                rawJsonBody = createBody
            )
        } catch (ex: GitHubApiException) {
            if (ex.statusCode == 422) {
                executeJsonRequest(
                    token = token,
                    method = "PATCH",
                    path = "/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/git/refs/heads/${encodeSegment(branch)}",
                    rawJsonBody = JSONObject().put("sha", commitSha).put("force", true).toString()
                )
            } else {
                throw ex
            }
        }
    }

    fun verifyRemoteCommit(
        token: String,
        owner: String,
        repo: String,
        branch: String,
        expectedCommitSha: String
    ): Boolean {
        val refJson = executeJsonRequest(
            token = token,
            method = "GET",
            path = "/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/git/ref/heads/${encodeSegment(branch)}"
        )
        val remoteSha = refJson.optJSONObject("object")?.optString("sha")
        return remoteSha == expectedCommitSha
    }

    fun <T> executeWithBackoff(
        maxAttempts: Int,
        getControlSignal: () -> String?,
        onRetryWait: (attempt: Int, delayMs: Long, reason: String) -> Unit,
        block: () -> T
    ): T {
        var attempt = 0
        while (true) {
            when (getControlSignal()) {
                "cancel" -> throw OctokitCancelException()
                "pause" -> throw OctokitPauseException()
            }
            try {
                return block()
            } catch (ex: Throwable) {
                if (ex is OctokitCancelException || ex is OctokitPauseException) throw ex
                val transient = when (ex) {
                    is GitHubApiException -> ex.isTransient
                    else -> RetryPolicy.isTransientNetworkException(ex)
                }
                attempt++
                if (!transient || attempt >= maxAttempts) {
                    throw ex
                }
                val retryAfter = (ex as? GitHubApiException)?.retryAfterMs
                val delayMs = retryAfter?.coerceAtMost(60_000L)
                    ?: RetryPolicy.computeBackoffDelayMs(attempt - 1)
                onRetryWait(attempt, delayMs, RetryPolicy.sanitizeDiagnosticText(ex.message))
                sleepInterruptibly(delayMs, getControlSignal)
            }
        }
    }

    private fun executeJsonRequest(
        token: String,
        method: String,
        path: String,
        rawJsonBody: String? = null
    ): JSONObject {
        val reqBuilder = Request.Builder()
            .url("$apiBaseUrl$path")
            .header("Accept", "application/vnd.github+json")
            .header("Authorization", "Bearer ${token.trim()}")
            .header("X-GitHub-Api-Version", "2022-11-28")

        val body = rawJsonBody?.toRequestBody(JSON_MEDIA_TYPE)
        when (method.uppercase()) {
            "GET" -> reqBuilder.get()
            "POST" -> reqBuilder.post(body ?: "".toRequestBody(JSON_MEDIA_TYPE))
            "PATCH" -> reqBuilder.patch(body ?: "".toRequestBody(JSON_MEDIA_TYPE))
            else -> reqBuilder.method(method, body)
        }

        client.newCall(reqBuilder.build()).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                throw mapHttpException(res.code, raw, res)
            }
            return if (raw.isBlank()) JSONObject() else JSONObject(raw)
        }
    }

    private fun mapHttpException(code: Int, rawBody: String, res: okhttp3.Response): GitHubApiException {
        val apiMsg = try {
            JSONObject(rawBody).optString("message").ifBlank { rawBody }
        } catch (_: Exception) {
            rawBody.ifBlank { "HTTP $code" }
        }
        val retryHeader = res.header("Retry-After")
        val remaining = res.header("X-RateLimit-Remaining")?.toIntOrNull()
        val resetEpoch = res.header("X-RateLimit-Reset")?.toLongOrNull()
        val reqId = res.header("X-GitHub-Request-Id")
        val info = RetryPolicy.classifyHttpError(code, apiMsg, retryHeader, remaining, resetEpoch, reqId)
        return GitHubApiException(
            statusCode = code,
            message = info.friendlyMessage,
            isTransient = info.isTransient,
            retryAfterMs = info.retryAfterMs
        )
    }

    private fun tryReadSmallCleanUtf8Text(file: File, mimeType: String, finalPath: String): String? {
        if (!file.isFile || file.length() > GitHubUploadQueue.UTF8_FAST_TEXT_MAX_BYTES) return null
        val lowerName = finalPath.lowercase()
        val textLike = mimeType.lowercase().startsWith("text/") ||
            lowerName.endsWith(".txt") || lowerName.endsWith(".md") ||
            lowerName.endsWith(".json") || lowerName.endsWith(".kt") ||
            lowerName.endsWith(".ts") || lowerName.endsWith(".tsx") ||
            lowerName.endsWith(".js") || lowerName.endsWith(".cs") ||
            lowerName.endsWith(".xml") || lowerName.endsWith(".yml") ||
            lowerName.endsWith(".yaml")
        if (!textLike) return null
        val bytes = file.readBytes()
        if (bytes.any { it.toInt() == 0 }) return null
        return try {
            val decoder = Charsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
            decoder.decode(ByteBuffer.wrap(bytes)).toString()
        } catch (_: Exception) {
            null
        }
    }

    private fun sleepInterruptibly(ms: Long, getControlSignal: () -> String?) {
        var remaining = ms
        while (remaining > 0) {
            when (getControlSignal()) {
                "cancel" -> throw OctokitCancelException()
                "pause" -> throw OctokitPauseException()
            }
            val step = remaining.coerceAtMost(250L)
            Thread.sleep(step)
            remaining -= step
        }
    }

    private fun encodeSegment(raw: String): String =
        URLEncoder.encode(raw, "UTF-8").replace("+", "%20")

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private const val MAX_TREE_CHUNK_ENTRIES = 2_000
        private const val MAX_TREE_CHUNK_BYTES = 3_000_000

        fun defaultHttpClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(120, TimeUnit.SECONDS)
            .writeTimeout(120, TimeUnit.SECONDS)
            .build()

        fun partitionTreeEntries(entries: List<OctokitTreeEntry>): List<List<OctokitTreeEntry>> {
            val result = mutableListOf<List<OctokitTreeEntry>>()
            var current = mutableListOf<OctokitTreeEntry>()
            var bytes = 64
            for (entry in entries) {
                val est = entry.path.length + entry.sha.length + 64
                if (current.isNotEmpty() && (current.size >= MAX_TREE_CHUNK_ENTRIES || bytes + est > MAX_TREE_CHUNK_BYTES)) {
                    result.add(current)
                    current = mutableListOf()
                    bytes = 64
                }
                current.add(entry)
                bytes += est
            }
            if (current.isNotEmpty()) result.add(current)
            return result
        }
    }
}
