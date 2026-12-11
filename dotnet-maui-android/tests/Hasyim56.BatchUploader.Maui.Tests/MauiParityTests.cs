using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Providers;
using Hasyim56.BatchUploader.Maui.Core.Repositories;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.Maui.Core.ViewModels;
using Hasyim56.BatchUploader.OctokitProvider;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Hasyim56.BatchUploader.Maui.Tests;

public sealed class MauiParityTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), $"maui-parity-test-{Guid.NewGuid():N}");

    public MauiParityTests()
    {
        Directory.CreateDirectory(_tempDir);
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    [Fact]
    public void AppThemesRegistry_DefinesAllFiveThemesWithNocturneDefaultAndExactPalettes()
    {
        Assert.Equal(5, AppThemesRegistry.All.Count);
        Assert.Equal(AppThemeId.Nocturne, AppThemesRegistry.All[0].Id);
        Assert.Equal("#050706", AppThemesRegistry.Get(AppThemeId.Nocturne).Palette.Bg);
        Assert.Equal("#91A895", AppThemesRegistry.Get(AppThemeId.Nocturne).Palette.Accent);
        Assert.Equal("#FFB000", AppThemesRegistry.Get(AppThemeId.Dark).Palette.Accent);
        Assert.Equal("#F4F4F2", AppThemesRegistry.Get(AppThemeId.Light).Palette.Bg);
        Assert.Equal("#A31327", AppThemesRegistry.Get(AppThemeId.CrimsonOneUi).Palette.Accent);
        Assert.Equal("#050507", AppThemesRegistry.Get(AppThemeId.Noir).Palette.Bg);

        Assert.Equal(AppThemeId.Nocturne, AppThemesRegistry.Normalize("nocturne"));
        Assert.Equal(AppThemeId.CrimsonOneUi, AppThemesRegistry.Normalize("crimson-oneui"));
        Assert.Equal(AppThemeId.Dark, AppThemesRegistry.CycleNext(AppThemeId.Nocturne));
        Assert.Equal(AppThemeId.Light, AppThemesRegistry.CycleNext(AppThemeId.Dark));
        Assert.Equal(AppThemeId.Nocturne, AppThemesRegistry.CycleNext(AppThemeId.Noir));
    }

    [Fact]
    public void GitPathUtility_SanitizesPaths_BuildsTree_AndComputesStats()
    {
        Assert.Equal("src/App.tsx", GitPathUtility.SanitizeGitPath(".././src\\App.tsx"));
        Assert.Equal("0 B", GitPathUtility.FormatBytes(0));
        Assert.Equal("2 KB", GitPathUtility.FormatBytes(2048));

        var files = new[]
        {
            new QueuedFileItem("1", "/tmp/a.cs", "a.cs", "Root/src/a.cs", true, "", 1024, "text/plain", QueueFileStatus.Ready, "ok"),
            new QueuedFileItem("2", "/tmp/b.cs", "b.cs", "Root/src/b.cs", true, "", 60L * 1024 * 1024, "text/plain", QueueFileStatus.Success, "ok"),
            new QueuedFileItem("3", "/tmp/c.bin", "c.bin", "Root/big.bin", true, "", 105L * 1024 * 1024, "application/octet-stream", QueueFileStatus.Error, "lfs")
        };

        var recalc = GitPathUtility.RecalculateFinalPaths(files, "android", keepRootFolder: false);
        Assert.Equal("android/src/a.cs", recalc[0].FinalPath);
        Assert.True(recalc[1].IsAdvisoryLarge);
        Assert.True(recalc[2].IsOverHardLimit);

        var stats = GitPathUtility.ComputeQueueStats(recalc);
        Assert.Equal(3, stats.TotalFiles);
        Assert.Equal(1, stats.SuccessCount);
        Assert.Equal(1, stats.FailedCount);
        Assert.Equal(2, stats.ValidFilesCount);

        var tree = GitPathUtility.BuildDirectoryTree(recalc);
        var flat = GitPathUtility.FlattenDirectoryTree(tree);
        Assert.NotEmpty(flat);
    }

    [Fact]
    public void TaskPolicyEngine_EnforcesNetworkBatteryAndTransitions()
    {
        var policy = new BackgroundSyncPolicy(WifiOnly: true, BatterySaver: true);
        var cellular = new NetworkSnapshot(true, "cellular");
        var wifi = new NetworkSnapshot(true, "wifi");
        var lowBattery = new BatterySnapshot(8, IsCharging: false);
        var goodBattery = new BatterySnapshot(80, IsCharging: false);

        var (okWifi, reasonWifi) = TaskPolicyEngine.CanScheduleWithConstraints(policy, cellular, goodBattery);
        Assert.False(okWifi);
        Assert.NotNull(reasonWifi);

        var (okBat, _) = TaskPolicyEngine.CanScheduleWithConstraints(policy, wifi, lowBattery);
        Assert.False(okBat);

        var (okReady, _) = TaskPolicyEngine.CanScheduleWithConstraints(policy, wifi, goodBattery);
        Assert.True(okReady);

        Assert.Equal(1, TaskPolicyEngine.GetEffectiveConcurrency(6, policy, new BatterySnapshot(18, false)));
        Assert.Equal(2, TaskPolicyEngine.GetEffectiveConcurrency(6, policy, new BatterySnapshot(30, false)));

        var task = new TrackedBackgroundTask("t1", "a/b", "main", "msg", TaskLifecycleStatus.Running, 20, 10, 2, 0, 1000, "run", 0, 0);
        var paused = TaskPolicyEngine.TransitionStatus(task, TaskLifecycleAction.Pause);
        Assert.Equal(TaskLifecycleStatus.Paused, paused.Status);

        var recovered = TaskPolicyEngine.RecoverInterruptedTasks([task]);
        Assert.Equal(TaskLifecycleStatus.Paused, recovered[0].Status);
        Assert.True(recovered[0].WasRecoveredFromInterruption);
    }

    [Fact]
    public void ExplorerHelper_TokenizesSyntax_ParsesMarkdown_AndBuildsTreeIndex()
    {
        var tokens = ExplorerSyntaxAndMarkdownHelper.TokenizeCodeLine("const x = 42; // hi", "ts");
        Assert.Contains(tokens, t => t.Kind == SyntaxTokenKind.Keyword && t.Text == "const");
        Assert.Contains(tokens, t => t.Kind == SyntaxTokenKind.Number && t.Text == "42");
        Assert.Contains(tokens, t => t.Kind == SyntaxTokenKind.Comment && t.Text.StartsWith("//"));

        var blocks = ExplorerSyntaxAndMarkdownHelper.ParseMarkdownBlocks("# Title\n- **Bold** item\n```cs\nvar a = 1;\n```");
        Assert.Equal(3, blocks.Count);
        Assert.Equal(MarkdownBlockKind.H1, blocks[0].Kind);
        Assert.Equal(MarkdownBlockKind.BulletList, blocks[1].Kind);
        Assert.Equal(MarkdownBlockKind.CodeBlock, blocks[2].Kind);

        var index = GitHubExplorerService.BuildDirectoryIndexFromTree(
        [
            new GitTreeEntryModel("src/App.cs", "100644", "blob", "sha1", 512),
            new GitTreeEntryModel("README.md", "100644", "blob", "sha2", 128)
        ]);
        Assert.Equal(2, index[""].Count);
        Assert.Equal("dir", index[""][0].Type);
        Assert.Single(index["src"]);
    }

    [Fact]
    public async Task BiometricSecurityService_EnforcesTwoStageUnlockAndGracePeriod()
    {
        var bridge = new FakeBiometricBridge();
        var bioDir = Path.Combine(_tempDir, "bio");
        var service = new BiometricSecurityService(bridge, bioDir);

        var (_, _, _, enabledState) = await service.SetFingerprintEnabledAsync(true, lockOnBackground: true, reauthGraceSeconds: 0);
        Assert.True(enabledState.Enabled);

        await service.LockNowAsync("TEST_LOCK");
        var stage2Premature = await service.AuthenticateStepAsync(2);
        Assert.False(stage2Premature.Verified);

        var s1 = await service.AuthenticateStepAsync(1);
        Assert.True(s1.Verified);
        Assert.Equal(BiometricGateState.LockedStage2, s1.State.GateState);

        var s2 = await service.AuthenticateStepAsync(2);
        Assert.True(s2.Verified);
        Assert.True(s2.State.IsUnlocked);
        Assert.Equal(BiometricGateState.Unlocked, s2.State.GateState);

        await service.HandleAppBackgroundedAsync();
        await Task.Delay(25);
        await service.HandleAppResumedAsync();
        var afterResume = await service.GetSecurityStateAsync();
        Assert.False(afterResume.IsUnlocked);
    }

    [Fact]
    public async Task BiometricSecurityService_SetEnabled_RequiresNativeAuth_AndPreservesConfigOnCancelOrFail()
    {
        var bridge = new ConfigurableFakeBiometricBridge
        {
            PromptVerified = false,
            PromptOutcome = "cancelled",
            PromptMessage = BiometricCopy.Cancelled
        };
        var bioDir = Path.Combine(_tempDir, "bio-activate-gate");
        var service = new BiometricSecurityService(bridge, bioDir);

        // Cancelled prompt must reject activation and keep previous policy config untouched
        var cancelRes = await service.SetFingerprintEnabledAsync(true, lockOnBackground: false, reauthGraceSeconds: 120);
        Assert.False(cancelRes.Updated);
        Assert.Equal("cancelled", cancelRes.Outcome);
        Assert.False(cancelRes.State.Enabled);
        Assert.True(cancelRes.State.IsUnlocked);
        Assert.True(cancelRes.State.LockOnBackground);
        Assert.Equal(0, cancelRes.State.ReauthGraceSeconds);
        Assert.Equal(1, bridge.PromptCallCount);

        // Failed prompt must also reject activation and preserve prior config
        bridge.PromptOutcome = "failed";
        bridge.PromptMessage = BiometricCopy.Failed;
        var failRes = await service.SetFingerprintEnabledAsync(true, lockOnBackground: false, reauthGraceSeconds: 60);
        Assert.False(failRes.Updated);
        Assert.Equal("failed", failRes.Outcome);
        Assert.False(failRes.State.Enabled);
        Assert.True(failRes.State.LockOnBackground);
        Assert.Equal(0, failRes.State.ReauthGraceSeconds);
        Assert.Equal(2, bridge.PromptCallCount);

        // Unavailable sensor must block without launching prompt
        bridge.CapabilityStatus = BiometricCapabilityCode.NoneEnrolled;
        var unavailRes = await service.SetFingerprintEnabledAsync(true);
        Assert.False(unavailRes.Updated);
        Assert.Equal("noneenrolled", unavailRes.Outcome);
        Assert.False(unavailRes.State.Enabled);
        Assert.Equal(2, bridge.PromptCallCount);

        // Successful native prompt activates protection and applies requested policy
        bridge.CapabilityStatus = BiometricCapabilityCode.Available;
        bridge.PromptVerified = true;
        bridge.PromptOutcome = "success";
        bridge.PromptMessage = BiometricCopy.Success;
        var okRes = await service.SetFingerprintEnabledAsync(true, lockOnBackground: false, reauthGraceSeconds: 120);
        Assert.True(okRes.Updated);
        Assert.Equal("success", okRes.Outcome);
        Assert.True(okRes.State.Enabled);
        Assert.False(okRes.State.LockOnBackground);
        Assert.Equal(120, okRes.State.ReauthGraceSeconds);
        Assert.Equal(3, bridge.PromptCallCount);

        // Disabling does not require re-prompt
        var offRes = await service.SetFingerprintEnabledAsync(false);
        Assert.True(offRes.Updated);
        Assert.False(offRes.State.Enabled);
        Assert.Equal(3, bridge.PromptCallCount);
    }

    [Fact]
    public async Task SettingsViewModel_BiometricActivation_DoesNotActivateWhenCancelledOrFailed()
    {
        var bridge = new ConfigurableFakeBiometricBridge
        {
            PromptVerified = false,
            PromptOutcome = "cancelled",
            PromptMessage = BiometricCopy.Cancelled
        };
        var bioDir = Path.Combine(_tempDir, "bio-vm-gate");
        var bioService = new BiometricSecurityService(bridge, bioDir);
        var configService = new JsonConfigurationService(_tempDir);
        var themeService = new TestThemeService();
        var tokenStore = new InMemorySecureTokenStore();
        var dialog = new FakeDialogService();
        var coordinator = new ToastAndLogCoordinator();

        var vm = new SettingsViewModel(configService, themeService, tokenStore, dialog, bioService, bridge, coordinator: coordinator);
        await vm.LoadAsync();

        Assert.False(vm.IsBiometricEnabled);
        Assert.Equal("Nonaktif", vm.BiometricStatusLabel);
        Assert.Equal("Aktifkan Sidik Jari", vm.BiometricActionLabel);
        Assert.True(vm.CanToggleBiometric);

        await vm.ToggleBiometricEnabledCommand.ExecuteAsync("true");
        Assert.False(vm.IsBiometricEnabled);
        Assert.Equal("Nonaktif", vm.BiometricStatusLabel);
        Assert.False(vm.IsBiometricAuthenticating);
        Assert.Equal("Aktifkan Sidik Jari", vm.BiometricActionLabel);

        bridge.PromptVerified = true;
        bridge.PromptOutcome = "success";
        bridge.PromptMessage = BiometricCopy.Success;

        await vm.ToggleBiometricEnabledCommand.ExecuteAsync("true");
        Assert.True(vm.IsBiometricEnabled);
        Assert.Equal("Aktif", vm.BiometricStatusLabel);
        Assert.False(vm.IsBiometricAuthenticating);
        Assert.Equal("Nonaktifkan", vm.BiometricActionLabel);
    }

    [Fact]
    public async Task WorkspaceAndHistoryViewModels_IntegrateOctokitDryRunAndHistory()
    {
        var tokenStore = new InMemorySecureTokenStore();
        await tokenStore.SaveTokenAsync("ghp_" + "TestSecretToken1234567890");
        var stateStore = new GitHubUploadStateStore(_tempDir);
        var host = new MauiOctokitProviderHost(
            new UploadMethodResolver(),
            new GitHubUploadQueue(),
            stateStore,
            new GitHubBatchUploadProvider(tokenStore, stateStore));
        var historyRepo = new JsonUploadHistoryRepository(_tempDir);
        var orchestrator = new OctokitBatchUploadOrchestrator(host, historyRepo, new FakeBgBridge(), NullLogger<OctokitBatchUploadOrchestrator>.Instance);
        var configService = new JsonConfigurationService(_tempDir);
        var coordinator = new ToastAndLogCoordinator();
        var dialog = new FakeDialogService();
        var explorer = new GitHubExplorerService(new GitHubCommitService());

        var tempFile = Path.Combine(_tempDir, "hello.txt");
        await File.WriteAllTextAsync(tempFile, "hello maui");

        var picker = new FakeFilePickerService(
        [
            orchestrator.NormalizeAndValidateFile(tempFile, "docs/hello.txt", 10, "text/plain", "", keepRootFolder: true)
        ]);

        var ws = new WorkspaceViewModel(
            new FakeRepoService(),
            explorer,
            orchestrator,
            host,
            tokenStore,
            picker,
            configService,
            dialog,
            coordinator);

        await ws.InitializeAsync();
        await ws.PickFilesCommand.ExecuteAsync();
        Assert.Equal(1, ws.TotalFilesCount);

        ws.Owner = "HASYIM56";
        ws.Repository = "github-batch-uploader";
        ws.DryRun = true;
        await ws.StartUploadCommand.ExecuteAsync();

        Assert.Equal("dry-run", ws.LastCommitSha);
        var histVm = new HistoryViewModel(historyRepo, dialog);
        await histVm.LoadAsync();
        Assert.Equal(1, histVm.TotalCount);
    }

    [Fact]
    public async Task BiometricSecurityService_HandlesRepeatedUnlocks_Lockout_NoHardware_AndBackgroundSuppression()
    {
        var bridge = new ConfigurableFakeBiometricBridge();
        var bioDir = Path.Combine(_tempDir, "bio-regression");
        var service = new BiometricSecurityService(bridge, bioDir);

        // 1. Activate fingerprint with 0s grace period
        var enabled = await service.SetFingerprintEnabledAsync(true, lockOnBackground: true, reauthGraceSeconds: 0);
        Assert.True(enabled.Updated);
        Assert.True(enabled.State.IsUnlocked);

        // 2. Active external activity (SAF Picker / Enroll) suppresses spurious background lock
        service.BeginExternalSystemActivity();
        Assert.True(service.IsSuppressingBackgroundLock);
        await service.HandleAppBackgroundedAsync();
        await Task.Delay(25);
        await service.HandleAppResumedAsync();
        service.EndExternalSystemActivity();
        var afterExternal = await service.GetSecurityStateAsync();
        Assert.True(afterExternal.IsUnlocked);

        // 3. One-shot suppression (e.g. launching Android Settings) protects one background/resume cycle, then restores strict locking
        service.SuppressNextBackgroundLockOnce();
        await service.HandleAppBackgroundedAsync();
        await Task.Delay(25);
        await service.HandleAppResumedAsync();
        Assert.True((await service.GetSecurityStateAsync()).IsUnlocked);

        // 4. Genuine background with 0s grace locks cleanly
        await service.HandleAppBackgroundedAsync();
        await Task.Delay(25);
        await service.HandleAppResumedAsync();
        Assert.False((await service.GetSecurityStateAsync()).IsUnlocked);

        // 5. Failed attempt & temporary lockout track LockoutUntilMs and attempts
        bridge.PromptVerified = false;
        bridge.PromptOutcome = "locked_out";
        bridge.PromptMessage = "Terkunci sementara";
        var lockoutRes = await service.AuthenticateStepAsync(1);
        Assert.False(lockoutRes.Verified);
        Assert.Equal("locked_out", lockoutRes.Outcome);
        Assert.True(lockoutRes.State.Metadata.LockoutUntilMs > 0);
        Assert.Equal(1, lockoutRes.State.Metadata.FailedAttemptCount);

        // 6. Device credential PIN/Pattern fallback unlocks Stage 1 and Stage 2 and clears lockout
        bridge.SupportsDeviceCredentialFallback = true;
        bridge.CredentialVerified = true;
        bridge.CredentialOutcome = "success";
        var pinStage1 = await service.AuthenticateDeviceCredentialStepAsync(1);
        Assert.True(pinStage1.Verified);
        Assert.Equal(BiometricGateState.LockedStage2, pinStage1.State.GateState);
        Assert.Equal(0, pinStage1.State.Metadata.LockoutUntilMs);

        var pinStage2 = await service.AuthenticateDeviceCredentialStepAsync(2);
        Assert.True(pinStage2.Verified);
        Assert.True(pinStage2.State.IsUnlocked);

        // 7. Calling HandleAppResumedAsync right after prompt without background timestamp does NOT re-lock
        await service.HandleAppResumedAsync();
        Assert.True((await service.GetSecurityStateAsync()).IsUnlocked);

        // 8. Repeated native biometric unlocks work deterministically
        bridge.PromptVerified = true;
        bridge.PromptOutcome = "success";
        for (var i = 0; i < 3; i++)
        {
            await service.LockNowAsync($"CYCLE_{i}");
            var r1 = await service.AuthenticateStepAsync(1);
            Assert.True(r1.Verified);
            var r2 = await service.AuthenticateStepAsync(2);
            Assert.True(r2.Verified);
            Assert.True(r2.State.IsUnlocked);
        }

        // 9. Hardware unavailable blocks biometric step gracefully
        await service.LockNowAsync("HW_TEST");
        bridge.CapabilityStatus = BiometricCapabilityCode.NoHardware;
        var noHw = await service.AuthenticateStepAsync(1);
        Assert.False(noHw.Verified);
        Assert.Equal("nohardware", noHw.Outcome);
    }

    [Fact]
    public async Task BiometricLockViewModel_DispatchesOnUiThread_AndHandlesTimeoutCancelAndFallback()
    {
        var bridge = new ConfigurableFakeBiometricBridge
        {
            SupportsDeviceCredentialFallback = true,
            PromptVerified = false,
            PromptOutcome = "timeout",
            PromptMessage = "Waktu pemindaian habis"
        };
        var service = new BiometricSecurityService(bridge, Path.Combine(_tempDir, "bio-vm-lock"));
        var blockedEnable = await service.SetFingerprintEnabledAsync(true);
        Assert.False(blockedEnable.Updated);

        bridge.PromptVerified = true;
        bridge.PromptOutcome = "success";
        var enabled = await service.SetFingerprintEnabledAsync(true);
        Assert.True(enabled.Updated);

        await service.LockNowAsync("VM_TEST");

        var dispatcher = new CountingUiDispatcher();
        var vm = new BiometricLockViewModel(service, new ToastAndLogCoordinator(), bridge, dispatcher);
        await vm.RefreshStateAsync();
        Assert.True(vm.IsVisible);
        Assert.Equal(1, vm.CurrentStage);
        Assert.True(dispatcher.DispatchCount > 0);

        // Simulate timeout
        bridge.PromptVerified = false;
        bridge.PromptOutcome = "timeout";
        bridge.PromptMessage = "Waktu pemindaian habis";
        await vm.AuthenticateCurrentStageAsync();
        Assert.Equal(BiometricScannerVisualState.Cancelled, vm.VisualState);
        Assert.Equal("Waktu pemindaian habis", vm.StatusMessage);

        // Simulate lockout -> IsLockedOut becomes true & fallback remains available
        bridge.PromptOutcome = "locked_out";
        bridge.PromptMessage = "Terkunci sementara";
        await vm.AuthenticateCurrentStageAsync();
        Assert.True(vm.IsLockedOut);
        Assert.True(vm.CanUseDeviceCredentialFallback);

        // Recover Stage 1 + Stage 2 via Device Credential fallback
        bridge.CredentialVerified = true;
        await vm.AuthenticateDeviceCredentialAsync();
        Assert.Equal(2, vm.CurrentStage);
        Assert.False(vm.IsLockedOut);
        await vm.AuthenticateDeviceCredentialAsync();
        Assert.False(vm.IsVisible);
        Assert.Equal(BiometricScannerVisualState.Success, vm.VisualState);
    }

    private sealed class CountingUiDispatcher : IUiDispatcher
    {
        public int DispatchCount { get; private set; }
        public void Post(Action action)
        {
            DispatchCount++;
            action();
        }
    }

    private sealed class FakeBiometricBridge : IPlatformBiometricBridge
    {
        public Task<BiometricCapability> GetCapabilityAsync(CancellationToken ct = default) =>
            Task.FromResult(new BiometricCapability(BiometricCapabilityCode.Available, true, true, "Ready"));
        public Task<(bool Verified, string Outcome, string Message)> AuthenticateNativePromptAsync(int stage, string reason, CancellationToken ct = default) =>
            Task.FromResult((true, "success", BiometricCopy.Success));
        public Task OpenBiometricEnrollSettingsAsync(CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class ConfigurableFakeBiometricBridge : IPlatformBiometricBridge
    {
        public bool SupportsDeviceCredentialFallback { get; set; }
        public BiometricCapabilityCode CapabilityStatus { get; set; } = BiometricCapabilityCode.Available;
        public bool PromptVerified { get; set; } = true;
        public string PromptOutcome { get; set; } = "success";
        public string PromptMessage { get; set; } = BiometricCopy.Success;
        public bool CredentialVerified { get; set; }
        public string CredentialOutcome { get; set; } = "success";
        public string CredentialMessage { get; set; } = BiometricCopy.Success;
        public int PromptCallCount { get; private set; }
        public int CredentialCallCount { get; private set; }

        public Task<BiometricCapability> GetCapabilityAsync(CancellationToken ct = default) =>
            Task.FromResult(new BiometricCapability(
                CapabilityStatus,
                CapabilityStatus == BiometricCapabilityCode.Available,
                CapabilityStatus == BiometricCapabilityCode.Available,
                CapabilityStatus == BiometricCapabilityCode.Available ? "Ready" : "Unavailable"));

        public Task<(bool Verified, string Outcome, string Message)> AuthenticateNativePromptAsync(int stage, string reason, CancellationToken ct = default)
        {
            PromptCallCount++;
            return Task.FromResult((PromptVerified, PromptOutcome, PromptMessage));
        }

        public Task<(bool Verified, string Outcome, string Message)> AuthenticateDeviceCredentialFallbackAsync(int stage, string reason, CancellationToken ct = default)
        {
            CredentialCallCount++;
            return Task.FromResult((CredentialVerified, CredentialOutcome, CredentialMessage));
        }

        public Task OpenBiometricEnrollSettingsAsync(CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class TestThemeService : IThemeService
    {
        public AppThemePreference CurrentTheme { get; private set; } = AppThemePreference.Nocturne;
        public void ApplyTheme(AppThemePreference preference) => CurrentTheme = preference;
    }

    private sealed class FakeBgBridge : IBackgroundExecutionBridge
    {
        public void NotifyUploadStarted(string taskId, string title, string subtitle) { }
        public void NotifyUploadProgress(string taskId, int progressPercent, string phase) { }
        public void NotifyUploadFinished(string taskId, bool success, string message) { }
    }

    private sealed class FakeDialogService : IDialogService
    {
        public Task ShowAlertAsync(string title, string message, string cancel = "Tutup") => Task.CompletedTask;
        public Task<bool> ShowConfirmationAsync(string title, string message, string accept = "Lanjutkan", string cancel = "Batal") => Task.FromResult(true);
    }

    private sealed class FakeFilePickerService(IReadOnlyList<StagedUploadItem> items) : IFileSelectionService
    {
        public Task<IReadOnlyList<StagedUploadItem>> PickFilesAsync(string basePath, bool keepRootFolder, bool ignoreHidden, string customIgnorePatterns, CancellationToken ct = default) =>
            Task.FromResult(items);
        public Task<IReadOnlyList<StagedUploadItem>> PickFolderAsync(string basePath, bool keepRootFolder, bool ignoreHidden, string customIgnorePatterns, CancellationToken ct = default) =>
            Task.FromResult(items);
    }

    private sealed class FakeRepoService : IGitHubRepositoryService
    {
        public Task<TokenStatusInfo> ValidateTokenAndGetStatusAsync(CancellationToken ct = default) =>
            Task.FromResult(new TokenStatusInfo(true, "ghp_••••7890", "HASYIM56", 4999, 5000, DateTimeOffset.UtcNow.AddHours(1)));
        public Task<IReadOnlyList<RepositorySummary>> GetUserRepositoriesAsync(CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<RepositorySummary>>([new RepositorySummary(1, "HASYIM56", "github-batch-uploader", "HASYIM56/github-batch-uploader", "main", false, true, "https://github.com/HASYIM56/github-batch-uploader", "Demo", DateTimeOffset.UtcNow)]);
        public Task<IReadOnlyList<BranchSummary>> GetBranchesAsync(string owner, string repository, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<BranchSummary>>([new BranchSummary("main", "abc", false)]);
        public Task<RepositorySummary> CreateRepositoryAsync(CreateRepositoryRequest request, CancellationToken ct = default) =>
            throw new NotImplementedException();
        public Task<RepositoryValidationResult> ValidateTargetAsync(string owner, string repository, string branch, CancellationToken ct = default) =>
            Task.FromResult(new RepositoryValidationResult(owner, repository, branch, true, true, "abc", "tree"));
    }
}
