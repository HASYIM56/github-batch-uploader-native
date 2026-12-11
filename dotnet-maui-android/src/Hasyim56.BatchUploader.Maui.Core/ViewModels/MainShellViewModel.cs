using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class MainShellViewModel : BaseViewModel
{
    private readonly IThemeService _themeService;
    private readonly IConfigurationService _configService;
    private readonly IPlatformUtilityService? _utilityService;

    private NavSection _activeSection = NavSection.Workspace;
    private bool _isSplashVisible = true;
    private bool _isMenuOpen;
    private bool _isConnected;
    private string _connectedLogin = string.Empty;
    private RepoVisibility _targetVisibility = RepoVisibility.Public;
    private RateLimitInfo _rateLimit = new(null, null, null);
    private QueuedFileItem? _previewFile;
    private string _previewTextContent = string.Empty;
    private string? _previewImagePath;
    private bool _previewTooLarge;
    private bool _previewIsBinary;

    public MainShellViewModel(
        ToastAndLogCoordinator coordinator,
        ThemeSelectorViewModel themeSelector,
        BiometricLockViewModel biometricLock,
        WorkspaceViewModel workspace,
        ExplorerViewModel explorer,
        HistoryViewModel history,
        SettingsViewModel settings,
        IThemeService themeService,
        IConfigurationService configService,
        IPlatformUtilityService? utilityService = null)
    {
        Coordinator = coordinator;
        ThemeSelector = themeSelector;
        BiometricLock = biometricLock;
        Workspace = workspace;
        Explorer = explorer;
        History = history;
        Settings = settings;
        _themeService = themeService;
        _configService = configService;
        _utilityService = utilityService;

        if (_themeService is IAdvancedThemeService adv)
        {
            adv.ThemeChanged += (_, _) =>
            {
                OnPropertyChanged(nameof(CurrentTheme));
                OnPropertyChanged(nameof(CurrentThemeLabel));
                OnPropertyChanged(nameof(CurrentVisualOptions));
            };
        }

        // Cross-wire Workspace <-> Explorer <-> History bridges
        Workspace.ConnectionStateChanged += (_, e) =>
        {
            IsConnected = e.Connected;
            ConnectedLogin = e.Login;
            _ = SyncExplorerWithWorkspaceAsync(e.Connected);
        };
        Explorer.TokenSavedInExplorer += (_, _) => _ = Workspace.SyncFromExternalTokenAsync();
        Workspace.RateLimitUpdated += (_, rl) => RateLimit = rl;
        Explorer.RateLimitUpdated += (_, rl) => RateLimit = rl;
        Workspace.VisibilityChanged += (_, vis) => TargetVisibility = vis;
        Workspace.UploadCompleted += (_, _) => _ = History.LoadAsync();
        Workspace.OpenInExplorerRequested += async (_, slug) =>
        {
            ActiveSection = NavSection.Explorer;
            await Explorer.OpenRepoFromWorkspaceAsync(slug.Owner, slug.Repo, slug.Branch).ConfigureAwait(true);
        };
        Workspace.FilePreviewRequested += async (_, item) => await OpenFilePreviewAsync(item).ConfigureAwait(true);
        Explorer.SendToWorkspaceRequested += (_, target) =>
        {
            Workspace.ApplyTargetFromExplorer(target.Owner, target.Repo, target.Branch, target.IsPrivate);
            ActiveSection = NavSection.Workspace;
            Coordinator.ShowToast($"Target Workspace diset ke {target.Owner}/{target.Repo}", ActivityLogLevel.Success);
        };

        NavigateCommand = new RelayCommand<string>(Navigate);
        ToggleMenuCommand = new RelayCommand(() => IsMenuOpen = !IsMenuOpen);
        CloseMenuCommand = new RelayCommand(() => IsMenuOpen = false);
        OpenThemeModalCommand = new RelayCommand(OpenThemeModal);
        CycleThemeCommand = new AsyncRelayCommand(CycleThemeAsync);
        OpenFilePreviewCommand = new AsyncRelayCommand<QueuedFileItem>(OpenFilePreviewAsync);
        CloseFilePreviewCommand = new RelayCommand(() => PreviewFile = null);
    }

    public ToastAndLogCoordinator Coordinator { get; }
    public ThemeSelectorViewModel ThemeSelector { get; }
    public BiometricLockViewModel BiometricLock { get; }
    public WorkspaceViewModel Workspace { get; }
    public ExplorerViewModel Explorer { get; }
    public HistoryViewModel History { get; }
    public SettingsViewModel Settings { get; }

    public ObservableCollection<ToastNotificationItem> Toasts => Coordinator.Toasts;

    public NavSection ActiveSection
    {
        get => _activeSection;
        set
        {
            if (SetProperty(ref _activeSection, value))
            {
                OnPropertyChanged(nameof(IsWorkspaceActive));
                OnPropertyChanged(nameof(IsExplorerActive));
                OnPropertyChanged(nameof(IsHistoryActive));
                OnPropertyChanged(nameof(IsSettingsActive));
                IsMenuOpen = false;
                if (value == NavSection.Explorer)
                {
                    _ = Explorer.SyncWorkspaceTokenStatusAsync();
                }
                else if (value == NavSection.History)
                {
                    _ = History.LoadAsync();
                }
                else if (value == NavSection.Settings)
                {
                    _ = Settings.LoadAsync();
                }
            }
        }
    }

    public bool IsWorkspaceActive => ActiveSection == NavSection.Workspace;
    public bool IsExplorerActive => ActiveSection == NavSection.Explorer;
    public bool IsHistoryActive => ActiveSection == NavSection.History;
    public bool IsSettingsActive => ActiveSection == NavSection.Settings;

    public bool IsSplashVisible
    {
        get => _isSplashVisible;
        set => SetProperty(ref _isSplashVisible, value);
    }

    public bool IsMenuOpen
    {
        get => _isMenuOpen;
        set => SetProperty(ref _isMenuOpen, value);
    }

    public bool IsConnected
    {
        get => _isConnected;
        private set => SetProperty(ref _isConnected, value);
    }

    public string ConnectedLogin
    {
        get => _connectedLogin;
        private set => SetProperty(ref _connectedLogin, value);
    }

    public RepoVisibility TargetVisibility
    {
        get => _targetVisibility;
        private set
        {
            if (SetProperty(ref _targetVisibility, value))
            {
                OnPropertyChanged(nameof(VisibilityLabel));
                OnPropertyChanged(nameof(IsPrivateVisibility));
            }
        }
    }

    public bool IsPrivateVisibility => TargetVisibility == RepoVisibility.Private;
    public string VisibilityLabel => TargetVisibility == RepoVisibility.Private ? "PRIVATE" : "PUBLIC";

    public RateLimitInfo RateLimit
    {
        get => _rateLimit;
        private set => SetProperty(ref _rateLimit, value);
    }

    public ThemeDefinition CurrentTheme =>
        _themeService is IAdvancedThemeService adv
            ? adv.CurrentThemeDefinition
            : AppThemesRegistry.Get(_themeService.CurrentTheme == AppThemePreference.Light ? AppThemeId.Light : AppThemeId.Dark);

    public string CurrentThemeLabel => CurrentTheme.ShortLabel;

    public ThemeVisualOptions CurrentVisualOptions =>
        _themeService is IAdvancedThemeService adv ? adv.CurrentVisualOptions : new ThemeVisualOptions();

    public QueuedFileItem? PreviewFile
    {
        get => _previewFile;
        private set
        {
            if (SetProperty(ref _previewFile, value))
            {
                OnPropertyChanged(nameof(IsFilePreviewOpen));
            }
        }
    }

    public bool IsFilePreviewOpen => PreviewFile is not null;

    public string PreviewTextContent
    {
        get => _previewTextContent;
        private set => SetProperty(ref _previewTextContent, value);
    }

    public string? PreviewImagePath
    {
        get => _previewImagePath;
        private set => SetProperty(ref _previewImagePath, value);
    }

    public bool PreviewTooLarge
    {
        get => _previewTooLarge;
        private set => SetProperty(ref _previewTooLarge, value);
    }

    public bool PreviewIsBinary
    {
        get => _previewIsBinary;
        private set => SetProperty(ref _previewIsBinary, value);
    }

    public RelayCommand<string> NavigateCommand { get; }
    public RelayCommand ToggleMenuCommand { get; }
    public RelayCommand CloseMenuCommand { get; }
    public RelayCommand OpenThemeModalCommand { get; }
    public AsyncRelayCommand CycleThemeCommand { get; }
    public AsyncRelayCommand<QueuedFileItem> OpenFilePreviewCommand { get; }
    public RelayCommand CloseFilePreviewCommand { get; }

    public async Task InitializeAsync(CancellationToken ct = default)
    {
        try
        {
            var cfg = await _configService.LoadAsync(ct).ConfigureAwait(true);
            var themeId = cfg.ResolveThemeId();
            if (_themeService is IAdvancedThemeService adv)
            {
                adv.ApplyTheme(themeId, cfg.ThemeVisualOptions);
            }
            else
            {
                _themeService.ApplyTheme(cfg.ThemePreference);
            }

            await BiometricLock.RefreshStateAsync(ct).ConfigureAwait(true);
            await Settings.LoadAsync(ct).ConfigureAwait(true);
            await History.LoadAsync(ct).ConfigureAwait(true);

            var initWork = InitializeRemoteConnectionsAsync(ct);
            await Task.WhenAny(initWork, Task.Delay(750, ct)).ConfigureAwait(true);
        }
        finally
        {
            IsSplashVisible = false;
        }
    }

    private async Task InitializeRemoteConnectionsAsync(CancellationToken ct)
    {
        try
        {
            await Workspace.InitializeAsync(ct).ConfigureAwait(true);
            await Explorer.TryRestoreFromSecureTokenAsync(ct).ConfigureAwait(true);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Ignore cancellation on shutdown
        }
        catch (Exception ex)
        {
            Coordinator.AddLog($"Inisialisasi koneksi latar belakang: {SecretRedactor.Redact(ex.Message)}", ActivityLogLevel.Warn);
        }
    }

    private async Task SyncExplorerWithWorkspaceAsync(bool connected)
    {
        try
        {
            await Explorer.SyncWorkspaceTokenStatusAsync().ConfigureAwait(true);
            if (connected && !Explorer.IsAuthenticated)
            {
                await Explorer.TryRestoreFromSecureTokenAsync().ConfigureAwait(true);
            }
        }
        catch
        {
            // Surface errors inside Explorer coordinator/log without crashing Workspace flow
        }
    }

    private void Navigate(string? target)
    {
        ActiveSection = target?.Trim().ToLowerInvariant() switch
        {
            "explorer" => NavSection.Explorer,
            "history" => NavSection.History,
            "settings" => NavSection.Settings,
            _ => NavSection.Workspace
        };
    }

    private void OpenThemeModal()
    {
        IsMenuOpen = false;
        ThemeSelector.Open(CurrentTheme.Id, CurrentVisualOptions);
    }

    private async Task CycleThemeAsync()
    {
        var next = AppThemesRegistry.CycleNext(CurrentTheme.Id);
        await ThemeSelector.ApplyThemeDirectlyAsync(next, CurrentVisualOptions).ConfigureAwait(true);
        Coordinator.ShowToast($"Tema aktif: {AppThemesRegistry.Get(next).ShortLabel}", ActivityLogLevel.Info);
    }

    private async Task OpenFilePreviewAsync(QueuedFileItem? item)
    {
        if (item is null) return;
        PreviewFile = item;
        PreviewTextContent = string.Empty;
        PreviewImagePath = null;
        PreviewTooLarge = false;
        PreviewIsBinary = false;

        if (_utilityService is not null)
        {
            var (text, imgPath, tooLarge, isBin) = await _utilityService
                .ReadFilePreviewAsync(item.LocalFilePath, item.MimeType)
                .ConfigureAwait(true);
            PreviewTextContent = text ?? string.Empty;
            PreviewImagePath = imgPath;
            PreviewTooLarge = tooLarge;
            PreviewIsBinary = isBin;
        }
        else
        {
            PreviewTextContent = $"Path: {item.FinalPath}\nSize: {item.Size} bytes";
        }
    }
}
