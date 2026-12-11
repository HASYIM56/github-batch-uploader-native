using System.Collections.Concurrent;

namespace Hasyim56.BatchUploader.OctokitProvider;

public sealed class UploadMethodResolver
{
    private readonly ConcurrentDictionary<UploadMethodId, IGitHubUploadProvider> _providers = new();

    public static readonly UploadMethodDescriptor LegacyDescriptor = new(
        Id: UploadMethodId.LegacyDefault,
        WireId: "legacy_default",
        DisplayName: "Default Batch Upload (Legacy)",
        Description: "Existing Android Kotlin/Web Git Trees batch uploader.",
        IsDefault: true
    );

    public static readonly UploadMethodDescriptor OctokitNetDescriptor = new(
        Id: UploadMethodId.GitHubBatchOctokitNet,
        WireId: "github_batch_octokit_net",
        DisplayName: "GitHub Batch Upload (Octokit.NET)",
        Description: "Additive Git Database API provider powered by Octokit.NET (Blobs UTF-8/Base64, Trees, Commits, References).",
        IsDefault: false
    );

    public void RegisterProvider(IGitHubUploadProvider provider)
    {
        _providers[provider.Descriptor.Id] = provider;
    }

    public IGitHubUploadProvider? Resolve(UploadMethodId methodId) =>
        _providers.TryGetValue(methodId, out var provider) ? provider : null;

    public IReadOnlyList<UploadMethodDescriptor> ListDescriptors() =>
        new[] { LegacyDescriptor, OctokitNetDescriptor };
}
