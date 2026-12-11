package com.hasyim56.batchuploader.storage

import android.Manifest
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Idempotent, lifecycle-safe initializer that ensures the shared storage folder
 * `HASYIM56-Batch-Github-Uploader` and dummy file `pesan.txt` exist on Android.
 *
 * Compatibility strategy across Android versions (`minSdk 23` .. `targetSdk 35`):
 * - Android 6–10 (API 23–29, with `WRITE_EXTERNAL_STORAGE` + `requestLegacyExternalStorage`):
 *   Directly creates `/storage/emulated/0/HASYIM56-Batch-Github-Uploader/pesan.txt`.
 * - Android 11+ (API 30+):
 *   Uses direct `/storage/emulated/0/HASYIM56-Batch-Github-Uploader/pesan.txt` when
 *   `Environment.isExternalStorageManager()` or direct root write is permitted; otherwise
 *   falls back to policy-compliant Scoped Storage (`Documents/HASYIM56-Batch-Github-Uploader/pesan.txt`)
 *   via `MediaStore` with query-before-insert deduplication.
 *
 * Guarantees:
 * - Never blocks main thread / app startup.
 * - Never crashes on missing permissions or Scoped Storage restrictions.
 * - Never overwrites, truncates, or duplicates existing folders/files or user data.
 */
object SharedStorageInitializer {

    private const val TAG = "SharedStorageInit"
    const val DIRECTORY_NAME = "HASYIM56-Batch-Github-Uploader"
    const val FILE_NAME = "pesan.txt"
    const val FILE_CONTENT = "Gunakan seperlunya, tetap semangat ~HASYIM56"

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val inFlight = AtomicBoolean(false)
    private val completedSuccessfully = AtomicBoolean(false)
    private val writeLock = Any()

    enum class ProvisionStatus {
        CREATED_DIRECT,
        ALREADY_EXISTS_DIRECT,
        CREATED_MEDIASTORE,
        ALREADY_EXISTS_MEDIASTORE,
        PERMISSION_REQUIRED,
        STORAGE_UNAVAILABLE,
        SKIPPED_CONFLICT,
        FAILED_SAFELY
    }

    /**
     * Checks whether runtime `WRITE_EXTERNAL_STORAGE` should be requested on API 23..29.
     */
    fun needsLegacyWritePermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT > Build.VERSION_CODES.Q) {
            return false
        }
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.WRITE_EXTERNAL_STORAGE
        ) != PackageManager.PERMISSION_GRANTED
    }

    /**
     * Launches idempotent background check/creation without blocking the caller or UI thread.
     */
    fun ensureInitializedAsync(context: Context) {
        if (completedSuccessfully.get()) return
        if (!inFlight.compareAndSet(false, true)) return

        val appContext = context.applicationContext
        scope.launch {
            try {
                val status = ensureInitializedBlocking(appContext)
                if (
                    status == ProvisionStatus.CREATED_DIRECT ||
                    status == ProvisionStatus.ALREADY_EXISTS_DIRECT ||
                    status == ProvisionStatus.CREATED_MEDIASTORE ||
                    status == ProvisionStatus.ALREADY_EXISTS_MEDIASTORE
                ) {
                    completedSuccessfully.set(true)
                }
            } catch (t: Throwable) {
                Log.w(TAG, "Non-fatal storage initialization skip: ${t.message}")
            } finally {
                inFlight.set(false)
            }
        }
    }

    /**
     * Synchronous, thread-safe provisioning pass. Callers should invoke on a background thread.
     */
    fun ensureInitializedBlocking(context: Context): ProvisionStatus {
        synchronized(writeLock) {
            val storageState = Environment.getExternalStorageState()
            if (storageState != Environment.MEDIA_MOUNTED) {
                return ProvisionStatus.STORAGE_UNAVAILABLE
            }

            if (canUseDirectSharedStorage(context)) {
                @Suppress("DEPRECATION")
                val externalRoot = Environment.getExternalStorageDirectory()
                val directResult = ensureDirectoryAndFileIdempotent(externalRoot)
                if (
                    directResult == ProvisionStatus.CREATED_DIRECT ||
                    directResult == ProvisionStatus.ALREADY_EXISTS_DIRECT ||
                    directResult == ProvisionStatus.SKIPPED_CONFLICT
                ) {
                    return directResult
                }
            }

            // On Android 10+ (API >= 29), fall back to Scoped Storage Documents collection
            // when arbitrary root /storage/emulated/0 write is restricted by OS Scoped Storage.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                return ensureViaMediaStoreDocuments(context)
            }

            return ProvisionStatus.PERMISSION_REQUIRED
        }
    }

    /**
     * Pure filesystem idempotent helper creating `<baseDir>/HASYIM56-Batch-Github-Uploader/pesan.txt`
     * without ever overwriting or duplicating existing content.
     */
    internal fun ensureDirectoryAndFileIdempotent(baseDir: File): ProvisionStatus {
        return try {
            val targetDir = File(baseDir, DIRECTORY_NAME)
            val targetFile = File(targetDir, FILE_NAME)

            // Never overwrite or touch an already-present file
            if (targetFile.exists()) {
                return ProvisionStatus.ALREADY_EXISTS_DIRECT
            }

            if (targetDir.exists()) {
                if (!targetDir.isDirectory) {
                    return ProvisionStatus.SKIPPED_CONFLICT
                }
            } else {
                if (!targetDir.mkdirs() && !targetDir.isDirectory) {
                    return ProvisionStatus.PERMISSION_REQUIRED
                }
            }

            // Double-check existence before atomic createNewFile()
            if (targetFile.exists()) {
                return ProvisionStatus.ALREADY_EXISTS_DIRECT
            }

            val created = targetFile.createNewFile()
            if (!created) {
                return ProvisionStatus.ALREADY_EXISTS_DIRECT
            }

            try {
                targetFile.writeText(FILE_CONTENT, Charsets.UTF_8)
            } catch (io: IOException) {
                // Only clean up an empty file we just created if the initial write failed
                runCatching {
                    if (targetFile.length() == 0L) {
                        targetFile.delete()
                    }
                }
                throw io
            }

            ProvisionStatus.CREATED_DIRECT
        } catch (_: SecurityException) {
            ProvisionStatus.PERMISSION_REQUIRED
        } catch (io: IOException) {
            Log.w(TAG, "Direct shared storage write unavailable: ${io.message}")
            ProvisionStatus.PERMISSION_REQUIRED
        } catch (t: Throwable) {
            Log.w(TAG, "Unexpected direct storage error: ${t.message}")
            ProvisionStatus.FAILED_SAFELY
        }
    }

    private fun canUseDirectSharedStorage(context: Context): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager()
        }
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.WRITE_EXTERNAL_STORAGE
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun ensureViaMediaStoreDocuments(context: Context): ProvisionStatus {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return ProvisionStatus.PERMISSION_REQUIRED
        }

        val resolver = context.contentResolver
        val collection: Uri = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        val relativeDir = "${Environment.DIRECTORY_DOCUMENTS}/$DIRECTORY_NAME"
        val relativeDirWithSlash = "$relativeDir/"

        @Suppress("DEPRECATION")
        val publicDocsFile = File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS),
            "$DIRECTORY_NAME/$FILE_NAME"
        )
        if (runCatching { publicDocsFile.exists() }.getOrDefault(false)) {
            return ProvisionStatus.ALREADY_EXISTS_MEDIASTORE
        }

        // Query first so existing user files are NEVER duplicated (no pesan (1).txt) or overwritten
        val projection = arrayOf(MediaStore.MediaColumns._ID)
        val selection = "${MediaStore.MediaColumns.DISPLAY_NAME} = ? AND (" +
            "${MediaStore.MediaColumns.RELATIVE_PATH} = ? OR " +
            "${MediaStore.MediaColumns.RELATIVE_PATH} = ?)"
        val selectionArgs = arrayOf(FILE_NAME, relativeDirWithSlash, relativeDir)

        try {
            resolver.query(collection, projection, selection, selectionArgs, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    return ProvisionStatus.ALREADY_EXISTS_MEDIASTORE
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "MediaStore existence query failed safely: ${t.message}")
            return ProvisionStatus.FAILED_SAFELY
        }

        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, FILE_NAME)
            put(MediaStore.MediaColumns.MIME_TYPE, "text/plain")
            put(MediaStore.MediaColumns.RELATIVE_PATH, relativeDirWithSlash)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }

        var insertedUri: Uri? = null
        return try {
            insertedUri = resolver.insert(collection, values)
                ?: return ProvisionStatus.FAILED_SAFELY

            resolver.openOutputStream(insertedUri, "w")?.use { output ->
                output.write(FILE_CONTENT.toByteArray(Charsets.UTF_8))
                output.flush()
            } ?: throw IOException("Unable to open MediaStore output stream")

            val publishValues = ContentValues().apply {
                put(MediaStore.MediaColumns.IS_PENDING, 0)
            }
            resolver.update(insertedUri, publishValues, null, null)
            ProvisionStatus.CREATED_MEDIASTORE
        } catch (t: Throwable) {
            insertedUri?.let { orphan ->
                runCatching { resolver.delete(orphan, null, null) }
            }
            Log.w(TAG, "Scoped storage write skipped safely: ${t.message}")
            ProvisionStatus.FAILED_SAFELY
        }
    }
}
