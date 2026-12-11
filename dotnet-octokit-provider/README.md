# Isolated C# / Octokit.NET Provider Module (`OctokitBatchUploader`)

## Architectural Evaluation & Interoperability Analysis

1. **Primary Application Runtime**:
   The `github-batch-uploader` Android application runs on **Capacitor 7 + React/TypeScript + Android Native Kotlin/Java 21 (OkHttp, WorkManager, Room, EncryptedSharedPreferences)**, with native CI builds defined in `.github/workflows/android-build.yml` and `.github/workflows/hasyim56-android-builder-native.yml`.
2. **Realistic C# / Octokit.NET Integration**:
   - Directly embedding a .NET CLR/MAUI runtime inside the existing Capacitor Kotlin Android APK without rewriting the app would introduce ~25–40 MB+ Mono/.NET runtime overhead and require major Gradle/CI pipeline changes, violating the constraint against rewriting frameworks or altering existing workflows.
   - Therefore, this module provides a clean, standalone **.NET 8 + Official `Octokit` (v13.0.1)** library implementing the exact same contracts (`IGitHubUploadProvider`, `UploadMethodResolver`, `GitHubUploadQueue`, `GitHubCommitService`, `GitHubBackgroundWorker`, `GitHubUploadStateStore`, `ISecureTokenStore`) for .NET MAUI / NativeAOT / desktop or server sidecar hosts, while Android Native executes the semantically aligned Kotlin OkHttp provider under `com.hasyim56.batchuploader.uploadmethod`.
3. **Git Blobs API & Large File Transport Accuracy**:
   - Per GitHub REST API (`POST /repos/{owner}/{repo}/git/blobs`) and `Octokit.IGitBlobsClient.Create`, blob payloads accept string `Content` with `EncodingType.Utf8` or `EncodingType.Base64` (Octokit.NET does **not** expose direct binary streaming upload on `Git.Blob.Create`).
   - Multi-file batches totaling **100 MB+** are supported when individual files remain under GitHub's **100 MiB** regular Git blob limit; files >= 100 MiB are flagged by `EvaluateBatch` with `git lfs track` recommendations rather than falsely attempting regular Git Database blob push.
