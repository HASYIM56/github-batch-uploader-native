using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class WorkflowBuilderViewModel : BaseViewModel
{
    private readonly IWorkflowRepository _workflowRepository;
    private readonly INavigationService _navigation;
    private readonly IDialogService _dialogService;

    private string _name = string.Empty;
    private string _description = string.Empty;
    private string _targetOwner = string.Empty;
    private string _targetRepository = string.Empty;
    private string _targetBranch = "main";
    private string _targetBasePath = string.Empty;
    private string _commitMessageTemplate = "feat: atomic batch upload via Octokit.NET";
    private bool _dryRun;
    private bool _forcePush;
    private bool _keepRootFolder = true;
    private bool _ignoreHiddenFiles = true;
    private int _maxConcurrency = 3;
    private int _maxRetries = 4;

    public WorkflowBuilderViewModel(
        IWorkflowRepository workflowRepository,
        INavigationService navigation,
        IDialogService dialogService)
    {
        _workflowRepository = workflowRepository;
        _navigation = navigation;
        _dialogService = dialogService;

        Title = "Workflow Builder";
        EmptyMessage = "Belum ada workflow tersimpan. Buat workflow baru di atas.";

        LoadWorkflowsCommand = new AsyncRelayCommand(LoadAsync, onError: SetError);
        CreateWorkflowCommand = new AsyncRelayCommand(CreateWorkflowAsync, onError: SetError);
        OpenWorkflowDetailCommand = new AsyncRelayCommand<WorkflowDefinition>(OpenDetailAsync, onError: SetError);
        DeleteWorkflowCommand = new AsyncRelayCommand<WorkflowDefinition>(DeleteWorkflowAsync, onError: SetError);
    }

    public ObservableCollection<WorkflowDefinition> Workflows { get; } = new();

    public string Name { get => _name; set => SetProperty(ref _name, value); }
    public string Description { get => _description; set => SetProperty(ref _description, value); }
    public string TargetOwner { get => _targetOwner; set => SetProperty(ref _targetOwner, value); }
    public string TargetRepository { get => _targetRepository; set => SetProperty(ref _targetRepository, value); }
    public string TargetBranch { get => _targetBranch; set => SetProperty(ref _targetBranch, value); }
    public string TargetBasePath { get => _targetBasePath; set => SetProperty(ref _targetBasePath, value); }
    public string CommitMessageTemplate { get => _commitMessageTemplate; set => SetProperty(ref _commitMessageTemplate, value); }
    public bool DryRun { get => _dryRun; set => SetProperty(ref _dryRun, value); }
    public bool ForcePush { get => _forcePush; set => SetProperty(ref _forcePush, value); }
    public bool KeepRootFolder { get => _keepRootFolder; set => SetProperty(ref _keepRootFolder, value); }
    public bool IgnoreHiddenFiles { get => _ignoreHiddenFiles; set => SetProperty(ref _ignoreHiddenFiles, value); }
    public int MaxConcurrency { get => _maxConcurrency; set => SetProperty(ref _maxConcurrency, Math.Clamp(value, 1, 4)); }
    public int MaxRetries { get => _maxRetries; set => SetProperty(ref _maxRetries, Math.Clamp(value, 0, 8)); }

    public AsyncRelayCommand LoadWorkflowsCommand { get; }
    public AsyncRelayCommand CreateWorkflowCommand { get; }
    public AsyncRelayCommand<WorkflowDefinition> OpenWorkflowDetailCommand { get; }
    public AsyncRelayCommand<WorkflowDefinition> DeleteWorkflowCommand { get; }

    public async Task LoadAsync(CancellationToken ct = default)
    {
        IsLoading = true;
        ClearError();
        try
        {
            var list = await _workflowRepository.GetAllAsync(ct).ConfigureAwait(true);
            Workflows.Clear();
            foreach (var wf in list)
            {
                Workflows.Add(wf);
            }
            IsEmpty = Workflows.Count == 0;
        }
        catch (Exception ex)
        {
            SetError(ex);
        }
        finally
        {
            IsLoading = false;
        }
    }

    public async Task CreateWorkflowAsync(CancellationToken ct = default)
    {
        ClearError();
        if (string.IsNullOrWhiteSpace(Name))
        {
            SetErrorMessage("Nama workflow wajib diisi.");
            return;
        }

        IsBusy = true;
        try
        {
            var now = DateTimeOffset.UtcNow;
            var workflow = new WorkflowDefinition(
                Id: $"wf-{Guid.NewGuid():N}"[..15],
                Name: Name.Trim(),
                Description: string.IsNullOrWhiteSpace(Description)
                    ? "Workflow batch upload Octokit.NET terkonfigurasi."
                    : Description.Trim(),
                TargetOwner: TargetOwner.Trim(),
                TargetRepository: TargetRepository.Trim(),
                TargetBranch: string.IsNullOrWhiteSpace(TargetBranch) ? "main" : TargetBranch.Trim(),
                TargetBasePath: TargetBasePath.Trim(),
                CommitMessageTemplate: string.IsNullOrWhiteSpace(CommitMessageTemplate)
                    ? "feat: atomic batch upload"
                    : CommitMessageTemplate.Trim(),
                UploadMethod: UploadMethodId.GitHubBatchOctokitNet,
                DryRun: DryRun,
                ForcePush: ForcePush,
                KeepRootFolder: KeepRootFolder,
                IgnoreHiddenFiles: IgnoreHiddenFiles,
                MaxConcurrency: Math.Clamp(MaxConcurrency, 1, 4),
                MaxRetries: Math.Clamp(MaxRetries, 0, 8),
                LastStatus: WorkflowRunStatus.Ready,
                CreatedAtUtc: now,
                UpdatedAtUtc: now,
                LastRunAtUtc: null,
                LastCommitSha: null,
                Steps: new[]
                {
                    new WorkflowStepDefinition("s1", 1, WorkflowStepType.ValidateToken, "Verifikasi Secure Token", "Memvalidasi PAT terenkripsi."),
                    new WorkflowStepDefinition("s2", 2, WorkflowStepType.ValidateRepository, "Validasi Repository", "Memastikan hak akses push & base tree."),
                    new WorkflowStepDefinition("s3", 3, WorkflowStepType.ScanAndFilterFiles, "Filter & Normalisasi Path", "Menerapkan filter hidden/ignore & base path."),
                    new WorkflowStepDefinition("s4", 4, WorkflowStepType.EvaluateLfsLimits, "Evaluasi Batas 100 MiB", "Menandai kandidat Git LFS."),
                    new WorkflowStepDefinition("s5", 5, WorkflowStepType.ExecuteBatchUpload, "Commit Atomic Git Trees", "Upload blob paralel + tree + commit via Octokit.NET."),
                    new WorkflowStepDefinition("s6", 6, WorkflowStepType.VerifyRemoteCommit, "Verifikasi Referensi Remote", "Konfirmasi commit SHA terpasang di GitHub.")
                },
                RecentLogs: new[]
                {
                    new WorkflowExecutionLog(now, "INFO", "Created", $"Workflow '{Name.Trim()}' dibuat.")
                });

            await _workflowRepository.SaveAsync(workflow, ct).ConfigureAwait(true);
            Workflows.Insert(0, workflow);
            IsEmpty = false;

            Name = string.Empty;
            Description = string.Empty;
            await _dialogService.ShowAlertAsync("Workflow Disimpan", $"Workflow '{workflow.Name}' siap digunakan.").ConfigureAwait(true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private Task OpenDetailAsync(WorkflowDefinition? wf, CancellationToken ct)
    {
        if (wf is null) return Task.CompletedTask;
        return _navigation.GoToAsync(
            NavigationRoutes.WorkflowDetail,
            new Dictionary<string, object> { ["workflowId"] = wf.Id });
    }

    private async Task DeleteWorkflowAsync(WorkflowDefinition? wf, CancellationToken ct)
    {
        if (wf is null) return;
        var confirmed = await _dialogService.ShowConfirmationAsync(
            "Hapus Workflow",
            $"Hapus definisi workflow '{wf.Name}'?",
            "Hapus",
            "Batal").ConfigureAwait(true);
        if (!confirmed) return;

        await _workflowRepository.DeleteAsync(wf.Id, ct).ConfigureAwait(true);
        Workflows.Remove(wf);
        IsEmpty = Workflows.Count == 0;
    }
}
