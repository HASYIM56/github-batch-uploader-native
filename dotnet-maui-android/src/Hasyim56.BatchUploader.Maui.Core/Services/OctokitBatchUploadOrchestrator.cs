using System.Collections.Concurrent;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Providers;
using Hasyim56.BatchUploader.OctokitProvider;
using Microsoft.Extensions.Logging;

namespace Hasyim56.BatchUploader.Maui.Core.Services;

public sealed class OctokitBatchUploadOrchestrator : IBatchUploadOrchestrator
{
    private readonly MauiOctokitProviderHost _providerHost;
    private readonly IUploadHistoryRepository _historyRepository;
    private readonly IBackgroundExecutionBridge _backgroundBridge;
    private readonly ILogger<OctokitBatchUploadOrchestrator> _logger;
    private readonly ConcurrentDictionary<string, TaskTelemetrySnapshot> _tasks = new();
    private readonly ConcurrentDictionary<string, CancellationTokenSource> _taskCancellations = new();

    public OctokitBatchUploadOrchestrator(
        MauiOctokitProviderHost providerHost,
        IUploadHistoryRepository historyRepository,
        IBackgroundExecutionBridge backgroundBridge,
        ILogger<OctokitBatchUploadOrchestrator> logger)
    {
        _providerHost = providerHost ?? throw new ArgumentNullException(nameof(providerHost));
        _historyRepository = historyRepository ?? throw new ArgumentNullException(nameof(historyRepository));
        _backgroundBridge = backgroundBridge ?? throw new ArgumentNullException(nameof(backgroundBridge));
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
    }

    public event EventHandler<TaskTelemetrySnapshot>? TelemetryUpdated;

    public IReadOnlyList<TaskTelemetrySnapshot> ActiveAndRecentTasks =>
        _tasks.Values.OrderByDescending(t => t.StartedAtUtc).ToList();

    public LfsAdvisoryReport EvaluateStagedFiles(IEnumerable<StagedUploadItem> items)
    {
        var queued = items.Select(i => i.ToQueuedLocalFile()).ToList();
        return _providerHost.Queue.EvaluateBatch(queued);
    }

    public StagedUploadItem NormalizeAndValidateFile(
        string localFilePath,
        string rawRelativePath,
        long sizeBytes,
        string mimeType,
        string basePath,
        bool keepRootFolder)
    {
        var normalizedRel = _providerHost.Queue.NormalizeRepositoryPath(rawRelativePath);
        if (!keepRootFolder && normalizedRel.Contains('/'))
        {
            var idx = normalizedRel.IndexOf('/');
            normalizedRel = normalizedRel[(idx + 1)..];
        }

        var normalizedBase = _providerHost.Queue.NormalizeRepositoryPath(basePath);
        var repoPath = string.IsNullOrWhiteSpace(normalizedBase)
            ? normalizedRel
            : _providerHost.Queue.NormalizeRepositoryPath($"{normalizedBase}/{normalizedRel}");

        var state = StagedFileValidationState.Valid;
        var note = "Siap unggah (Regular Git Blob)";

        if (string.IsNullOrWhiteSpace(repoPath))
        {
            state = StagedFileValidationState.InvalidPath;
            note = "Path repository kosong atau tidak valid.";
        }
        else if (sizeBytes >= BatchUploaderConfiguration.RegularGitBlobHardLimitBytes)
        {
            state = StagedFileValidationState.RequiresLfsOver100MiB;
            note = "Melebihi batas 100 MiB Git Blob API — memerlukan Git LFS.";
        }
        else if (sizeBytes >= BatchUploaderConfiguration.AdvisoryLargeFileBytes)
        {
            state = StagedFileValidationState.AdvisoryLarge;
            note = "File besar (>50 MiB) — streaming chunked aktif.";
        }

        return new StagedUploadItem(
            Id: Guid.NewGuid().ToString("N")[..12],
            LocalFilePath: localFilePath,
            RepositoryPath: repoPath,
            SizeBytes: Math.Max(0L, sizeBytes),
            MimeType: string.IsNullOrWhiteSpace(mimeType) ? "application/octet-stream" : mimeType,
            ValidationState: state,
            ValidationNote: note);
    }

    public async Task<UploadHistoryRecord> StartBatchUploadAsync(
        BatchUploadOptions options,
        IReadOnlyList<StagedUploadItem> files,
        string workflowId,
        string workflowName,
        UploadMethodId uploadMethod,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(options);
        ArgumentNullException.ThrowIfNull(files);

        var eligible = files.Where(f => f.IsEligibleForRegularGit).Select(f => f.ToQueuedLocalFile()).ToList();
        if (eligible.Count == 0)
        {
            throw new InvalidOperationException("Tidak ada file valid (< 100 MiB) dalam antrean upload.");
        }

        var safeOptions = options with
        {
            MaxConcurrency = Math.Clamp(options.MaxConcurrency, 1, BatchUploaderConfiguration.MaxAllowedConcurrency),
            MaxRetries = Math.Clamp(options.MaxRetries, 0, 8)
        };

        var trackingId = $"maui-task-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        var startedAt = DateTimeOffset.UtcNow;
        var totalBytes = eligible.Sum(f => Math.Max(0L, f.SizeBytes));
        var slug = $"{safeOptions.Owner}/{safeOptions.Repository}";

        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        _taskCancellations[trackingId] = linkedCts;

        var terminalLock = new object();
        var isTerminal = false;

        void PublishSnapshot(
            string status,
            int pct,
            int completed,
            long uploadedBytes,
            string phase,
            string? sha = null,
            string? url = null,
            string? error = null)
        {
            TaskTelemetrySnapshot snap;
            lock (terminalLock)
            {
                var incomingTerminal = status is "completed" or "failed" or "cancelled";
                if (isTerminal && !incomingTerminal)
                {
                    return;
                }
                if (incomingTerminal)
                {
                    isTerminal = true;
                }

                snap = new TaskTelemetrySnapshot(
                    TaskId: trackingId,
                    WorkflowName: workflowName,
                    RepositorySlug: slug,
                    Branch: safeOptions.Branch,
                    Status: status,
                    ProgressPercent: pct,
                    CompletedFiles: completed,
                    TotalFiles: eligible.Count,
                    UploadedBytes: uploadedBytes,
                    TotalBytes: totalBytes,
                    CurrentPhase: SecretRedactor.Redact(phase),
                    StartedAtUtc: startedAt,
                    UpdatedAtUtc: DateTimeOffset.UtcNow,
                    CommitSha: sha,
                    CommitUrl: url,
                    ErrorMessage: error is null ? null : SecretRedactor.Redact(error));
                _tasks[trackingId] = snap;
            }
            TelemetryUpdated?.Invoke(this, snap);
        }

        PublishSnapshot("running", 1, 0, 0, "Menyiapkan Octokit.NET batch upload...");
        SafeNotifyBridge(() => _backgroundBridge.NotifyUploadStarted(trackingId, $"Upload ke {slug}", $"{eligible.Count} file • Branch {safeOptions.Branch}"));

        var provider = _providerHost.ResolveProvider(uploadMethod);
        var progressReporter = new InlineProgress<BatchUploadProgress>(p =>
        {
            PublishSnapshot(p.Status, p.ProgressPercent, p.CompletedFiles, p.UploadedBytes, p.CurrentPhase, p.CommitSha, p.CommitUrl, p.ErrorMessage);
            SafeNotifyBridge(() => _backgroundBridge.NotifyUploadProgress(trackingId, p.ProgressPercent, p.CurrentPhase));
        });

        try
        {
            var result = await provider.ExecuteBatchUploadAsync(safeOptions, eligible, progressReporter, linkedCts.Token)
                .ConfigureAwait(false);

            PublishSnapshot(result.Status, result.ProgressPercent, result.CompletedFiles, result.UploadedBytes, result.CurrentPhase, result.CommitSha, result.CommitUrl);
            SafeNotifyBridge(() => _backgroundBridge.NotifyUploadFinished(trackingId, true, $"Commit {result.CommitSha ?? "dry-run"} selesai ({result.CompletedFiles} file)."));

            var record = new UploadHistoryRecord(
                Id: Guid.NewGuid().ToString("N")[..12],
                TaskId: result.TaskId,
                WorkflowId: workflowId,
                WorkflowName: workflowName,
                Owner: safeOptions.Owner,
                Repository: safeOptions.Repository,
                Branch: safeOptions.Branch,
                CommitMessage: safeOptions.CommitMessage,
                Status: result.Status,
                FileCount: result.CompletedFiles,
                TotalBytes: result.TotalBytes,
                DryRun: safeOptions.DryRun,
                CommitSha: result.CommitSha,
                CommitUrl: result.CommitUrl,
                ErrorSummary: null,
                StartedAtUtc: startedAt,
                CompletedAtUtc: DateTimeOffset.UtcNow);

            await _historyRepository.AppendAsync(record, CancellationToken.None).ConfigureAwait(false);
            return record;
        }
        catch (OperationCanceledException)
        {
            const string cancelMessage = "Upload dibatalkan oleh pengguna.";
            PublishSnapshot("cancelled", 0, 0, 0, cancelMessage, error: cancelMessage);
            SafeNotifyBridge(() => _backgroundBridge.NotifyUploadFinished(trackingId, false, cancelMessage));

            var cancelledRecord = new UploadHistoryRecord(
                Id: Guid.NewGuid().ToString("N")[..12],
                TaskId: trackingId,
                WorkflowId: workflowId,
                WorkflowName: workflowName,
                Owner: safeOptions.Owner,
                Repository: safeOptions.Repository,
                Branch: safeOptions.Branch,
                CommitMessage: safeOptions.CommitMessage,
                Status: "cancelled",
                FileCount: eligible.Count,
                TotalBytes: totalBytes,
                DryRun: safeOptions.DryRun,
                CommitSha: null,
                CommitUrl: null,
                ErrorSummary: cancelMessage,
                StartedAtUtc: startedAt,
                CompletedAtUtc: DateTimeOffset.UtcNow);

            await _historyRepository.AppendAsync(cancelledRecord, CancellationToken.None).ConfigureAwait(false);
            throw;
        }
        catch (Exception ex)
        {
            var safeError = SecretRedactor.Redact(ex.Message);
            _logger.LogError("Batch upload failed for {Repo}: {Error}", slug, safeError);
            PublishSnapshot("failed", 0, 0, 0, "Gagal", error: safeError);
            SafeNotifyBridge(() => _backgroundBridge.NotifyUploadFinished(trackingId, false, safeError));

            var failedRecord = new UploadHistoryRecord(
                Id: Guid.NewGuid().ToString("N")[..12],
                TaskId: trackingId,
                WorkflowId: workflowId,
                WorkflowName: workflowName,
                Owner: safeOptions.Owner,
                Repository: safeOptions.Repository,
                Branch: safeOptions.Branch,
                CommitMessage: safeOptions.CommitMessage,
                Status: "failed",
                FileCount: eligible.Count,
                TotalBytes: totalBytes,
                DryRun: safeOptions.DryRun,
                CommitSha: null,
                CommitUrl: null,
                ErrorSummary: safeError,
                StartedAtUtc: startedAt,
                CompletedAtUtc: DateTimeOffset.UtcNow);

            await _historyRepository.AppendAsync(failedRecord, CancellationToken.None).ConfigureAwait(false);
            throw new InvalidOperationException(safeError, ex);
        }
        finally
        {
            _taskCancellations.TryRemove(trackingId, out _);
        }
    }

    public bool TryCancelTask(string taskId)
    {
        if (_taskCancellations.TryGetValue(taskId, out var cts))
        {
            cts.Cancel();
            return true;
        }

        return false;
    }

    public void ClearCompletedTasks()
    {
        foreach (var key in _tasks.Where(kv => !kv.Value.IsActive).Select(kv => kv.Key).ToList())
        {
            _tasks.TryRemove(key, out _);
        }
    }

    private void SafeNotifyBridge(Action bridgeCall)
    {
        try
        {
            bridgeCall();
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Background execution bridge warning: {Message}", SecretRedactor.Redact(ex.Message));
        }
    }

    private sealed class InlineProgress<T>(Action<T> handler) : IProgress<T>
    {
        public void Report(T value) => handler(value);
    }
}
