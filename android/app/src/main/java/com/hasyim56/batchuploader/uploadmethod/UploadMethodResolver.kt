package com.hasyim56.batchuploader.uploadmethod

import android.content.Context
import java.util.concurrent.ConcurrentHashMap

class UploadMethodResolver(private val context: Context? = null) {

    private val providers = ConcurrentHashMap<UploadMethodId, IGitHubUploadProvider>()

    fun registerProvider(provider: IGitHubUploadProvider) {
        providers[provider.descriptor.id] = provider
    }

    fun getProvider(methodId: UploadMethodId): IGitHubUploadProvider? = providers[methodId]

    fun getDescriptor(methodId: UploadMethodId): UploadMethodDescriptor {
        return providers[methodId]?.descriptor ?: when (methodId) {
            UploadMethodId.LEGACY_DEFAULT -> LEGACY_DESCRIPTOR
            UploadMethodId.GITHUB_BATCH_OCTOKIT_NET -> OCTOKIT_NET_DESCRIPTOR
        }
    }

    fun listDescriptors(): List<UploadMethodDescriptor> = listOf(
        getDescriptor(UploadMethodId.LEGACY_DEFAULT),
        getDescriptor(UploadMethodId.GITHUB_BATCH_OCTOKIT_NET)
    )

    fun getSelectedMethodId(): UploadMethodId {
        val ctx = context?.applicationContext ?: return UploadMethodId.LEGACY_DEFAULT
        val raw = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_SELECTED_METHOD, UploadMethodId.LEGACY_DEFAULT.wireId)
        return UploadMethodId.fromWireId(raw)
    }

    fun setSelectedMethodId(methodId: UploadMethodId): UploadMethodId {
        val ctx = context?.applicationContext ?: return methodId
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SELECTED_METHOD, methodId.wireId)
            .apply()
        return methodId
    }

    companion object {
        private const val PREFS_NAME = "gh_upload_method_selector_prefs"
        private const val KEY_SELECTED_METHOD = "selected_upload_method"

        val LEGACY_DESCRIPTOR = UploadMethodDescriptor(
            id = UploadMethodId.LEGACY_DEFAULT,
            displayName = "Default Batch Upload (Legacy)",
            runtimeNote = "Pipeline bawaan aplikasi (Room + BatchUploadForegroundService/Worker).",
            isDefault = true
        )

        val OCTOKIT_NET_DESCRIPTOR = UploadMethodDescriptor(
            id = UploadMethodId.GITHUB_BATCH_OCTOKIT_NET,
            displayName = "GitHub Batch Upload (Octokit.NET)",
            runtimeNote = "Provider terisolasi berpola Octokit.NET Git Database API dengan streaming SAF OkHttp (Create Blob UTF-8/Base64, Trees, Commits, Refs), checkpoint atomik, dan evaluasi Git LFS.",
            isDefault = false
        )
    }
}
