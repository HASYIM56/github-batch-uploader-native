using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class WorkflowDetailViewModel : BaseViewModel
{
    private readonly IWorkflowRepository _workflowRepository;
    private readonly IGitHubRepositoryService _repoService;
    private readonly INavigationService _navigation;
    private readonly IDialogService _dialogService;

    private WorkflowDefinition? _workflow;
    private string _workflowId = string.Empty;
    private string _statusBadgeText = "Ready";
    private string _validationBanner = string.Empty;

    public WorkflowDetailViewModel(
        IWorkflowRepository workflowRepository,
        IGitHubRepositoryService repoService,
        INavigationService navigation,
        IDialogService dialogService)
    {
        _workflowRepository = workflowRepository;
        _repoService = repoService;
        _navigation = navigation;
        _dialogService = dialogService;

        Title = "Detail Workflow";
        ValidateTargetCommand = new AsyncRelayCommand(ValidateTargetAsync, () => Workflow is not null, SetError);
        ToggleStepCommand = new AsyncRelayCommand<WorkflowStepDefinition>(ToggleStepAsync, onError: SetError);
        LaunchBatchUploadCommand = new AsyncRelayCommand(LaunchBatchUploadAsync, () => Workflow is not null, SetError);
    }

    public ObservableCollection<WorkflowStepDefinition> Steps { get; } = new();
    public ObservableCollection<WorkflowExecutionLog> Logs { get; } = new();

    public WorkflowDefinition? Workflow
    {
        get => _workflow;
        private set
        {
            if (SetProperty(ref _workflow, value))
            {
                ValidateTargetCommand.RaiseCanExecuteChanged();
                LaunchBatchUploadCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public string StatusBadgeText
    {
        get => _statusBadgeText;
        private set => SetProperty(ref _statusBadgeText, value);
    }

    public string ValidationBanner
    {
        get => _validationBanner;
        private set => SetProperty(ref _validationBanner, value);
    }

    public AsyncRelayCommand ValidateTargetCommand { get; }
    public AsyncRelayCommand<WorkflowStepDefinition> ToggleStepCommand { get; }
    public AsyncRelayCommand LaunchBatchUploadCommand { get; }

    public async Task LoadByIdAsync(string workflowId, CancellationToken ct = default)
    {
        _workflowId = workflowId;
        IsLoading = true;
        ClearError();
        try
        {
            var wf = await _workflowRepository.GetByIdAsync(workflowId, ct).ConfigureAwait(true);
            Workflow = wf;
            Steps.Clear();
            Logs.Clear();

            if (wf is null)
            {
                IsEmpty = true;
                EmptyMessage = "Workflow tidak ditemukan.";
                return;
            }

            IsEmpty = false;
            Title = wf.Name;
            StatusBadgeText = wf.LastStatus.ToString();
            foreach (var step in wf.Steps.OrderBy(s => s.Order))
            {
                Steps.Add(step);
            }
            foreach (var log in wf.RecentLogs.OrderByDescending(l => l.TimestampUtc))
            {
                Logs.Add(log);
            }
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

    private async Task ValidateTargetAsync(CancellationToken ct)
    {
        if (Workflow is null) return;
        ClearError();
        if (string.IsNullOrWhiteSpace(Workflow.TargetOwner) || string.IsNullOrWhiteSpace(Workflow.TargetRepository))
        {
            ValidationBanner = "Target owner/repository belum diatur pada workflow ini.";
            return;
        }

        IsBusy = true;
        try
        {
            var result = await _repoService.ValidateTargetAsync(
                Workflow.TargetOwner,
                Workflow.TargetRepository,
                Workflow.TargetBranch,
                ct).ConfigureAwait(true);

            ValidationBanner = result.BranchExists
                ? $"Terhubung: {result.Owner}/{result.Repository}@{result.Branch} (HEAD {result.HeadCommitSha?[..Math.Min(7, result.HeadCommitSha.Length)]})."
                : $"Repository siap: branch '{result.Branch}' akan dibuat saat commit pertama.";

            var newLog = new WorkflowExecutionLog(DateTimeOffset.UtcNow, "SUCCESS", "Validasi Target", ValidationBanner);
            var updated = Workflow with
            {
                RecentLogs = new[] { newLog }.Concat(Workflow.RecentLogs).Take(30).ToList()
            };
            await _workflowRepository.SaveAsync(updated, ct).ConfigureAwait(true);
            await LoadByIdAsync(_workflowId, ct).ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            SetError(ex);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task ToggleStepAsync(WorkflowStepDefinition? step, CancellationToken ct)
    {
        if (Workflow is null || step is null) return;
        var updatedSteps = Workflow.Steps
            .Select(s => s.Id == step.Id ? s with { IsEnabled = !s.IsEnabled } : s)
            .ToList();
        var updated = Workflow with { Steps = updatedSteps };
        await _workflowRepository.SaveAsync(updated, ct).ConfigureAwait(true);
        await LoadByIdAsync(Workflow.Id, ct).ConfigureAwait(true);
    }

    private async Task LaunchBatchUploadAsync(CancellationToken ct)
    {
        if (Workflow is null) return;
        await _dialogService.ShowAlertAsync(
            "Menjalankan Workflow",
            $"Anda akan diarahkan ke Batch Upload Manager dengan preset workflow '{Workflow.Name}'.").ConfigureAwait(true);
        await _navigation.GoToAsync(
            NavigationRoutes.BatchUpload,
            new Dictionary<string, object> { ["workflowId"] = Workflow.Id }).ConfigureAwait(true);
    }
}
