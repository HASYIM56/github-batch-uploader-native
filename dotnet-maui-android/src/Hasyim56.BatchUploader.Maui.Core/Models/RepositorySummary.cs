namespace Hasyim56.BatchUploader.Maui.Core.Models;

public sealed record RepositorySummary(
    long Id,
    string Owner,
    string Name,
    string FullName,
    string DefaultBranch,
    bool IsPrivate,
    bool CanPush,
    string HtmlUrl,
    string Description,
    DateTimeOffset UpdatedAtUtc
)
{
    public string VisibilityLabel => IsPrivate ? "Private" : "Public";
    public string PermissionLabel => CanPush ? "Push Ready" : "Read-Only";
}

public sealed record BranchSummary(
    string Name,
    string CommitSha,
    bool IsProtected
);

public sealed record TokenStatusInfo(
    bool HasToken,
    string MaskedPreview,
    string? AuthenticatedLogin,
    int? RateLimitRemaining,
    int? RateLimitTotal,
    DateTimeOffset? RateLimitResetUtc
);

public sealed record CreateRepositoryRequest(
    string Name,
    string Description,
    bool IsPrivate,
    bool AutoInit = true
);
