package com.hasyim56.batchuploader

import android.Manifest
import android.content.Context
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
import com.getcapacitor.BridgeActivity
import com.hasyim56.batchuploader.plugin.BatchUploaderPlugin
import com.hasyim56.batchuploader.ui.FontAssetRegistry
import com.hasyim56.batchuploader.ui.LocalFontFamily

class MainActivity : BridgeActivity() {

    private var nativeSplashView: View? = null
    private var splashDismissed = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private val failsafeSplashDismissRunnable = Runnable {
        dismissNativeSplash()
    }

    private val requestNotificationPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ ->
            // Foreground service continues safely even if user declines notification visibility
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(BatchUploaderPlugin::class.java)
        FontAssetRegistry.preloadAll(this)
        super.onCreate(savedInstanceState)

        val isDark = resolveEffectiveIsDark()
        applySystemBarsTheme(isDark)
        attachNativeSplashOverlay(isDark)
        configureWebViewInteraction()
        requestNotificationPermissionIfNeeded()

        // Hard failsafe so WebView is never trapped behind the native overlay if JS boot stalls
        mainHandler.postDelayed(failsafeSplashDismissRunnable, SPLASH_FAILSAFE_TIMEOUT_MS)
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(failsafeSplashDismissRunnable)
        nativeSplashView?.animate()?.cancel()
        nativeSplashView = null
        super.onDestroy()
    }

    fun updateThemePreference(theme: String) {
        val normalized = if (theme == "light") "light" else "dark"
        getSharedPreferences(UI_PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_THEME, normalized)
            .apply()
        val isDark = normalized == "dark"
        runOnUiThread {
            applySystemBarsTheme(isDark)
            nativeSplashView?.let { applySplashViewTheme(it, isDark) }
        }
    }

    fun dismissNativeSplash() {
        runOnUiThread {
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

    private fun resolveEffectiveIsDark(): Boolean {
        val saved = getSharedPreferences(UI_PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_THEME, null)
        return when (saved) {
            "light" -> false
            "dark" -> true
            else -> (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                Configuration.UI_MODE_NIGHT_YES
        }
    }

    private fun attachNativeSplashOverlay(isDark: Boolean) {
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

        applySplashViewTheme(splash, isDark)
        contentRoot.addView(splash)
        nativeSplashView = splash
    }

    private fun applySplashViewTheme(splash: View, isDark: Boolean) {
        val bgColor = Color.parseColor(if (isDark) "#000000" else "#F4F4F2")
        val primaryText = Color.parseColor(if (isDark) "#F4F4F2" else "#000000")
        val secondaryText = Color.parseColor(if (isDark) "#9A9A96" else "#525252")
        val accentColor = Color.parseColor(if (isDark) "#FFB000" else "#000000")
        val trackBg = Color.parseColor(if (isDark) "#141414" else "#E2E2DF")

        splash.setBackgroundColor(bgColor)
        splash.findViewById<TextView>(R.id.native_splash_title)?.apply {
            setTextColor(primaryText)
            typeface = FontAssetRegistry.getFromAssets(
                this@MainActivity,
                "fonts/pixelify-sans/pixelify-sans-700.ttf",
                FontAssetRegistry.getFont(this@MainActivity, LocalFontFamily.PIXELIFY_SANS)
            )
        }
        splash.findViewById<TextView>(R.id.native_splash_subtitle)?.apply {
            setTextColor(secondaryText)
            typeface = FontAssetRegistry.getFont(this@MainActivity, LocalFontFamily.SPACE_MONO)
        }

        val logoFrame = splash.findViewById<View>(R.id.native_splash_logo_frame)
        val layerDrawable = logoFrame?.background?.mutate() as? LayerDrawable
        if (layerDrawable != null) {
            (layerDrawable.findDrawableByLayerId(R.id.splash_shadow_layer) as? GradientDrawable)
                ?.setColor(accentColor)
            val strokePx = (2 * resources.displayMetrics.density).toInt().coerceAtLeast(1)
            (layerDrawable.findDrawableByLayerId(R.id.splash_plate_layer) as? GradientDrawable)?.apply {
                setColor(Color.WHITE)
                setStroke(strokePx, accentColor)
            }
        }

        val logoImage = splash.findViewById<ImageView>(R.id.native_splash_logo)
        if (logoImage != null) {
            if (isDark) {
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

    private fun applySystemBarsTheme(isDark: Boolean) {
        WindowCompat.setDecorFitsSystemWindows(window, true)
        val barColor = Color.parseColor(if (isDark) "#000000" else "#F4F4F2")
        window.statusBarColor = barColor
        window.navigationBarColor = barColor
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = !isDark
        controller.isAppearanceLightNavigationBars = !isDark
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                requestNotificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    companion object {
        private const val UI_PREFS_NAME = "ex8_ui_prefs"
        private const val KEY_THEME = "theme"
        private const val SPLASH_FAILSAFE_TIMEOUT_MS = 2500L
        private const val SPLASH_FADE_OUT_MS = 280L
    }
}
