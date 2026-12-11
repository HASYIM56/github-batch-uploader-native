using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Providers;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class WorkspaceViewModel : BaseViewModel
{
    private readonly IGitHubRepositoryService _repoService;
    private readonly IGitHubExplorerService _explorerService;
    private readonly IBatchUploadOrchestrator _orchestrator;
    private readonly MauiOctokitProviderHost _providerHost;
    private readonly ISecureTokenStore _tokenStore;
    private readonly IFileSelectionService _filePicker;
    private readonly IConfigurationService _configService;
    private readonly IDialogService _dialogService;
    private readonly IPlatformUtilityService? _utilityService;
    private readonly ToastAndLogCoordinator _coordinator;
    private readonly IUiDispatcher _uiDispatcher;
    private CancellationTokenSource? _uploadCts;

    private string _patInput = string.Empty;
    private bool _hasSavedToken;
    private string _maskedTokenPreview = "Tidak tersimpan";
    private bool _isConnected;
    private string _authenticatedLogin = string.Empty;

    private bool _quickPickerManualMode;
    private string _repoSearchQuery = string.Empty;
    private string _repoVisibilityFilter = "all"; // all | public | private
    private string _owner = string.Empty;
    private string _repository = string.Empty;
    private string _branch = "main";
    private string _basePath = string.Empty;
    private RepoVisibility _targetVisibility = RepoVisibility.Public;
    private string _verifiedTargetSummary = string.Empty;

    private bool _isCreateRepoDialogOpen;
    private string _newRepoName = string.Empty;
    private string _newRepoDescription = string.Empty;
    private bool _newRepoPrivate = true;

    private string _commitMessage = "feat: batch upload via GitHub Batch Uploader";
    private bool _dryRun;
    private bool _appendTimestamp;
    private bool _ignoreHiddenFiles = true;
    private bool _keepRootFolder = true;
    private bool _forcePush;
    private bool _enableCustomIgnore = true;
    private string _customIgnorePatterns = "node_modules, .env, *.log";
    private int _maxConcurrency = 4;
    private int _maxRetries = 3;
    private UploadMethodId _selectedUploadMethod = UploadMethodId.GitHubBatchOctokitNet;

    private bool _isTreeMode;
    private string _queueSearchQuery = string.Empty;
    private QueueFilterStatus _queueFilter = QueueFilterStatus.All;

    private bool _isUploading;
    private string _activeTaskId = string.Empty;
    private int _uploadProgressPercent;
    private string _uploadPhase = "Siap mengunggah";
    private string _uploadSpeedText = string.Empty;
    private string _uploadEtaText = string.Empty;
    private string _lastCommitSha = string.Empty;
    private string _lastCommitUrl = string.Empty;

    private readonly List<QueuedFileItem> _allFiles = [];
    private readonly List<RepoOption> _allRepos = [];

    public WorkspaceViewModel(
        IGitHubRepositoryService repoService,
        IGitHubExplorerService explorerService,
        IBatchUploadOrchestrator orchestrator,
        MauiOctokitProviderHost providerHost,
        ISecureTokenStore tokenStore,
        IFileSelectionService filePicker,
        IConfigurationService configService,
        IDialogService dialogService,
        ToastAndLogCoordinator coordinator,
        IPlatformUtilityService? utilityService = null,
        IUiDispatcher? uiDispatcher = null)
    {
        _repoService = repoService ?? throw new ArgumentNullException(nameof(repoService));
        _explorerService = explorerService ?? throw new ArgumentNullException(nameof(explorerService));
        _orchestrator = orchestrator ?? throw new ArgumentNullException(nameof(orchestrator));
        _providerHost = providerHost ?? throw new ArgumentNullException(nameof(providerHost));
        _tokenStore = tokenStore ?? throw new ArgumentNullException(nameof(tokenStore));
        _filePicker = filePicker ?? throw new ArgumentNullException(nameof(filePicker));
        _configService = configService ?? throw new ArgumentNullException(nameof(configService));
        _dialogService = dialogService ?? throw new ArgumentNullException(nameof(dialogService));
        _coordinator = coordinator ?? throw new ArgumentNullException(nameof(coordinator));
        _utilityService = utilityService;
        _uiDispatcher = uiDispatcher ?? InlineUiDispatcher.Instance;

        Title = "Workspace";

        _orchestrator.TelemetryUpdated += OnOrchestratorTelemetryUpdated;
        _explorerService.RateLimitUpdated += (_, rl) => _uiDispatcher.Post(() => RateLimitUpdated?.Invoke(this, rl));

        SaveAndValidatePatCommand = new AsyncRelayCommand(SaveAndValidatePatAsync, onError: HandleError);
        ClearPatCommand = new AsyncRelayCommand(ClearPatAsync, onError: HandleError);
        VerifyTargetCommand = new AsyncRelayCommand(VerifyTargetAsync, onError: HandleError);
        RefreshReposCommand = new AsyncRelayCommand(RefreshReposAsync, onError: HandleError);
        ToggleQuickPickerModeCommand = new RelayCommand(() => QuickPickerManualMode = !QuickPickerManualMode);
        SetRepoVisibilityFilterCommand = new RelayCommand<string>(f => { RepoVisibilityFilter = f ?? "all"; ApplyRepoFilters(); });
        SelectRepoOptionCommand = new AsyncRelayCommand<RepoOption>(SelectRepoOptionAsync, onError: HandleError);
        SetVisibilityCommand = new RelayCommand<string>(SetVisibility);
        OpenCreateRepoDialogCommand = new RelayCommand(() => IsCreateRepoDialogOpen = true);
        CloseCreateRepoDialogCommand = new RelayCommand(() => IsCreateRepoDialogOpen = false);
        CreateQuickRepoCommand = new AsyncRelayCommand(CreateQuickRepoAsync, onError: HandleError);
        SelectUploadMethodCommand = new RelayCommand<UploadMethodDescriptor>(SelectUploadMethod);
        ApplyCommitPresetCommand = new RelayCommand<string>(ApplyCommitPreset);

        PickFilesCommand = new AsyncRelayCommand(PickFilesAsync, () => !IsUploading, HandleError);
        PickFolderCommand = new AsyncRelayCommand(PickFolderAsync, () => !IsUploading, HandleError);
        ResetQueueCommand = new AsyncRelayCommand(ResetQueueAsync, () => _allFiles.Count > 0 && !IsUploading, HandleError);
        RemoveQueueItemCommand = new RelayCommand<string>(RemoveQueueItem);
        SetQueueFilterCommand = new RelayCommand<string>(SetQueueFilter);
        ToggleTreeModeCommand = new RelayCommand<string>(m => IsTreeMode = string.Equals(m, "tree", StringComparison.OrdinalIgnoreCase));

        StartUploadCommand = new AsyncRelayCommand(StartUploadAsync, CanStartUpload, HandleError);
        CancelUploadCommand = new RelayCommand(CancelUpload, () => IsUploading);
        OpenLastCommitCommand = new AsyncRelayCommand(OpenLastCommitAsync);
        OpenTargetInExplorerCommand = new RelayCommand(RequestOpenInExplorer);

        PauseTaskCommand = new RelayCommand<string>(PauseBackgroundTask);
        ResumeTaskCommand = new RelayCommand<string>(ResumeBackgroundTask);
        CancelTaskCommand = new RelayCommand<string>(CancelBackgroundTask);
        RetryTaskCommand = new AsyncRelayCommand<string>(RetryBackgroundTaskAsync, onError: HandleError);
        ClearCompletedTasksCommand = new RelayCommand(ClearCompletedTasks);
        PreviewQueueItemCommand = new RelayCommand<QueuedFileItem>(item => { if (item is not null) FilePreviewRequested?.Invoke(this, item); });
        ClearLogsCommand = _coordinator.ClearLogsCommand;
        CopyLogsCommand = _coordinator.CopyLogsCommand;
        ExportLogsCommand = _coordinator.ExportLogsCommand;
    }

    public event EventHandler<(bool Connected, string Login)>? ConnectionStateChanged;
    public event EventHandler<RateLimitInfo>? RateLimitUpdated;
    public event EventHandler<RepoVisibility>? VisibilityChanged;
    public event EventHandler? UploadCompleted;
    public event EventHandler<(string Owner, string Repo, string Branch)>? OpenInExplorerRequested;
    public event EventHandler<QueuedFileItem>? FilePreviewRequested;

    public ObservableCollection<RepoOption> FilteredRepos { get; } = [];
    public ObservableCollection<BranchSummary> Branches { get; } = [];
    public ObservableCollection<UploadMethodDescriptor> UploadMethods { get; } = [];
    public ObservableCollection<QueuedFileItem> FilteredFiles { get; } = [];
    public ObservableCollection<DirectoryTreeRow> DirectoryTreeRows { get; } = [];
    public ObservableCollection<ExtensionCountTag> TopExtensions { get; } = [];
    public ObservableCollection<TrackedBackgroundTask> BackgroundTasks { get; } = [];
    public ObservableCollection<TaskTelemetrySnapshot> OctokitTasks { get; } = [];
    public ObservableCollection<ActivityLogEntry> Logs => _coordinator.Logs;

    public IReadOnlyList<string> CommitPresets { get; } =
    [
        "feat: batch upload via GitHub Batch Uploader",
        "chore: sync project assets & docs",
        "fix: update configuration & source resources",
        "build: release bundle & manifest update",
        "docs: update README and architecture notes"
    ];

    public string PatInput { get => _patInput; set => SetProperty(ref _patInput, value); }
    public bool HasSavedToken { get => _hasSavedToken; private set => SetProperty(ref _hasSavedToken, value); }
    public string MaskedTokenPreview { get => _maskedTokenPreview; private set => SetProperty(ref _maskedTokenPreview, value); }
    public bool IsConnected { get => _isConnected; private set => SetProperty(ref _isConnected, value); }
    public string AuthenticatedLogin { get => _authenticatedLogin; private set => SetProperty(ref _authenticatedLogin, value); }

    public bool QuickPickerManualMode { get => _quickPickerManualMode; set => SetProperty(ref _quickPickerManualMode, value); }
    public string RepoSearchQuery
    {
        get => _repoSearchQuery;
        set { if (SetProperty(ref _repoSearchQuery, value)) ApplyRepoFilters(); }
    }
    public string RepoVisibilityFilter { get => _repoVisibilityFilter; private set => SetProperty(ref _repoVisibilityFilter, value); }
    public int AllReposCount => _allRepos.Count;

    public string Owner
    {
        get => _owner;
        set { if (SetProperty(ref _owner, value)) { StartUploadCommand.RaiseCanExecuteChanged(); OnPropertyChanged(nameof(TargetSlug)); } }
    }

    public string Repository
    {
        get => _repository;
        set { if (SetProperty(ref _repository, value)) { StartUploadCommand.RaiseCanExecuteChanged(); OnPropertyChanged(nameof(TargetSlug)); } }
    }

    public string Branch { get => _branch; set => SetProperty(ref _branch, value); }
    public string BasePath
    {
        get => _basePath;
        set { if (SetProperty(ref _basePath, value)) RecalculatePaths(); }
    }

    public RepoVisibility TargetVisibility
    {
        get => _targetVisibility;
        set
        {
            if (SetProperty(ref _targetVisibility, value))
            {
                OnPropertyChanged(nameof(IsPublicTarget));
                OnPropertyChanged(nameof(IsPrivateTarget));
                VisibilityChanged?.Invoke(this, value);
            }
        }
    }

    public bool IsPublicTarget => TargetVisibility == RepoVisibility.Public;
    public bool IsPrivateTarget => TargetVisibility == RepoVisibility.Private;
    public string TargetSlug => !string.IsNullOrWhiteSpace(Owner) && !string.IsNullOrWhiteSpace(Repository) ? $"{Owner.Trim()}/{Repository.Trim()}" : "Belum dipilih";
    public string VerifiedTargetSummary { get => _verifiedTargetSummary; private set => SetProperty(ref _verifiedTargetSummary, value); }

    public bool IsCreateRepoDialogOpen { get => _isCreateRepoDialogOpen; set => SetProperty(ref _isCreateRepoDialogOpen, value); }
    public string NewRepoName { get => _newRepoName; set => SetProperty(ref _newRepoName, value); }
    public string NewRepoDescription { get => _newRepoDescription; set => SetProperty(ref _newRepoDescription, value); }
    public bool NewRepoPrivate { get => _newRepoPrivate; set => SetProperty(ref _newRepoPrivate, value); }

    public string CommitMessage { get => _commitMessage; set => SetProperty(ref _commitMessage, value); }
    public bool DryRun { get => _dryRun; set => SetProperty(ref _dryRun, value); }
    public bool AppendTimestamp { get => _appendTimestamp; set => SetProperty(ref _appendTimestamp, value); }
    public bool IgnoreHiddenFiles { get => _ignoreHiddenFiles; set => SetProperty(ref _ignoreHiddenFiles, value); }
    public bool KeepRootFolder
    {
        get => _keepRootFolder;
        set { if (SetProperty(ref _keepRootFolder, value)) RecalculatePaths(); }
    }
    public bool ForcePush { get => _forcePush; set => SetProperty(ref _forcePush, value); }

    public UploadMethodId SelectedUploadMethod
    {
        get => _selectedUploadMethod;
        set
        {
            if (SetProperty(ref _selectedUploadMethod, value))
            {
                OnPropertyChanged(nameof(SelectedMethodLabel));
                OnPropertyChanged(nameof(IsOctokitMethodSelected));
            }
        }
    }

    public string SelectedMethodLabel =>
        UploadMethods.FirstOrDefault(m => m.Id == SelectedUploadMethod)?.DisplayName ?? "Octokit.NET Git Trees";
    public bool IsOctokitMethodSelected => SelectedUploadMethod == UploadMethodId.GitHubBatchOctokitNet;

    public bool IsTreeMode
    {
        get => _isTreeMode;
        set { if (SetProperty(ref _isTreeMode, value)) OnPropertyChanged(nameof(IsListMode)); }
    }
    public bool IsListMode => !IsTreeMode;

    public string QueueSearchQuery
    {
        get => _queueSearchQuery;
        set { if (SetProperty(ref _queueSearchQuery, value)) RefreshFilteredQueue(); }
    }

    public QueueFilterStatus QueueFilter { get => _queueFilter; private set => SetProperty(ref _queueFilter, value); }
    public bool HasFiles => _allFiles.Count > 0;
    public int TotalFilesCount { get; private set; }
    public int TotalFoldersCount { get; private set; }
    public string TotalSizeFormatted { get; private set; } = "0 B";
    public int SuccessCount { get; private set; }
    public int FailedCount { get; private set; }
    public int OverLimitCount { get; private set; }
    public int AdvisoryLargeCount { get; private set; }
    public bool ShowLargeUploadWarning => OverLimitCount > 0 || AdvisoryLargeCount > 0;

    public bool IsUploading
    {
        get => _isUploading;
        private set
        {
            if (SetProperty(ref _isUploading, value))
            {
                StartUploadCommand.RaiseCanExecuteChanged();
                CancelUploadCommand.RaiseCanExecuteChanged();
                PickFilesCommand.RaiseCanExecuteChanged();
                PickFolderCommand.RaiseCanExecuteChanged();
                ResetQueueCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public int UploadProgressPercent { get => _uploadProgressPercent; private set => SetProperty(ref _uploadProgressPercent, value); }
    public string UploadPhase { get => _uploadPhase; private set => SetProperty(ref _uploadPhase, value); }
    public string UploadSpeedText { get => _uploadSpeedText; private set => SetProperty(ref _uploadSpeedText, value); }
    public string UploadEtaText { get => _uploadEtaText; private set => SetProperty(ref _uploadEtaText, value); }
    public string LastCommitSha { get => _lastCommitSha; private set { if (SetProperty(ref _lastCommitSha, value)) OnPropertyChanged(nameof(HasLastCommit)); } }
    public string LastCommitUrl { get => _lastCommitUrl; private set => SetProperty(ref _lastCommitUrl, value); }
    public bool HasLastCommit => !string.IsNullOrWhiteSpace(LastCommitSha);

    public AsyncRelayCommand SaveAndValidatePatCommand { get; }
    public AsyncRelayCommand ClearPatCommand { get; }
    public AsyncRelayCommand VerifyTargetCommand { get; }
    public AsyncRelayCommand RefreshReposCommand { get; }
    public RelayCommand ToggleQuickPickerModeCommand { get; }
    public RelayCommand<string> SetRepoVisibilityFilterCommand { get; }
    public AsyncRelayCommand<RepoOption> SelectRepoOptionCommand { get; }
    public RelayCommand<string> SetVisibilityCommand { get; }
    public RelayCommand OpenCreateRepoDialogCommand { get; }
    public RelayCommand CloseCreateRepoDialogCommand { get; }
    public AsyncRelayCommand CreateQuickRepoCommand { get; }
    public RelayCommand<UploadMethodDescriptor> SelectUploadMethodCommand { get; }
    public RelayCommand<string> ApplyCommitPresetCommand { get; }
    public AsyncRelayCommand PickFilesCommand { get; }
    public AsyncRelayCommand PickFolderCommand { get; }
    public AsyncRelayCommand ResetQueueCommand { get; }
    public RelayCommand<string> RemoveQueueItemCommand { get; }
    public RelayCommand<string> SetQueueFilterCommand { get; }
    public RelayCommand<string> ToggleTreeModeCommand { get; }
    public AsyncRelayCommand StartUploadCommand { get; }
    public RelayCommand CancelUploadCommand { get; }
    public AsyncRelayCommand OpenLastCommitCommand { get; }
    public RelayCommand OpenTargetInExplorerCommand { get; }
    public RelayCommand<string> PauseTaskCommand { get; }
    public RelayCommand<string> ResumeTaskCommand { get; }
    public RelayCommand<string> CancelTaskCommand { get; }
    public AsyncRelayCommand<string> RetryTaskCommand { get; }
    public RelayCommand ClearCompletedTasksCommand { get; }
    public RelayCommand<QueuedFileItem> PreviewQueueItemCommand { get; }
    public RelayCommand ClearLogsCommand { get; }
    public AsyncRelayCommand CopyLogsCommand { get; }
    public AsyncRelayCommand ExportLogsCommand { get; }

    public async Task InitializeAsync(CancellationToken ct = default)
    {
        UploadMethods.Clear();
        foreach (var desc in _providerHost.GetAvailableMethods())
        {
            UploadMethods.Add(desc);
        }

        var cfg = await _configService.LoadAsync(ct).ConfigureAwait(true);
        _maxConcurrency = cfg.MaxConcurrency;
        _maxRetries = cfg.MaxRetries;
        _ignoreHiddenFiles = cfg.IgnoreHiddenFiles;
        _keepRootFolder = cfg.KeepRootFolder;
        _forcePush = cfg.ForcePush;
        _appendTimestamp = cfg.AppendTimestamp;
        _enableCustomIgnore = cfg.EnableCustomIgnore;
        _customIgnorePatterns = cfg.CustomIgnorePatterns;
        if (!string.IsNullOrWhiteSpace(cfg.DefaultBranch)) Branch = cfg.DefaultBranch;
        if (!string.IsNullOrWhiteSpace(cfg.DefaultCommitMessage)) CommitMessage = cfg.DefaultCommitMessage;

        OnPropertyChanged(nameof(IgnoreHiddenFiles));
        OnPropertyChanged(nameof(KeepRootFolder));
        OnPropertyChanged(nameof(ForcePush));
        OnPropertyChanged(nameof(AppendTimestamp));

        var existingToken = GitHubCommitService.SanitizeToken(await _tokenStore.GetTokenAsync(ct).ConfigureAwait(true));
        if (!string.IsNullOrWhiteSpace(existingToken))
        {
            HasSavedToken = true;
            MaskedTokenPreview = SecretRedactor.MaskTokenPreview(existingToken);
            await ValidateSavedTokenSilentlyAsync(ct).ConfigureAwait(true);
        }
    }

    public async Task SyncFromExternalTokenAsync(CancellationToken ct = default)
    {
        var token = GitHubCommitService.SanitizeToken(await _tokenStore.GetTokenAsync(ct).ConfigureAwait(true));
        if (string.IsNullOrWhiteSpace(token))
        {
            return;
        }

        HasSavedToken = true;
        MaskedTokenPreview = SecretRedactor.MaskTokenPreview(token);
        if (!IsConnected || _allRepos.Count == 0)
        {
            await ValidateSavedTokenSilentlyAsync(ct).ConfigureAwait(true);
        }
    }

    public void ApplyTargetFromExplorer(string owner, string repo, string branch, bool isPrivate)
    {
        Owner = owner;
        Repository = repo;
        Branch = string.IsNullOrWhiteSpace(branch) ? "main" : branch;
        TargetVisibility = isPrivate ? RepoVisibility.Private : RepoVisibility.Public;
        VerifiedTargetSummary = $"{owner}/{repo}@{Branch} (dari GitHub Explorer)";
    }

    private async Task ValidateSavedTokenSilentlyAsync(CancellationToken ct)
    {
        ClearError();
        try
        {
            var status = await _repoService.ValidateTokenAndGetStatusAsync(ct).ConfigureAwait(true);
            IsConnected = status.HasToken && !string.IsNullOrEmpty(status.AuthenticatedLogin);
            HasSavedToken = status.HasToken;
            AuthenticatedLogin = status.AuthenticatedLogin ?? string.Empty;
            if (string.IsNullOrWhiteSpace(Owner) && !string.IsNullOrWhiteSpace(AuthenticatedLogin))
            {
                Owner = AuthenticatedLogin;
            }
            if (status.RateLimitRemaining.HasValue)
            {
                RateLimitUpdated?.Invoke(this, new RateLimitInfo(status.RateLimitRemaining, status.RateLimitTotal, status.RateLimitResetUtc?.ToUnixTimeSeconds()));
            }
            ConnectionStateChanged?.Invoke(this, (IsConnected, AuthenticatedLogin));
            if (IsConnected)
            {
                await RefreshReposAsync(ct).ConfigureAwait(true);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Expected during shutdown/cancellation
        }
        catch (Exception ex)
        {
            SetError(ex);
            _coordinator.AddLog($"Token tersimpan gagal divalidasi: {ErrorMessage}", ActivityLogLevel.Warn);
        }
    }

    private async Task SaveAndValidatePatAsync(CancellationToken ct)
    {
        ClearError();
        var raw = GitHubCommitService.SanitizeToken(PatInput);
        if (string.IsNullOrWhiteSpace(raw) && !HasSavedToken)
        {
            _coordinator.ShowToast("Masukkan Personal Access Token GitHub terlebih dahulu.", ActivityLogLevel.Warn);
            return;
        }

        IsBusy = true;
        try
        {
            if (!string.IsNullOrWhiteSpace(raw))
            {
                await _tokenStore.SaveTokenAsync(raw, ct).ConfigureAwait(true);
                PatInput = string.Empty;
                HasSavedToken = true;
                MaskedTokenPreview = SecretRedactor.MaskTokenPreview(raw);
            }

            var status = await _repoService.ValidateTokenAndGetStatusAsync(ct).ConfigureAwait(true);
            IsConnected = status.HasToken && !string.IsNullOrEmpty(status.AuthenticatedLogin);
            AuthenticatedLogin = status.AuthenticatedLogin ?? string.Empty;
            if (string.IsNullOrWhiteSpace(Owner)) Owner = AuthenticatedLogin;
            ConnectionStateChanged?.Invoke(this, (IsConnected, AuthenticatedLogin));
            if (status.RateLimitRemaining.HasValue)
            {
                RateLimitUpdated?.Invoke(this, new RateLimitInfo(status.RateLimitRemaining, status.RateLimitTotal, status.RateLimitResetUtc?.ToUnixTimeSeconds()));
            }

            _coordinator.AddLog($"Terhubung ke GitHub sebagai @{AuthenticatedLogin}.", ActivityLogLevel.Success);
            await RefreshReposAsync(ct).ConfigureAwait(true);
            if (!HasError)
            {
                _coordinator.ShowToast($"Terhubung sebagai @{AuthenticatedLogin} ({_allRepos.Count} repo)", ActivityLogLevel.Success);
            }
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task ClearPatAsync(CancellationToken ct)
    {
        ClearError();
        await _tokenStore.ClearTokenAsync(ct).ConfigureAwait(true);
        PatInput = string.Empty;
        HasSavedToken = false;
        MaskedTokenPreview = "Tidak tersimpan";
        IsConnected = false;
        AuthenticatedLogin = string.Empty;
        _allRepos.Clear();
        FilteredRepos.Clear();
        OnPropertyChanged(nameof(AllReposCount));
        ConnectionStateChanged?.Invoke(this, (false, string.Empty));
        _coordinator.ShowToast("Token GitHub dihapus dari Android Keystore.", ActivityLogLevel.Info);
    }

    private async Task RefreshReposAsync(CancellationToken ct)
    {
        ClearError();
        var storedToken = GitHubCommitService.SanitizeToken(await _tokenStore.GetTokenAsync(ct).ConfigureAwait(true));
        if (string.IsNullOrWhiteSpace(storedToken))
        {
            HasSavedToken = false;
            IsConnected = false;
            SetErrorMessage("PAT GitHub belum tersimpan. Masukkan PAT lalu tekan Verifikasi.");
            _coordinator.ShowToast(ErrorMessage, ActivityLogLevel.Warn);
            return;
        }

        HasSavedToken = true;
        MaskedTokenPreview = SecretRedactor.MaskTokenPreview(storedToken);
        IsLoading = true;
        try
        {
            if (!IsConnected)
            {
                var status = await _repoService.ValidateTokenAndGetStatusAsync(ct).ConfigureAwait(true);
                IsConnected = status.HasToken && !string.IsNullOrEmpty(status.AuthenticatedLogin);
                AuthenticatedLogin = status.AuthenticatedLogin ?? string.Empty;
                if (string.IsNullOrWhiteSpace(Owner) && !string.IsNullOrWhiteSpace(AuthenticatedLogin))
                {
                    Owner = AuthenticatedLogin;
                }
                ConnectionStateChanged?.Invoke(this, (IsConnected, AuthenticatedLogin));
            }

            var repos = await _repoService.GetUserRepositoriesAsync(ct).ConfigureAwait(true);
            _allRepos.Clear();
            foreach (var r in repos)
            {
                _allRepos.Add(new RepoOption(r.FullName, r.DefaultBranch, r.IsPrivate));
            }
            OnPropertyChanged(nameof(AllReposCount));
            IsEmpty = _allRepos.Count == 0;
            ApplyRepoFilters();
            _coordinator.AddLog($"Memuat {_allRepos.Count} repository dari akun GitHub.", ActivityLogLevel.Info);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Expected on cancel
        }
        catch (Exception ex)
        {
            SetError(ex);
            _coordinator.AddLog($"Gagal memuat daftar repository: {ErrorMessage}", ActivityLogLevel.Error);
            _coordinator.ShowToast($"Gagal memuat repo: {ErrorMessage}", ActivityLogLevel.Error);
        }
        finally
        {
            IsLoading = false;
        }
    }

    private void ApplyRepoFilters()
    {
        var q = RepoSearchQuery.Trim();
        var filtered = _allRepos.Where(r =>
        {
            if (RepoVisibilityFilter == "public" && r.IsPrivate) return false;
            if (RepoVisibilityFilter == "private" && !r.IsPrivate) return false;
            if (!string.IsNullOrEmpty(q) && !r.FullName.Contains(q, StringComparison.OrdinalIgnoreCase)) return false;
            return true;
        });

        FilteredRepos.Clear();
        foreach (var item in filtered)
        {
            FilteredRepos.Add(item);
        }
    }

    private async Task SelectRepoOptionAsync(RepoOption? option, CancellationToken ct)
    {
        if (option is null) return;
        Owner = option.Owner;
        Repository = option.Name;
        Branch = string.IsNullOrWhiteSpace(option.DefaultBranch) ? "main" : option.DefaultBranch;
        TargetVisibility = option.IsPrivate ? RepoVisibility.Private : RepoVisibility.Public;
        VerifiedTargetSummary = $"{option.FullName}@{Branch}";

        try
        {
            var branches = await _repoService.GetBranchesAsync(Owner, Repository, ct).ConfigureAwait(true);
            Branches.Clear();
            foreach (var b in branches) Branches.Add(b);
        }
        catch
        {
            // Empty repos may have 0 branches initially
        }
        _coordinator.ShowToast($"Target dipilih: {option.FullName}", ActivityLogLevel.Info);
    }

    private async Task VerifyTargetAsync(CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(Owner) || string.IsNullOrWhiteSpace(Repository))
        {
            _coordinator.ShowToast("Isi Owner dan Repository terlebih dahulu.", ActivityLogLevel.Warn);
            return;
        }

        IsBusy = true;
        try
        {
            var res = await _repoService.ValidateTargetAsync(Owner, Repository, string.IsNullOrWhiteSpace(Branch) ? "main" : Branch, ct).ConfigureAwait(true);
            VerifiedTargetSummary = res.CanPush
                ? $"Siap push ke {res.Owner}/{res.Repository}@{res.Branch} (HEAD {res.HeadCommitSha?[..Math.Min(7, res.HeadCommitSha?.Length ?? 0)] ?? "init"})"
                : "Token tidak memiliki izin push pada repository ini.";
            _coordinator.ShowToast(VerifiedTargetSummary, res.CanPush ? ActivityLogLevel.Success : ActivityLogLevel.Error);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task CreateQuickRepoAsync(CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(NewRepoName))
        {
            _coordinator.ShowToast("Nama repository baru wajib diisi.", ActivityLogLevel.Warn);
            return;
        }

        IsBusy = true;
        try
        {
            var created = await _repoService.CreateRepositoryAsync(
                new CreateRepositoryRequest(NewRepoName.Trim(), NewRepoDescription.Trim(), NewRepoPrivate, AutoInit: true),
                ct).ConfigureAwait(true);
            Owner = created.Owner;
            Repository = created.Name;
            Branch = created.DefaultBranch;
            TargetVisibility = created.IsPrivate ? RepoVisibility.Private : RepoVisibility.Public;
            IsCreateRepoDialogOpen = false;
            NewRepoName = string.Empty;
            NewRepoDescription = string.Empty;
            await RefreshReposAsync(ct).ConfigureAwait(true);
            _coordinator.ShowToast($"Repository {created.FullName} berhasil dibuat.", ActivityLogLevel.Success);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private void SetVisibility(string? mode) =>
        TargetVisibility = string.Equals(mode, "private", StringComparison.OrdinalIgnoreCase)
            ? RepoVisibility.Private
            : RepoVisibility.Public;

    private void SelectUploadMethod(UploadMethodDescriptor? desc)
    {
        if (desc is not null) SelectedUploadMethod = desc.Id;
    }

    private void ApplyCommitPreset(string? preset)
    {
        if (!string.IsNullOrWhiteSpace(preset)) CommitMessage = preset;
    }

    private async Task PickFilesAsync(CancellationToken ct)
    {
        var picked = await _filePicker.PickFilesAsync(BasePath, KeepRootFolder, IgnoreHiddenFiles, _enableCustomIgnore ? _customIgnorePatterns : string.Empty, ct).ConfigureAwait(true);
        StagePickedItems(picked);
    }

    private async Task PickFolderAsync(CancellationToken ct)
    {
        var picked = await _filePicker.PickFolderAsync(BasePath, KeepRootFolder, IgnoreHiddenFiles, _enableCustomIgnore ? _customIgnorePatterns : string.Empty, ct).ConfigureAwait(true);
        StagePickedItems(picked);
    }

    private void StagePickedItems(IReadOnlyList<StagedUploadItem> picked)
    {
        if (picked.Count == 0) return;

        foreach (var item in picked)
        {
            var rawRel = GitPathUtility.SanitizeGitPath(item.RepositoryPath);
            var q = new QueuedFileItem(
                Id: item.Id,
                LocalFilePath: item.LocalFilePath,
                Name: Path.GetFileName(rawRel),
                RawPath: rawRel,
                HasRootFolder: rawRel.Contains('/'),
                FinalPath: rawRel,
                Size: item.SizeBytes,
                MimeType: item.MimeType,
                Status: item.IsEligibleForRegularGit ? QueueFileStatus.Ready : QueueFileStatus.Error,
                Message: item.ValidationNote);
            _allFiles.Add(q);
        }

        RecalculatePaths();
        _coordinator.AddLog($"{picked.Count} file ditambahkan ke antrean upload.", ActivityLogLevel.Info);
        _coordinator.ShowToast($"{picked.Count} file siap diunggah.", ActivityLogLevel.Success);
    }

    private void RecalculatePaths()
    {
        var recalc = GitPathUtility.RecalculateFinalPaths(_allFiles, BasePath, KeepRootFolder);
        _allFiles.Clear();
        _allFiles.AddRange(recalc);
        RefreshQueueMetricsAndLists();
    }

    private void RemoveQueueItem(string? id)
    {
        if (string.IsNullOrEmpty(id)) return;
        _allFiles.RemoveAll(f => f.Id == id);
        RefreshQueueMetricsAndLists();
    }

    private async Task ResetQueueAsync()
    {
        var ok = await _dialogService.ShowConfirmationAsync("Reset Antrean", "Hapus semua file dari antrean saat ini?", "Reset", "Batal").ConfigureAwait(true);
        if (!ok) return;
        _allFiles.Clear();
        RefreshQueueMetricsAndLists();
        _coordinator.ShowToast("Antrean file dikosongkan.", ActivityLogLevel.Info);
    }

    private void SetQueueFilter(string? filterName)
    {
        QueueFilter = filterName?.ToLowerInvariant() switch
        {
            "ready" => QueueFilterStatus.Ready,
            "success" => QueueFilterStatus.Success,
            "error" => QueueFilterStatus.Error,
            _ => QueueFilterStatus.All
        };
        RefreshFilteredQueue();
    }

    private void RefreshQueueMetricsAndLists()
    {
        var stats = GitPathUtility.ComputeQueueStats(_allFiles);
        TotalFilesCount = stats.TotalFiles;
        TotalFoldersCount = stats.TotalFolders;
        TotalSizeFormatted = GitPathUtility.FormatBytes(stats.TotalSize);
        SuccessCount = stats.SuccessCount;
        FailedCount = stats.FailedCount;
        OverLimitCount = _allFiles.Count(f => f.IsOverHardLimit);
        AdvisoryLargeCount = _allFiles.Count(f => f.IsAdvisoryLarge);

        TopExtensions.Clear();
        foreach (var ext in GitPathUtility.ExtractTopExtensions(_allFiles)) TopExtensions.Add(ext);

        DirectoryTreeRows.Clear();
        var tree = GitPathUtility.BuildDirectoryTree(_allFiles);
        foreach (var row in GitPathUtility.FlattenDirectoryTree(tree)) DirectoryTreeRows.Add(row);

        RefreshFilteredQueue();
        OnPropertyChanged(nameof(HasFiles));
        OnPropertyChanged(nameof(TotalFilesCount));
        OnPropertyChanged(nameof(TotalFoldersCount));
        OnPropertyChanged(nameof(TotalSizeFormatted));
        OnPropertyChanged(nameof(SuccessCount));
        OnPropertyChanged(nameof(FailedCount));
        OnPropertyChanged(nameof(OverLimitCount));
        OnPropertyChanged(nameof(AdvisoryLargeCount));
        OnPropertyChanged(nameof(ShowLargeUploadWarning));
        StartUploadCommand.RaiseCanExecuteChanged();
        ResetQueueCommand.RaiseCanExecuteChanged();
    }

    private void RefreshFilteredQueue()
    {
        var q = QueueSearchQuery.Trim();
        var items = _allFiles.Where(f =>
        {
            if (QueueFilter == QueueFilterStatus.Ready && f.Status != QueueFileStatus.Ready) return false;
            if (QueueFilter == QueueFilterStatus.Success && f.Status != QueueFileStatus.Success) return false;
            if (QueueFilter == QueueFilterStatus.Error && f.Status != QueueFileStatus.Error) return false;
            if (!string.IsNullOrEmpty(q) && !f.FinalPath.Contains(q, StringComparison.OrdinalIgnoreCase)) return false;
            return true;
        });

        FilteredFiles.Clear();
        foreach (var f in items) FilteredFiles.Add(f);
    }

    private bool CanStartUpload() =>
        !IsUploading &&
        !string.IsNullOrWhiteSpace(Owner) &&
        !string.IsNullOrWhiteSpace(Repository) &&
        _allFiles.Any(f => !f.IsOverHardLimit);

    private async Task StartUploadAsync(CancellationToken ct)
    {
        var eligible = _allFiles
            .Where(f => !f.IsOverHardLimit)
            .Select(f => new StagedUploadItem(
                Id: f.Id,
                LocalFilePath: f.LocalFilePath,
                RepositoryPath: f.FinalPath,
                SizeBytes: f.Size,
                MimeType: f.MimeType,
                ValidationState: f.IsAdvisoryLarge ? StagedFileValidationState.AdvisoryLarge : StagedFileValidationState.Valid,
                ValidationNote: f.Message))
            .ToList();

        if (eligible.Count == 0)
        {
            _coordinator.ShowToast("Tidak ada file valid (< 100 MiB) untuk diunggah.", ActivityLogLevel.Warn);
            return;
        }

        var cfg = await _configService.LoadAsync(ct).ConfigureAwait(true);
        var policy = new BackgroundSyncPolicy(
            WifiOnly: cfg.WifiOnlyBackgroundSync,
            BatterySaver: cfg.RequireBatteryNotLow,
            AutoRetryOnReconnect: cfg.AutoRetryOnReconnect,
            MaxRetries: cfg.MaxRetries,
            Concurrency: cfg.MaxConcurrency,
            UseForegroundService: cfg.UseForegroundService,
            TransportMode: cfg.TransportMode);

        var effectiveConcurrency = cfg.MaxConcurrency;
        if (_utilityService is not null)
        {
            var net = await _utilityService.GetNetworkSnapshotAsync().ConfigureAwait(true);
            var bat = await _utilityService.GetBatterySnapshotAsync().ConfigureAwait(true);
            var (allowed, reason) = TaskPolicyEngine.CanScheduleWithConstraints(policy, net, bat);
            if (!allowed)
            {
                _coordinator.ShowToast(reason ?? "Kebijakan jaringan/baterai menahan upload.", ActivityLogLevel.Warn);
                _coordinator.AddLog(reason ?? "Upload ditahan oleh TaskPolicyEngine.", ActivityLogLevel.Warn);
                return;
            }
            effectiveConcurrency = TaskPolicyEngine.GetEffectiveConcurrency(cfg.MaxConcurrency, policy, bat);
        }

        var finalMessage = string.IsNullOrWhiteSpace(CommitMessage) ? "feat: batch upload" : CommitMessage.Trim();
        if (AppendTimestamp)
        {
            finalMessage = $"{finalMessage} [{GitPathUtility.FormatCommitTimestamp()}]";
        }

        ClearError();
        using var uploadCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        _uploadCts = uploadCts;

        IsUploading = true;
        UploadProgressPercent = 2;
        UploadPhase = "Memulai Octokit.NET batch commit...";

        var bgTask = new TrackedBackgroundTask(
            Id: $"bg-{Guid.NewGuid():N}"[..12],
            RepoSlug: $"{Owner.Trim()}/{Repository.Trim()}",
            Branch: string.IsNullOrWhiteSpace(Branch) ? "main" : Branch.Trim(),
            CommitMessage: finalMessage,
            Status: TaskLifecycleStatus.Running,
            ProgressPercent: 2,
            TotalFiles: eligible.Count,
            CompletedFiles: 0,
            FailedFiles: 0,
            TotalBytes: eligible.Sum(e => e.SizeBytes),
            CurrentPhase: "Menyiapkan tree...",
            CreatedAtMs: DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            UpdatedAtMs: DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        BackgroundTasks.Insert(0, bgTask);

        try
        {
            var options = new BatchUploadOptions(
                Owner: Owner.Trim(),
                Repository: Repository.Trim(),
                Branch: string.IsNullOrWhiteSpace(Branch) ? "main" : Branch.Trim(),
                CommitMessage: finalMessage,
                ForcePush: ForcePush,
                DryRun: DryRun,
                MaxConcurrency: effectiveConcurrency,
                MaxRetries: cfg.MaxRetries);

            var record = await _orchestrator.StartBatchUploadAsync(
                options,
                eligible,
                "workspace-quick",
                "Workspace Batch Upload",
                SelectedUploadMethod,
                uploadCts.Token).ConfigureAwait(true);

            for (var i = 0; i < _allFiles.Count; i++)
            {
                if (!_allFiles[i].IsOverHardLimit)
                {
                    _allFiles[i] = _allFiles[i] with
                    {
                        Status = QueueFileStatus.Success,
                        Message = DryRun ? "Dry-Run OK" : "Terunggah ke Git Trees",
                        BytesUploaded = _allFiles[i].Size
                    };
                }
            }
            RefreshQueueMetricsAndLists();

            LastCommitSha = record.CommitSha ?? string.Empty;
            LastCommitUrl = record.CommitUrl ?? string.Empty;
            UploadProgressPercent = 100;
            UploadPhase = $"Selesai ({record.FileCount} file)";
            UpdateTrackedBackgroundTask(bgTask.Id, t =>
            {
                var next = TaskPolicyEngine.TransitionStatus(t, TaskLifecycleAction.Complete, phaseOverride: UploadPhase);
                if (next.Status != TaskLifecycleStatus.Completed)
                {
                    next = next with { Status = TaskLifecycleStatus.Completed, CurrentPhase = UploadPhase };
                }
                return next with
                {
                    ProgressPercent = 100,
                    CompletedFiles = record.FileCount,
                    CommitSha = record.CommitSha,
                    CommitUrl = record.CommitUrl,
                    RemoteVerified = !DryRun
                };
            });

            _coordinator.AddLog($"Batch upload selesai: {record.FileCount} file -> {record.Owner}/{record.Repository} ({record.CommitSha}).", ActivityLogLevel.Success);
            _coordinator.ShowToast(DryRun ? "Simulasi Dry-Run berhasil!" : $"Berhasil commit {record.FileCount} file!", ActivityLogLevel.Success);
            UploadCompleted?.Invoke(this, EventArgs.Empty);
        }
        catch (OperationCanceledException)
        {
            for (var i = 0; i < _allFiles.Count; i++)
            {
                if (!_allFiles[i].IsOverHardLimit && _allFiles[i].Status == QueueFileStatus.Uploading)
                {
                    _allFiles[i] = _allFiles[i] with { Status = QueueFileStatus.Ready, Message = "Dibatalkan" };
                }
            }
            RefreshQueueMetricsAndLists();
            UploadProgressPercent = 0;
            UploadPhase = "Dibatalkan oleh pengguna";
            UpdateTrackedBackgroundTask(bgTask.Id, t => TaskPolicyEngine.TransitionStatus(t, TaskLifecycleAction.Cancel, phaseOverride: "Dibatalkan"));
            _coordinator.AddLog("Batch upload dibatalkan oleh pengguna.", ActivityLogLevel.Warn);
            _coordinator.ShowToast("Batch upload dibatalkan.", ActivityLogLevel.Warn);
        }
        catch (Exception ex)
        {
            var safe = SecretRedactor.Redact(ex.Message);
            SetErrorMessage(safe);
            for (var i = 0; i < _allFiles.Count; i++)
            {
                if (!_allFiles[i].IsOverHardLimit)
                {
                    _allFiles[i] = _allFiles[i] with
                    {
                        Status = QueueFileStatus.Error,
                        Message = safe.Length > 96 ? safe[..96] + "..." : safe
                    };
                }
            }
            RefreshQueueMetricsAndLists();
            UploadProgressPercent = 0;
            UploadPhase = "Gagal memproses batch upload";
            UpdateTrackedBackgroundTask(bgTask.Id, t =>
            {
                var next = TaskPolicyEngine.TransitionStatus(t, TaskLifecycleAction.Fail, phaseOverride: "Gagal", errorOverride: safe);
                return next.Status == TaskLifecycleStatus.Failed
                    ? next
                    : next with { Status = TaskLifecycleStatus.Failed, CurrentPhase = "Gagal", ErrorMessage = safe };
            });
            _coordinator.AddLog($"Batch upload gagal: {safe}", ActivityLogLevel.Error);
            _coordinator.ShowToast($"Upload gagal: {safe}", ActivityLogLevel.Error);
        }
        finally
        {
            _uploadCts = null;
            IsUploading = false;
            _activeTaskId = string.Empty;
            CancelUploadCommand.RaiseCanExecuteChanged();
        }
    }

    private void OnOrchestratorTelemetryUpdated(object? sender, TaskTelemetrySnapshot e)
    {
        _uiDispatcher.Post(() =>
        {
            _activeTaskId = e.IsActive ? e.TaskId : string.Empty;
            UploadProgressPercent = e.ProgressPercent;
            UploadPhase = e.CurrentPhase;
            CancelUploadCommand.RaiseCanExecuteChanged();

            var existingIdx = -1;
            for (var i = 0; i < OctokitTasks.Count; i++)
            {
                if (OctokitTasks[i].TaskId == e.TaskId)
                {
                    existingIdx = i;
                    break;
                }
            }
            if (existingIdx >= 0) OctokitTasks[existingIdx] = e;
            else OctokitTasks.Insert(0, e);

            if (BackgroundTasks.Count > 0 && BackgroundTasks[0].Status is TaskLifecycleStatus.Running or TaskLifecycleStatus.Pending)
            {
                var elapsedSec = Math.Max(1.0, (DateTimeOffset.UtcNow - e.StartedAtUtc).TotalSeconds);
                var bps = (long)(e.UploadedBytes / elapsedSec);
                var remainingBytes = Math.Max(0, e.TotalBytes - e.UploadedBytes);
                int? eta = bps > 0 ? (int)Math.Ceiling(remainingBytes / (double)bps) : null;
                UploadSpeedText = GitPathUtility.FormatSpeedBps(bps);
                UploadEtaText = GitPathUtility.FormatEtaSeconds(eta);

                BackgroundTasks[0] = BackgroundTasks[0] with
                {
                    ProgressPercent = e.ProgressPercent,
                    CompletedFiles = e.CompletedFiles,
                    UploadedBytes = e.UploadedBytes,
                    CurrentPhase = e.CurrentPhase,
                    SpeedBytesPerSec = bps,
                    EtaSeconds = eta
                };
            }
        });
    }

    private void CancelUpload()
    {
        if (!string.IsNullOrEmpty(_activeTaskId))
        {
            _orchestrator.TryCancelTask(_activeTaskId);
        }
        _uploadCts?.Cancel();
    }

    private void PauseBackgroundTask(string? id)
    {
        if (string.IsNullOrEmpty(id)) return;
        UpdateTrackedBackgroundTask(id, t => TaskPolicyEngine.TransitionStatus(t, TaskLifecycleAction.Pause, phaseOverride: "Dijeda pengguna"));
    }

    private void ResumeBackgroundTask(string? id)
    {
        if (string.IsNullOrEmpty(id)) return;
        UpdateTrackedBackgroundTask(id, t => TaskPolicyEngine.TransitionStatus(t, TaskLifecycleAction.Resume, phaseOverride: "Melanjutkan sinkronisasi..."));
    }

    private void CancelBackgroundTask(string? id)
    {
        if (string.IsNullOrEmpty(id)) return;
        UpdateTrackedBackgroundTask(id, t => TaskPolicyEngine.TransitionStatus(t, TaskLifecycleAction.Cancel, phaseOverride: "Dibatalkan"));
        CancelUpload();
    }

    private async Task RetryBackgroundTaskAsync(string? id, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(id)) return;
        UpdateTrackedBackgroundTask(id, t => TaskPolicyEngine.TransitionStatus(t, TaskLifecycleAction.Retry, phaseOverride: "Menjadwalkan ulang..."));
        if (CanStartUpload())
        {
            await StartUploadAsync(ct).ConfigureAwait(true);
        }
        else
        {
            const string reason = "Pilih target repository & minimal 1 file valid untuk mengulangi upload.";
            UpdateTrackedBackgroundTask(id, t => TaskPolicyEngine.TransitionStatus(t, TaskLifecycleAction.Fail, phaseOverride: "Gagal", errorOverride: reason));
            _coordinator.ShowToast(reason, ActivityLogLevel.Warn);
        }
    }

    private void ClearCompletedTasks()
    {
        _orchestrator.ClearCompletedTasks();
        var activeOnly = OctokitTasks.Where(t => t.IsActive).ToList();
        OctokitTasks.Clear();
        foreach (var t in activeOnly) OctokitTasks.Add(t);

        var activeBg = BackgroundTasks.Where(t => t.Status is TaskLifecycleStatus.Running or TaskLifecycleStatus.Pending or TaskLifecycleStatus.Paused).ToList();
        BackgroundTasks.Clear();
        foreach (var b in activeBg) BackgroundTasks.Add(b);
    }

    private void UpdateTrackedBackgroundTask(string id, Func<TrackedBackgroundTask, TrackedBackgroundTask> mutator)
    {
        for (var i = 0; i < BackgroundTasks.Count; i++)
        {
            if (BackgroundTasks[i].Id == id)
            {
                BackgroundTasks[i] = mutator(BackgroundTasks[i]);
                break;
            }
        }
    }

    private async Task OpenLastCommitAsync()
    {
        if (!string.IsNullOrWhiteSpace(LastCommitUrl) && _utilityService is not null)
        {
            await _utilityService.OpenExternalUrlAsync(LastCommitUrl).ConfigureAwait(true);
        }
    }

    private void RequestOpenInExplorer()
    {
        if (!string.IsNullOrWhiteSpace(Owner) && !string.IsNullOrWhiteSpace(Repository))
        {
            OpenInExplorerRequested?.Invoke(this, (Owner.Trim(), Repository.Trim(), string.IsNullOrWhiteSpace(Branch) ? "main" : Branch.Trim()));
        }
    }

    private void HandleError(Exception ex)
    {
        SetError(ex);
        _coordinator.ShowToast(ErrorMessage, ActivityLogLevel.Error);
        _coordinator.AddLog(ErrorMessage, ActivityLogLevel.Error);
    }
}
