using Octokit;

namespace Hasyim56.BatchUploader.OctokitProvider;

public sealed class GitHubBackgroundWorker
{
    private readonly GitHubUploadQueue _queue;
    private readonly GitHubCommitService _commitService;
    private readonly GitHubUploadStateStore _stateStore;
    private readonly ISecureTokenStore _tokenStore;

    public GitHubBackgroundWorker(
        GitHubUploadQueue queue,
        GitHubCommitService commitService,
        GitHubUploadStateStore stateStore,
        ISecureTokenStore tokenStore)
    {
        _queue = queue;
        _commitService = commitService;
        _stateStore = stateStore;
        _tokenStore = tokenStore;
    }

    public async Task<BatchUploadProgress> RunAsync(
        string taskId,
        BatchUploadOptions options,
        IReadOnlyList<QueuedLocalFile> initialFiles,
        IProgress<BatchUploadProgress>? progress = null,
        CancellationToken cancellationToken = default)
    {
        var dedupedByPath = new Dictionary<string, QueuedLocalFile>(StringComparer.Ordinal);
        foreach (var item in initialFiles)
        {
            if (item.SizeBytes >= GitHubUploadQueue.RegularGitBlobHardLimitBytes)
            {
                continue;
            }
            var normPath = _queue.NormalizeRepositoryPath(item.RepositoryPath);
            if (string.IsNullOrWhiteSpace(normPath))
            {
                continue;
            }
            dedupedByPath[normPath] = item with { RepositoryPath = normPath };
        }

        var files = dedupedByPath.Values.ToArray();
        var totalBytes = files.Sum(f => Math.Max(0L, f.SizeBytes));
        var completedFiles = files.Count(f => !string.IsNullOrWhiteSpace(f.BlobSha));
        var uploadedBytes = files.Where(f => !string.IsNullOrWhiteSpace(f.BlobSha)).Sum(f => Math.Max(0L, f.SizeBytes));
        var gate = new object();

        BatchUploadProgress Report(string status, int pct, string phase, string? sha = null, string? url = null, string? err = null)
        {
            int curCompleted;
            long curUploadedBytes;
            lock (gate)
            {
                curCompleted = completedFiles;
                curUploadedBytes = uploadedBytes;
            }

            var snap = new BatchUploadProgress(taskId, status, pct, curCompleted, files.Length, curUploadedBytes, totalBytes, phase, sha, url, err);
            progress?.Report(snap);
            return snap;
        }

        if (files.Length == 0)
        {
            throw new InvalidOperationException("No eligible regular Git files (< 100 MiB) found in batch.");
        }

        if (options.DryRun)
        {
            for (var i = 0; i < files.Length; i++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                lock (gate)
                {
                    completedFiles = i + 1;
                    uploadedBytes += Math.Max(0L, files[i].SizeBytes);
                }
                var pct = (int)Math.Round(((double)(i + 1) / files.Length) * 100);
                Report("running", pct, $"[DRY RUN] Validating {files[i].RepositoryPath}");
            }
            return Report("completed", 100, $"[DRY RUN] Validated {files.Length} files.", "dry-run");
        }

        RepositoryValidationResult? validation = null;
        try
        {
            var token = await _tokenStore.GetTokenAsync(cancellationToken).ConfigureAwait(false)
                ?? throw new InvalidOperationException("GitHub PAT missing from ISecureTokenStore.");

            var client = _commitService.CreateClient(token);
            Report("running", 2, "Validating repository & permissions...");
            validation = await _commitService.ValidateRepositoryAndPermissionsAsync(
                client, options.Owner, options.Repository, options.Branch, cancellationToken).ConfigureAwait(false);

            var startIndex = 0;
            if (validation.IsRepositoryEmpty)
            {
                Report("running", 5, $"Initializing empty repository with {files[0].RepositoryPath}...");
                var (firstBlob, firstSha256) = await _queue.ReadAsNewBlobAsync(files[0], cancellationToken).ConfigureAwait(false);
                var (initCommitSha, initTreeSha) = await _commitService.CreateInitialFileCommitAsync(
                    client,
                    options.Owner,
                    options.Repository,
                    options.Branch,
                    files[0].RepositoryPath,
                    options.CommitMessage,
                    firstBlob,
                    options.MaxRetries,
                    cancellationToken).ConfigureAwait(false);

                lock (gate)
                {
                    files[0] = files[0] with { BlobSha = initCommitSha, ChecksumSha256 = firstSha256 };
                    completedFiles++;
                    uploadedBytes += Math.Max(0L, files[0].SizeBytes);
                }

                if (files.Length == 1)
                {
                    await SaveCheckpointSnapshotAsync(taskId, options, "completed", "Initialized empty repository", validation.HeadCommitSha, initCommitSha, files, gate, CancellationToken.None).ConfigureAwait(false);
                    var singleUrl = $"https://github.com/{options.Owner}/{options.Repository}/commit/{initCommitSha}";
                    return Report("completed", 100, "Committed 1 file", initCommitSha, singleUrl);
                }

                validation = validation with
                {
                    BranchExists = true,
                    IsRepositoryEmpty = false,
                    HeadCommitSha = initCommitSha,
                    BaseTreeSha = initTreeSha
                };
                startIndex = 1;
            }

            using var throttle = new SemaphoreSlim(Math.Clamp(options.MaxConcurrency, 1, 4));
            var lastCheckpointTick = Environment.TickCount64;

            var uploadTasks = Enumerable.Range(startIndex, files.Length - startIndex).Select(async idx =>
            {
                await throttle.WaitAsync(cancellationToken).ConfigureAwait(false);
                try
                {
                    QueuedLocalFile current;
                    lock (gate)
                    {
                        current = files[idx];
                    }

                    if (!string.IsNullOrWhiteSpace(current.BlobSha))
                    {
                        return;
                    }

                    var (newBlob, sha256) = await _queue.ReadAsNewBlobAsync(current, cancellationToken).ConfigureAwait(false);
                    var blobSha = await _commitService.CreateBlobWithRetryAsync(
                        client, options.Owner, options.Repository, newBlob, options.MaxRetries, cancellationToken).ConfigureAwait(false);

                    int curCompleted;
                    long curBytes;
                    bool shouldCheckpoint;
                    lock (gate)
                    {
                        files[idx] = current with { BlobSha = blobSha, ChecksumSha256 = sha256 };
                        completedFiles++;
                        uploadedBytes += Math.Max(0L, current.SizeBytes);
                        curCompleted = completedFiles;
                        curBytes = uploadedBytes;
                        var nowTick = Environment.TickCount64;
                        shouldCheckpoint = curCompleted == files.Length || (nowTick - lastCheckpointTick) >= 750;
                        if (shouldCheckpoint)
                        {
                            lastCheckpointTick = nowTick;
                        }
                    }

                    if (shouldCheckpoint)
                    {
                        await SaveCheckpointSnapshotAsync(taskId, options, "running", $"Blob {curCompleted}/{files.Length}", validation.HeadCommitSha, null, files, gate, cancellationToken).ConfigureAwait(false);
                    }

                    var pct = totalBytes > 0
                        ? Math.Clamp((int)Math.Round(((double)curBytes / totalBytes) * 85), 5, 85)
                        : Math.Clamp((int)Math.Round(((double)curCompleted / files.Length) * 85), 5, 85);
                    Report("running", pct, $"Uploaded blob {curCompleted}/{files.Length}: {current.RepositoryPath}");
                }
                finally
                {
                    throttle.Release();
                }
            });

            await Task.WhenAll(uploadTasks).ConfigureAwait(false);

            Report("running", 88, "Checking branch fast-forward conflicts...");
            await _commitService.EnsureNoBranchConflictAsync(
                client, options.Owner, options.Repository, options.Branch, validation.HeadCommitSha, options.ForcePush, cancellationToken).ConfigureAwait(false);

            Report("running", 91, "Creating Git Tree...");
            var treeItems = files.Skip(startIndex).Select(f => new NewTreeItem
            {
                Path = f.RepositoryPath,
                Mode = "100644",
                Type = TreeType.Blob,
                Sha = f.BlobSha!
            }).ToList();

            var treeSha = await _commitService.CreateChunkedTreeAsync(
                client, options.Owner, options.Repository, treeItems, validation.BaseTreeSha, options.MaxRetries, cancellationToken).ConfigureAwait(false);

            Report("running", 95, "Creating commit & updating branch reference...");
            var commit = await _commitService.CreateCommitAndUpdateRefAsync(
                client,
                options.Owner,
                options.Repository,
                options.Branch,
                options.CommitMessage,
                treeSha,
                validation.HeadCommitSha,
                validation.BranchExists,
                options.ForcePush,
                cancellationToken).ConfigureAwait(false);

            Report("running", 99, "Verifying commit reference on GitHub...");
            var verified = await _commitService.VerifyRemoteCommitAsync(
                client,
                options.Owner,
                options.Repository,
                options.Branch,
                commit.Sha,
                cancellationToken).ConfigureAwait(false);

            var phaseLabel = verified
                ? $"Committed & verified {commit.Sha[..Math.Min(7, commit.Sha.Length)]}"
                : $"Committed {commit.Sha[..Math.Min(7, commit.Sha.Length)]}";

            await SaveCheckpointSnapshotAsync(taskId, options, "completed", phaseLabel, validation.HeadCommitSha, commit.Sha, files, gate, CancellationToken.None).ConfigureAwait(false);

            var commitWebUrl = $"https://github.com/{options.Owner}/{options.Repository}/commit/{commit.Sha}";
            return Report("completed", 100, $"Committed {files.Length} files", commit.Sha, commitWebUrl);
        }
        catch (OperationCanceledException)
        {
            await TrySaveTerminalCheckpointAsync(taskId, options, "cancelled", "Upload cancelled", validation?.HeadCommitSha, files, gate).ConfigureAwait(false);
            Report("cancelled", 0, "Upload cancelled");
            throw;
        }
        catch (Exception ex)
        {
            await TrySaveTerminalCheckpointAsync(taskId, options, "failed", ex.Message, validation?.HeadCommitSha, files, gate).ConfigureAwait(false);
            Report("failed", 0, "Failed", err: ex.Message);
            throw;
        }
    }

    private Task SaveCheckpointSnapshotAsync(
        string taskId,
        BatchUploadOptions options,
        string status,
        string phase,
        string? expectedParentSha,
        string? commitSha,
        QueuedLocalFile[] files,
        object gate,
        CancellationToken ct)
    {
        QueuedLocalFile[] snapshot;
        lock (gate)
        {
            snapshot = files.ToArray();
        }

        return _stateStore.SaveCheckpointAsync(new PersistedTaskCheckpoint(
            TaskId: taskId,
            Owner: options.Owner,
            Repository: options.Repository,
            Branch: options.Branch,
            CommitMessage: options.CommitMessage,
            ForcePush: options.ForcePush,
            DryRun: options.DryRun,
            Status: status,
            CurrentPhase: phase,
            ExpectedParentSha: expectedParentSha,
            CommitSha: commitSha,
            Files: snapshot,
            UpdatedAtUtc: DateTimeOffset.UtcNow), ct);
    }

    private async Task TrySaveTerminalCheckpointAsync(
        string taskId,
        BatchUploadOptions options,
        string status,
        string phase,
        string? expectedParentSha,
        QueuedLocalFile[] files,
        object gate)
    {
        try
        {
            await SaveCheckpointSnapshotAsync(taskId, options, status, phase, expectedParentSha, null, files, gate, CancellationToken.None).ConfigureAwait(false);
        }
        catch
        {
            // Best-effort checkpoint write during error/cancellation
        }
    }
}
