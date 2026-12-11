# GitHub Batch Uploader — .NET 10 MAUI Android Native Module

Isolated C# / .NET 10 LTS MAUI Android native application module integrated directly with the existing `dotnet-octokit-provider` (`OctokitBatchUploader.csproj`) without modifying or breaking existing Web, Capacitor Android, or Octokit.NET provider contracts.

## Architecture & Directory Layout

```text
dotnet-maui-android/
├── global.json                                  # Pins .NET 10 SDK (prevents NETSDK1202 on .NET 11+ hosts)
├── Hasyim56.BatchUploader.Maui.sln
├── README.md
├── AUDIT_REPORT.md
├── src/
│   ├── Hasyim56.BatchUploader.Maui.Core/        # net8.0 MVVM Core (100% unit-testable)
│   │   ├── Models/                              # Strongly typed records, config, routes
│   │   ├── Mvvm/                                # ObservableObject, RelayCommand, AsyncRelayCommand
│   │   ├── Providers/                           # MauiOctokitProviderHost (reuses UploadMethodResolver)
│   │   ├── Repositories/                        # Atomic JSON repositories (workflows, history, config)
│   │   ├── Services/                            # SecretRedactor, OctokitRepositoryService, OctokitBatchUploadOrchestrator
│   │   └── ViewModels/                          # 8 page ViewModels + BaseViewModel
│   └── Hasyim56.BatchUploader.Maui/             # net10.0-android .NET MAUI App
│       ├── Views/                               # 8 native XAML pages + code-behind
│       ├── Controls/                            # Reusable StatusBadgeView, StateFeedbackView, MetricTileView
│       ├── Converters/                          # Value converters (size, progress, brush, bool, null)
│       ├── Behaviors/                           # AccessibilityBehavior (SemanticProperties)
│       ├── Services/                            # SecureStorage, FilePicker, Dialogs, ShellNav, Theme, Foreground bridge
│       ├── Platforms/Android/                   # AndroidManifest.xml, MainActivity, MainApplication, dataSync service, SAF bridge
│       └── Resources/                           # AppIcon SVG, Splash SVG, Illustrations, SVG icons, Offline TTF fonts, Dark/Light Styles
└── tests/
    └── Hasyim56.BatchUploader.Maui.Tests/       # net8.0 xUnit test suite
```

## Reuse of Existing `dotnet-octokit-provider`

- **Zero duplicate Octokit dependency**: `Hasyim56.BatchUploader.Maui.Core.csproj` references `dotnet-octokit-provider/OctokitBatchUploader.csproj` (`Octokit 13.0.1`).
- **Token Security**: `MauiSecureTokenStore` implements `Hasyim56.BatchUploader.OctokitProvider.ISecureTokenStore` via `Microsoft.Maui.Storage.SecureStorage` (Android Keystore / EncryptedSharedPreferences). Raw PAT input is cleared immediately after storage and scrubbed via `SecretRedactor`.
- **Upload Engine**: `MauiOctokitProviderHost` registers `GitHubBatchUploadProvider` into `UploadMethodResolver` and reuses `GitHubUploadQueue` (100 MiB Git Blob limit & LFS evaluation) and `GitHubCommitService` (Git Blobs UTF-8/Base64, chunked Trees, Commits, References, exponential backoff).

## Running on Android Emulator or Physical Device

### Prerequisites
- .NET 10 LTS SDK (`10.0.x`, pinned via `dotnet-maui-android/global.json`) + .NET 8 runtime for unit tests
- .NET MAUI Android workload: `dotnet workload install maui-android`
- JDK 21 (Temurin)
- Android SDK (`platforms;android-35`, `platforms;android-36`, `build-tools;36.0.0`, `platform-tools`, API 23+ emulator or USB debugging device)

### Run & Test Commands
```bash
# Run unit tests (no emulator required)
dotnet test dotnet-maui-android/tests/Hasyim56.BatchUploader.Maui.Tests/Hasyim56.BatchUploader.Maui.Tests.csproj

# Deploy & run on connected Android Emulator / physical device
dotnet build dotnet-maui-android/src/Hasyim56.BatchUploader.Maui/Hasyim56.BatchUploader.Maui.csproj -t:Run -f net10.0-android

# Build Release APK & AAB
dotnet publish dotnet-maui-android/src/Hasyim56.BatchUploader.Maui/Hasyim56.BatchUploader.Maui.csproj -f net10.0-android -c Release -p:AndroidPackageFormat=apk
dotnet publish dotnet-maui-android/src/Hasyim56.BatchUploader.Maui/Hasyim56.BatchUploader.Maui.csproj -f net10.0-android -c Release -p:AndroidPackageFormat=aab
```

## GitHub Actions CI/CD & Release

Workflow path: `.github/workflows/github-batch-uploader-CSharp.yml`
- Runs on `push` / `pull_request` touching `dotnet-maui-android/**` or `dotnet-octokit-provider/**`, and `workflow_dispatch`.
- Set `publish_release: true` in `workflow_dispatch` on `main` to publish a GitHub Release with APK & AAB artifacts using `${{ secrets.GITHUB_TOKEN }}`.
- Optional release signing secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
