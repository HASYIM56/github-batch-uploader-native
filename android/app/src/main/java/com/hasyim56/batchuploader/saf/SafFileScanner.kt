package com.hasyim56.batchuploader.saf

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Base64OutputStream
import androidx.documentfile.provider.DocumentFile
import com.hasyim56.batchuploader.network.ErrorCategory
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.io.InputStream
import java.util.concurrent.atomic.AtomicLong

data class ScannedSafFile(
    val id: String,
    val uriString: String,
    val name: String,
    val rawPath: String,
    val hasRootFolder: Boolean,
    val size: Long,
    val mimeType: String,
    val hasPersistablePermission: Boolean = false,
    val sourceTreeUri: String? = null
)

object SafFileScanner {

    private val IGNORED_NAMES = setOf(".DS_Store", "Thumbs.db", "desktop.ini")
    private val IGNORED_DIRS = setOf(".git")
    private val idSequence = AtomicLong(0L)

    private fun nextUniqueId(pathOrName: String): String {
        val seq = idSequence.incrementAndGet()
        val hash = Integer.toHexString(pathOrName.hashCode())
        return "${System.currentTimeMillis()}-$seq-$hash"
    }

    fun takePersistableReadPermission(
        context: Context,
        uri: Uri,
        grantedFlags: Int = Intent.FLAG_GRANT_READ_URI_PERMISSION
    ): Boolean {
        val resolver = context.contentResolver
        val alreadyPersisted = try {
            resolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission }
        } catch (_: Exception) {
            false
        }
        if (alreadyPersisted) return true

        val takeFlags = (grantedFlags and Intent.FLAG_GRANT_READ_URI_PERMISSION)
            .let { if (it == 0) Intent.FLAG_GRANT_READ_URI_PERMISSION else it }
        try {
            resolver.takePersistableUriPermission(uri, takeFlags)
        } catch (_: SecurityException) {
            return false
        } catch (_: IllegalArgumentException) {
            return false
        } catch (_: UnsupportedOperationException) {
            return false
        } catch (_: Exception) {
            return false
        }

        return try {
            resolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission }
        } catch (_: Exception) {
            false
        }
    }

    private fun extractTreeIdSafe(uri: Uri): String? = try {
        DocumentsContract.getTreeDocumentId(uri)
    } catch (_: Exception) {
        null
    }

    fun hasPersistedUriPermission(
        context: Context,
        uriString: String?,
        sourceTreeUri: String? = null
    ): Boolean {
        if (uriString.isNullOrBlank() && sourceTreeUri.isNullOrBlank()) return false
        return try {
            val perms = context.contentResolver.persistedUriPermissions
                .filter { it.isReadPermission }
            if (perms.isEmpty()) return false

            val targetUri = uriString?.takeIf { it.isNotBlank() }?.let { Uri.parse(it) }
            val targetTreeId = targetUri?.let { extractTreeIdSafe(it) }
            val treeUri = sourceTreeUri?.takeIf { it.isNotBlank() }?.let { Uri.parse(it) }
            val expectedTreeId = treeUri?.let { extractTreeIdSafe(it) }

            perms.any { perm ->
                if (targetUri != null && perm.uri == targetUri) return@any true
                if (treeUri != null && perm.uri == treeUri) return@any true

                val permTreeId = extractTreeIdSafe(perm.uri)
                if (permTreeId != null) {
                    if (targetUri != null &&
                        perm.uri.authority == targetUri.authority &&
                        targetTreeId == permTreeId
                    ) {
                        return@any true
                    }
                    if (treeUri != null &&
                        perm.uri.authority == treeUri.authority &&
                        expectedTreeId == permTreeId
                    ) {
                        return@any true
                    }
                }
                false
            }
        } catch (_: Exception) {
            false
        }
    }

    fun isUriReadable(context: Context, uriString: String?): Boolean {
        if (uriString.isNullOrBlank()) return false
        return try {
            val uri = Uri.parse(uriString)
            context.contentResolver.openInputStream(uri)?.use { true } ?: false
        } catch (_: Exception) {
            false
        }
    }

    fun scanTreeUri(
        context: Context,
        treeUri: Uri,
        ignoreHidden: Boolean,
        customPatterns: List<String>,
        grantedFlags: Int = Intent.FLAG_GRANT_READ_URI_PERMISSION
    ): List<ScannedSafFile> {
        val hasPersisted = takePersistableReadPermission(context, treeUri, grantedFlags)
        val rootDoc = DocumentFile.fromTreeUri(context, treeUri) ?: return emptyList()
        val rootName = rootDoc.name ?: "folder"
        val results = mutableListOf<ScannedSafFile>()

        val rootDocId = extractTreeIdSafe(treeUri)
        if (rootDocId != null) {
            val fastSucceeded = traverseTreeViaDocumentsContract(
                context = context,
                treeUri = treeUri,
                parentDocId = rootDocId,
                currentPath = rootName,
                hasRootFolder = true,
                ignoreHidden = ignoreHidden,
                customPatterns = customPatterns,
                hasPersistablePermission = hasPersisted,
                sourceTreeUri = treeUri.toString(),
                out = results
            )
            if (fastSucceeded) {
                return results
            }
            results.clear()
        }

        traverseDocument(
            context = context,
            doc = rootDoc,
            currentPath = rootName,
            hasRootFolder = true,
            ignoreHidden = ignoreHidden,
            customPatterns = customPatterns,
            hasPersistablePermission = hasPersisted,
            sourceTreeUri = treeUri.toString(),
            out = results
        )
        return results
    }

    private fun traverseTreeViaDocumentsContract(
        context: Context,
        treeUri: Uri,
        parentDocId: String,
        currentPath: String,
        hasRootFolder: Boolean,
        ignoreHidden: Boolean,
        customPatterns: List<String>,
        hasPersistablePermission: Boolean,
        sourceTreeUri: String,
        out: MutableList<ScannedSafFile>
    ): Boolean {
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE
        )

        val childDirs = mutableListOf<Pair<String, String>>()
        try {
            val cursor = context.contentResolver.query(childrenUri, projection, null, null, null)
                ?: return false
            cursor.use { c ->
                val idCol = c.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
                val nameCol = c.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
                val mimeCol = c.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
                val sizeCol = c.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
                if (idCol < 0 || nameCol < 0) return false

                while (c.moveToNext()) {
                    val docId = c.getString(idCol) ?: continue
                    val name = c.getString(nameCol) ?: continue
                    val mime = if (mimeCol >= 0 && !c.isNull(mimeCol)) {
                        c.getString(mimeCol) ?: "application/octet-stream"
                    } else {
                        "application/octet-stream"
                    }
                    val isDir = mime == DocumentsContract.Document.MIME_TYPE_DIR
                    val childPath = "$currentPath/$name"

                    if (ignoreHidden) {
                        if (IGNORED_NAMES.contains(name) || (isDir && IGNORED_DIRS.contains(name))) {
                            continue
                        }
                    }
                    if (matchesCustomIgnore(childPath, name, customPatterns)) {
                        continue
                    }

                    if (isDir) {
                        childDirs.add(docId to childPath)
                    } else {
                        val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
                        var size = if (sizeCol >= 0 && !c.isNull(sizeCol)) c.getLong(sizeCol) else -1L
                        if (size < 0L) {
                            size = queryUriMetadata(context, docUri).second
                        }
                        val resolvedMime = if (mime.isNotBlank()) {
                            mime
                        } else {
                            context.contentResolver.getType(docUri) ?: "application/octet-stream"
                        }
                        out.add(
                            ScannedSafFile(
                                id = nextUniqueId(childPath),
                                uriString = docUri.toString(),
                                name = name,
                                rawPath = childPath,
                                hasRootFolder = hasRootFolder,
                                size = size.coerceAtLeast(0L),
                                mimeType = resolvedMime,
                                hasPersistablePermission = hasPersistablePermission,
                                sourceTreeUri = sourceTreeUri
                            )
                        )
                    }
                }
            }
        } catch (_: Exception) {
            return false
        }

        for ((subDocId, subPath) in childDirs) {
            val ok = traverseTreeViaDocumentsContract(
                context = context,
                treeUri = treeUri,
                parentDocId = subDocId,
                currentPath = subPath,
                hasRootFolder = hasRootFolder,
                ignoreHidden = ignoreHidden,
                customPatterns = customPatterns,
                hasPersistablePermission = hasPersistablePermission,
                sourceTreeUri = sourceTreeUri,
                out = out
            )
            if (!ok) {
                return false
            }
        }
        return true
    }

    /**
     * Attempts to re-locate a file inside a persisted SAF tree URI using its relative segments
     * when a previously recorded child document URI fails during recovery.
     */
    fun resolveDocumentUriFromTree(
        context: Context,
        sourceTreeUri: String?,
        relativeOrFinalPath: String
    ): Uri? {
        if (sourceTreeUri.isNullOrBlank() || relativeOrFinalPath.isBlank()) return null
        return try {
            val treeUri = Uri.parse(sourceTreeUri)
            takePersistableReadPermission(context, treeUri)
            val rootDoc = DocumentFile.fromTreeUri(context, treeUri) ?: return null
            val rootName = rootDoc.name
            val rawSegments = relativeOrFinalPath.trim('/')
                .split('/')
                .filter { it.isNotBlank() && it != "." && it != ".." }
            if (rawSegments.isEmpty()) return null

            val candidatePaths = mutableListOf<List<String>>()
            if (!rootName.isNullOrBlank() && rawSegments.first() == rootName && rawSegments.size > 1) {
                candidatePaths.add(rawSegments.drop(1))
            }
            candidatePaths.add(rawSegments)

            for (segments in candidatePaths) {
                var current: DocumentFile? = rootDoc
                for (seg in segments) {
                    current = current?.findFile(seg)
                    if (current == null) break
                }
                if (current != null && current.isFile) {
                    return current.uri
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    fun scanSingleUris(
        context: Context,
        uris: List<Uri>,
        ignoreHidden: Boolean,
        customPatterns: List<String>,
        grantedFlags: Int = Intent.FLAG_GRANT_READ_URI_PERMISSION
    ): List<ScannedSafFile> {
        val results = mutableListOf<ScannedSafFile>()
        for (uri in uris) {
            val hasPersisted = takePersistableReadPermission(context, uri, grantedFlags)
            val meta = queryUriMetadata(context, uri)
            if (ignoreHidden && IGNORED_NAMES.contains(meta.first)) continue
            if (matchesCustomIgnore(meta.first, meta.first, customPatterns)) continue
            val mime = try {
                context.contentResolver.getType(uri) ?: "application/octet-stream"
            } catch (_: Exception) {
                "application/octet-stream"
            }
            results.add(
                ScannedSafFile(
                    id = nextUniqueId(meta.first),
                    uriString = uri.toString(),
                    name = meta.first,
                    rawPath = meta.first,
                    hasRootFolder = false,
                    size = meta.second,
                    mimeType = mime,
                    hasPersistablePermission = hasPersisted,
                    sourceTreeUri = null
                )
            )
        }
        return results
    }

    private fun traverseDocument(
        context: Context,
        doc: DocumentFile,
        currentPath: String,
        hasRootFolder: Boolean,
        ignoreHidden: Boolean,
        customPatterns: List<String>,
        hasPersistablePermission: Boolean,
        sourceTreeUri: String?,
        out: MutableList<ScannedSafFile>
    ) {
        val children = try {
            doc.listFiles()
        } catch (_: Exception) {
            emptyArray()
        }
        for (child in children) {
            try {
                val name = child.name ?: continue
                val childPath = "$currentPath/$name"
                if (ignoreHidden) {
                    if (IGNORED_NAMES.contains(name) || (child.isDirectory && IGNORED_DIRS.contains(name))) {
                        continue
                    }
                }
                if (matchesCustomIgnore(childPath, name, customPatterns)) {
                    continue
                }

                if (child.isDirectory) {
                    traverseDocument(
                        context = context,
                        doc = child,
                        currentPath = childPath,
                        hasRootFolder = hasRootFolder,
                        ignoreHidden = ignoreHidden,
                        customPatterns = customPatterns,
                        hasPersistablePermission = hasPersistablePermission,
                        sourceTreeUri = sourceTreeUri,
                        out = out
                    )
                } else if (child.isFile) {
                    val size = child.length().takeIf { it >= 0L }
                        ?: queryUriMetadata(context, child.uri).second
                    val mime = child.type
                        ?: context.contentResolver.getType(child.uri)
                        ?: "application/octet-stream"
                    out.add(
                        ScannedSafFile(
                            id = nextUniqueId(childPath),
                            uriString = child.uri.toString(),
                            name = name,
                            rawPath = childPath,
                            hasRootFolder = hasRootFolder,
                            size = size,
                            mimeType = mime,
                            hasPersistablePermission = hasPersistablePermission,
                            sourceTreeUri = sourceTreeUri
                        )
                    )
                }
            } catch (_: Exception) {
                // Skip unreadable entry without aborting entire folder traversal
            }
        }
    }

    private fun queryUriMetadata(context: Context, uri: Uri): Pair<String, Long> {
        var name = uri.lastPathSegment ?: "file"
        var size = 0L
        try {
            context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0) {
                        name = cursor.getString(nameIdx) ?: name
                    }
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        size = cursor.getLong(sizeIdx).coerceAtLeast(0L)
                    }
                }
            }
        } catch (_: Exception) {
            // Best-effort metadata query
        }
        return name to size
    }

    private fun matchesCustomIgnore(
        pathStr: String,
        nameStr: String,
        patterns: List<String>
    ): Boolean {
        if (patterns.isEmpty()) return false
        val segments = pathStr.split("/")
        for (pat in patterns) {
            if (pat.startsWith("*.")) {
                val ext = pat.substring(1).lowercase()
                if (nameStr.lowercase().endsWith(ext)) return true
            } else if (nameStr == pat || segments.contains(pat)) {
                return true
            }
        }
        return false
    }

    /**
     * Streams a content:// URI into Base64 using buffered 32KB chunks to keep memory usage bounded.
     */
    fun streamUriToBase64(context: Context, uriString: String): String {
        val uri = Uri.parse(uriString)
        val input: InputStream = try {
            context.contentResolver.openInputStream(uri)
                ?: throw SafUriAccessException(
                    ErrorCategory.SOURCE_NOT_FOUND,
                    "Tidak dapat membuka file URI SAF (${SafStagingManager.redactUriForLog(uriString)})."
                )
        } catch (sec: SecurityException) {
            throw SafUriAccessException(
                ErrorCategory.URI_PERMISSION_REVOKED,
                "Izin akses Android SAF dicabut untuk ${SafStagingManager.redactUriForLog(uriString)}.",
                sec
            )
        } catch (fnf: FileNotFoundException) {
            throw SafUriAccessException(
                ErrorCategory.SOURCE_NOT_FOUND,
                "File sumber Android SAF tidak ditemukan (${SafStagingManager.redactUriForLog(uriString)}).",
                fnf
            )
        }
        val baos = ByteArrayOutputStream()
        input.use { stream ->
            Base64OutputStream(baos, Base64.NO_WRAP).use { b64Out ->
                val buffer = ByteArray(32 * 1024)
                var read: Int
                while (stream.read(buffer).also { read = it } != -1) {
                    b64Out.write(buffer, 0, read)
                }
            }
        }
        return baos.toString(Charsets.UTF_8.name())
    }
}
