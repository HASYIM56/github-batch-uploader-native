using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.Models;

public enum WorkflowStepType
{
    ValidateToken,
    ValidateRepository,
    ScanAndFilterFiles,
    EvaluateLfsLimits,
    ExecuteBatchUpload,
    VerifyRemoteCommit
}

public enum WorkflowRunStatus
{
    Draft,
    Ready,
    Running,
    Completed,
    Failed,
    Cancelled
}

public sealed record WorkflowStepDefinition(
    string Id,
    int Order,
    WorkflowStepType StepType,
    string Title,
    string Description,
    bool IsEnabled = true
);

public sealed record WorkflowExecutionLog(
    DateTimeOffset TimestampUtc,
    string Level,
    string StepTitle,
    string Message
);

public sealed record WorkflowDefinition(
    string Id,
    string Name,
    string Description,
    string TargetOwner,
    string TargetRepository,
    string TargetBranch,
    string TargetBasePath,
    string CommitMessageTemplate,
    UploadMethodId UploadMethod,
    bool DryRun,
    bool ForcePush,
    bool KeepRootFolder,
    bool IgnoreHiddenFiles,
    int MaxConcurrency,
    int MaxRetries,
    WorkflowRunStatus LastStatus,
    DateTimeOffset CreatedAtUtc,
    DateTimeOffset UpdatedAtUtc,
    DateTimeOffset? LastRunAtUtc,
    string? LastCommitSha,
    IReadOnlyList<WorkflowStepDefinition> Steps,
    IReadOnlyList<WorkflowExecutionLog> RecentLogs
)
{
    public string TargetSlug =>
        string.IsNullOrWhiteSpace(TargetOwner) || string.IsNullOrWhiteSpace(TargetRepository)
            ? "Repository belum dipilih"
            : $"{TargetOwner}/{TargetRepository} ({TargetBranch})";
}
