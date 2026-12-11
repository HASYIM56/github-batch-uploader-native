using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.Services;

public interface IGitHubRepositoryService
{
    Task<TokenStatusInfo> ValidateTokenAndGetStatusAsync(CancellationToken ct = default);
    Task<IReadOnlyList<RepositorySummary>> GetUserRepositoriesAsync(CancellationToken ct = default);
    Task<IReadOnlyList<BranchSummary>> GetBranchesAsync(string owner, string repository, CancellationToken ct = default);
    Task<RepositorySummary> CreateRepositoryAsync(CreateRepositoryRequest request, CancellationToken ct = default);
    Task<RepositoryValidationResult> ValidateTargetAsync(string owner, string repository, string branch, CancellationToken ct = default);
}

public interface IBatchUploadOrchestrator
{
    event EventHandler<TaskTelemetrySnapshot>? TelemetryUpdated;
    IReadOnlyList<TaskTelemetrySnapshot> ActiveAndRecentTasks { get; }
    LfsAdvisoryReport EvaluateStagedFiles(IEnumerable<StagedUploadItem> items);
    StagedUploadItem NormalizeAndValidateFile(string localFilePath, string rawRelativePath, long sizeBytes, string mimeType, string basePath, bool keepRootFolder);
    Task<UploadHistoryRecord> StartBatchUploadAsync(
        BatchUploadOptions options,
        IReadOnlyList<StagedUploadItem> files,
        string workflowId,
        string workflowName,
        UploadMethodId uploadMethod,
        CancellationToken ct = default);
    bool TryCancelTask(string taskId);
    void ClearCompletedTasks();
}

public interface IFileSelectionService
{
    Task<IReadOnlyList<StagedUploadItem>> PickFilesAsync(string basePath, bool keepRootFolder, bool ignoreHidden, string customIgnorePatterns, CancellationToken ct = default);
    Task<IReadOnlyList<StagedUploadItem>> PickFolderAsync(string basePath, bool keepRootFolder, bool ignoreHidden, string customIgnorePatterns, CancellationToken ct = default);
}

public interface IDialogService
{
    Task ShowAlertAsync(string title, string message, string cancel = "Tutup");
    Task<bool> ShowConfirmationAsync(string title, string message, string accept = "Lanjutkan", string cancel = "Batal");
}

public interface INavigationService
{
    Task GoToAsync(string route, IDictionary<string, object>? parameters = null);
    Task GoBackAsync();
}

public interface IThemeService
{
    AppThemePreference CurrentTheme { get; }
    void ApplyTheme(AppThemePreference preference);
}

public interface IAdvancedThemeService : IThemeService
{
    event EventHandler? ThemeChanged;
    AppThemeId CurrentThemeId { get; }
    ThemeVisualOptions CurrentVisualOptions { get; }
    ThemeDefinition CurrentThemeDefinition { get; }
    void ApplyTheme(AppThemeId themeId, ThemeVisualOptions? visualOptions = null);
}

public interface IConfigurationService
{
    Task<BatchUploaderConfiguration> LoadAsync(CancellationToken ct = default);
    Task SaveAsync(BatchUploaderConfiguration configuration, CancellationToken ct = default);
}

public interface IBackgroundExecutionBridge
{
    void NotifyUploadStarted(string taskId, string title, string subtitle);
    void NotifyUploadProgress(string taskId, int progressPercent, string phase);
    void NotifyUploadFinished(string taskId, bool success, string message);
}

public interface IWorkflowRepository
{
    Task<IReadOnlyList<WorkflowDefinition>> GetAllAsync(CancellationToken ct = default);
    Task<WorkflowDefinition?> GetByIdAsync(string id, CancellationToken ct = default);
    Task SaveAsync(WorkflowDefinition workflow, CancellationToken ct = default);
    Task DeleteAsync(string id, CancellationToken ct = default);
}

public interface IUploadHistoryRepository
{
    Task<IReadOnlyList<UploadHistoryRecord>> GetAllAsync(CancellationToken ct = default);
    Task AppendAsync(UploadHistoryRecord record, CancellationToken ct = default);
    Task ClearAsync(CancellationToken ct = default);
}

public interface IGitHubExplorerService
{
    event EventHandler<RateLimitInfo>? RateLimitUpdated;
    event EventHandler<IReadOnlyList<string>>? ScopesUpdated;

    Task<ExplorerUser> ValidateAndGetUserAsync(string token, CancellationToken ct = default);
    Task<IReadOnlyList<ExplorerRepo>> FetchAllRepositoriesAsync(string token, IProgress<string>? progress = null, CancellationToken ct = default);
    Task<ExplorerRepo> CreateRepositoryAsync(string token, string name, string? description, bool isPrivate, bool autoInit, CancellationToken ct = default);
    Task<ExplorerRepo> UpdateRepositoryAsync(string token, string owner, string repo, string? description, bool? isPrivate, CancellationToken ct = default);
    Task<IReadOnlyList<ExplorerBranch>> FetchBranchesAsync(string token, string owner, string repo, CancellationToken ct = default);
    Task<GitTreeFetchResultModel> FetchRepoTreeWithFallbackAsync(string token, string owner, string repo, string branchOrSha, IProgress<(int loaded, int pending)>? progress = null, CancellationToken ct = default);
    Task<IReadOnlyList<ExplorerContentItem>> FetchDirectoryContentsAsync(string token, string owner, string repo, string path = "", string reference = "", CancellationToken ct = default);
    Task<ExplorerContentItem> FetchFileContentsAsync(string token, string owner, string repo, string path, string reference = "", CancellationToken ct = default);
    Task<(IReadOnlyList<ExplorerCommit> Items, bool HasMore)> FetchCommitsAsync(string token, string owner, string repo, string sha = "", int page = 1, CancellationToken ct = default);
    Task<(IReadOnlyList<ExplorerIssue> Items, bool HasMore)> FetchIssuesAsync(string token, string owner, string repo, string state = "open", int page = 1, CancellationToken ct = default);
    Task<ExplorerIssue> CreateIssueAsync(string token, string owner, string repo, string title, string? body, CancellationToken ct = default);
    Task<(IReadOnlyList<ExplorerPull> Items, bool HasMore)> FetchPullsAsync(string token, string owner, string repo, string state = "open", int page = 1, CancellationToken ct = default);
    Task<bool> IsStarredAsync(string token, string owner, string repo, CancellationToken ct = default);
    Task<bool> SetStarredAsync(string token, string owner, string repo, bool star, CancellationToken ct = default);
}

public interface IPlatformBiometricBridge
{
    event EventHandler<string>? AuthenticationAttemptFeedback
    {
        add { }
        remove { }
    }

    bool SupportsDeviceCredentialFallback => false;
    Task<BiometricCapability> GetCapabilityAsync(CancellationToken ct = default);
    Task<(bool Verified, string Outcome, string Message)> AuthenticateNativePromptAsync(int stage, string reason, CancellationToken ct = default);
    Task<(bool Verified, string Outcome, string Message)> AuthenticateDeviceCredentialFallbackAsync(int stage, string reason, CancellationToken ct = default) =>
        Task.FromResult((false, "unsupported", "Autentikasi PIN/Pola perangkat tidak tersedia."));
    Task OpenBiometricEnrollSettingsAsync(CancellationToken ct = default);
}

public interface IBiometricSecurityService
{
    event EventHandler<BiometricSecurityState>? StateChanged;
    bool IsSuppressingBackgroundLock => false;
    void BeginExternalSystemActivity() { }
    void EndExternalSystemActivity() { }
    void SuppressNextBackgroundLockOnce() { }
    Task<BiometricSecurityState> GetSecurityStateAsync(CancellationToken ct = default);
    Task<BiometricAuthStepResponse> AuthenticateStepAsync(int stage, string? simulatedOutcome = null, CancellationToken ct = default);
    Task<BiometricAuthStepResponse> AuthenticateDeviceCredentialStepAsync(int stage, CancellationToken ct = default) =>
        AuthenticateStepAsync(stage, null, ct);
    Task<(bool Updated, string Outcome, string Message, BiometricSecurityState State)> SetFingerprintEnabledAsync(bool enabled, bool? lockOnBackground = null, int? reauthGraceSeconds = null, CancellationToken ct = default);
    Task<(bool Updated, string? Message, BiometricSecurityState State)> UpdatePolicyAsync(bool? lockOnBackground = null, int? reauthGraceSeconds = null, CancellationToken ct = default);
    Task<BiometricSecurityState> LockNowAsync(string reason = "USER_LOCK", CancellationToken ct = default);
    Task HandleAppBackgroundedAsync(CancellationToken ct = default);
    Task HandleAppResumedAsync(CancellationToken ct = default);
    Task<IReadOnlyList<BiometricAuditEvent>> GetAuditLogsAsync(int limit = 20, CancellationToken ct = default);
    Task<BiometricSecurityState> EmergencyResetAsync(CancellationToken ct = default);
}

public interface INotificationDiagnosticsService
{
    Task<NotificationDiagnosticsInfo> GetDiagnosticsAsync(CancellationToken ct = default);
    Task<NotificationDiagnosticsInfo> RequestNotificationPermissionAsync(CancellationToken ct = default);
    Task<NotificationDiagnosticsInfo> OpenNotificationSettingsAsync(string? channelId = null, CancellationToken ct = default);
    Task<NotificationDiagnosticsInfo> OpenBatteryOptimizationSettingsAsync(CancellationToken ct = default);
    Task<(bool Sent, NotificationDiagnosticsInfo Diagnostics)> SendTestHeadsUpNotificationAsync(CancellationToken ct = default);
}

public interface IPlatformUtilityService
{
    Task<bool> CopyToClipboardAsync(string text);
    Task OpenExternalUrlAsync(string url);
    Task<(bool Saved, string? Path)> ExportLogFileAsync(string filename, string content);
    Task<BatterySnapshot> GetBatterySnapshotAsync();
    Task<NetworkSnapshot> GetNetworkSnapshotAsync();
    Task<(string? TextContent, string? ImageFilePath, bool TooLarge, bool IsBinary)> ReadFilePreviewAsync(string localPath, string mimeType, int maxBytes = 256 * 1024);
}

public interface IUiDispatcher
{
    void Post(Action action);
}

public sealed class InlineUiDispatcher : IUiDispatcher
{
    public static readonly InlineUiDispatcher Instance = new();

    public void Post(Action action) => action();
}
