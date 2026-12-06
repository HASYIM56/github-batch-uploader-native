<div align="center">
  <img src="android/H56.jpg" alt="GitHub Batch Folder Uploader Pro" width="128" />
  <h1>GitHub Batch Folder Uploader Pro (Android Hybrid-Native + Web)</h1>
  <p>
    Aplikasi batch uploader folder &amp; file ke GitHub dalam <strong>1 atomic commit</strong> menggunakan <strong>GitHub Git Trees API</strong>, hadir dalam dua mode yang sinkron:
  </p>
</div>

Aplikasi batch uploader folder & file ke GitHub dalam **1 atomic commit** menggunakan **GitHub Git Trees API**, hadir dalam dua mode yang sinkron:
- **Android Hybrid-Native APK** (Kotlin + Capacitor 7 + Room Database + WorkManager + `dataSync` Foreground Service + Android SAF + EncryptedSharedPreferences + OkHttp Streaming).
- **Web & Express Sync Server** (React 19 + TypeScript + IndexedDB + Express checkpoint API) dengan tampilan Dark-White Dot-Grid dan navigasi Material Android yang identik.

---

## Fitur Utama

1. **Koneksi & Manajemen Repository GitHub**
   - Validasi Personal Access Token (PAT), pemuatan daftar repo (`Muat Repo`), pengenalan otomatis Public/Private, pembuatan repository baru (`+ Buat Repo Baru`), pemilihan branch & folder tujuan opsional.
   - **Keamanan Token**: Di browser Web, PAT **hanya** disimpan di RAM React state (tidak pernah di `localStorage` atau `cookie`). Di Android APK, PAT disimpan terenkripsi menggunakan **Android Keystore (`EncryptedSharedPreferences`)** agar background service dapat bekerja aman.
2. **Batch Folder Upload 1 Commit (Git Trees API)**
   - Drag & Drop banyak folder sekaligus, File System Access API, Mode Kompatibilitas, dan **Android Storage Access Framework (`content://` tree URI)** di perangkat mobile.
   - Mode **Dry Run (Simulasi)**, preset pesan commit (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`), opsi pertahankan folder induk, abaikan file sistem (`.DS_Store`, `Thumbs.db`, `.git/`), dan filter ekstensi/folder kustom.
3. **Background Task Engine & Hemat Baterai**
   - **Foreground Service (`dataSync`)** dengan notifikasi persisten progress bar serta tombol aksi **Jeda** dan **Batal**.
   - **WorkManager** dengan constraint `NetworkType.CONNECTED` / `UNMETERED` (Wi-Fi Only) dan `BatteryNotLow` untuk penjadwalan ulang otomatis saat jaringan pulih.
   - **Adaptive Concurrency Throttle**: Menurunkan koneksi paralel saat baterai rendah (≤35% maks 2 koneksi, ≤20% maks 1 koneksi, <10% dijeda otomatis bila tidak charging).
   - **Blob SHA Checkpointing (Room DB / IndexedDB)**: File yang blob-nya sudah terunggah ke GitHub tidak diunggah ulang saat di-resume atau dipulihkan setelah Activity ditutup.

---

## Build APK Gratis via GitHub Actions (Direkomendasikan)

Workflow sudah tersedia di `.github/workflows/android-build.yml`.

1. Push seluruh repository ini ke branch `main` di GitHub Anda.
2. *(Opsional untuk Release APK bertanda tangan)* Tambahkan GitHub Repository Secrets pada **Settings → Secrets and variables → Actions**:
   - `ANDROID_KEYSTORE_BASE64`: hasil encode base64 file `.jks` Anda (`base64 -w0 release.jks`).
   - `ANDROID_KEYSTORE_PASSWORD`: password keystore.
   - `ANDROID_KEY_ALIAS`: alias key.
   - `ANDROID_KEY_PASSWORD`: password key.
   *(Jangan pernah menanamkan token PAT atau password keystore langsung ke dalam file kode atau workflow!)*
3. Buka tab **Actions** → pilih **Free Android APK Builder** → klik **Run workflow** (atau otomatis berjalan setiap push ke `main`).
4. Setelah selesai, gulir ke bagian **Artifacts** dan unduh:
   - `batch-uploader-debug-apk` (siap langsung diinstal di Android)
   - `batch-uploader-release-apk`

---

## Build Lokal di PC / Termux (Android)

### Prasyarat
- **Node.js 22+** (`v22.x`)
- **Java JDK 21** (Temurin / OpenJDK 21)
- **Android SDK** (`compileSdk 35`, `build-tools 35.0.0`, `platform-tools`)

### Langkah Build Web & Sinkronisasi Capacitor
```bash
npm install
npm test
npm run build
npx cap sync android
```

### Build APK di PC
```bash
cd android
chmod +x gradlew
./gradlew assembleDebug
# Output: android/app/build/outputs/apk/debug/app-debug.apk
```

### Catatan Khusus Build di HP Android via Termux
Di Termux (ARM64), Gradle bawaan mengunduh binary `aapt2` x86_64 secara default jika tidak dikonfigurasi. Untuk build langsung di Termux ARM64:
1. Instal paket Termux: `pkg install openjdk-21 nodejs-lts git wget unzip`.
2. Siapkan Android SDK command-line tools serta binary `aapt2` ARM64 (lihat dokumentasi `docs/REPO_AUDIT.md` mengenai evaluasi toolchain `android-build-tools` / `APKforge`).
3. Tambahkan di `android/gradle.properties` lokal (jangan commit ke repo jika dipakai di CI x86_64):
   ```properties
   android.aapt2FromMavenOverride=/data/data/com.termux/files/usr/bin/aapt2
   ```
4. Jalankan `npm run build && npx cap sync android && cd android && ./gradlew assembleDebug`.

---

## Menjalankan Server Web Lokal

```bash
npm install
npm run dev
# Aplikasi berjalan di http://localhost:3000
```
# Galeri Screenshot

Berikut adalah 9  screenshot preview gitgub batch uploader yang tersimpan di dalam folder `gallery`:

### Screenshot 1
![Screenshot 1](gallery/1.jpg)

### Screenshot 2
![Screenshot 2](gallery/2.jpg)

### Screenshot 3
![Screenshot 3](gallery/3.jpg)

### Screenshot 4
![Screenshot 4](gallery/4.jpg)

### Screenshot 5
![Screenshot 5](gallery/5.jpg)

### Screenshot 6
![Screenshot 6](gallery/6.jpg)

### Screenshot 7
![Screenshot 7](gallery/7.jpg)

### Screenshot 8
![Screenshot 8](gallery/8.jpg)

### Screenshot 9
![Screenshot 9](gallery/9.jpg)

