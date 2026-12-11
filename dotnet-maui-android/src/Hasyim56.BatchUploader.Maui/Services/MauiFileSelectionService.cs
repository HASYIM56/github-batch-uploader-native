using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Services;

public sealed class MauiFileSelectionService : IFileSelectionService
{
    private readonly IBatchUploadOrchestrator _orchestrator;
    private readonly IBiometricSecurityService? _biometricService;

    public MauiFileSelectionService(
        IBatchUploadOrchestrator orchestrator,
        IBiometricSecurityService? biometricService = null)
    {
        _orchestrator = orchestrator;
        _biometricService = biometricService;
    }

    public async Task<IReadOnlyList<StagedUploadItem>> PickFilesAsync(
        string basePath,
        bool keepRootFolder,
        bool ignoreHidden,
        string customIgnorePatterns,
        CancellationToken ct = default)
    {
        _biometricService?.BeginExternalSystemActivity();
        IEnumerable<FileResult>? results;
        try
        {
            results = await MainThread.InvokeOnMainThreadAsync(() =>
                FilePicker.Default.PickMultipleAsync(new PickOptions
                {
                    PickerTitle = "Pilih file untuk batch upload GitHub"
                })).ConfigureAwait(false);
        }
        finally
        {
            _biometricService?.EndExternalSystemActivity();
        }

        if (results is null)
        {
            return Array.Empty<StagedUploadItem>();
        }

        var ignoredExts = ParseIgnoredExtensions(customIgnorePatterns);
        var stagingRoot = Path.Combine(FileSystem.CacheDirectory, "file_staging", Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(stagingRoot);

        var items = new List<StagedUploadItem>();
        foreach (var picked in results)
        {
            ct.ThrowIfCancellationRequested();
            if (string.IsNullOrWhiteSpace(picked.FileName))
            {
                continue;
            }
            if (ignoreHidden && picked.FileName.StartsWith('.'))
            {
                continue;
            }

            var ext = Path.GetExtension(picked.FileName).ToLowerInvariant();
            if (!string.IsNullOrEmpty(ext) && ignoredExts.Contains(ext))
            {
                continue;
            }

            var stagedPath = Path.Combine(stagingRoot, picked.FileName);
            await using (var src = await picked.OpenReadAsync().ConfigureAwait(false))
            await using (var dst = File.Create(stagedPath))
            {
                await src.CopyToAsync(dst, 65536, ct).ConfigureAwait(false);
            }

            var size = new FileInfo(stagedPath).Length;
            items.Add(_orchestrator.NormalizeAndValidateFile(
                stagedPath,
                picked.FileName,
                size,
                picked.ContentType ?? "application/octet-stream",
                basePath,
                keepRootFolder));
        }

        return items;
    }

    public async Task<IReadOnlyList<StagedUploadItem>> PickFolderAsync(
        string basePath,
        bool keepRootFolder,
        bool ignoreHidden,
        string customIgnorePatterns,
        CancellationToken ct = default)
    {
#if ANDROID
        var treeUri = await MainThread.InvokeOnMainThreadAsync(() =>
            Platforms.Android.Services.AndroidFolderPickerBridge.PickFolderTreeUriAsync(_biometricService)).ConfigureAwait(false);
        if (treeUri is null)
        {
            return Array.Empty<StagedUploadItem>();
        }

        var ignoredExts = ParseIgnoredExtensions(customIgnorePatterns);
        return await Platforms.Android.Services.AndroidFolderPickerBridge.StageDirectoryTreeAsync(
            treeUri,
            _orchestrator,
            basePath,
            keepRootFolder,
            ignoreHidden,
            ignoredExts,
            ct).ConfigureAwait(false);
#else
        return await PickFilesAsync(basePath, keepRootFolder, ignoreHidden, customIgnorePatterns, ct).ConfigureAwait(false);
#endif
    }

    private static HashSet<string> ParseIgnoredExtensions(string patterns)
    {
        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(patterns))
        {
            return set;
        }

        foreach (var token in patterns.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (token.StartsWith("*.") && token.Length > 2)
            {
                set.Add(token[1..]);
            }
        }
        return set;
    }
}
