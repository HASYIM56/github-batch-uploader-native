using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.Models;

public enum AppThemePreference
{
    System,
    Nocturne,
    Dark,
    Light,
    CrimsonOneUi,
    Noir
}

public sealed class BatchUploaderConfiguration
{
    public const long RegularGitBlobHardLimitBytes = GitHubUploadQueue.RegularGitBlobHardLimitBytes;
    public const long AdvisoryLargeFileBytes = 50L * 1024L * 1024L;
    public const int DefaultMaxConcurrency = 4;
    public const int MaxAllowedConcurrency = 8;
    public const int DefaultMaxRetries = 3;
    public const int MaxFilesPerBatchAdvisory = 2000;

    public int MaxConcurrency { get; set; } = DefaultMaxConcurrency;
    public int MaxRetries { get; set; } = DefaultMaxRetries;
    public bool IgnoreHiddenFiles { get; set; } = true;
    public bool KeepRootFolder { get; set; } = true;
    public bool EnableCustomIgnore { get; set; } = true;
    public bool CompactMode { get; set; } = false;
    public bool SoundFxEnabled { get; set; } = true;
    public bool ForcePush { get; set; } = false;
    public bool AppendTimestamp { get; set; } = false;
    public bool UseForegroundService { get; set; } = true;
    public bool WifiOnlyBackgroundSync { get; set; } = false;
    public bool RequireBatteryNotLow { get; set; } = true;
    public bool AutoRetryOnReconnect { get; set; } = true;
    public string TransportMode { get; set; } = "streaming_rest";
    public AppThemePreference ThemePreference { get; set; } = AppThemePreference.Nocturne;
    public ThemeVisualOptions ThemeVisualOptions { get; set; } = new();
    public string DefaultBranch { get; set; } = "main";
    public string DefaultCommitMessage { get; set; } = "feat: batch upload via GitHub Batch Uploader";
    public string CustomIgnorePatterns { get; set; } = "node_modules, .env, *.log";

    public AppThemeId ResolveThemeId() => ThemePreference switch
    {
        AppThemePreference.Dark => AppThemeId.Dark,
        AppThemePreference.Light => AppThemeId.Light,
        AppThemePreference.CrimsonOneUi => AppThemeId.CrimsonOneUi,
        AppThemePreference.Noir => AppThemeId.Noir,
        _ => AppThemeId.Nocturne
    };

    public static AppThemePreference ToThemePreference(AppThemeId id) => id switch
    {
        AppThemeId.Dark => AppThemePreference.Dark,
        AppThemeId.Light => AppThemePreference.Light,
        AppThemeId.CrimsonOneUi => AppThemePreference.CrimsonOneUi,
        AppThemeId.Noir => AppThemePreference.Noir,
        _ => AppThemePreference.Nocturne
    };
}
