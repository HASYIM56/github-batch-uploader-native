namespace Hasyim56.BatchUploader.OctokitProvider;

public enum UploadMethodId
{
    LegacyDefault,
    GitHubBatchOctokitNet
}

public sealed record UploadMethodDescriptor(
    UploadMethodId Id,
    string WireId,
    string DisplayName,
    string Description,
    bool IsDefault,
    long SingleFileHardLimitBytes = 100L * 1024L * 1024L,
    long RecommendedBatchTargetBytes = 100L * 1024L * 1024L
);

public sealed record LfsCandidate(
    string RepositoryPath,
    long SizeBytes,
    string RecommendedTrackPattern
);

public sealed record LfsAdvisoryReport(
    int TotalFiles,
    int EligibleRegularGitFiles,
    int RequiresLfsCount,
    long TotalBatchBytes,
    bool WithinRegularGitBlobLimits,
    IReadOnlyList<LfsCandidate> Candidates
);

public sealed record QueuedLocalFile(
    string Id,
    string LocalFilePath,
    string RepositoryPath,
    long SizeBytes,
    string MimeType = "application/octet-stream",
    string? BlobSha = null,
    string? ChecksumSha256 = null
);

public sealed record BatchUploadProgress(
    string TaskId,
    string Status,
    int ProgressPercent,
    int CompletedFiles,
    int TotalFiles,
    long UploadedBytes,
    long TotalBytes,
    string CurrentPhase,
    string? CommitSha = null,
    string? CommitUrl = null,
    string? ErrorMessage = null
);

public sealed record BatchUploadOptions(
    string Owner,
    string Repository,
    string Branch,
    string CommitMessage,
    bool ForcePush = false,
    bool DryRun = false,
    int MaxConcurrency = 3,
    int MaxRetries = 4
);

public sealed record PersistedTaskCheckpoint(
    string TaskId,
    string Owner,
    string Repository,
    string Branch,
    string CommitMessage,
    bool ForcePush,
    bool DryRun,
    string Status,
    string CurrentPhase,
    string? ExpectedParentSha,
    string? CommitSha,
    IReadOnlyList<QueuedLocalFile> Files,
    DateTimeOffset UpdatedAtUtc
);

public interface ISecureTokenStore
{
    Task SaveTokenAsync(string token, CancellationToken ct = default);
    Task<string?> GetTokenAsync(CancellationToken ct = default);
    Task ClearTokenAsync(CancellationToken ct = default);
}

public sealed class InMemorySecureTokenStore : ISecureTokenStore
{
    private string? _token;

    public Task SaveTokenAsync(string token, CancellationToken ct = default)
    {
        _token = token.Trim();
        return Task.CompletedTask;
    }

    public Task<string?> GetTokenAsync(CancellationToken ct = default) =>
        Task.FromResult(_token);

    public Task ClearTokenAsync(CancellationToken ct = default)
    {
        _token = null;
        return Task.CompletedTask;
    }
}
