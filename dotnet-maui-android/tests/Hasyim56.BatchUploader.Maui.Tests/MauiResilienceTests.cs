using System.Net;
using System.Text;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Providers;
using Hasyim56.BatchUploader.Maui.Core.Repositories;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.Maui.Core.ViewModels;
using Hasyim56.BatchUploader.OctokitProvider;
using Microsoft.Extensions.Logging.Abstractions;
using Octokit;
using Octokit.Internal;
using Xunit;

namespace Hasyim56.BatchUploader.Maui.Tests;

public sealed class MauiResilienceTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), $"maui-resilience-test-{Guid.NewGuid():N}");

    public MauiResilienceTests()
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
    public async Task GitHubExplorerService_HandlesNullJsonFields_PaginatesLinks_Retries502_AndFlagsFineGrainedPat()
    {
        var repoPage1Attempts = 0;
        IReadOnlyList<string>? capturedScopes = null;

        HttpResponseMessage HandleHttp(HttpRequestMessage req)
        {
            var url = req.RequestUri!.ToString();
            Assert.Equal("Bearer", req.Headers.Authorization?.Scheme);

            if (url.EndsWith("/user", StringComparison.Ordinal))
            {
                var res = Json(HttpStatusCode.OK, """{"login":"HASYIM56","name":null,"avatar_url":"https://avatars/1","html_url":"https://github.com/HASYIM56","bio":null,"company":null,"location":null,"blog":null,"followers":3,"following":1,"public_repos":5,"total_private_repos":null,"created_at":"2023-01-01T00:00:00Z"}""");
                res.Headers.TryAddWithoutValidation("X-RateLimit-Remaining", "4990");
                res.Headers.TryAddWithoutValidation("X-RateLimit-Limit", "5000");
                return res;
            }

            if (url.Contains("/user/repos", StringComparison.Ordinal) &&
                (url.Contains("?page=1", StringComparison.Ordinal) || url.Contains("&page=1&", StringComparison.Ordinal) || url.EndsWith("&page=1", StringComparison.Ordinal)))
            {
                repoPage1Attempts++;
                if (repoPage1Attempts == 1)
                {
                    return Json(HttpStatusCode.BadGateway, """{"message":"Upstream gateway glitch"}""");
                }

                var page1 = Json(HttpStatusCode.OK, """[{"id":10,"name":"repo-one","full_name":"HASYIM56/repo-one","owner":{"login":"HASYIM56","avatar_url":null},"private":null,"fork":null,"archived":null,"description":null,"language":null,"topics":null,"stargazers_count":2,"forks_count":0,"open_issues_count":1,"size":10,"default_branch":null,"updated_at":"2026-01-01T00:00:00Z","html_url":"https://github.com/HASYIM56/repo-one","clone_url":"https://github.com/HASYIM56/repo-one.git","license":null}]""");
                page1.Headers.TryAddWithoutValidation("Link", "<https://api.github.com/user/repos?per_page=100&page=2>; rel=\"next\"");
                return page1;
            }

            if (url.Contains("/user/repos", StringComparison.Ordinal) && url.Contains("&page=2", StringComparison.Ordinal))
            {
                return Json(HttpStatusCode.OK, """[{"id":11,"name":"repo-two","full_name":"HASYIM56/repo-two","owner":{"login":"HASYIM56"},"private":true,"fork":false,"archived":false,"description":"Private app","language":"C#","topics":["android"],"stargazers_count":5,"forks_count":1,"open_issues_count":0,"size":25,"default_branch":"develop","updated_at":"2026-01-02T00:00:00Z","html_url":"https://github.com/HASYIM56/repo-two","clone_url":"https://github.com/HASYIM56/repo-two.git","license":{"name":"MIT"}}]""");
            }

            return Json(HttpStatusCode.NotFound, "{}");
        }

        using var http = new HttpClient(new DelegateHttpMessageHandler(HandleHttp));
        var explorer = new GitHubExplorerService(new GitHubCommitService(), http);
        explorer.ScopesUpdated += (_, scopes) => capturedScopes = scopes;

        var fineGrainedToken = "github_pat_" + "SampleFineGrainedToken123456";
        var user = await explorer.ValidateAndGetUserAsync(fineGrainedToken);
        Assert.Equal("HASYIM56", user.Login);
        Assert.Null(user.Name);
        Assert.NotNull(capturedScopes);
        Assert.Contains("fine-grained-pat", capturedScopes!);

        var repos = await explorer.FetchAllRepositoriesAsync(fineGrainedToken);
        Assert.Equal(2, repoPage1Attempts);
        Assert.Equal(2, repos.Count);
        Assert.Equal("main", repos[0].DefaultBranch);
        Assert.Equal("develop", repos[1].DefaultBranch);
        Assert.True(repos[1].IsPrivate);
    }

    [Fact]
    public async Task OctokitRepositoryService_SanitizesToken_LoadsRepos_AndTranslates401Unauthorized()
    {
        var unauthorizedMode = false;

        HttpResponseMessage HandleOctokit(HttpRequestMessage req)
        {
            if (unauthorizedMode)
            {
                return Json(HttpStatusCode.Unauthorized, """{"message":"Bad credentials"}""");
            }

            var path = req.RequestUri!.AbsolutePath;
            if (path == "/user/repos")
            {
                return Json(HttpStatusCode.OK, """[{"id":1,"name":"demo","full_name":"HASYIM56/demo","owner":{"login":"HASYIM56"},"private":false,"default_branch":"main","html_url":"https://github.com/HASYIM56/demo","description":"Demo","updated_at":"2026-01-01T00:00:00Z","permissions":{"admin":true,"maintain":true,"push":true,"pull":true}}]""");
            }
            if (path == "/user")
            {
                return Json(HttpStatusCode.OK, """{"login":"HASYIM56","id":1}""");
            }
            return Json(HttpStatusCode.NotFound, "{}");
        }

        var commitService = new GitHubCommitService(token =>
        {
            var connection = new Connection(
                new ProductHeaderValue("Hasyim56-Maui-Test"),
                new HttpClientAdapter(() => new DelegateHttpMessageHandler(HandleOctokit)));
            return new GitHubClient(connection)
            {
                Credentials = new Credentials(token, AuthenticationType.Bearer)
            };
        });

        var tokenStore = new InMemorySecureTokenStore();
        await tokenStore.SaveTokenAsync("  Bearer ghp_" + "SanitizedMauiTestToken999\n");

        var repoService = new OctokitRepositoryService(commitService, tokenStore, NullLogger<OctokitRepositoryService>.Instance);
        var repos = await repoService.GetUserRepositoriesAsync();
        Assert.Single(repos);
        Assert.Equal("HASYIM56/demo", repos[0].FullName);

        unauthorizedMode = true;
        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => repoService.ValidateTokenAndGetStatusAsync());
        Assert.Contains("401 Unauthorized", ex.Message);
    }

    [Fact]
    public async Task Orchestrator_SurvivesBackgroundBridgeExceptions_AndEnforcesMonotonicTerminalState()
    {
        var tokenStore = new InMemorySecureTokenStore();
        var stateStore = new GitHubUploadStateStore(_tempDir);
        var resolver = new UploadMethodResolver();
        var provider = new DelayedOutOfOrderProvider();
        resolver.RegisterProvider(provider);

        var host = new MauiOctokitProviderHost(resolver, new GitHubUploadQueue(), stateStore, provider);
        var historyRepo = new JsonUploadHistoryRepository(_tempDir);
        var orchestrator = new OctokitBatchUploadOrchestrator(
            host,
            historyRepo,
            new ThrowingBackgroundBridge(),
            NullLogger<OctokitBatchUploadOrchestrator>.Instance);

        var observedStatuses = new List<string>();
        orchestrator.TelemetryUpdated += (_, snap) => observedStatuses.Add(snap.Status);

        var file = orchestrator.NormalizeAndValidateFile("/tmp/a.txt", "a.txt", 12, "text/plain", string.Empty, true);
        var record = await orchestrator.StartBatchUploadAsync(
            new BatchUploadOptions("octocat", "demo", "main", "test"),
            new[] { file },
            "wf-test",
            "Workflow",
            UploadMethodId.GitHubBatchOctokitNet);

        Assert.Equal("completed", record.Status);
        Assert.Equal("completed", observedStatuses[^1]);
    }

    [Fact]
    public async Task WorkspaceExplorerAndMainShell_SyncTokens_DoNotBlockSplash_AndMarshalUiDispatcher()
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
            new ThrowingBackgroundBridge(),
            NullLogger<OctokitBatchUploadOrchestrator>.Instance);

        var uiDispatcher = new RecordingUiDispatcher();
        var coordinator = new ToastAndLogCoordinator(uiDispatcher: uiDispatcher);
        var configService = new JsonConfigurationService(_tempDir);
        var dialog = new FakeDialogService();

        HttpResponseMessage ExplorerHttp(HttpRequestMessage req)
        {
            var url = req.RequestUri!.ToString();
            if (url.EndsWith("/user", StringComparison.Ordinal))
            {
                return Json(HttpStatusCode.OK, """{"login":"HASYIM56","name":"Hasyim","avatar_url":"https://avatars/1","html_url":"https://github.com/HASYIM56","followers":1,"following":1,"public_repos":1,"created_at":"2024-01-01T00:00:00Z"}""");
            }
            if (url.Contains("/user/repos", StringComparison.Ordinal))
            {
                return Json(HttpStatusCode.OK, """[{"id":1,"name":"repo1","full_name":"HASYIM56/repo1","owner":{"login":"HASYIM56"},"private":false,"default_branch":"main","html_url":"https://github.com/HASYIM56/repo1","clone_url":"https://github.com/HASYIM56/repo1.git","updated_at":"2026-01-01T00:00:00Z"}]""");
            }
            return Json(HttpStatusCode.NotFound, "{}");
        }

        using var http = new HttpClient(new DelegateHttpMessageHandler(ExplorerHttp));
        var explorerService = new GitHubExplorerService(new GitHubCommitService(), http);

        var slowRepoService = new SlowFailingRepoService(delayMs: 1200, shouldFailRepos: true);
        var ws = new WorkspaceViewModel(
            slowRepoService,
            explorerService,
            orchestrator,
            host,
            tokenStore,
            new FakeFilePicker(),
            configService,
            dialog,
            coordinator,
            uiDispatcher: uiDispatcher);

        var explorerVm = new ExplorerViewModel(explorerService, tokenStore, coordinator, uiDispatcher: uiDispatcher);
        var themeService = new FakeThemeService();
        var shell = new MainShellViewModel(
            coordinator,
            new ThemeSelectorViewModel(themeService, configService, coordinator),
            new BiometricLockViewModel(new BiometricSecurityService(new FakeBioBridge(), Path.Combine(_tempDir, "bio")), coordinator),
            ws,
            explorerVm,
            new HistoryViewModel(historyRepo, dialog),
            new SettingsViewModel(configService, themeService, tokenStore, dialog),
            themeService,
            configService);

        await tokenStore.SaveTokenAsync("ghp_" + "SplashTestToken123456");

        var sw = System.Diagnostics.Stopwatch.StartNew();
        await shell.InitializeAsync();
        sw.Stop();

        Assert.False(shell.IsSplashVisible);
        Assert.True(sw.ElapsedMilliseconds < 1100, $"Splash blocked for {sw.ElapsedMilliseconds}ms");
        Assert.False(ws.CancelUploadCommand.CanExecute(null));

        // Wait for background repo refresh error to settle & assert HasError surfaces
        await ws.RefreshReposCommand.ExecuteAsync();
        Assert.True(ws.HasError);
        Assert.False(ws.IsLoading);
        Assert.True(uiDispatcher.PostCount > 0);

        // Logging in from Explorer should persist & sync token state
        await tokenStore.ClearTokenAsync();
        explorerVm.PatLoginInput = "ghp_" + "ExplorerLoginToken789012";
        await explorerVm.LoginWithPatCommand.ExecuteAsync();
        Assert.True(explorerVm.IsAuthenticated);
        Assert.True(explorerVm.HasWorkspaceToken);
    }

    private static HttpResponseMessage Json(HttpStatusCode code, string json) =>
        new(code) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private sealed class DelegateHttpMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> handler) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(handler(request));
    }

    private sealed class RecordingUiDispatcher : IUiDispatcher
    {
        public int PostCount { get; private set; }
        public void Post(Action action)
        {
            PostCount++;
            action();
        }
    }

    private sealed class ThrowingBackgroundBridge : IBackgroundExecutionBridge
    {
        public void NotifyUploadStarted(string taskId, string title, string subtitle) =>
            throw new InvalidOperationException("Simulated Android 8 foreground service error");

        public void NotifyUploadProgress(string taskId, int progressPercent, string phase) =>
            throw new InvalidOperationException("Simulated Android 8 StartService error");

        public void NotifyUploadFinished(string taskId, bool success, string message) =>
            throw new InvalidOperationException("Simulated Android notification error");
    }

    private sealed class DelayedOutOfOrderProvider : IGitHubUploadProvider
    {
        public UploadMethodDescriptor Descriptor => UploadMethodResolver.OctokitNetDescriptor;

        public LfsAdvisoryReport EvaluateBatch(IEnumerable<QueuedLocalFile> files) =>
            new GitHubUploadQueue().EvaluateBatch(files);

        public Task<BatchUploadProgress> ExecuteBatchUploadAsync(
            BatchUploadOptions options,
            IEnumerable<QueuedLocalFile> files,
            IProgress<BatchUploadProgress>? progress = null,
            CancellationToken cancellationToken = default)
        {
            var fileList = files.ToList();
            progress?.Report(new BatchUploadProgress("t", "running", 50, 0, fileList.Count, 0, 10, "Mid"));
            var final = new BatchUploadProgress("t", "completed", 100, fileList.Count, fileList.Count, 10, 10, "Done", "sha999", "https://github.com/o/r/commit/sha999");
            progress?.Report(final);
            // Late stale running callback should not overwrite terminal "completed" state inside orchestrator
            progress?.Report(new BatchUploadProgress("t", "running", 80, 0, fileList.Count, 8, 10, "Late running"));
            return Task.FromResult(final);
        }
    }

    private sealed class SlowFailingRepoService(int delayMs, bool shouldFailRepos) : IGitHubRepositoryService
    {
        public async Task<TokenStatusInfo> ValidateTokenAndGetStatusAsync(CancellationToken ct = default)
        {
            await Task.Delay(delayMs, ct).ConfigureAwait(false);
            return new TokenStatusInfo(true, "ghp_••••3456", "HASYIM56", 4999, 5000, DateTimeOffset.UtcNow.AddHours(1));
        }

        public Task<IReadOnlyList<RepositorySummary>> GetUserRepositoriesAsync(CancellationToken ct = default)
        {
            if (shouldFailRepos)
            {
                throw new InvalidOperationException("Memuat daftar repository gagal (simulated network failure).");
            }
            return Task.FromResult<IReadOnlyList<RepositorySummary>>([]);
        }

        public Task<IReadOnlyList<BranchSummary>> GetBranchesAsync(string owner, string repository, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<BranchSummary>>([]);

        public Task<RepositorySummary> CreateRepositoryAsync(CreateRepositoryRequest request, CancellationToken ct = default) =>
            throw new NotImplementedException();

        public Task<RepositoryValidationResult> ValidateTargetAsync(string owner, string repository, string branch, CancellationToken ct = default) =>
            Task.FromResult(new RepositoryValidationResult(owner, repository, branch, true, true, "abc", "tree"));
    }

    private sealed class FakeFilePicker : IFileSelectionService
    {
        public Task<IReadOnlyList<StagedUploadItem>> PickFilesAsync(string basePath, bool keepRootFolder, bool ignoreHidden, string customIgnorePatterns, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<StagedUploadItem>>([]);
        public Task<IReadOnlyList<StagedUploadItem>> PickFolderAsync(string basePath, bool keepRootFolder, bool ignoreHidden, string customIgnorePatterns, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<StagedUploadItem>>([]);
    }

    private sealed class FakeDialogService : IDialogService
    {
        public Task ShowAlertAsync(string title, string message, string cancel = "Tutup") => Task.CompletedTask;
        public Task<bool> ShowConfirmationAsync(string title, string message, string accept = "Lanjutkan", string cancel = "Batal") => Task.FromResult(true);
    }

    private sealed class FakeThemeService : IThemeService
    {
        public AppThemePreference CurrentTheme { get; private set; } = AppThemePreference.Dark;
        public void ApplyTheme(AppThemePreference preference) => CurrentTheme = preference;
    }

    private sealed class FakeBioBridge : IPlatformBiometricBridge
    {
        public Task<BiometricCapability> GetCapabilityAsync(CancellationToken ct = default) =>
            Task.FromResult(new BiometricCapability(BiometricCapabilityCode.Available, true, true, "Ready"));
        public Task<(bool Verified, string Outcome, string Message)> AuthenticateNativePromptAsync(int stage, string reason, CancellationToken ct = default) =>
            Task.FromResult((true, "success", BiometricCopy.Success));
        public Task OpenBiometricEnrollSettingsAsync(CancellationToken ct = default) => Task.CompletedTask;
    }
}
