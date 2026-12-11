namespace Hasyim56.BatchUploader.OctokitProvider;

public sealed class GitHubBatchUploadProvider : IGitHubUploadProvider
{
    private readonly GitHubUploadQueue _queue;
    private readonly GitHubBackgroundWorker _worker;

    public UploadMethodDescriptor Descriptor => UploadMethodResolver.OctokitNetDescriptor;

    public GitHubBatchUploadProvider(
        ISecureTokenStore tokenStore,
        GitHubUploadStateStore? stateStore = null,
        GitHubCommitService? commitService = null)
    {
        _queue = new GitHubUploadQueue();
        var effectiveCommitService = commitService ?? new GitHubCommitService();
        _worker = new GitHubBackgroundWorker(
            _queue,
            effectiveCommitService,
            stateStore ?? new GitHubUploadStateStore(),
            tokenStore);
    }

    public LfsAdvisoryReport EvaluateBatch(IEnumerable<QueuedLocalFile> files) =>
        _queue.EvaluateBatch(files);

    public Task<BatchUploadProgress> ExecuteBatchUploadAsync(
        BatchUploadOptions options,
        IEnumerable<QueuedLocalFile> files,
        IProgress<BatchUploadProgress>? progress = null,
        CancellationToken cancellationToken = default)
    {
        var taskId = $"octokit-cs-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        return _worker.RunAsync(taskId, options, files.ToList(), progress, cancellationToken);
    }
}
