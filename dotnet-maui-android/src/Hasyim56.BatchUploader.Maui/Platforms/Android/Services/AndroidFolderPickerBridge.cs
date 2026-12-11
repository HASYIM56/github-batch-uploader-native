using Android.App;
using Android.Content;
using Android.Provider;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Services;
using NetUri = Android.Net.Uri;

namespace Hasyim56.BatchUploader.Maui.Platforms.Android.Services;

public static class AndroidFolderPickerBridge
{
    private const int RequestCodeOpenTree = 5610;
    private static TaskCompletionSource<NetUri?>? _pendingTcs;

    private static IBiometricSecurityService? _activeBioService;

    public static Task<NetUri?> PickFolderTreeUriAsync(IBiometricSecurityService? bioService = null)
    {
        var activity = Microsoft.Maui.ApplicationModel.Platform.CurrentActivity;
        if (activity is null)
        {
            return Task.FromResult<NetUri?>(null);
        }

        _pendingTcs?.TrySetCanceled();
        var tcs = new TaskCompletionSource<NetUri?>();
        _pendingTcs = tcs;

        _activeBioService = bioService;
        _activeBioService?.BeginExternalSystemActivity();

        try
        {
            var intent = new Intent(Intent.ActionOpenDocumentTree);
            intent.AddFlags(ActivityFlags.GrantReadUriPermission | ActivityFlags.GrantPersistableUriPermission);
            activity.StartActivityForResult(intent, RequestCodeOpenTree);
        }
        catch
        {
            _activeBioService?.EndExternalSystemActivity();
            _activeBioService = null;
            _pendingTcs = null;
            throw;
        }
        return tcs.Task;
    }

    public static void HandleActivityResult(int requestCode, Result resultCode, Intent? data)
    {
        if (requestCode != RequestCodeOpenTree)
        {
            return;
        }

        _activeBioService?.EndExternalSystemActivity();
        _activeBioService = null;

        var tcs = _pendingTcs;
        _pendingTcs = null;
        if (tcs is null)
        {
            return;
        }

        if (resultCode == Result.Ok && data?.Data is not null)
        {
            try
            {
                var flags = data.Flags & ActivityFlags.GrantReadUriPermission;
                Microsoft.Maui.ApplicationModel.Platform.CurrentActivity?.ContentResolver?
                    .TakePersistableUriPermission(data.Data, flags);
            }
            catch
            {
                // Persistable permission optional depending on document provider
            }

            tcs.TrySetResult(data.Data);
        }
        else
        {
            tcs.TrySetResult(null);
        }
    }

    public static async Task<IReadOnlyList<StagedUploadItem>> StageDirectoryTreeAsync(
        NetUri treeUri,
        IBatchUploadOrchestrator orchestrator,
        string basePath,
        bool keepRootFolder,
        bool ignoreHidden,
        HashSet<string> ignoredExtensions,
        CancellationToken ct)
    {
        var context = global::Android.App.Application.Context;
        var resolver = context.ContentResolver;
        if (resolver is null)
        {
            return Array.Empty<StagedUploadItem>();
        }

        var rootDocId = DocumentsContract.GetTreeDocumentId(treeUri);
        var stagingRoot = Path.Combine(FileSystem.CacheDirectory, "saf_staging", Guid.NewGuid().ToString("N")[..10]);
        Directory.CreateDirectory(stagingRoot);

        var staged = new List<StagedUploadItem>();
        var queue = new Queue<(string DocId, string RelPrefix)>();
        queue.Enqueue((rootDocId ?? string.Empty, string.Empty));

        while (queue.Count > 0)
        {
            ct.ThrowIfCancellationRequested();
            var (parentDocId, relPrefix) = queue.Dequeue();
            var childrenUri = DocumentsContract.BuildChildDocumentsUriUsingTree(treeUri, parentDocId);
            if (childrenUri is null)
            {
                continue;
            }

            using var cursor = resolver.Query(
                childrenUri,
                new[]
                {
                    DocumentsContract.Document.ColumnDocumentId,
                    DocumentsContract.Document.ColumnDisplayName,
                    DocumentsContract.Document.ColumnMimeType,
                    DocumentsContract.Document.ColumnSize
                },
                null,
                null,
                null);

            if (cursor is null)
            {
                continue;
            }

            while (cursor.MoveToNext())
            {
                ct.ThrowIfCancellationRequested();
                var docId = cursor.GetString(0) ?? string.Empty;
                var name = cursor.GetString(1) ?? string.Empty;
                var mime = cursor.GetString(2) ?? "application/octet-stream";
                var size = cursor.IsNull(3) ? 0L : cursor.GetLong(3);

                if (string.IsNullOrWhiteSpace(name))
                {
                    continue;
                }
                if (ignoreHidden && name.StartsWith('.'))
                {
                    continue;
                }

                var relPath = string.IsNullOrEmpty(relPrefix) ? name : $"{relPrefix}/{name}";
                if (mime == DocumentsContract.Document.MimeTypeDir)
                {
                    if (!name.Equals(".git", StringComparison.OrdinalIgnoreCase) &&
                        !name.Equals("node_modules", StringComparison.OrdinalIgnoreCase))
                    {
                        queue.Enqueue((docId, relPath));
                    }
                    continue;
                }

                var ext = Path.GetExtension(name).ToLowerInvariant();
                if (!string.IsNullOrEmpty(ext) && ignoredExtensions.Contains(ext))
                {
                    continue;
                }

                var docUri = DocumentsContract.BuildDocumentUriUsingTree(treeUri, docId);
                if (docUri is null)
                {
                    continue;
                }

                var localCopyPath = Path.Combine(stagingRoot, relPath.Replace('/', Path.DirectorySeparatorChar));
                Directory.CreateDirectory(Path.GetDirectoryName(localCopyPath)!);

                await using var input = resolver.OpenInputStream(docUri);
                if (input is null)
                {
                    continue;
                }

                await using (var output = File.Create(localCopyPath))
                {
                    await input.CopyToAsync(output, 65536, ct).ConfigureAwait(false);
                }

                var actualSize = new FileInfo(localCopyPath).Length;
                staged.Add(orchestrator.NormalizeAndValidateFile(
                    localCopyPath,
                    relPath,
                    actualSize > 0 ? actualSize : size,
                    mime,
                    basePath,
                    keepRootFolder));
            }
        }

        return staged;
    }
}
