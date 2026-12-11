using System.Text.Json;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.Repositories;

public sealed class JsonWorkflowRepository : IWorkflowRepository
{
    private readonly string _filePath;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };

    public JsonWorkflowRepository(string? storageDirectory = null)
    {
        var root = storageDirectory ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Hasyim56BatchUploaderMaui");
        _filePath = Path.Combine(root, "workflows.json");
    }

    public async Task<IReadOnlyList<WorkflowDefinition>> GetAllAsync(CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var items = await ReadUnsafeAsync(ct).ConfigureAwait(false);
            if (items.Count == 0)
            {
                items = CreateDefaultTemplates();
                await WriteUnsafeAsync(items, ct).ConfigureAwait(false);
            }

            return items.OrderByDescending(w => w.UpdatedAtUtc).ToList();
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<WorkflowDefinition?> GetByIdAsync(string id, CancellationToken ct = default)
    {
        var all = await GetAllAsync(ct).ConfigureAwait(false);
        return all.FirstOrDefault(w => string.Equals(w.Id, id, StringComparison.OrdinalIgnoreCase));
    }

    public async Task SaveAsync(WorkflowDefinition workflow, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(workflow);
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var items = await ReadUnsafeAsync(ct).ConfigureAwait(false);
            var idx = items.FindIndex(w => w.Id == workflow.Id);
            var updated = workflow with { UpdatedAtUtc = DateTimeOffset.UtcNow };
            if (idx >= 0)
            {
                items[idx] = updated;
            }
            else
            {
                items.Add(updated);
            }

            await WriteUnsafeAsync(items, ct).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task DeleteAsync(string id, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var items = await ReadUnsafeAsync(ct).ConfigureAwait(false);
            items.RemoveAll(w => w.Id == id);
            await WriteUnsafeAsync(items, ct).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<List<WorkflowDefinition>> ReadUnsafeAsync(CancellationToken ct)
    {
        if (!File.Exists(_filePath))
        {
            return new List<WorkflowDefinition>();
        }

        var json = await File.ReadAllTextAsync(_filePath, ct).ConfigureAwait(false);
        return JsonSerializer.Deserialize<List<WorkflowDefinition>>(json, JsonOptions) ?? new List<WorkflowDefinition>();
    }

    private async Task WriteUnsafeAsync(List<WorkflowDefinition> items, CancellationToken ct)
    {
        var dir = Path.GetDirectoryName(_filePath)!;
        Directory.CreateDirectory(dir);
        var temp = _filePath + ".tmp";
        var json = JsonSerializer.Serialize(items, JsonOptions);
        await File.WriteAllTextAsync(temp, json, ct).ConfigureAwait(false);
        File.Move(temp, _filePath, overwrite: true);
    }

    private static List<WorkflowDefinition> CreateDefaultTemplates()
    {
        var now = DateTimeOffset.UtcNow;
        var defaultSteps = new List<WorkflowStepDefinition>
        {
            new("s1", 1, WorkflowStepType.ValidateToken, "Verifikasi Secure Token", "Memvalidasi PAT terenkripsi dari SecureStorage."),
            new("s2", 2, WorkflowStepType.ValidateRepository, "Cek Repository & Branch", "Memeriksa izin push dan HEAD SHA via Octokit.NET."),
            new("s3", 3, WorkflowStepType.ScanAndFilterFiles, "Normalisasi & Filter File", "Menghapus traversal segment dan menerapkan ignore pattern."),
            new("s4", 4, WorkflowStepType.EvaluateLfsLimits, "Audit Batas 100 MiB", "Menandai file >= 100 MiB untuk rekomendasi Git LFS."),
            new("s5", 5, WorkflowStepType.ExecuteBatchUpload, "Atomic Git Trees Upload", "Mengunggah Blob UTF-8/Base64, Tree, Commit, dan Ref."),
            new("s6", 6, WorkflowStepType.VerifyRemoteCommit, "Verifikasi Remote Commit", "Memastikan HEAD branch sesuai commit SHA terbaru.")
        };

        return new List<WorkflowDefinition>
        {
            new(
                Id: "wf-octokit-release-assets",
                Name: "Release Assets & Docs Sync",
                Description: "Workflow default Octokit.NET atomic commit untuk folder proyek Android/Web.",
                TargetOwner: string.Empty,
                TargetRepository: string.Empty,
                TargetBranch: "main",
                TargetBasePath: string.Empty,
                CommitMessageTemplate: "feat: batch upload project files via Octokit.NET",
                UploadMethod: UploadMethodId.GitHubBatchOctokitNet,
                DryRun: false,
                ForcePush: false,
                KeepRootFolder: true,
                IgnoreHiddenFiles: true,
                MaxConcurrency: 3,
                MaxRetries: 4,
                LastStatus: WorkflowRunStatus.Ready,
                CreatedAtUtc: now,
                UpdatedAtUtc: now,
                LastRunAtUtc: null,
                LastCommitSha: null,
                Steps: defaultSteps,
                RecentLogs: new[]
                {
                    new WorkflowExecutionLog(now, "INFO", "Inisialisasi", "Template workflow siap dikonfigurasi.")
                })
        };
    }
}
