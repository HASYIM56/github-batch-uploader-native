package com.hasyim56.batchuploader

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class SplashScreenAssetsUnitTest {

    private fun resolveMainSrcDir(): File {
        val candidates = listOf(
            File("src/main"),
            File("app/src/main"),
            File("android/app/src/main")
        )
        return candidates.firstOrNull { it.isDirectory }
            ?: error("Unable to locate Android src/main directory from ${File(".").absolutePath}")
    }

    @Test
    fun nativeSplashResourcesDrawablesAndDayNightColorsExist() {
        val mainDir = resolveMainSrcDir()

        val logoFile = File(mainDir, "res/drawable-nodpi/h56_logo.jpg")
        assertTrue("h56_logo.jpg must exist in res/drawable-nodpi", logoFile.isFile && logoFile.length() > 10_000L)

        val frameDrawable = File(mainDir, "res/drawable/bg_splash_logo_frame.xml")
        assertTrue("bg_splash_logo_frame.xml must exist", frameDrawable.isFile)

        val layoutFile = File(mainDir, "res/layout/view_native_splash.xml")
        assertTrue("view_native_splash.xml must exist", layoutFile.isFile)
        val layoutText = layoutFile.readText(Charsets.UTF_8)
        assertTrue(layoutText.contains("@drawable/h56_logo"))
        assertTrue(layoutText.contains("@font/pixelify_sans"))
        assertTrue(layoutText.contains("@font/space_mono"))

        val lightColors = File(mainDir, "res/values/colors.xml").readText(Charsets.UTF_8)
        val nightColors = File(mainDir, "res/values-night/colors.xml").readText(Charsets.UTF_8)
        assertTrue(lightColors.contains("splash_bg"))
        assertTrue(nightColors.contains("splash_bg"))

        val stringsXml = File(mainDir, "res/values/strings.xml").readText(Charsets.UTF_8)
        assertTrue(stringsXml.contains("Github Batch Uploader"))
        assertTrue(stringsXml.contains("build by @hasyim56_modder"))

        val syncedLogo = File(mainDir, "assets/public/assets/brand/H56.jpg")
        assertTrue("Synced web logo H56.jpg must exist in assets/public/assets/brand", syncedLogo.isFile)
    }
}
