namespace Hasyim56.BatchUploader.Maui.Core.Models;

public enum NavSection
{
    Workspace,
    Explorer,
    History,
    Settings
}

public enum RepoVisibility
{
    Public,
    Private
}

public enum QueueFileStatus
{
    Ready,
    Uploading,
    Paused,
    Success,
    Error
}

public enum QueueFilterStatus
{
    All,
    Ready,
    Success,
    Error
}

public enum ActivityLogLevel
{
    Info,
    Success,
    Warn,
    Error
}

public enum TaskLifecycleStatus
{
    Pending,
    Running,
    Paused,
    Completed,
    Failed,
    Cancelled
}

public enum TaskLifecycleAction
{
    Start,
    Pause,
    Resume,
    Complete,
    Fail,
    Cancel,
    Retry
}

public sealed record QueuedFileItem(
    string Id,
    string LocalFilePath,
    string Name,
    string RawPath,
    bool HasRootFolder,
    string FinalPath,
    long Size,
    string MimeType,
    QueueFileStatus Status,
    string Message,
    string? BlobSha = null,
    long BytesUploaded = 0,
    string? Stage = null,
    string? ChecksumSha256 = null,
    int RetryCount = 0)
{
    public bool IsAdvisoryLarge => Size > 50L * 1024L * 1024L && Size < 100L * 1024L * 1024L;
    public bool IsOverHardLimit => Size >= 100L * 1024L * 1024L;
}

public sealed record DirectoryFileLeaf(
    string Id,
    string Name,
    long Size,
    QueueFileStatus Status);

public sealed class DirectoryTreeNode
{
    public string Name { get; set; } = string.Empty;
    public Dictionary<string, DirectoryTreeNode> Folders { get; } = new(StringComparer.OrdinalIgnoreCase);
    public List<DirectoryFileLeaf> Files { get; } = [];
}

public sealed record DirectoryTreeRow(
    int Depth,
    bool IsFolder,
    string DisplayName,
    string SizeText,
    QueueFileStatus Status,
    string? FileId = null);

public sealed record RepoOption(
    string FullName,
    string DefaultBranch,
    bool IsPrivate)
{
    public string Owner => FullName.Contains('/') ? FullName.Split('/')[0] : string.Empty;
    public string Name => FullName.Contains('/') ? FullName.Split('/')[1] : FullName;
}

public sealed record RateLimitInfo(
    int? Remaining,
    int? Limit,
    long? ResetEpoch)
{
    public string ShortLabel =>
        Remaining.HasValue && Limit.HasValue
            ? $"{Remaining}/{Limit}"
            : "--/--";
}

public sealed record ActivityLogEntry(
    string Id,
    string Time,
    string Message,
    ActivityLogLevel Level);

public sealed record ToastNotificationItem(
    string Id,
    string Message,
    ActivityLogLevel Level);

public sealed record ExtensionCountTag(string Ext, int Count);

public sealed record QueueStatsSummary(
    int TotalFiles,
    int TotalFolders,
    long TotalSize,
    int SuccessCount,
    int FailedCount,
    int ValidFilesCount);

public sealed record BackgroundSyncPolicy(
    bool WifiOnly = false,
    bool BatterySaver = true,
    bool AutoRetryOnReconnect = true,
    int MaxRetries = 3,
    int Concurrency = 4,
    bool UseForegroundService = true,
    string TransportMode = "streaming_rest");

public sealed record BatterySnapshot(int LevelPercent, bool IsCharging);

public sealed record NetworkSnapshot(bool Connected, string ConnectionType);

public sealed record TrackedBackgroundTask(
    string Id,
    string RepoSlug,
    string Branch,
    string CommitMessage,
    TaskLifecycleStatus Status,
    int ProgressPercent,
    int TotalFiles,
    int CompletedFiles,
    int FailedFiles,
    long TotalBytes,
    string CurrentPhase,
    long CreatedAtMs,
    long UpdatedAtMs,
    int RetryCount = 0,
    string? CommitSha = null,
    string? CommitUrl = null,
    string? ErrorMessage = null,
    long UploadedBytes = 0,
    long? SpeedBytesPerSec = null,
    int? EtaSeconds = null,
    bool RemoteVerified = false,
    bool WasRecoveredFromInterruption = false);

public sealed record NotificationDiagnosticsInfo(
    int SdkInt,
    bool PostNotificationsGranted,
    bool AreNotificationsEnabled,
    int AlertsChannelImportance,
    int StatusChannelImportance,
    int ProgressChannelImportance,
    bool DndActive,
    bool IgnoringBatteryOptimizations,
    bool HeadsUpReady,
    string StatusSummary,
    string Manufacturer);
