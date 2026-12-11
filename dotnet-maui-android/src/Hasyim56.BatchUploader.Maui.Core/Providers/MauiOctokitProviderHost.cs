using System.Collections.Concurrent;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.Providers;

/// <summary>
/// Integrates the existing UploadMethodResolver and IGitHubUploadProvider implementations
/// from Hasyim56.BatchUploader.OctokitProvider into the MAUI DI container without duplicating
/// provider contracts or authentication mechanisms.
/// </summary>
public sealed class MauiOctokitProviderHost
{
    private readonly UploadMethodResolver _resolver;
    private readonly GitHubUploadQueue _queue;
    private readonly GitHubUploadStateStore _stateStore;

    public MauiOctokitProviderHost(
        UploadMethodResolver resolver,
        GitHubUploadQueue queue,
        GitHubUploadStateStore stateStore,
        IGitHubUploadProvider octokitProvider)
    {
        _resolver = resolver ?? throw new ArgumentNullException(nameof(resolver));
        _queue = queue ?? throw new ArgumentNullException(nameof(queue));
        _stateStore = stateStore ?? throw new ArgumentNullException(nameof(stateStore));

        _resolver.RegisterProvider(octokitProvider ?? throw new ArgumentNullException(nameof(octokitProvider)));
    }

    public IReadOnlyList<UploadMethodDescriptor> GetAvailableMethods() => _resolver.ListDescriptors();

    public IGitHubUploadProvider ResolveProvider(UploadMethodId preferredMethod)
    {
        return _resolver.Resolve(preferredMethod)
            ?? _resolver.Resolve(UploadMethodId.GitHubBatchOctokitNet)
            ?? throw new InvalidOperationException("No Octokit.NET upload provider is registered.");
    }

    public GitHubUploadQueue Queue => _queue;
    public GitHubUploadStateStore StateStore => _stateStore;
}
