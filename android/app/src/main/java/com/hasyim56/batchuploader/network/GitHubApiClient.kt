package com.hasyim56.batchuploader.network

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

data class TreeBlobRef(
    val path: String,
    val sha: String
)

data class GitTreeEntryItem(
    val path: String,
    val mode: String,
    val type: String,
    val sha: String,
    val size: Long? = null
)

data class GitTreeFetchResult(
    val sha: String,
    val entries: List<GitTreeEntryItem>,
    val truncated: Boolean,
    val usedSubtreeFallback: Boolean
)

data class RemoteBranchState(
    val exists: Boolean,
    val commitSha: String?,
    val treeSha: String?
)

data class RemoteVerificationResult(
    val verified: Boolean,
    val remoteHeadSha: String?,
    val detail: String
)

class GitHubApiException(
    val statusCode: Int,
    override val message: String,
    val isTransient: Boolean = false,
    val retryAfterMs: Long? = null,
    val requestId: String? = null,
    val category: ErrorCategory = ErrorCategory.UNKNOWN
) : IOException(message)

class GitHubApiClient {

    companion object {
        const val MAX_TREE_ENTRIES = 100_000
        const val MAX_TREE_RESPONSE_BYTES = 7L * 1024L * 1024L
        const val TREE_CREATE_CHUNK_MAX_ENTRIES = 2_500
        const val TREE_CREATE_CHUNK_MAX_BYTES = 3_500_000L

        fun parseTreeEntriesJson(rawJson: String): Triple<String, Boolean, List<GitTreeEntryItem>> {
            val json = if (rawJson.isBlank()) JSONObject() else JSONObject(rawJson)
            val sha = json.optString("sha", "")
            val truncated = json.optBoolean("truncated", false)
            val treeArr = json.optJSONArray("tree") ?: JSONArray()
            val list = ArrayList<GitTreeEntryItem>(treeArr.length())
            for (i in 0 until treeArr.length()) {
                val obj = treeArr.optJSONObject(i) ?: continue
                val path = obj.optString("path", "")
                val entrySha = obj.optString("sha", "")
                if (path.isBlank() || entrySha.isBlank()) continue
                val sizeVal = if (obj.has("size") && !obj.isNull("size")) obj.optLong("size") else null
                list.add(
                    GitTreeEntryItem(
                        path = path,
                        mode = obj.optString("mode", "100644"),
                        type = obj.optString("type", "blob"),
                        sha = entrySha,
                        size = sizeVal
                    )
                )
            }
            return Triple(sha, truncated, list)
        }

        /**
         * Deduplicates [blobs] by [TreeBlobRef.path] (last entry wins) and splits oversized
         * batches into chunks bounded by [maxEntriesPerChunk] and [maxBytesPerChunk] so sequential
         * `POST /git/trees` calls can layer via `base_tree` while keeping a single atomic commit.
         */
        fun partitionTreeBlobs(
            blobs: List<TreeBlobRef>,
            maxEntriesPerChunk: Int = TREE_CREATE_CHUNK_MAX_ENTRIES,
            maxBytesPerChunk: Long = TREE_CREATE_CHUNK_MAX_BYTES
        ): List<List<TreeBlobRef>> {
            val dedup = LinkedHashMap<String, TreeBlobRef>(blobs.size)
            for (item in blobs) {
                if (item.path.isNotBlank() && item.sha.isNotBlank()) {
                    dedup[item.path] = item
                }
            }
            if (dedup.isEmpty()) return emptyList()

            val chunks = ArrayList<List<TreeBlobRef>>()
            var currentChunk = ArrayList<TreeBlobRef>()
            var currentBytes = 64L

            for (item in dedup.values) {
                val approxEntryBytes = item.path.length.toLong() * 3L + item.sha.length.toLong() + 64L
                val exceedsCount = currentChunk.size >= maxEntriesPerChunk
                val exceedsBytes = currentChunk.isNotEmpty() && (currentBytes + approxEntryBytes > maxBytesPerChunk)
                if (exceedsCount || exceedsBytes) {
                    chunks.add(currentChunk)
                    currentChunk = ArrayList()
                    currentBytes = 64L
                }
                currentChunk.add(item)
                currentBytes += approxEntryBytes
            }
            if (currentChunk.isNotEmpty()) {
                chunks.add(currentChunk)
            }
            return chunks
        }
    }

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private fun encodePathSeg(value: String): String =
        URLEncoder.encode(value, "UTF-8").replace("+", "%20")

    private fun clientForPayloadBytes(payloadBytes: Long): OkHttpClient {
        val mb = (payloadBytes / (1024L * 1024L)).coerceAtLeast(1L)
        val writeSec = (120L + mb * 12L).coerceIn(120L, 900L)
        val readSec = (90L + mb * 6L).coerceIn(90L, 600L)
        val callSec = (180L + mb * 18L).coerceIn(180L, 1200L)
        return httpClient.newBuilder()
            .writeTimeout(writeSec, TimeUnit.SECONDS)
            .readTimeout(readSec, TimeUnit.SECONDS)
            .callTimeout(callSec, TimeUnit.SECONDS)
            .build()
    }

    private fun readBoundedBody(res: Response, maxBytes: Long?): String {
        val body = res.body ?: return ""
        if (maxBytes == null || maxBytes <= 0L) {
            return body.string()
        }
        val contentLength = body.contentLength()
        if (contentLength > maxBytes && res.isSuccessful) {
            throw GitHubApiException(
                statusCode = 413,
                message = "Ukuran response Git Trees melebihi batas maksimum 7 MiB ($contentLength bytes).",
                isTransient = false,
                category = ErrorCategory.VALIDATION_OR_LIMIT
            )
        }
        val stream = body.byteStream()
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        var total = 0L
        while (true) {
            val read = stream.read(buffer)
            if (read == -1) break
            total += read
            if (res.isSuccessful && total > maxBytes) {
                throw GitHubApiException(
                    statusCode = 413,
                    message = "Ukuran response Git Trees melebihi batas maksimum 7 MiB.",
                    isTransient = false,
                    category = ErrorCategory.VALIDATION_OR_LIMIT
                )
            }
            out.write(buffer, 0, read)
        }
        return out.toString(Charsets.UTF_8.name())
    }

    private fun executeRequestRaw(
        client: OkHttpClient,
        token: String,
        endpoint: String,
        method: String = "GET",
        requestBody: RequestBody? = null,
        maxResponseBytes: Long? = null
    ): String {
        val url = if (endpoint.startsWith("http")) endpoint else "https://api.github.com$endpoint"
        val builder = Request.Builder()
            .url(url)
            .header("Accept", "application/vnd.github+json")
            .header("Authorization", "Bearer $token")
            .header("X-GitHub-Api-Version", "2022-11-28")

        when (method) {
            "POST" -> builder.post(requestBody ?: "{}".toRequestBody(jsonMediaType))
            "PATCH" -> builder.patch(requestBody ?: "{}".toRequestBody(jsonMediaType))
            else -> builder.get()
        }

        val response = client.newCall(builder.build()).execute()
        response.use { res ->
            val rawBody = readBoundedBody(res, maxResponseBytes)
            if (!res.isSuccessful) {
                val errJson = try {
                    if (rawBody.isBlank()) JSONObject() else JSONObject(rawBody)
                } catch (_: Exception) {
                    JSONObject()
                }
                val apiMsg = errJson.optString("message", "HTTP Error ${res.code}")
                val retryAfter = res.header("Retry-After")
                val rateRemaining = res.header("X-RateLimit-Remaining")?.toIntOrNull()
                val rateReset = res.header("X-RateLimit-Reset")?.toLongOrNull()
                val reqId = res.header("X-GitHub-Request-Id")

                val info = RetryPolicy.classifyHttpError(
                    statusCode = res.code,
                    apiMessage = apiMsg,
                    retryAfterHeader = retryAfter,
                    rateRemaining = rateRemaining,
                    rateResetEpochSec = rateReset,
                    requestId = reqId
                )
                throw GitHubApiException(
                    statusCode = info.statusCode,
                    message = info.friendlyMessage,
                    isTransient = info.isTransient,
                    retryAfterMs = info.retryAfterMs,
                    requestId = info.requestId,
                    category = info.category
                )
            }
            return rawBody
        }
    }

    private fun executeRequest(
        client: OkHttpClient,
        token: String,
        endpoint: String,
        method: String = "GET",
        requestBody: RequestBody? = null
    ): JSONObject {
        val rawBody = executeRequestRaw(client, token, endpoint, method, requestBody)
        return try {
            if (rawBody.isBlank()) JSONObject() else JSONObject(rawBody)
        } catch (_: Exception) {
            JSONObject()
        }
    }

    private fun executeJson(
        token: String,
        endpoint: String,
        method: String = "GET",
        payload: JSONObject? = null
    ): JSONObject {
        val body = payload?.toString()?.toRequestBody(jsonMediaType)
        return executeRequest(httpClient, token, endpoint, method, body)
    }

    fun getRemoteBranchState(
        token: String,
        owner: String,
        repo: String,
        branch: String
    ): RemoteBranchState {
        val repoBase = "/repos/${encodePathSeg(owner)}/${encodePathSeg(repo)}"
        return try {
            val refJson = executeJson(token, "$repoBase/git/ref/heads/${encodePathSeg(branch)}")
            val parentSha = refJson.getJSONObject("object").getString("sha")
            val commitJson = executeJson(token, "$repoBase/git/commits/$parentSha")
            val baseTreeSha = commitJson.getJSONObject("tree").getString("sha")
            RemoteBranchState(exists = true, commitSha = parentSha, treeSha = baseTreeSha)
        } catch (e: GitHubApiException) {
            if (e.statusCode == 404 || e.statusCode == 409) {
                RemoteBranchState(exists = false, commitSha = null, treeSha = null)
            } else {
                throw e
            }
        }
    }

    fun getHeadCommitAndBaseTree(
        token: String,
        owner: String,
        repo: String,
        branch: String
    ): Pair<String?, String?> {
        val state = getRemoteBranchState(token, owner, repo, branch)
        return state.commitSha to state.treeSha
    }

    /**
     * Fetches a Git Tree up to GitHub's official 100,000-entry / 7 MiB REST limits.
     * Automatically falls back to BFS non-recursive subdirectory tree traversal when
     * `truncated=true`, HTTP 422 (tree too large), or 7 MiB payload ceiling is reached.
     */
    fun getGitTreeRecursiveWithFallback(
        token: String,
        owner: String,
        repo: String,
        treeSha: String,
        maxEntries: Int = MAX_TREE_ENTRIES,
        maxResponseBytes: Long = MAX_TREE_RESPONSE_BYTES
    ): GitTreeFetchResult {
        val repoBase = "/repos/${encodePathSeg(owner)}/${encodePathSeg(repo)}"
        val encodedRoot = encodePathSeg(treeSha)
        var usedSubtreeFallback = false

        try {
            val raw = executeRequestRaw(
                client = httpClient,
                token = token,
                endpoint = "$repoBase/git/trees/$encodedRoot?recursive=1",
                method = "GET",
                requestBody = null,
                maxResponseBytes = maxResponseBytes
            )
            val (sha, truncated, entries) = parseTreeEntriesJson(raw)
            val dedup = LinkedHashMap<String, GitTreeEntryItem>(entries.size)
            for (item in entries) {
                dedup[item.path] = item
            }
            if (!truncated) {
                return GitTreeFetchResult(
                    sha = sha.ifBlank { treeSha },
                    entries = dedup.values.toList(),
                    truncated = false,
                    usedSubtreeFallback = false
                )
            }
            usedSubtreeFallback = true
        } catch (e: GitHubApiException) {
            val isTooLarge = e.statusCode == 422 || e.statusCode == 413 ||
                e.message.contains("too large", ignoreCase = true)
            if (!isTooLarge) throw e
            usedSubtreeFallback = true
        }

        val byPath = LinkedHashMap<String, GitTreeEntryItem>()
        val visited = HashSet<String>()
        val queue = ArrayDeque<Pair<String, String>>()
        queue.addLast("" to treeSha)
        var rootSha = treeSha
        var hitCap = false

        while (queue.isNotEmpty() && !hitCap) {
            val (prefix, nodeSha) = queue.removeFirst()
            val key = "$prefix::$nodeSha"
            if (!visited.add(key)) continue

            val raw = executeRequestRaw(
                client = httpClient,
                token = token,
                endpoint = "$repoBase/git/trees/${encodePathSeg(nodeSha)}",
                method = "GET",
                requestBody = null,
                maxResponseBytes = maxResponseBytes
            )
            val (resSha, _, children) = parseTreeEntriesJson(raw)
            if (prefix.isEmpty() && resSha.isNotBlank()) {
                rootSha = resSha
            }
            for (child in children) {
                if (byPath.size >= maxEntries) {
                    hitCap = true
                    break
                }
                val fullPath = if (prefix.isEmpty()) child.path else "$prefix/${child.path}"
                byPath[fullPath] = child.copy(path = fullPath)
                if (child.type == "tree" && byPath.size < maxEntries) {
                    queue.addLast(fullPath to child.sha)
                }
            }
        }

        return GitTreeFetchResult(
            sha = rootSha,
            entries = byPath.values.toList(),
            truncated = hitCap,
            usedSubtreeFallback = usedSubtreeFallback
        )
    }

    /**
     * Legacy whole-string Base64 blob upload kept intact for fallback / small payloads.
     */
    fun createBlob(
        token: String,
        owner: String,
        repo: String,
        base64Content: String
    ): String {
        val repoBase = "/repos/${encodePathSeg(owner)}/${encodePathSeg(repo)}"
        val payload = JSONObject().apply {
            put("content", base64Content)
            put("encoding", "base64")
        }
        val res = executeJson(token, "$repoBase/git/blobs", "POST", payload)
        return res.getString("sha")
    }

    /**
     * O(1)-memory streaming Base64 blob upload from staged cache file with dynamic timeouts
     * and byte-level progress callbacks.
     */
    fun createBlobStreaming(
        token: String,
        owner: String,
        repo: String,
        stagedFile: File,
        isCancelled: () -> Boolean = { false },
        onProgress: ((deltaRawBytes: Long, sentRawBytes: Long, totalRawBytes: Long) -> Unit)? = null
    ): String {
        val repoBase = "/repos/${encodePathSeg(owner)}/${encodePathSeg(repo)}"
        val body = StreamingBlobRequestBody(
            file = stagedFile,
            isCancelled = isCancelled,
            onProgress = onProgress
        )
        val client = clientForPayloadBytes(stagedFile.length())
        val res = executeRequest(client, token, "$repoBase/git/blobs", "POST", body)
        return res.getString("sha")
    }

    fun createTreeAndCommit(
        token: String,
        owner: String,
        repo: String,
        commitMessage: String,
        parentCommitSha: String?,
        baseTreeSha: String?,
        blobs: List<TreeBlobRef>
    ): String {
        val repoBase = "/repos/${encodePathSeg(owner)}/${encodePathSeg(repo)}"
        val chunks = partitionTreeBlobs(blobs)
        var currentBaseTreeSha = baseTreeSha
        var finalTreeSha = ""

        if (chunks.isEmpty()) {
            val emptyPayload = JSONObject().apply {
                put("tree", JSONArray())
                if (!currentBaseTreeSha.isNullOrBlank()) {
                    put("base_tree", currentBaseTreeSha)
                }
            }
            finalTreeSha = executeJson(token, "$repoBase/git/trees", "POST", emptyPayload)
                .getString("sha")
        } else {
            for (chunk in chunks) {
                val treeArray = JSONArray()
                for (item in chunk) {
                    treeArray.put(
                        JSONObject().apply {
                            put("path", item.path)
                            put("mode", "100644")
                            put("type", "blob")
                            put("sha", item.sha)
                        }
                    )
                }
                val treePayload = JSONObject().apply {
                    put("tree", treeArray)
                    if (!currentBaseTreeSha.isNullOrBlank()) {
                        put("base_tree", currentBaseTreeSha)
                    }
                }
                finalTreeSha = executeJson(token, "$repoBase/git/trees", "POST", treePayload)
                    .getString("sha")
                currentBaseTreeSha = finalTreeSha
            }
        }

        val parentsArray = JSONArray().apply {
            if (!parentCommitSha.isNullOrBlank()) put(parentCommitSha)
        }
        val commitPayload = JSONObject().apply {
            put("message", commitMessage)
            put("tree", finalTreeSha)
            put("parents", parentsArray)
        }
        return executeJson(token, "$repoBase/git/commits", "POST", commitPayload)
            .getString("sha")
    }

    fun updateBranchRef(
        token: String,
        owner: String,
        repo: String,
        branch: String,
        commitSha: String,
        hadParentCommit: Boolean,
        forcePush: Boolean
    ) {
        val repoBase = "/repos/${encodePathSeg(owner)}/${encodePathSeg(repo)}"
        if (hadParentCommit) {
            val refPayload = JSONObject().apply {
                put("sha", commitSha)
                put("force", forcePush)
            }
            executeJson(
                token,
                "$repoBase/git/refs/heads/${encodePathSeg(branch)}",
                "PATCH",
                refPayload
            )
        } else {
            val refPayload = JSONObject().apply {
                put("ref", "refs/heads/$branch")
                put("sha", commitSha)
            }
            executeJson(token, "$repoBase/git/refs", "POST", refPayload)
        }
    }

    fun createTreeAndCommitAndUpdateRef(
        token: String,
        owner: String,
        repo: String,
        branch: String,
        commitMessage: String,
        forcePush: Boolean,
        parentCommitSha: String?,
        baseTreeSha: String?,
        blobs: List<TreeBlobRef>
    ): String {
        val commitSha = createTreeAndCommit(
            token = token,
            owner = owner,
            repo = repo,
            commitMessage = commitMessage,
            parentCommitSha = parentCommitSha,
            baseTreeSha = baseTreeSha,
            blobs = blobs
        )
        updateBranchRef(
            token = token,
            owner = owner,
            repo = repo,
            branch = branch,
            commitSha = commitSha,
            hadParentCommit = !parentCommitSha.isNullOrBlank(),
            forcePush = forcePush
        )
        return commitSha
    }

    /**
     * Verifies both the commit object and the remote branch reference point to [expectedCommitSha].
     */
    fun verifyCommitAndBranchRef(
        token: String,
        owner: String,
        repo: String,
        branch: String,
        expectedCommitSha: String
    ): RemoteVerificationResult {
        val repoBase = "/repos/${encodePathSeg(owner)}/${encodePathSeg(repo)}"
        val commitJson = executeJson(token, "$repoBase/git/commits/$expectedCommitSha")
        val confirmedSha = commitJson.optString("sha", "")
        if (confirmedSha != expectedCommitSha) {
            return RemoteVerificationResult(
                verified = false,
                remoteHeadSha = null,
                detail = "Objek commit $expectedCommitSha belum terkonfirmasi di server."
            )
        }

        val refJson = executeJson(token, "$repoBase/git/ref/heads/${encodePathSeg(branch)}")
        val remoteHead = refJson.optJSONObject("object")?.optString("sha")
        val verified = remoteHead == expectedCommitSha
        val detail = if (verified) {
            "Remote verified: branch '$branch' menunjuk ke commit ${expectedCommitSha.take(7)}."
        } else {
            "Commit ada di remote, tetapi HEAD branch '$branch' saat ini menunjuk ke ${remoteHead?.take(7) ?: "unknown"}."
        }
        return RemoteVerificationResult(verified = verified, remoteHeadSha = remoteHead, detail = detail)
    }
}
