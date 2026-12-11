package com.hasyim56.batchuploader

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.ImageView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import android.view.WindowManager
import com.getcapacitor.BridgeActivity
import com.hasyim56.batchuploader.biometric.BiometricAuthPlugin
import com.hasyim56.batchuploader.biometric.BiometricSessionManager
import com.hasyim56.batchuploader.biometric.GoLocalDatabaseBridge
import com.hasyim56.batchuploader.notification.AppNotificationManager
import com.hasyim56.batchuploader.plugin.BatchUploaderPlugin
import com.hasyim56.batchuploader.uploadmethod.OctokitBatchUploadPlugin
import com.hasyim56.batchuploader.storage.SharedStorageInitializer
import com.hasyim56.batchuploader.ui.FontAssetRegistry
import com.hasyim56.batchuploader.ui.LocalFontFamily
import java.util.Locale

class MainActivity : BridgeActivity() {

    private var nativeSplashView: View? = null
    private var splashDismissed = false
    private var lastTopInsetDp = 0f
    private var lastRightInsetDp = 0f
    private var lastBottomInsetDp = 0f
    private var lastLeftInsetDp = 0f
    private var lastImeOpen = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private val failsafeSplashDismissRunnable = Runnable {
        dismissNativeSplash()
    }

    private var pendingNotificationPermissionCallback: ((Boolean) -> Unit)? = null

    private val requestNotificationPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            BiometricSessionManager.popExternalSystemActivity()
            pendingNotificationPermissionCallback?.invoke(granted)
            pendingNotificationPermissionCallback = null
        }

    private val requestLegacyStoragePermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            BiometricSessionManager.popExternalSystemActivity()
            if (granted) {
                SharedStorageInitializer.ensureInitializedAsync(applicationContext)
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(BatchUploaderPlugin::class.java)
        registerPlugin(OctokitBatchUploadPlugin::class.java)
        registerPlugin(BiometricAuthPlugin::class.java)
        FontAssetRegistry.preloadAll(this)
        super.onCreate(savedInstanceState)

        AppNotificationManager.ensureChannels(applicationContext)
        val themeId = resolveEffectiveThemeId()
        applySystemBarsTheme(themeId)
        syncWindowSecureFlag()
        attachNativeSplashOverlay(themeId)
        configureWebViewInteraction()
        configureEdgeToEdgeWindowInsets()
        handleNotificationIntent(intent)
        requestNotificationPermissionIfNeeded()
        SharedStorageInitializer.ensureInitializedAsync(applicationContext)
        requestLegacyStoragePermissionIfNeeded()

        // Hard failsafe so WebView is never trapped behind the native overlay if JS boot stalls
        mainHandler.postDelayed(failsafeSplashDismissRunnable, SPLASH_FAILSAFE_TIMEOUT_MS)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleNotificationIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        syncWindowSecureFlag()
        val shouldLock = BiometricSessionManager.onAppForegrounded(applicationContext)
        if (shouldLock) {
            BiometricAuthPlugin.getActiveInstance()?.emitBackgroundLockIfNeeded("BACKGROUND_RESUME")
        }
        SharedStorageInitializer.ensureInitializedAsync(applicationContext)
    }

    override fun onResume() {
        super.onResume()
        bridge?.webView?.let { ViewCompat.requestApplyInsets(it) }
        pushWindowInsetsCssToWebView()
    }

    override fun onStop() {
        BiometricSessionManager.onAppBackgrounded(applicationContext, isChangingConfigurations)
        super.onStop()
    }

    fun syncWindowSecureFlag() {
        val loaded = GoLocalDatabaseBridge.loadVerifiedConfig(applicationContext)
        runOnUiThread {
            if (loaded.config.enabled) {
                window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(failsafeSplashDismissRunnable)
        nativeSplashView?.animate()?.cancel()
        nativeSplashView = null
        super.onDestroy()
    }

    fun updateThemePreference(theme: String) {
        val normalized = normalizeThemeId(theme)
        getSharedPreferences(UI_PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_THEME, normalized)
            .apply()
        runOnUiThread {
            applySystemBarsTheme(normalized)
            nativeSplashView?.let { applySplashViewTheme(it, normalized) }
        }
    }

    fun dismissNativeSplash() {
        runOnUiThread {
            pushWindowInsetsCssToWebView()
            if (splashDismissed) return@runOnUiThread
            splashDismissed = true
            mainHandler.removeCallbacks(failsafeSplashDismissRunnable)

            val view = nativeSplashView ?: return@runOnUiThread
            view.animate()
                .alpha(0f)
                .scaleX(1.015f)
                .scaleY(1.015f)
                .setDuration(SPLASH_FADE_OUT_MS)
                .withEndAction {
                    (view.parent as? ViewGroup)?.removeView(view)
                    nativeSplashView = null
                }
                .start()
        }
    }

    private fun normalizeThemeId(raw: String?): String {
        return when (raw?.trim()?.lowercase()) {
            "light", "crimson-oneui", "noir", "nocturne", "dark" -> raw.trim().lowercase()
            else -> "dark"
        }
    }

    private fun resolveEffectiveThemeId(): String {
        val saved = getSharedPreferences(UI_PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_THEME, null)
        return when (saved) {
            "light", "crimson-oneui", "noir", "nocturne", "dark" -> saved
            else -> {
                val isNight = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                    Configuration.UI_MODE_NIGHT_YES
                if (isNight) "dark" else "light"
            }
        }
    }

    private fun attachNativeSplashOverlay(themeId: String) {
        val contentRoot = findViewById<ViewGroup>(android.R.id.content) ?: return
        val splash = LayoutInflater.from(this).inflate(R.layout.view_native_splash, contentRoot, false)

        ViewCompat.setOnApplyWindowInsetsListener(splash) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        val logoImage = splash.findViewById<ImageView>(R.id.native_splash_logo)
        decodeBoundedBrandLogo(512)?.let { bmp ->
            logoImage?.setImageBitmap(bmp)
        }

        applySplashViewTheme(splash, themeId)
        contentRoot.addView(splash)
        nativeSplashView = splash
    }

    private fun applySplashViewTheme(splash: View, themeId: String) {
        val isLight = themeId == "light"
        val bgHex = when (themeId) {
            "light" -> "#F4F4F2"
            "crimson-oneui" -> "#080808"
            "noir" -> "#050507"
            "nocturne" -> "#050706"
            else -> "#000000"
        }
        val primaryHex = when (themeId) {
            "light" -> "#000000"
            "crimson-oneui" -> "#F5F5F7"
            "noir" -> "#FAFAFA"
            "nocturne" -> "#E8ECE7"
            else -> "#F4F4F2"
        }
        val secondaryHex = when (themeId) {
            "light" -> "#525252"
            "crimson-oneui" -> "#A1A1AA"
            "noir" -> "#9CA3AF"
            "nocturne" -> "#91A895"
            else -> "#9A9A96"
        }
        val accentHex = when (themeId) {
            "light" -> "#000000"
            "crimson-oneui" -> "#A31327"
            "noir" -> "#FFFFFF"
            "nocturne" -> "#91A895"
            else -> "#FFB000"
        }
        val trackHex = when (themeId) {
            "light" -> "#E2E2DF"
            "crimson-oneui" -> "#18181B"
            "noir" -> "#16161B"
            "nocturne" -> "#0E1310"
            else -> "#141414"
        }

        val bgColor = Color.parseColor(bgHex)
        val primaryText = Color.parseColor(primaryHex)
        val secondaryText = Color.parseColor(secondaryHex)
        val accentColor = Color.parseColor(accentHex)
        val trackBg = Color.parseColor(trackHex)

        splash.setBackgroundColor(bgColor)
        splash.findViewById<TextView>(R.id.native_splash_title)?.apply {
            setTextColor(primaryText)
            typeface = when (themeId) {
                "crimson-oneui" -> FontAssetRegistry.getFromAssets(
                    this@MainActivity,
                    "fonts/plus-jakarta-sans/plus-jakarta-sans-800.ttf",
                    FontAssetRegistry.getFont(this@MainActivity, LocalFontFamily.PLUS_JAKARTA_SANS)
                )
                "noir" -> FontAssetRegistry.getFromAssets(
                    this@MainActivity,
                    "fonts/inter/inter-700.ttf",
                    FontAssetRegistry.getFont(this@MainActivity, LocalFontFamily.INTER)
                )
                "nocturne" -> FontAssetRegistry.getFromAssets(
                    this@MainActivity,
                    "fonts/dm-serif-display/dm-serif-display-400.ttf",
                    FontAssetRegistry.getFont(this@MainActivity, LocalFontFamily.DM_SERIF_DISPLAY)
                )
                else -> FontAssetRegistry.getFromAssets(
                    this@MainActivity,
                    "fonts/pixelify-sans/pixelify-sans-700.ttf",
                    FontAssetRegistry.getFont(this@MainActivity, LocalFontFamily.PIXELIFY_SANS)
                )
            }
        }
        splash.findViewById<TextView>(R.id.native_splash_subtitle)?.apply {
            setTextColor(secondaryText)
            typeface = when (themeId) {
                "crimson-oneui", "noir" -> FontAssetRegistry.getFont(this@MainActivity, LocalFontFamily.INTER)
                "nocturne" -> FontAssetRegistry.getFont(this@MainActivity, LocalFontFamily.DM_SANS)
                else -> FontAssetRegistry.getFont(this@MainActivity, LocalFontFamily.SPACE_MONO)
            }
        }

        val logoFrame = splash.findViewById<View>(R.id.native_splash_logo_frame)
        val layerDrawable = logoFrame?.background?.mutate() as? LayerDrawable
        if (layerDrawable != null) {
            val shadowBg = when (themeId) {
                "crimson-oneui" -> Color.parseColor("#650D18")
                "noir" -> Color.parseColor("#2A2A32")
                "nocturne" -> Color.parseColor("#26382B")
                else -> accentColor
            }
            val radiusPx = when (themeId) {
                "crimson-oneui" -> 22f * resources.displayMetrics.density
                "noir" -> 12f * resources.displayMetrics.density
                "nocturne" -> 22f * resources.displayMetrics.density
                else -> 0f
            }
            (layerDrawable.findDrawableByLayerId(R.id.splash_shadow_layer) as? GradientDrawable)?.apply {
                setColor(shadowBg)
                cornerRadius = radiusPx
            }
            val strokePx = (2 * resources.displayMetrics.density).toInt().coerceAtLeast(1)
            (layerDrawable.findDrawableByLayerId(R.id.splash_plate_layer) as? GradientDrawable)?.apply {
                setColor(if (themeId == "nocturne") Color.parseColor("#0E1310") else Color.WHITE)
                setStroke(strokePx, accentColor)
                cornerRadius = radiusPx
            }
        }

        val logoImage = splash.findViewById<ImageView>(R.id.native_splash_logo)
        if (logoImage != null) {
            if (!isLight) {
                // Subtle luminance/contrast balance without blind inversion so Octocat 3D shading stays intact
                val matrix = ColorMatrix(
                    floatArrayOf(
                        1.04f, 0f, 0f, 0f, -6f,
                        0f, 1.04f, 0f, 0f, -6f,
                        0f, 0f, 1.04f, 0f, -6f,
                        0f, 0f, 0f, 1f, 0f
                    )
                )
                logoImage.colorFilter = ColorMatrixColorFilter(matrix)
            } else {
                logoImage.clearColorFilter()
            }
        }

        splash.findViewById<ProgressBar>(R.id.native_splash_progress)?.apply {
            setBackgroundColor(trackBg)
            indeterminateTintList = ColorStateList.valueOf(accentColor)
        }
    }

    private fun decodeBoundedBrandLogo(targetMaxPx: Int): Bitmap? {
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeResource(resources, R.drawable.h56_logo, bounds)
            var sampleSize = 1
            while (
                bounds.outWidth / sampleSize > targetMaxPx * 2 &&
                bounds.outHeight / sampleSize > targetMaxPx * 2
            ) {
                sampleSize *= 2
            }
            val opts = BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            BitmapFactory.decodeResource(resources, R.drawable.h56_logo, opts)
        } catch (_: Exception) {
            null
        }
    }

    private fun configureWebViewInteraction() {
        val webView = bridge?.webView ?: return
        webView.settings.builtInZoomControls = false
        webView.settings.displayZoomControls = false
        webView.settings.domStorageEnabled = true
        webView.settings.allowFileAccess = true
        webView.settings.cacheMode = WebSettings.LOAD_DEFAULT
        webView.isLongClickable = true

        // Prevent unintended link/image long-press popups while keeping editable inputs
        // (such as PAT paste) and intentional selectable areas working normally.
        webView.setOnLongClickListener { view ->
            val wv = view as? WebView ?: return@setOnLongClickListener false
            val hitType = wv.hitTestResult.type
            when (hitType) {
                WebView.HitTestResult.EDIT_TEXT_TYPE -> false
                WebView.HitTestResult.SRC_ANCHOR_TYPE,
                WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE,
                WebView.HitTestResult.IMAGE_TYPE,
                WebView.HitTestResult.EMAIL_TYPE,
                WebView.HitTestResult.PHONE_TYPE,
                WebView.HitTestResult.GEO_TYPE -> true
                else -> false
            }
        }
    }

    private fun configureEdgeToEdgeWindowInsets() {
        val webView = bridge?.webView ?: return
        ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
            val density = resources.displayMetrics.density.coerceAtLeast(1f)

            lastTopInsetDp = bars.top / density
            lastRightInsetDp = bars.right / density
            lastBottomInsetDp = if (imeVisible) 0f else bars.bottom / density
            lastLeftInsetDp = bars.left / density
            lastImeOpen = imeVisible

            pushWindowInsetsCssToWebView()
            insets
        }
        ViewCompat.requestApplyInsets(webView)
    }

    private fun pushWindowInsetsCssToWebView() {
        val webView = bridge?.webView ?: return
        val script = String.format(
            Locale.US,
            """
            (function() {
              try {
                var r = document.documentElement;
                if (!r) return;
                r.style.setProperty('--android-safe-top', '%.2fpx');
                r.style.setProperty('--android-safe-right', '%.2fpx');
                r.style.setProperty('--android-safe-bottom', '%.2fpx');
                r.style.setProperty('--android-safe-left', '%.2fpx');
                r.dataset.imeOpen = '%s';
              } catch (e) {}
            })();
            """.trimIndent(),
            lastTopInsetDp,
            lastRightInsetDp,
            lastBottomInsetDp,
            lastLeftInsetDp,
            if (lastImeOpen) "1" else "0"
        )
        webView.post {
            webView.evaluateJavascript(script, null)
        }
    }

    private fun applySystemBarsTheme(themeId: String) {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val isLight = themeId == "light"
        val barColor = Color.parseColor(
            when (themeId) {
                "light" -> "#F4F4F2"
                "crimson-oneui" -> "#0E0E11"
                "noir" -> "#09090D"
                "nocturne" -> "#090D0B"
                else -> "#000000"
            }
        )
        window.decorView.setBackgroundColor(barColor)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            @Suppress("DEPRECATION")
            window.statusBarColor = Color.TRANSPARENT
            @Suppress("DEPRECATION")
            window.navigationBarColor = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                Color.TRANSPARENT
            } else {
                barColor
            }
        }
        if (Build.VERSION.SDK_INT in Build.VERSION_CODES.Q..Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            @Suppress("DEPRECATION")
            window.isStatusBarContrastEnforced = false
            @Suppress("DEPRECATION")
            window.isNavigationBarContrastEnforced = false
        }
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = isLight
        controller.isAppearanceLightNavigationBars = isLight
    }

    private fun handleNotificationIntent(intent: Intent?) {
        val payload = AppNotificationManager.extractTapPayload(intent) ?: return
        val plugin = BatchUploaderPlugin.getActiveInstance()
        if (plugin != null) {
            plugin.emitNotificationOpened(payload)
        } else {
            AppNotificationManager.setPendingTapPayload(payload)
        }
    }

    fun requestNotificationPermissionFromPlugin(callback: (Boolean) -> Unit) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            AppNotificationManager.hasPostNotificationPermission(this)
        ) {
            callback(true)
            return
        }
        runOnUiThread {
            pendingNotificationPermissionCallback = callback
            BiometricSessionManager.pushExternalSystemActivity()
            requestNotificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (!BiometricSessionManager.getSnapshot(applicationContext).isUnlocked) return
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                BiometricSessionManager.pushExternalSystemActivity()
                requestNotificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun requestLegacyStoragePermissionIfNeeded() {
        if (!SharedStorageInitializer.needsLegacyWritePermission(this)) return
        // Avoid prompting runtime storage dialog concurrently over an active biometric gate
        if (!BiometricSessionManager.getSnapshot(applicationContext).isUnlocked) return

        val prefs = getSharedPreferences(UI_PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.getBoolean(KEY_LEGACY_STORAGE_PROMPTED, false)) return
        prefs.edit().putBoolean(KEY_LEGACY_STORAGE_PROMPTED, true).apply()

        BiometricSessionManager.pushExternalSystemActivity()
        requestLegacyStoragePermission.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
    }

    companion object {
        private const val UI_PREFS_NAME = "ex8_ui_prefs"
        private const val KEY_THEME = "theme"
        private const val KEY_LEGACY_STORAGE_PROMPTED = "legacy_storage_permission_prompted"
        private const val SPLASH_FAILSAFE_TIMEOUT_MS = 2500L
        private const val SPLASH_FADE_OUT_MS = 280L
    }
}
