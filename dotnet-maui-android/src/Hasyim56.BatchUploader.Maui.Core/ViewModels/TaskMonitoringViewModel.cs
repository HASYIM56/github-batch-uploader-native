using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class TaskMonitoringViewModel : BaseViewModel
{
    private readonly IBatchUploadOrchestrator _orchestrator;
    private readonly IDialogService _dialogService;
    private readonly IUiDispatcher _uiDispatcher;
    private int _activeCount;
    private int _totalTrackedCount;

    public TaskMonitoringViewModel(
        IBatchUploadOrchestrator orchestrator,
        IDialogService dialogService,
        IUiDispatcher? uiDispatcher = null)
    {
        _orchestrator = orchestrator;
        _dialogService = dialogService;
        _uiDispatcher = uiDispatcher ?? InlineUiDispatcher.Instance;

        Title = "Task Monitoring";
        EmptyMessage = "Tidak ada task upload yang sedang berjalan atau tercatat.";

        _orchestrator.TelemetryUpdated += OnTelemetryUpdated;

        RefreshCommand = new RelayCommand(Refresh);
        CancelTaskCommand = new AsyncRelayCommand<TaskTelemetrySnapshot>(CancelTaskAsync, onError: SetError);
        ClearFinishedCommand = new RelayCommand(ClearFinished, () => Tasks.Any(t => !t.IsActive));
    }

    public ObservableCollection<TaskTelemetrySnapshot> Tasks { get; } = new();

    public int ActiveCount
    {
        get => _activeCount;
        private set => SetProperty(ref _activeCount, value);
    }

    public int TotalTrackedCount
    {
        get => _totalTrackedCount;
        private set => SetProperty(ref _totalTrackedCount, value);
    }

    public RelayCommand RefreshCommand { get; }
    public AsyncRelayCommand<TaskTelemetrySnapshot> CancelTaskCommand { get; }
    public RelayCommand ClearFinishedCommand { get; }

    public void Refresh()
    {
        Tasks.Clear();
        foreach (var item in _orchestrator.ActiveAndRecentTasks)
        {
            Tasks.Add(item);
        }

        TotalTrackedCount = Tasks.Count;
        ActiveCount = Tasks.Count(t => t.IsActive);
        IsEmpty = Tasks.Count == 0;
        ClearFinishedCommand.RaiseCanExecuteChanged();
    }

    private void OnTelemetryUpdated(object? sender, TaskTelemetrySnapshot snapshot)
    {
        _uiDispatcher.Post(() =>
        {
            var existing = Tasks.FirstOrDefault(t => t.TaskId == snapshot.TaskId);
            if (existing is not null)
            {
                var idx = Tasks.IndexOf(existing);
                Tasks[idx] = snapshot;
            }
            else
            {
                Tasks.Insert(0, snapshot);
            }

            TotalTrackedCount = Tasks.Count;
            ActiveCount = Tasks.Count(t => t.IsActive);
            IsEmpty = Tasks.Count == 0;
            ClearFinishedCommand.RaiseCanExecuteChanged();
        });
    }

    private async Task CancelTaskAsync(TaskTelemetrySnapshot? task, CancellationToken ct)
    {
        if (task is null || !task.IsActive) return;

        var ok = await _dialogService.ShowConfirmationAsync(
            "Batalkan Task",
            $"Hentikan proses upload '{task.WorkflowName}' ke {task.RepositorySlug}?",
            "Batalkan Task",
            "Lanjut Upload").ConfigureAwait(true);
        if (!ok) return;

        _orchestrator.TryCancelTask(task.TaskId);
    }

    private void ClearFinished()
    {
        _orchestrator.ClearCompletedTasks();
        Refresh();
    }
}
