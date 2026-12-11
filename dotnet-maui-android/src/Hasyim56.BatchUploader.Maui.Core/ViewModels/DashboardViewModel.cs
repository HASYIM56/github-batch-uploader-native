using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Providers;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class DashboardViewModel : BaseViewModel
{
    private readonly IWorkflowRepository _workflowRepository;
    private readonly IUploadHistoryRepository _historyRepository;
    private readonly IBatchUploadOrchestrator _orchestrator;
    private readonly IGitHubRepositoryService _repoService;
    private readonly MauiOctokitProviderHost _providerHost;
    private readonly INavigationService _navigation;

    private string _tokenMaskedPreview = "Belum dikonfigurasi";
    private string _authenticatedUser = "Guest (Token belum disetel)";
    private string _rateLimitLabel = "Rate Limit: -";
    private int _workflowCount;
    private int _activeTaskCount;
    private int _completedUploadCount;
    private string _activeMethodLabel = UploadMethodResolver.OctokitNetDescriptor.DisplayName;

    public DashboardViewModel(
        IWorkflowRepository workflowRepository,
        IUploadHistoryRepository historyRepository,
        IBatchUploadOrchestrator orchestrator,
        IGitHubRepositoryService repoService,
        MauiOctokitProviderHost providerHost,
        INavigationService navigation)
    {
        _workflowRepository = workflowRepository;
        _historyRepository = historyRepository;
        _orchestrator = orchestrator;
        _repoService = repoService;
        _providerHost = providerHost;
        _navigation = navigation;

        Title = "Dashboard";
        EmptyMessage = "Belum ada riwayat upload. Mulai batch upload pertama Anda.";

        RefreshCommand = new AsyncRelayCommand(RefreshAsync, onError: SetError);
        OpenBatchUploadCommand = new AsyncRelayCommand(() => _navigation.GoToAsync(NavigationRoutes.BatchUpload));
        OpenWorkflowBuilderCommand = new AsyncRelayCommand(() => _navigation.GoToAsync(NavigationRoutes.WorkflowBuilder));
        OpenRepositoriesCommand = new AsyncRelayCommand(() => _navigation.GoToAsync(NavigationRoutes.Repositories));
        OpenTaskMonitoringCommand = new AsyncRelayCommand(() => _navigation.GoToAsync(NavigationRoutes.TaskMonitoring));
        OpenWorkflowDetailCommand = new AsyncRelayCommand<WorkflowDefinition>(OpenWorkflowDetailAsync);
    }

    public ObservableCollection<WorkflowDefinition> RecentWorkflows { get; } = new();
    public ObservableCollection<UploadHistoryRecord> RecentHistory { get; } = new();

    public string TokenMaskedPreview
    {
        get => _tokenMaskedPreview;
        private set => SetProperty(ref _tokenMaskedPreview, value);
    }

    public string AuthenticatedUser
    {
        get => _authenticatedUser;
        private set => SetProperty(ref _authenticatedUser, value);
    }

    public string RateLimitLabel
    {
        get => _rateLimitLabel;
        private set => SetProperty(ref _rateLimitLabel, value);
    }

    public int WorkflowCount
    {
        get => _workflowCount;
        private set => SetProperty(ref _workflowCount, value);
    }

    public int ActiveTaskCount
    {
        get => _activeTaskCount;
        private set => SetProperty(ref _activeTaskCount, value);
    }

    public int CompletedUploadCount
    {
        get => _completedUploadCount;
        private set => SetProperty(ref _completedUploadCount, value);
    }

    public string ActiveMethodLabel
    {
        get => _activeMethodLabel;
        private set => SetProperty(ref _activeMethodLabel, value);
    }

    public AsyncRelayCommand RefreshCommand { get; }
    public AsyncRelayCommand OpenBatchUploadCommand { get; }
    public AsyncRelayCommand OpenWorkflowBuilderCommand { get; }
    public AsyncRelayCommand OpenRepositoriesCommand { get; }
    public AsyncRelayCommand OpenTaskMonitoringCommand { get; }
    public AsyncRelayCommand<WorkflowDefinition> OpenWorkflowDetailCommand { get; }

    public async Task RefreshAsync(CancellationToken ct = default)
    {
        if (IsLoading) return;
        IsLoading = true;
        ClearError();

        try
        {
            var workflows = await _workflowRepository.GetAllAsync(ct).ConfigureAwait(true);
            var history = await _historyRepository.GetAllAsync(ct).ConfigureAwait(true);

            RecentWorkflows.Clear();
            foreach (var wf in workflows.Take(4))
            {
                RecentWorkflows.Add(wf);
            }

            RecentHistory.Clear();
            foreach (var item in history.Take(5))
            {
                RecentHistory.Add(item);
            }

            WorkflowCount = workflows.Count;
            CompletedUploadCount = history.Count(h => h.Status == "completed");
            ActiveTaskCount = _orchestrator.ActiveAndRecentTasks.Count(t => t.IsActive);
            IsEmpty = history.Count == 0 && workflows.Count == 0;

            var octokitDesc = _providerHost.ResolveProvider(UploadMethodId.GitHubBatchOctokitNet).Descriptor;
            ActiveMethodLabel = octokitDesc.DisplayName;

            try
            {
                var tokenStatus = await _repoService.ValidateTokenAndGetStatusAsync(ct).ConfigureAwait(true);
                TokenMaskedPreview = tokenStatus.MaskedPreview;
                AuthenticatedUser = tokenStatus.HasToken
                    ? $"@{tokenStatus.AuthenticatedLogin ?? "terautentikasi"}"
                    : "Token belum disetel (Buka Settings / Repositories)";
                RateLimitLabel = tokenStatus.RateLimitRemaining.HasValue && tokenStatus.RateLimitTotal.HasValue
                    ? $"Rate Limit: {tokenStatus.RateLimitRemaining}/{tokenStatus.RateLimitTotal}"
                    : "Rate Limit: Siap";
            }
            catch (Exception ex)
            {
                AuthenticatedUser = "Validasi token tertunda";
                RateLimitLabel = SecretRedactor.Redact(ex.Message);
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

    private Task OpenWorkflowDetailAsync(WorkflowDefinition? workflow, CancellationToken ct)
    {
        if (workflow is null) return Task.CompletedTask;
        return _navigation.GoToAsync(
            NavigationRoutes.WorkflowDetail,
            new Dictionary<string, object> { ["workflowId"] = workflow.Id });
    }
}

public sealed class AsyncRelayCommand<T> : System.Windows.Input.ICommand
{
    private readonly Func<T?, CancellationToken, Task> _execute;
    private readonly Func<T?, bool>? _canExecute;
    private readonly Action<Exception>? _onError;
    private bool _isRunning;

    public AsyncRelayCommand(
        Func<T?, Task> execute,
        Func<T?, bool>? canExecute = null,
        Action<Exception>? onError = null)
        : this((param, _) => execute(param), canExecute, onError)
    {
    }

    public AsyncRelayCommand(
        Func<T?, CancellationToken, Task> execute,
        Func<T?, bool>? canExecute = null,
        Action<Exception>? onError = null)
    {
        _execute = execute;
        _canExecute = canExecute;
        _onError = onError;
    }

    public event EventHandler? CanExecuteChanged;

    public bool CanExecute(object? parameter) =>
        !_isRunning && (_canExecute?.Invoke(parameter is T typed ? typed : default) ?? true);

    public void Execute(object? parameter) =>
        _ = ExecuteAsync(parameter is T value ? value : default);

    public async Task ExecuteAsync(T? parameter = default)
    {
        if (!CanExecute(parameter)) return;

        _isRunning = true;
        RaiseCanExecuteChanged();
        try
        {
            await _execute(parameter, CancellationToken.None).ConfigureAwait(true);
        }
        catch (OperationCanceledException)
        {
            // Ignored
        }
        catch (Exception ex)
        {
            _onError?.Invoke(ex);
        }
        finally
        {
            _isRunning = false;
            RaiseCanExecuteChanged();
        }
    }

    public void RaiseCanExecuteChanged() => CanExecuteChanged?.Invoke(this, EventArgs.Empty);
}
