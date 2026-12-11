using System.Text.Json;

namespace Hasyim56.BatchUploader.OctokitProvider;

public sealed class GitHubUploadStateStore
{
    private readonly string _stateDir;
    private readonly object _gate = new();
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };

    public GitHubUploadStateStore(string? stateDir = null)
    {
        _stateDir = stateDir ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Hasyim56BatchUploader",
            "octokit_state"
        );
    }

    public Task SaveCheckpointAsync(PersistedTaskCheckpoint checkpoint, CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        lock (_gate)
        {
            Directory.CreateDirectory(_stateDir);
            var safeId = SanitizeKey(checkpoint.TaskId);
            var target = Path.Combine(_stateDir, $"{safeId}.json");
            var temp = Path.Combine(_stateDir, $"{safeId}.{Guid.NewGuid():N}.tmp");
            var json = JsonSerializer.Serialize(checkpoint, JsonOptions);
            File.WriteAllText(temp, json);
            File.Move(temp, target, overwrite: true);
        }
        return Task.CompletedTask;
    }

    public Task<PersistedTaskCheckpoint?> LoadCheckpointAsync(string taskId, CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        lock (_gate)
        {
            var path = Path.Combine(_stateDir, $"{SanitizeKey(taskId)}.json");
            if (!File.Exists(path)) return Task.FromResult<PersistedTaskCheckpoint?>(null);
            var parsed = JsonSerializer.Deserialize<PersistedTaskCheckpoint>(File.ReadAllText(path));
            return Task.FromResult(parsed);
        }
    }

    public Task DeleteCheckpointAsync(string taskId)
    {
        lock (_gate)
        {
            var path = Path.Combine(_stateDir, $"{SanitizeKey(taskId)}.json");
            if (File.Exists(path)) File.Delete(path);
        }
        return Task.CompletedTask;
    }

    private static string SanitizeKey(string key) =>
        string.Concat(key.Select(c => char.IsLetterOrDigit(c) || c == '-' || c == '_' ? c : '_'));
}
