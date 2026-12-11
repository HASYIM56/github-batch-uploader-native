using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.Models;

public enum StagedFileValidationState
{
    Valid,
    AdvisoryLarge,
    RequiresLfsOver100MiB,
    InvalidPath
}

public sealed record StagedUploadItem(
    string Id,
    string LocalFilePath,
    string RepositoryPath,
    long SizeBytes,
    string MimeType,
    StagedFileValidationState ValidationState,
    string ValidationNote,
    string? BlobSha = null,
    string? ChecksumSha256 = null
)
{
    public bool IsEligibleForRegularGit => ValidationState is StagedFileValidationState.Valid or StagedFileValidationState.AdvisoryLarge;

    public QueuedLocalFile ToQueuedLocalFile() =>
        new(Id, LocalFilePath, RepositoryPath, SizeBytes, MimeType, BlobSha, ChecksumSha256);
}

public sealed record TaskTelemetrySnapshot(
    string TaskId,
    string WorkflowName,
    string RepositorySlug,
    string Branch,
    string Status,
    int ProgressPercent,
    int CompletedFiles,
    int TotalFiles,
    long UploadedBytes,
    long TotalBytes,
    string CurrentPhase,
    DateTimeOffset StartedAtUtc,
    DateTimeOffset UpdatedAtUtc,
    string? CommitSha = null,
    string? CommitUrl = null,
    string? ErrorMessage = null
)
{
    public double NormalizedProgress => Math.Clamp(ProgressPercent / 100.0, 0.0, 1.0);
    public bool IsActive => Status is "pending" or "running";
}

public sealed record UploadHistoryRecord(
    string Id,
    string TaskId,
    string WorkflowId,
    string WorkflowName,
    string Owner,
    string Repository,
    string Branch,
    string CommitMessage,
    string Status,
    int FileCount,
    long TotalBytes,
    bool DryRun,
    string? CommitSha,
    string? CommitUrl,
    string? ErrorSummary,
    DateTimeOffset StartedAtUtc,
    DateTimeOffset CompletedAtUtc
)
{
    public string RepositorySlug => $"{Owner}/{Repository}";
    public string ShortSha => string.IsNullOrWhiteSpace(CommitSha)
        ? "-"
        : CommitSha[..Math.Min(7, CommitSha.Length)];
}
