package com.hasyim56.batchuploader.security

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.io.File

class SecureTokenStore(context: Context) {

    private val appContext = context.applicationContext

    private val prefs: SharedPreferences? by lazy {
        createEncryptedPrefs(retryAfterReset = true)
    }

    private fun createEncryptedPrefs(retryAfterReset: Boolean): SharedPreferences? {
        return try {
            val masterKey = MasterKey.Builder(appContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()

            EncryptedSharedPreferences.create(
                appContext,
                PREF_FILE,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        } catch (_: Exception) {
            if (retryAfterReset) {
                try {
                    val sharedPrefsDir = File(appContext.applicationInfo.dataDir, "shared_prefs")
                    val corruptFile = File(sharedPrefsDir, "$PREF_FILE.xml")
                    if (corruptFile.exists()) {
                        corruptFile.delete()
                    }
                } catch (_: Exception) {
                    // Ignore file cleanup failure
                }
                createEncryptedPrefs(retryAfterReset = false)
            } else {
                null
            }
        }
    }

    fun saveToken(token: String) {
        val clean = token.trim()
        if (clean.isEmpty()) return
        inMemoryToken = clean
        prefs?.edit()?.putString(KEY_PAT, clean)?.commit()
    }

    fun getToken(): String? {
        val stored = prefs?.getString(KEY_PAT, null)
        if (!stored.isNullOrBlank()) {
            inMemoryToken = stored
            return stored
        }
        return inMemoryToken?.takeIf { it.isNotBlank() }
    }

    fun hasToken(): Boolean = getToken() != null

    fun getMaskedPreview(): String {
        val t = getToken() ?: return ""
        return if (t.length <= 8) "****" else "${t.take(4)}...${t.takeLast(4)}"
    }

    fun clearToken() {
        inMemoryToken = null
        prefs?.edit()?.remove(KEY_PAT)?.commit()
    }

    companion object {
        private const val PREF_FILE = "gh_batch_uploader_secure_prefs"
        private const val KEY_PAT = "github_pat_encrypted"

        @Volatile
        private var inMemoryToken: String? = null
    }
}
