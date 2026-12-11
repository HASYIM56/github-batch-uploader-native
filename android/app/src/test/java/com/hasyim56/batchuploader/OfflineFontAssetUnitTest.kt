package com.hasyim56.batchuploader

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class OfflineFontAssetUnitTest {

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
    fun allFontAssetsAndManifestExistLocally() {
        val mainDir = resolveMainSrcDir()
        val manifestFile = File(mainDir, "assets/fonts/font-manifest.json")
        assertTrue("font-manifest.json must exist in assets/fonts", manifestFile.isFile)

        val root = JSONObject(manifestFile.readText(Charsets.UTF_8))
        assertTrue(root.optBoolean("offlineReady", false))

        val families = root.getJSONArray("families")
        assertEquals(8, families.length())

        for (i in 0 until families.length()) {
            val fam = families.getJSONObject(i)
            val variants = fam.getJSONArray("variants")
            assertTrue(variants.length() >= 1)
            for (j in 0 until variants.length()) {
                val variant = variants.getJSONObject(j)
                val assetPath = variant.getString("assetPath")
                val resName = variant.getString("resName")

                val assetTtf = File(mainDir, "assets/$assetPath")
                assertTrue("Missing asset TTF: $assetPath", assetTtf.isFile && assetTtf.length() > 10_000L)

                val resTtf = File(mainDir, "res/font/$resName.ttf")
                assertTrue("Missing res/font TTF: $resName.ttf", resTtf.isFile && resTtf.length() > 10_000L)
            }
        }
    }

    @Test
    fun xmlFontFamiliesAndPublicHtmlHaveNoExternalFontCdnDependencies() {
        val mainDir = resolveMainSrcDir()
        val xmlFamilies = listOf(
            "pixelify_sans.xml",
            "space_grotesk.xml",
            "space_mono.xml",
            "plus_jakarta_sans.xml",
            "inter.xml",
            "dm_sans.xml",
            "dm_serif_display.xml",
            "italianno.xml"
        )
        for (xmlName in xmlFamilies) {
            val xmlFile = File(mainDir, "res/font/$xmlName")
            assertTrue("Missing res/font/$xmlName", xmlFile.isFile)
            val xmlText = xmlFile.readText(Charsets.UTF_8)
            assertTrue(xmlText.contains("<font-family"))
            assertTrue(xmlText.contains("app:fontWeight="))
        }

        val publicIndex = File(mainDir, "assets/public/index.html")
        assertTrue("Synced Capacitor assets/public/index.html must exist", publicIndex.isFile)
        val html = publicIndex.readText(Charsets.UTF_8)
        assertFalse("Bundled index.html must NOT reference fonts.googleapis.com", html.contains("fonts.googleapis.com"))
        assertFalse("Bundled index.html must NOT reference fonts.gstatic.com", html.contains("fonts.gstatic.com"))
    }
}
