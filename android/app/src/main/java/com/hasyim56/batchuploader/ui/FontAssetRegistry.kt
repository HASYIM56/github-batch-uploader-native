package com.hasyim56.batchuploader.ui

import android.content.Context
import android.graphics.Typeface
import androidx.core.content.res.ResourcesCompat
import com.hasyim56.batchuploader.R
import java.util.concurrent.ConcurrentHashMap

enum class LocalFontFamily(
    val resId: Int,
    val defaultAssetPath: String,
    val systemFallback: Typeface
) {
    PIXELIFY_SANS(
        resId = R.font.pixelify_sans,
        defaultAssetPath = "fonts/pixelify-sans/pixelify-sans-700.ttf",
        systemFallback = Typeface.MONOSPACE
    ),
    SPACE_GROTESK(
        resId = R.font.space_grotesk,
        defaultAssetPath = "fonts/space-grotesk/space-grotesk-400.ttf",
        systemFallback = Typeface.SANS_SERIF
    ),
    SPACE_MONO(
        resId = R.font.space_mono,
        defaultAssetPath = "fonts/space-mono/space-mono-400.ttf",
        systemFallback = Typeface.MONOSPACE
    ),
    PLUS_JAKARTA_SANS(
        resId = R.font.plus_jakarta_sans,
        defaultAssetPath = "fonts/plus-jakarta-sans/plus-jakarta-sans-700.ttf",
        systemFallback = Typeface.SANS_SERIF
    ),
    INTER(
        resId = R.font.inter,
        defaultAssetPath = "fonts/inter/inter-400.ttf",
        systemFallback = Typeface.SANS_SERIF
    ),
    DM_SANS(
        resId = R.font.dm_sans,
        defaultAssetPath = "fonts/dm-sans/dm-sans-400.ttf",
        systemFallback = Typeface.SANS_SERIF
    ),
    DM_SERIF_DISPLAY(
        resId = R.font.dm_serif_display,
        defaultAssetPath = "fonts/dm-serif-display/dm-serif-display-400.ttf",
        systemFallback = Typeface.SERIF
    ),
    ITALIANNO(
        resId = R.font.italianno,
        defaultAssetPath = "fonts/italianno/italianno-400.ttf",
        systemFallback = Typeface.SERIF
    )
}

/**
 * Thread-safe registry and warm-up cache for local embedded fonts stored in
 * both res/font/ and assets/fonts/. Ensures zero network dependency and
 * instant offline availability from first app launch.
 */
object FontAssetRegistry {
    private val resCache = ConcurrentHashMap<LocalFontFamily, Typeface>()
    private val assetCache = ConcurrentHashMap<String, Typeface>()

    fun preloadAll(context: Context) {
        val appContext = context.applicationContext
        LocalFontFamily.values().forEach { family ->
            getFont(appContext, family)
            getFromAssets(appContext, family.defaultAssetPath, family.systemFallback)
        }
    }

    fun getFont(context: Context, family: LocalFontFamily): Typeface {
        resCache[family]?.let { return it }
        val loaded = runCatching {
            ResourcesCompat.getFont(context, family.resId)
        }.getOrNull() ?: getFromAssets(context, family.defaultAssetPath, family.systemFallback)
        resCache[family] = loaded
        return loaded
    }

    fun getFromAssets(
        context: Context,
        assetPath: String,
        fallback: Typeface = Typeface.SANS_SERIF
    ): Typeface {
        assetCache[assetPath]?.let { return it }
        val loaded = runCatching {
            Typeface.createFromAsset(context.assets, assetPath)
        }.getOrNull() ?: fallback
        assetCache[assetPath] = loaded
        return loaded
    }
}
