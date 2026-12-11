using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Providers;
using Hasyim56.BatchUploader.Maui.Core.Repositories;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.Maui.Core.ViewModels;
using Hasyim56.BatchUploader.OctokitProvider;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Hasyim56.BatchUploader.Maui.Tests;

public sealed class MauiCoreTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), $"maui-core-test-{Guid.NewGuid():N}");

    public MauiCoreTests()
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
    public void SecretRedactor_MasksAndScrubsGitHubTokens()
    {
        var sampleToken = "ghp_" + "1234567890abcdefghijklmnop";
        var masked = SecretRedactor.MaskTokenPreview(sampleToken);
        Assert.Equal("ghp_••••mnop", masked);

        var scrubbed = SecretRedactor.Redact($"Auth failed with Bearer {sampleToken} and token={sampleToken}");
        Assert.DoesNotContain(sampleToken, scrubbed);
        Assert.Contains("[REDACTED_GITHUB_TOKEN]", scrubbed);
    }

    [Fact]
    public void ProviderHost_ReusesExistingOctokitResolverWithoutDuplicates()
    {
        var tokenStore = new InMemorySecureTokenStore();
        var stateStore = new GitHubUploadStateStore(_tempDir);
        var provider = new GitHubBatchUploadProvider(tokenStore, stateStore);
        var host = new MauiOctokitProviderHost(new UploadMethodResolver(), new GitHubUploadQueue(), stateStore, provider);

        var methods = host.GetAvailableMethods();
        Assert.Equal(2, methods.Count);
        Assert.Same(provider, host.ResolveProvider(UploadMethodId.GitHubBatchOctokitNet));
    }

    [Fact]
    public async Task Orchestrator_NormalizesPaths_Flags100MiBLfs_AndExecutesDryRun()
    {
        var tokenStore = new InMemorySecureTokenStore();
        var stateStore = new GitHubUploadStateStore(_tempDir);
        var host = new MauiOctokitProviderHost(
            new UploadMethodResolver(),
            new GitHubUploadQueue(),
            stateStore,
            new GitHubBatchUploadProvider(tokenStore, stateStore));
        var historyRepo = new JsonUploadHistoryRepository(_tempDir);
        var orchestrator = new OctokitBatchUploadOrchestrator(
            host,
            historyRepo,
            new FakeBackgroundBridge(),
            NullLogger<OctokitBatchUploadOrchestrator>.Instance);

        var validFile = orchestrator.NormalizeAndValidateFile("/tmp/a.cs", "../RootFolder\\src//App.cs", 1024, "text/plain", "mobile", keepRootFolder: false);
        Assert.Equal("mobile/src/App.cs", validFile.RepositoryPath);
        Assert.Equal(StagedFileValidationState.Valid, validFile.ValidationState);

        var oversizedFile = orchestrator.NormalizeAndValidateFile("/tmp/big.zip", "releases/big.zip", 105L * 1024 * 1024, "application/zip", string.Empty, keepRootFolder: true);
        Assert.Equal(StagedFileValidationState.RequiresLfsOver100MiB, oversizedFile.ValidationState);

        var lfsReport = orchestrator.EvaluateStagedFiles(new[] { validFile, oversizedFile });
        Assert.Equal(1, lfsReport.EligibleRegularGitFiles);
        Assert.Equal(1, lfsReport.RequiresLfsCount);
        Assert.False(lfsReport.WithinRegularGitBlobLimits);

        var record = await orchestrator.StartBatchUploadAsync(
            new BatchUploadOptions("octocat", "demo", "main", "chore: dry run", DryRun: true),
            new[] { validFile },
            "wf-1",
            "Test Workflow",
            UploadMethodId.GitHubBatchOctokitNet);

        Assert.Equal("completed", record.Status);
        Assert.Equal("dry-run", record.CommitSha);
        Assert.Equal(1, record.FileCount);

        var history = await historyRepo.GetAllAsync();
        Assert.Single(history);
    }

    [Fact]
    public async Task WorkflowBuilderViewModel_CreatesAndDeletesWorkflowAtomically()
    {
        var repo = new JsonWorkflowRepository(_tempDir);
        var nav = new FakeNavigationService();
        var dialog = new FakeDialogService(confirmResult: true);
        var vm = new WorkflowBuilderViewModel(repo, nav, dialog);

        await vm.LoadAsync();
        Assert.Single(vm.Workflows); // Default template

        vm.Name = "Android Release Sync";
        vm.TargetOwner = "HASYIM56";
        vm.TargetRepository = "github-batch-uploader";
        await vm.CreateWorkflowAsync();

        Assert.Equal(2, vm.Workflows.Count);
        Assert.Equal("Android Release Sync", vm.Workflows[0].Name);

        vm.DeleteWorkflowCommand.Execute(vm.Workflows[0]);
        await Task.Delay(50);
        Assert.Single(vm.Workflows);
    }

    [Fact]
    public async Task SettingsViewModel_PersistsConfigurationAndAppliesTheme()
    {
        var configService = new JsonConfigurationService(_tempDir);
        var themeService = new FakeThemeService();
        var tokenStore = new InMemorySecureTokenStore();
        await tokenStore.SaveTokenAsync("ghp_" + "AbCdEfGhIjKlMnOpQrStUvWx");
        var dialog = new FakeDialogService(confirmResult: true);

        var vm = new SettingsViewModel(configService, themeService, tokenStore, dialog);
        await vm.LoadAsync();

        Assert.Equal("ghp_••••UvWx", vm.TokenPreview);
        vm.SetThemeCommand.Execute("light");
        Assert.Equal(AppThemePreference.Light, themeService.CurrentTheme);

        vm.MaxConcurrency = 4;
        await vm.SaveCommand.ExecuteAsync();

        var reloaded = await configService.LoadAsync();
        Assert.Equal(AppThemePreference.Light, reloaded.ThemePreference);
        Assert.Equal(4, reloaded.MaxConcurrency);
    }

    [Fact]
    public async Task RepositoryManagementViewModel_ClearsRawPatInputImmediatelyAfterSave()
    {
        var tokenStore = new InMemorySecureTokenStore();
        var repoService = new FakeRepoService();
        var dialog = new FakeDialogService(confirmResult: true);
        var vm = new RepositoryManagementViewModel(repoService, tokenStore, dialog);

        vm.PatInput = "ghp_" + "SecretTokenShouldBeCleared9999";
        await vm.SaveTokenCommand.ExecuteAsync();

        Assert.Equal(string.Empty, vm.PatInput);
        Assert.Equal("@hasyim56", vm.AuthenticatedLogin);
        Assert.Single(vm.Repositories);
    }

    private sealed class FakeBackgroundBridge : IBackgroundExecutionBridge
    {
        public void NotifyUploadStarted(string taskId, string title, string subtitle) { }
        public void NotifyUploadProgress(string taskId, int progressPercent, string phase) { }
        public void NotifyUploadFinished(string taskId, bool success, string message) { }
    }

    private sealed class FakeNavigationService : INavigationService
    {
        public Task GoToAsync(string route, IDictionary<string, object>? parameters = null) => Task.CompletedTask;
        public Task GoBackAsync() => Task.CompletedTask;
    }

    private sealed class FakeDialogService : IDialogService
    {
        private readonly bool _confirmResult;
        public FakeDialogService(bool confirmResult) => _confirmResult = confirmResult;
        public Task ShowAlertAsync(string title, string message, string cancel = "Tutup") => Task.CompletedTask;
        public Task<bool> ShowConfirmationAsync(string title, string message, string accept = "Lanjutkan", string cancel = "Batal") =>
            Task.FromResult(_confirmResult);
    }

    private sealed class FakeThemeService : IThemeService
    {
        public AppThemePreference CurrentTheme { get; private set; } = AppThemePreference.Dark;
        public void ApplyTheme(AppThemePreference preference) => CurrentTheme = preference;
    }

    private sealed class FakeRepoService : IGitHubRepositoryService
    {
        public Task<TokenStatusInfo> ValidateTokenAndGetStatusAsync(CancellationToken ct = default) =>
            Task.FromResult(new TokenStatusInfo(true, "ghp_••••9999", "hasyim56", 4999, 5000, DateTimeOffset.UtcNow.AddHours(1)));

        public Task<IReadOnlyList<RepositorySummary>> GetUserRepositoriesAsync(CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<RepositorySummary>>(new[]
            {
                new RepositorySummary(1, "HASYIM56", "github-batch-uploader", "HASYIM56/github-batch-uploader", "main", false, true, "https://github.com/HASYIM56/github-batch-uploader", "Batch uploader", DateTimeOffset.UtcNow)
            });

        public Task<IReadOnlyList<BranchSummary>> GetBranchesAsync(string owner, string repository, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<BranchSummary>>(new[] { new BranchSummary("main", "abc1234", false) });

        public Task<RepositorySummary> CreateRepositoryAsync(CreateRepositoryRequest request, CancellationToken ct = default) =>
            throw new NotImplementedException();

        public Task<RepositoryValidationResult> ValidateTargetAsync(string owner, string repository, string branch, CancellationToken ct = default) =>
            Task.FromResult(new RepositoryValidationResult(owner, repository, branch, true, true, "abc1234", "tree123"));
    }
}
