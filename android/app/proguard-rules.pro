# Retracing metadata for R8 mapping.txt (keep mapping private, never in APK)
-renamesourcefileattribute SourceFile
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature,InnerClasses,EnclosingMethod

# Keep AndroidManifest entry points and WorkManager reflection constructor
-keep class com.hasyim56.batchuploader.MainActivity
-keep class com.hasyim56.batchuploader.service.BatchUploadForegroundService
-keep class com.hasyim56.batchuploader.notification.** { *; }
-keep class com.hasyim56.batchuploader.uploadmethod.** { *; }
-keepclassmembers class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# Keep Capacitor bridge, @CapacitorPlugin classes, and JS/Activity callbacks
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @android.webkit.JavascriptInterface <methods>;
}

# Keep Room Database, Entities, DAOs, and generated implementations
-keep @androidx.room.Database class * { *; }
-keep @androidx.room.Entity class * { *; }
-keep @androidx.room.Dao class * { *; }
-keep class * extends androidx.room.RoomDatabase {
    <init>();
    public <methods>;
}
-keep class * extends com.hasyim56.batchuploader.data.UploadDao
-keep class com.hasyim56.batchuploader.data.AppDatabase_Impl { *; }
-keep class com.hasyim56.batchuploader.data.UploadDao_Impl { *; }

# Keep AndroidX Security Crypto / Tink keyset serialization and ignore optional compile-only Tink refs
-keep class com.google.crypto.tink.** { *; }
-dontwarn com.google.api.client.http.**
-dontwarn com.google.errorprone.annotations.**
-dontwarn org.joda.time.**

# Keep Biometric security module, AndroidX Biometric, and Go Mobile (bbolt) AAR bindings
-keep class com.hasyim56.batchuploader.biometric.** { *; }
-keep class com.hasyim56.batchuploader.biometricdb.** { *; }
-keep class biometricdb.** { *; }
-keep class go.** { *; }
-dontwarn com.hasyim56.batchuploader.biometricdb.**
-dontwarn biometricdb.**
-dontwarn go.**

# Third-party library warnings safely ignored in release shrinking
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn kotlinx.coroutines.DebugProbesKt
-dontwarn androidx.room.paging.**
-dontwarn org.codehaus.mojo.animal_sniffer.**

# Keep Complete Git Commit History Reset (Orphan Branch) module and Eclipse JGit transport/core classes
-keep class com.hasyim56.batchuploader.gitreset.** { *; }
-keep class org.eclipse.jgit.** { *; }
-keepclassmembers class org.eclipse.jgit.** { *; }
-dontwarn org.eclipse.jgit.**
-dontwarn org.slf4j.**
-dontwarn java.lang.management.**
-dontwarn javax.naming.**
-dontwarn org.ietf.jgss.**
-dontwarn javax.security.auth.kerberos.**
-dontwarn org.bouncycastle.**
-dontwarn com.jcraft.jsch.**
-dontwarn org.apache.sshd.**
-dontwarn net.i2p.crypto.**
-dontwarn com.googlecode.javaewah.**
-dontwarn org.apache.commons.codec.**
