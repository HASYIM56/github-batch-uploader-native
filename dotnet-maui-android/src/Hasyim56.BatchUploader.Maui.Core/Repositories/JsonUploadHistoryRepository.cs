using System.Text.Json;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Core.Repositories;

public sealed class JsonUploadHistoryRepository : IUploadHistoryRepository
{
    private readonly string _filePath;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };

    public JsonUploadHistoryRepository(string? storageDirectory = null)
    {
        var root = storageDirectory ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Hasyim56BatchUploaderMaui");
        _filePath = Path.Combine(root, "upload_history.json");
    }

    public async Task<IReadOnlyList<UploadHistoryRecord>> GetAllAsync(CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var items = await ReadUnsafeAsync(ct).ConfigureAwait(false);
            return items.OrderByDescending(h => h.CompletedAtUtc).ToList();
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task AppendAsync(UploadHistoryRecord record, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(record);
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var items = await ReadUnsafeAsync(ct).ConfigureAwait(false);
            items.Insert(0, record);
            if (items.Count > 200)
            {
                items = items.Take(200).ToList();
            }

            await WriteUnsafeAsync(items, ct).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task ClearAsync(CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            await WriteUnsafeAsync(new List<UploadHistoryRecord>(), ct).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<List<UploadHistoryRecord>> ReadUnsafeAsync(CancellationToken ct)
    {
        if (!File.Exists(_filePath))
        {
            return new List<UploadHistoryRecord>();
        }

        var json = await File.ReadAllTextAsync(_filePath, ct).ConfigureAwait(false);
        return JsonSerializer.Deserialize<List<UploadHistoryRecord>>(json, JsonOptions) ?? new List<UploadHistoryRecord>();
    }

    private async Task WriteUnsafeAsync(List<UploadHistoryRecord> items, CancellationToken ct)
    {
        var dir = Path.GetDirectoryName(_filePath)!;
        Directory.CreateDirectory(dir);
        var temp = _filePath + ".tmp";
        var json = JsonSerializer.Serialize(items, JsonOptions);
        await File.WriteAllTextAsync(temp, json, ct).ConfigureAwait(false);
        File.Move(temp, _filePath, overwrite: true);
    }
}

public sealed class JsonConfigurationService : IConfigurationService
{
    private readonly string _filePath;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };

    public JsonConfigurationService(string? storageDirectory = null)
    {
        var root = storageDirectory ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Hasyim56BatchUploaderMaui");
        _filePath = Path.Combine(root, "app_config.json");
    }

    public async Task<BatchUploaderConfiguration> LoadAsync(CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (!File.Exists(_filePath))
            {
                return new BatchUploaderConfiguration();
            }

            var json = await File.ReadAllTextAsync(_filePath, ct).ConfigureAwait(false);
            return JsonSerializer.Deserialize<BatchUploaderConfiguration>(json, JsonOptions)
                ?? new BatchUploaderConfiguration();
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task SaveAsync(BatchUploaderConfiguration configuration, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var dir = Path.GetDirectoryName(_filePath)!;
            Directory.CreateDirectory(dir);
            var temp = _filePath + ".tmp";
            var json = JsonSerializer.Serialize(configuration, JsonOptions);
            await File.WriteAllTextAsync(temp, json, ct).ConfigureAwait(false);
            File.Move(temp, _filePath, overwrite: true);
        }
        finally
        {
            _gate.Release();
        }
    }
}
