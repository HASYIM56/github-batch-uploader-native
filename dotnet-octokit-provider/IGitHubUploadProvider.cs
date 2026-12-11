namespace Hasyim56.BatchUploader.OctokitProvider;

public interface IGitHubUploadProvider
{
    UploadMethodDescriptor Descriptor { get; }

    LfsAdvisoryReport EvaluateBatch(IEnumerable<QueuedLocalFile> files);

    Task<BatchUploadProgress> ExecuteBatchUploadAsync(
        BatchUploadOptions options,
        IEnumerable<QueuedLocalFile> files,
        IProgress<BatchUploadProgress>? progress = null,
        CancellationToken cancellationToken = default);
}
