using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class BatchUploadManagerViewModel : BaseViewModel
{
    private readonly IBatchUploadOrchestrator _orchestrator;
    private readonly IFileSelectionService _fileSelectionService;
    private readonly IWorkflowRepository _workflowRepository;
    private readonly IConfigurationService _configService;
    private readonly IDialogService _dialogService;
    private readonly INavigationService _navigation;
    private readonly IUiDispatcher _uiDispatcher;

    private string _workflowId = "manual-batch";
    private string _workflowName = "Manual Octokit.NET Batch";
    private string _owner = string.Empty;
    private string _repository = string.Empty;
    private string _branch = "main";
    private string _basePath = string.Empty;
    private string _commitMessage = "feat: atomic batch upload via Octokit.NET";
    private bool _keepRootFolder = true;
    private bool _ignoreHiddenFiles = true;
    private bool _dryRun;
    private bool _forcePush;
    private int _maxConcurrency = 3;
    private int _maxRetries = 4;
    private string _customIgnorePatterns = "*.log, *.tmp, .git/";
    private string _lfsReportSummary = "Belum ada file dipilih.";
    private bool _hasLfsBlockedFiles;
    private string _activeTaskId = string.Empty;
    private int _progressPercent;
    private string _progressPhase = "Menunggu file";

    public BatchUploadManagerViewModel(
        IBatchUploadOrchestrator orchestrator,
        IFileSelectionService fileSelectionService,
        IWorkflowRepository workflowRepository,
        IConfigurationService configService,
        IDialogService dialogService,
        INavigationService navigation,
        IUiDispatcher? uiDispatcher = null)
    {
        _orchestrator = orchestrator;
        _fileSelectionService = fileSelectionService;
        _workflowRepository = workflowRepository;
        _configService = configService;
        _dialogService = dialogService;
        _navigation = navigation;
        _uiDispatcher = uiDispatcher ?? InlineUiDispatcher.Instance;

        Title = "Batch Upload";
        EmptyMessage = "Pilih file atau folder lokal untuk mulai mengunggah dalam 1 atomic commit.";
        IsEmpty = true;

        _orchestrator.TelemetryUpdated += OnTelemetryUpdated;

        PickFilesCommand = new AsyncRelayCommand(PickFilesAsync, () => IsNotBusy, SetError);
        PickFolderCommand = new AsyncRelayCommand(PickFolderAsync, () => IsNotBusy, SetError);
        RemoveStagedFileCommand = new RelayCommand<StagedUploadItem>(RemoveStagedFile);
        ClearQueueCommand = new AsyncRelayCommand(ClearQueueAsync, () => StagedFiles.Count > 0 && IsNotBusy, SetError);
        StartUploadCommand = new AsyncRelayCommand(StartUploadAsync, () => StagedFiles.Count > 0 && IsNotBusy, SetError);
        CancelActiveUploadCommand = new RelayCommand(CancelActiveUpload, () => IsBusy && !string.IsNullOrEmpty(_activeTaskId));
    }

    public ObservableCollection<StagedUploadItem> StagedFiles { get; } = new();

    public string WorkflowName { get => _workflowName; set => SetProperty(ref _workflowName, value); }
    public string Owner { get => _owner; set => SetProperty(ref _owner, value); }
    public string Repository { get => _repository; set => SetProperty(ref _repository, value); }
    public string Branch { get => _branch; set => SetProperty(ref _branch, value); }
    public string BasePath { get => _basePath; set => SetProperty(ref _basePath, value); }
    public string CommitMessage { get => _commitMessage; set => SetProperty(ref _commitMessage, value); }
    public bool KeepRootFolder { get => _keepRootFolder; set => SetProperty(ref _keepRootFolder, value); }
    public bool IgnoreHiddenFiles { get => _ignoreHiddenFiles; set => SetProperty(ref _ignoreHiddenFiles, value); }
    public bool DryRun { get => _dryRun; set => SetProperty(ref _dryRun, value); }
    public bool ForcePush { get => _forcePush; set => SetProperty(ref _forcePush, value); }
    public int MaxConcurrency { get => _maxConcurrency; set => SetProperty(ref _maxConcurrency, Math.Clamp(value, 1, 4)); }
    public int MaxRetries { get => _maxRetries; set => SetProperty(ref _maxRetries, Math.Clamp(value, 0, 8)); }
    public string LfsReportSummary { get => _lfsReportSummary; private set => SetProperty(ref _lfsReportSummary, value); }
    public bool HasLfsBlockedFiles { get => _hasLfsBlockedFiles; private set => SetProperty(ref _hasLfsBlockedFiles, value); }
    public int ProgressPercent { get => _progressPercent; private set => SetProperty(ref _progressPercent, value); }
    public string ProgressPhase { get => _progressPhase; private set => SetProperty(ref _progressPhase, value); }
    public double NormalizedProgress => Math.Clamp(ProgressPercent / 100.0, 0.0, 1.0);

    public AsyncRelayCommand PickFilesCommand { get; }
    public AsyncRelayCommand PickFolderCommand { get; }
    public RelayCommand<StagedUploadItem> RemoveStagedFileCommand { get; }
    public AsyncRelayCommand ClearQueueCommand { get; }
    public AsyncRelayCommand StartUploadCommand { get; }
    public RelayCommand CancelActiveUploadCommand { get; }

    public async Task ApplyWorkflowPresetAsync(string? workflowId, CancellationToken ct = default)
    {
        var cfg = await _configService.LoadAsync(ct).ConfigureAwait(true);
        _customIgnorePatterns = cfg.CustomIgnorePatterns;
        MaxConcurrency = cfg.MaxConcurrency;
        MaxRetries = cfg.MaxRetries;
        KeepRootFolder = cfg.KeepRootFolder;
        IgnoreHiddenFiles = cfg.IgnoreHiddenFiles;

        if (string.IsNullOrWhiteSpace(workflowId)) return;

        var wf = await _workflowRepository.GetByIdAsync(workflowId, ct).ConfigureAwait(true);
        if (wf is null) return;

        _workflowId = wf.Id;
        WorkflowName = wf.Name;
        Owner = wf.TargetOwner;
        Repository = wf.TargetRepository;
        Branch = wf.TargetBranch;
        BasePath = wf.TargetBasePath;
        CommitMessage = wf.CommitMessageTemplate;
        DryRun = wf.DryRun;
        ForcePush = wf.ForcePush;
        KeepRootFolder = wf.KeepRootFolder;
        IgnoreHiddenFiles = wf.IgnoreHiddenFiles;
        MaxConcurrency = wf.MaxConcurrency;
        MaxRetries = wf.MaxRetries;
    }

    public void AddValidatedFiles(IEnumerable<StagedUploadItem> items)
    {
        var existingPaths = StagedFiles.Select(f => f.RepositoryPath).ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach (var item in items)
        {
            if (existingPaths.Add(item.RepositoryPath))
            {
                StagedFiles.Add(item);
            }
        }

        RefreshQueueSummary();
    }

    private async Task PickFilesAsync(CancellationToken ct)
    {
        ClearError();
        var picked = await _fileSelectionService
            .PickFilesAsync(BasePath, KeepRootFolder, IgnoreHiddenFiles, _customIgnorePatterns, ct)
            .ConfigureAwait(true);
        AddValidatedFiles(picked);
    }

    private async Task PickFolderAsync(CancellationToken ct)
    {
        ClearError();
        var picked = await _fileSelectionService
            .PickFolderAsync(BasePath, KeepRootFolder, IgnoreHiddenFiles, _customIgnorePatterns, ct)
            .ConfigureAwait(true);
        AddValidatedFiles(picked);
    }

    private void RemoveStagedFile(StagedUploadItem? item)
    {
        if (item is null) return;
        StagedFiles.Remove(item);
        RefreshQueueSummary();
    }

    private async Task ClearQueueAsync(CancellationToken ct)
    {
        var ok = await _dialogService.ShowConfirmationAsync(
            "Kosongkan Antrean",
            $"Hapus {StagedFiles.Count} file dari antrean upload?",
            "Kosongkan",
            "Batal").ConfigureAwait(true);
        if (!ok) return;

        StagedFiles.Clear();
        RefreshQueueSummary();
    }

    public async Task StartUploadAsync(CancellationToken ct = default)
    {
        ClearError();
        if (string.IsNullOrWhiteSpace(Owner) || string.IsNullOrWhiteSpace(Repository))
        {
            SetErrorMessage("Owner dan nama Repository target wajib diisi.");
            return;
        }
        if (StagedFiles.Count == 0)
        {
            SetErrorMessage("Antrean file kosong.");
            return;
        }

        if (ForcePush && !DryRun)
        {
            var confirmForce = await _dialogService.ShowConfirmationAsync(
                "Konfirmasi Force Push",
                $"Anda mengaktifkan Force Push pada {Owner}/{Repository}@{Branch}. Lanjutkan?",
                "Ya, Lanjutkan",
                "Batal").ConfigureAwait(true);
            if (!confirmForce) return;
        }

        IsBusy = true;
        ProgressPercent = 1;
        ProgressPhase = "Memulai Octokit.NET batch upload...";
        OnPropertyChanged(nameof(NormalizedProgress));
        RaiseCommandStates();

        try
        {
            var options = new BatchUploadOptions(
                Owner: Owner.Trim(),
                Repository: Repository.Trim(),
                Branch: string.IsNullOrWhiteSpace(Branch) ? "main" : Branch.Trim(),
                CommitMessage: string.IsNullOrWhiteSpace(CommitMessage)
                    ? "chore: batch upload via Octokit.NET"
                    : CommitMessage.Trim(),
                ForcePush: ForcePush,
                DryRun: DryRun,
                MaxConcurrency: MaxConcurrency,
                MaxRetries: MaxRetries);

            var record = await _orchestrator.StartBatchUploadAsync(
                options,
                StagedFiles.ToList(),
                _workflowId,
                WorkflowName,
                UploadMethodId.GitHubBatchOctokitNet,
                ct).ConfigureAwait(true);

            ProgressPercent = 100;
            ProgressPhase = record.DryRun
                ? $"Simulasi selesai ({record.FileCount} file)"
                : $"Commit {record.ShortSha} berhasil ({record.FileCount} file)";
            OnPropertyChanged(nameof(NormalizedProgress));

            await _dialogService.ShowAlertAsync(
                "Upload Berhasil",
                $"{record.FileCount} file diproses ke {record.RepositorySlug} ({record.ShortSha}).").ConfigureAwait(true);

            await _navigation.GoToAsync(NavigationRoutes.UploadHistory).ConfigureAwait(true);
        }
        catch (OperationCanceledException)
        {
            ProgressPhase = "Dibatalkan oleh pengguna.";
        }
        catch (Exception ex)
        {
            SetError(ex);
            ProgressPhase = "Gagal memproses batch upload.";
        }
        finally
        {
            IsBusy = false;
            _activeTaskId = string.Empty;
            RaiseCommandStates();
        }
    }

    private void CancelActiveUpload()
    {
        if (!string.IsNullOrEmpty(_activeTaskId))
        {
            _orchestrator.TryCancelTask(_activeTaskId);
        }
    }

    private void RefreshQueueSummary()
    {
        IsEmpty = StagedFiles.Count == 0;
        if (IsEmpty)
        {
            LfsReportSummary = "Belum ada file dipilih.";
            HasLfsBlockedFiles = false;
        }
        else
        {
            var report = _orchestrator.EvaluateStagedFiles(StagedFiles);
            HasLfsBlockedFiles = !report.WithinRegularGitBlobLimits;
            LfsReportSummary = HasLfsBlockedFiles
                ? $"{report.EligibleRegularGitFiles}/{report.TotalFiles} file siap • {report.RequiresLfsCount} file >= 100 MiB memerlukan Git LFS"
                : $"{report.EligibleRegularGitFiles} file siap • Total {FormatBytes(report.TotalBatchBytes)}";
        }
        RaiseCommandStates();
    }

    private void OnTelemetryUpdated(object? sender, TaskTelemetrySnapshot snapshot)
    {
        _uiDispatcher.Post(() =>
        {
            if (snapshot.IsActive)
            {
                _activeTaskId = snapshot.TaskId;
            }
            ProgressPercent = snapshot.ProgressPercent;
            ProgressPhase = snapshot.CurrentPhase;
            OnPropertyChanged(nameof(NormalizedProgress));
            CancelActiveUploadCommand.RaiseCanExecuteChanged();
        });
    }

    private void RaiseCommandStates()
    {
        PickFilesCommand.RaiseCanExecuteChanged();
        PickFolderCommand.RaiseCanExecuteChanged();
        ClearQueueCommand.RaiseCanExecuteChanged();
        StartUploadCommand.RaiseCanExecuteChanged();
        CancelActiveUploadCommand.RaiseCanExecuteChanged();
    }

    private static string FormatBytes(long bytes)
    {
        string[] units = { "B", "KB", "MB", "GB" };
        double val = bytes;
        var idx = 0;
        while (val >= 1024 && idx < units.Length - 1)
        {
            val /= 1024;
            idx++;
        }
        return $"{val:0.##} {units[idx]}";
    }
}

public sealed class RelayCommand<T> : System.Windows.Input.ICommand
{
    private readonly Action<T?> _execute;
    private readonly Func<T?, bool>? _canExecute;

    public RelayCommand(Action<T?> execute, Func<T?, bool>? canExecute = null)
    {
        _execute = execute;
        _canExecute = canExecute;
    }

    public event EventHandler? CanExecuteChanged;

    public bool CanExecute(object? parameter) => _canExecute?.Invoke(parameter is T value ? value : default) ?? true;

    public void Execute(object? parameter) => _execute(parameter is T value ? value : default);

    public void RaiseCanExecuteChanged() => CanExecuteChanged?.Invoke(this, EventArgs.Empty);
}
