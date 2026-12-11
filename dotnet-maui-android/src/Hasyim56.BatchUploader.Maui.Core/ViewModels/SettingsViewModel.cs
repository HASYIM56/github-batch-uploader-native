using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class SettingsViewModel : BaseViewModel
{
    private readonly IConfigurationService _configService;
    private readonly IThemeService _themeService;
    private readonly ISecureTokenStore _tokenStore;
    private readonly IDialogService _dialogService;
    private readonly IBiometricSecurityService? _biometricService;
    private readonly IPlatformBiometricBridge? _biometricBridge;
    private readonly INotificationDiagnosticsService? _notificationDiagnostics;
    private readonly ToastAndLogCoordinator? _coordinator;

    private int _maxConcurrency = 4;
    private int _maxRetries = 3;
    private bool _ignoreHiddenFiles = true;
    private bool _keepRootFolder = true;
    private bool _enableCustomIgnore = true;
    private bool _compactMode;
    private bool _soundFxEnabled = true;
    private bool _forcePush;
    private bool _appendTimestamp;
    private bool _useForegroundService = true;
    private bool _wifiOnlyBackgroundSync;
    private bool _requireBatteryNotLow = true;
    private bool _autoRetryOnReconnect = true;
    private string _transportMode = "streaming_rest";
    private AppThemePreference _selectedTheme = AppThemePreference.Nocturne;
    private AppThemeId _selectedThemeId = AppThemeId.Nocturne;
    private ThemeVisualOptions _visualOptions = new();
    private string _defaultBranch = "main";
    private string _defaultCommitMessage = "feat: batch upload via GitHub Batch Uploader";
    private string _customIgnorePatterns = "node_modules, .env, *.log";
    private string _tokenPreview = "Tidak tersimpan";

    private NotificationDiagnosticsInfo? _diagnosticsInfo;
    private BiometricSecurityState? _biometricState;
    private int _selectedGraceSeconds = 30;
    private bool _lockOnBackground = true;
    private bool _isBiometricAuthenticating;

    public SettingsViewModel(
        IConfigurationService configService,
        IThemeService themeService,
        ISecureTokenStore tokenStore,
        IDialogService dialogService,
        IBiometricSecurityService? biometricService = null,
        IPlatformBiometricBridge? biometricBridge = null,
        INotificationDiagnosticsService? notificationDiagnostics = null,
        ToastAndLogCoordinator? coordinator = null)
    {
        _configService = configService;
        _themeService = themeService;
        _tokenStore = tokenStore;
        _dialogService = dialogService;
        _biometricService = biometricService;
        _biometricBridge = biometricBridge;
        _notificationDiagnostics = notificationDiagnostics;
        _coordinator = coordinator;

        Title = "Pengaturan";
        LoadCommand = new AsyncRelayCommand(LoadAsync, onError: SetError);
        SaveCommand = new AsyncRelayCommand(SaveAsync, onError: SetError);
        ResetDefaultsCommand = new AsyncRelayCommand(ResetDefaultsAsync, onError: SetError);
        SetThemeCommand = new RelayCommand<string>(SetTheme);
        SelectThemeCardCommand = new AsyncRelayCommand<string>(SelectThemeCardAsync, onError: SetError);
        SetTransportModeCommand = new RelayCommand<string>(m => TransportMode = m == "legacy_base64" ? "legacy_base64" : "streaming_rest");
        SetMaxRetriesCommand = new RelayCommand<string>(r => { if (int.TryParse(r, out var val)) MaxRetries = val; });

        RefreshDiagnosticsCommand = new AsyncRelayCommand(RefreshDiagnosticsAsync, onError: SetError);
        RequestNotificationPermissionCommand = new AsyncRelayCommand(RequestNotificationPermissionAsync, onError: SetError);
        OpenNotificationSettingsCommand = new AsyncRelayCommand<string>(OpenNotificationSettingsAsync, onError: SetError);
        OpenBatterySettingsCommand = new AsyncRelayCommand(OpenBatterySettingsAsync, onError: SetError);
        SendTestHeadsUpCommand = new AsyncRelayCommand(SendTestHeadsUpAsync, onError: SetError);

        ToggleBiometricEnabledCommand = new AsyncRelayCommand<string>(
            ToggleBiometricEnabledAsync,
            _ => CanToggleBiometric,
            SetError);
        SetGracePeriodCommand = new AsyncRelayCommand<string>(SetGracePeriodAsync, onError: SetError);
        ToggleLockOnBackgroundCommand = new AsyncRelayCommand(ToggleLockOnBackgroundAsync, onError: SetError);
        LockAppNowCommand = new AsyncRelayCommand(LockAppNowAsync, onError: SetError);
        OpenBiometricEnrollCommand = new AsyncRelayCommand(OpenBiometricEnrollAsync, onError: SetError);
        RefreshBiometricStateCommand = new AsyncRelayCommand(RefreshBiometricStateAsync, onError: SetError);
    }

    public IReadOnlyList<ThemeDefinition> AvailableThemes => AppThemesRegistry.All;
    public ObservableCollection<BiometricAuditEvent> BiometricAuditLogs { get; } = [];

    public int MaxConcurrency { get => _maxConcurrency; set => SetProperty(ref _maxConcurrency, Math.Clamp(value, 1, 8)); }
    public int MaxRetries { get => _maxRetries; set => SetProperty(ref _maxRetries, Math.Clamp(value, 0, 8)); }
    public bool IgnoreHiddenFiles { get => _ignoreHiddenFiles; set => SetProperty(ref _ignoreHiddenFiles, value); }
    public bool KeepRootFolder { get => _keepRootFolder; set => SetProperty(ref _keepRootFolder, value); }
    public bool EnableCustomIgnore { get => _enableCustomIgnore; set => SetProperty(ref _enableCustomIgnore, value); }
    public bool CompactMode { get => _compactMode; set => SetProperty(ref _compactMode, value); }
    public bool SoundFxEnabled { get => _soundFxEnabled; set => SetProperty(ref _soundFxEnabled, value); }
    public bool ForcePush { get => _forcePush; set => SetProperty(ref _forcePush, value); }
    public bool AppendTimestamp { get => _appendTimestamp; set => SetProperty(ref _appendTimestamp, value); }
    public bool UseForegroundService { get => _useForegroundService; set => SetProperty(ref _useForegroundService, value); }
    public bool WifiOnlyBackgroundSync { get => _wifiOnlyBackgroundSync; set => SetProperty(ref _wifiOnlyBackgroundSync, value); }
    public bool RequireBatteryNotLow { get => _requireBatteryNotLow; set => SetProperty(ref _requireBatteryNotLow, value); }
    public bool AutoRetryOnReconnect { get => _autoRetryOnReconnect; set => SetProperty(ref _autoRetryOnReconnect, value); }

    public string TransportMode
    {
        get => _transportMode;
        set
        {
            if (SetProperty(ref _transportMode, value))
            {
                OnPropertyChanged(nameof(IsStreamingRest));
                OnPropertyChanged(nameof(IsLegacyBase64));
            }
        }
    }
    public bool IsStreamingRest => TransportMode != "legacy_base64";
    public bool IsLegacyBase64 => TransportMode == "legacy_base64";

    public AppThemePreference SelectedTheme
    {
        get => _selectedTheme;
        set => SetProperty(ref _selectedTheme, value, onChanged: () =>
        {
            OnPropertyChanged(nameof(IsDarkThemeSelected));
            OnPropertyChanged(nameof(IsLightThemeSelected));
            OnPropertyChanged(nameof(IsSystemThemeSelected));
        });
    }

    public AppThemeId SelectedThemeId
    {
        get => _selectedThemeId;
        set
        {
            if (SetProperty(ref _selectedThemeId, value))
            {
                OnPropertyChanged(nameof(CurrentThemeDefinition));
                OnPropertyChanged(nameof(SupportsVisualEffects));
            }
        }
    }

    public ThemeDefinition CurrentThemeDefinition => AppThemesRegistry.Get(SelectedThemeId);
    public bool SupportsVisualEffects => CurrentThemeDefinition.SupportsVisualEffects;

    public bool GlowEnabled
    {
        get => _visualOptions.Glow;
        set { _visualOptions = _visualOptions with { Glow = value }; OnPropertyChanged(); ApplyVisualOptionsLive(); }
    }
    public int GlowIntensity
    {
        get => _visualOptions.GlowIntensity;
        set { _visualOptions = _visualOptions with { GlowIntensity = Math.Clamp(value, 0, 150) }; OnPropertyChanged(); ApplyVisualOptionsLive(); }
    }
    public bool GlassEnabled
    {
        get => _visualOptions.Glass;
        set { _visualOptions = _visualOptions with { Glass = value }; OnPropertyChanged(); ApplyVisualOptionsLive(); }
    }
    public bool ReducedMotion
    {
        get => _visualOptions.ReducedMotion;
        set { _visualOptions = _visualOptions with { ReducedMotion = value }; OnPropertyChanged(); ApplyVisualOptionsLive(); }
    }

    public bool IsDarkThemeSelected => SelectedTheme == AppThemePreference.Dark;
    public bool IsLightThemeSelected => SelectedTheme == AppThemePreference.Light;
    public bool IsSystemThemeSelected => SelectedTheme == AppThemePreference.System;

    public string DefaultBranch { get => _defaultBranch; set => SetProperty(ref _defaultBranch, value); }
    public string DefaultCommitMessage { get => _defaultCommitMessage; set => SetProperty(ref _defaultCommitMessage, value); }
    public string CustomIgnorePatterns { get => _customIgnorePatterns; set => SetProperty(ref _customIgnorePatterns, value); }
    public string TokenPreview { get => _tokenPreview; private set => SetProperty(ref _tokenPreview, value); }
    public string SingleFileHardLimitLabel => "100 MiB (GitHub Regular Blob API Limit)";
    public string ActiveProviderLabel => UploadMethodResolver.OctokitNetDescriptor.DisplayName;

    public NotificationDiagnosticsInfo? DiagnosticsInfo { get => _diagnosticsInfo; private set => SetProperty(ref _diagnosticsInfo, value); }
    public BiometricSecurityState? BiometricState
    {
        get => _biometricState;
        private set
        {
            if (SetProperty(ref _biometricState, value))
            {
                OnPropertyChanged(nameof(IsBiometricEnabled));
                OnPropertyChanged(nameof(BiometricCapabilityMessage));
                OnPropertyChanged(nameof(CanEnableBiometric));
                OnPropertyChanged(nameof(IsBiometricNeedsEnroll));
                OnPropertyChanged(nameof(BiometricStatusLabel));
                OnPropertyChanged(nameof(BiometricActionLabel));
                OnPropertyChanged(nameof(CanToggleBiometric));
                ToggleBiometricEnabledCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public bool IsBiometricAuthenticating
    {
        get => _isBiometricAuthenticating;
        private set
        {
            if (SetProperty(ref _isBiometricAuthenticating, value))
            {
                OnPropertyChanged(nameof(BiometricActionLabel));
                OnPropertyChanged(nameof(CanToggleBiometric));
                ToggleBiometricEnabledCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public bool IsBiometricEnabled => BiometricState?.Enabled ?? false;
    public bool CanEnableBiometric => BiometricState?.Capability.Status == BiometricCapabilityCode.Available;
    public bool CanToggleBiometric => !IsBiometricAuthenticating && (IsBiometricEnabled || CanEnableBiometric);
    public string BiometricStatusLabel => IsBiometricEnabled ? "Aktif" : "Nonaktif";
    public string BiometricActionLabel => IsBiometricAuthenticating
        ? "Memverifikasi..."
        : (IsBiometricEnabled ? "Nonaktifkan" : "Aktifkan Sidik Jari");
    public bool IsBiometricNeedsEnroll => BiometricState?.Capability.Status == BiometricCapabilityCode.NoneEnrolled;
    public string BiometricCapabilityMessage => BiometricState?.Capability.Message ?? "Memeriksa sensor biometrik perangkat...";
    public int SelectedGraceSeconds { get => _selectedGraceSeconds; private set => SetProperty(ref _selectedGraceSeconds, value); }

    public bool LockOnBackground
    {
        get => _lockOnBackground;
        set
        {
            if (SetProperty(ref _lockOnBackground, value))
            {
                _ = PersistLockOnBackgroundAsync(value);
            }
        }
    }

    public AsyncRelayCommand LoadCommand { get; }
    public AsyncRelayCommand SaveCommand { get; }
    public AsyncRelayCommand ResetDefaultsCommand { get; }
    public RelayCommand<string> SetThemeCommand { get; }
    public AsyncRelayCommand<string> SelectThemeCardCommand { get; }
    public RelayCommand<string> SetTransportModeCommand { get; }
    public RelayCommand<string> SetMaxRetriesCommand { get; }

    public AsyncRelayCommand RefreshDiagnosticsCommand { get; }
    public AsyncRelayCommand RequestNotificationPermissionCommand { get; }
    public AsyncRelayCommand<string> OpenNotificationSettingsCommand { get; }
    public AsyncRelayCommand OpenBatterySettingsCommand { get; }
    public AsyncRelayCommand SendTestHeadsUpCommand { get; }

    public AsyncRelayCommand<string> ToggleBiometricEnabledCommand { get; }
    public AsyncRelayCommand<string> SetGracePeriodCommand { get; }
    public AsyncRelayCommand ToggleLockOnBackgroundCommand { get; }
    public AsyncRelayCommand LockAppNowCommand { get; }
    public AsyncRelayCommand OpenBiometricEnrollCommand { get; }
    public AsyncRelayCommand RefreshBiometricStateCommand { get; }

    public async Task LoadAsync(CancellationToken ct = default)
    {
        IsLoading = true;
        ClearError();
        try
        {
            var cfg = await _configService.LoadAsync(ct).ConfigureAwait(true);
            MaxConcurrency = cfg.MaxConcurrency;
            MaxRetries = cfg.MaxRetries;
            IgnoreHiddenFiles = cfg.IgnoreHiddenFiles;
            KeepRootFolder = cfg.KeepRootFolder;
            EnableCustomIgnore = cfg.EnableCustomIgnore;
            CompactMode = cfg.CompactMode;
            SoundFxEnabled = cfg.SoundFxEnabled;
            ForcePush = cfg.ForcePush;
            AppendTimestamp = cfg.AppendTimestamp;
            UseForegroundService = cfg.UseForegroundService;
            WifiOnlyBackgroundSync = cfg.WifiOnlyBackgroundSync;
            RequireBatteryNotLow = cfg.RequireBatteryNotLow;
            AutoRetryOnReconnect = cfg.AutoRetryOnReconnect;
            TransportMode = cfg.TransportMode;
            SelectedTheme = cfg.ThemePreference;
            SelectedThemeId = cfg.ResolveThemeId();
            _visualOptions = cfg.ThemeVisualOptions.Sanitize();
            DefaultBranch = cfg.DefaultBranch;
            DefaultCommitMessage = cfg.DefaultCommitMessage;
            CustomIgnorePatterns = cfg.CustomIgnorePatterns;

            ApplyVisualOptionsLive();

            var token = await _tokenStore.GetTokenAsync(ct).ConfigureAwait(true);
            TokenPreview = SecretRedactor.MaskTokenPreview(token);

            await RefreshDiagnosticsAsync(ct).ConfigureAwait(true);
            await RefreshBiometricStateAsync(ct).ConfigureAwait(true);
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

    private async Task SaveAsync(CancellationToken ct)
    {
        IsBusy = true;
        ClearError();
        try
        {
            var cfg = new BatchUploaderConfiguration
            {
                MaxConcurrency = MaxConcurrency,
                MaxRetries = MaxRetries,
                IgnoreHiddenFiles = IgnoreHiddenFiles,
                KeepRootFolder = KeepRootFolder,
                EnableCustomIgnore = EnableCustomIgnore,
                CompactMode = CompactMode,
                SoundFxEnabled = SoundFxEnabled,
                ForcePush = ForcePush,
                AppendTimestamp = AppendTimestamp,
                UseForegroundService = UseForegroundService,
                WifiOnlyBackgroundSync = WifiOnlyBackgroundSync,
                RequireBatteryNotLow = RequireBatteryNotLow,
                AutoRetryOnReconnect = AutoRetryOnReconnect,
                TransportMode = TransportMode,
                ThemePreference = SelectedTheme,
                ThemeVisualOptions = _visualOptions.Sanitize(),
                DefaultBranch = string.IsNullOrWhiteSpace(DefaultBranch) ? "main" : DefaultBranch.Trim(),
                DefaultCommitMessage = string.IsNullOrWhiteSpace(DefaultCommitMessage)
                    ? "chore: batch upload via Octokit.NET MAUI"
                    : DefaultCommitMessage.Trim(),
                CustomIgnorePatterns = CustomIgnorePatterns.Trim()
            };

            await _configService.SaveAsync(cfg, ct).ConfigureAwait(true);
            ApplyVisualOptionsLive();
            _coordinator?.ShowToast("Pengaturan disimpan.", ActivityLogLevel.Success);
            await _dialogService.ShowAlertAsync("Pengaturan Disimpan", "Konfigurasi aplikasi dan tema telah diterapkan.").ConfigureAwait(true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task ResetDefaultsAsync(CancellationToken ct)
    {
        var ok = await _dialogService.ShowConfirmationAsync(
            "Reset Pengaturan",
            "Kembalikan seluruh pengaturan ke nilai default?",
            "Reset",
            "Batal").ConfigureAwait(true);
        if (!ok) return;

        var defaults = new BatchUploaderConfiguration();
        await _configService.SaveAsync(defaults, ct).ConfigureAwait(true);
        await LoadAsync(ct).ConfigureAwait(true);
    }

    private void SetTheme(string? mode)
    {
        SelectedTheme = mode?.ToLowerInvariant() switch
        {
            "dark" => AppThemePreference.Dark,
            "light" => AppThemePreference.Light,
            "crimson-oneui" or "crimson" => AppThemePreference.CrimsonOneUi,
            "noir" => AppThemePreference.Noir,
            "system" => AppThemePreference.System,
            _ => AppThemePreference.Nocturne
        };
        SelectedThemeId = AppThemesRegistry.Normalize(mode, AppThemeId.Nocturne);
        _themeService.ApplyTheme(SelectedTheme);
    }

    private async Task SelectThemeCardAsync(string? wireId, CancellationToken ct)
    {
        var id = AppThemesRegistry.Normalize(wireId, SelectedThemeId);
        SelectedThemeId = id;
        SelectedTheme = BatchUploaderConfiguration.ToThemePreference(id);
        ApplyVisualOptionsLive();
        var cfg = await _configService.LoadAsync(ct).ConfigureAwait(true);
        cfg.ThemePreference = SelectedTheme;
        cfg.ThemeVisualOptions = _visualOptions.Sanitize();
        await _configService.SaveAsync(cfg, ct).ConfigureAwait(true);
        _coordinator?.ShowToast($"Tema aktif: {AppThemesRegistry.Get(id).ShortLabel}", ActivityLogLevel.Info);
    }

    private void ApplyVisualOptionsLive()
    {
        if (_themeService is IAdvancedThemeService adv)
        {
            adv.ApplyTheme(SelectedThemeId, _visualOptions.Sanitize());
        }
        else
        {
            _themeService.ApplyTheme(SelectedTheme);
        }
    }

    private async Task RefreshDiagnosticsAsync(CancellationToken ct)
    {
        if (_notificationDiagnostics is null) return;
        DiagnosticsInfo = await _notificationDiagnostics.GetDiagnosticsAsync(ct).ConfigureAwait(true);
    }

    private async Task RequestNotificationPermissionAsync(CancellationToken ct)
    {
        if (_notificationDiagnostics is null) return;
        DiagnosticsInfo = await _notificationDiagnostics.RequestNotificationPermissionAsync(ct).ConfigureAwait(true);
    }

    private async Task OpenNotificationSettingsAsync(string? channelId, CancellationToken ct)
    {
        if (_notificationDiagnostics is null) return;
        _biometricService?.SuppressNextBackgroundLockOnce();
        DiagnosticsInfo = await _notificationDiagnostics.OpenNotificationSettingsAsync(channelId, ct).ConfigureAwait(true);
    }

    private async Task OpenBatterySettingsAsync(CancellationToken ct)
    {
        if (_notificationDiagnostics is null) return;
        _biometricService?.SuppressNextBackgroundLockOnce();
        DiagnosticsInfo = await _notificationDiagnostics.OpenBatteryOptimizationSettingsAsync(ct).ConfigureAwait(true);
    }

    private async Task SendTestHeadsUpAsync(CancellationToken ct)
    {
        if (_notificationDiagnostics is null) return;
        var (sent, diag) = await _notificationDiagnostics.SendTestHeadsUpNotificationAsync(ct).ConfigureAwait(true);
        DiagnosticsInfo = diag;
        _coordinator?.ShowToast(
            sent ? "Notifikasi uji Heads-Up terkirim." : "Izin notifikasi belum diberikan atau diblokir.",
            sent ? ActivityLogLevel.Success : ActivityLogLevel.Warn);
    }

    private async Task RefreshBiometricStateAsync(CancellationToken ct)
    {
        if (_biometricService is null) return;
        BiometricState = await _biometricService.GetSecurityStateAsync(ct).ConfigureAwait(true);
        SelectedGraceSeconds = BiometricState.ReauthGraceSeconds;
        _lockOnBackground = BiometricState.LockOnBackground;
        OnPropertyChanged(nameof(LockOnBackground));

        var logs = await _biometricService.GetAuditLogsAsync(15, ct).ConfigureAwait(true);
        BiometricAuditLogs.Clear();
        foreach (var l in logs) BiometricAuditLogs.Add(l);
    }

    private async Task PersistLockOnBackgroundAsync(bool value)
    {
        if (_biometricService is null) return;
        try
        {
            var (_, _, st) = await _biometricService.UpdatePolicyAsync(value, SelectedGraceSeconds).ConfigureAwait(true);
            BiometricState = st;
        }
        catch (Exception ex)
        {
            SetError(ex);
        }
    }

    private async Task ToggleBiometricEnabledAsync(string? target, CancellationToken ct)
    {
        if (_biometricService is null || IsBiometricAuthenticating) return;

        var enable = target is null
            ? !IsBiometricEnabled
            : string.Equals(target, "true", StringComparison.OrdinalIgnoreCase);

        IsBiometricAuthenticating = true;
        try
        {
            var (updated, _, msg, st) = await _biometricService
                .SetFingerprintEnabledAsync(enable, LockOnBackground, SelectedGraceSeconds, ct)
                .ConfigureAwait(true);

            BiometricState = st;
            SelectedGraceSeconds = st.ReauthGraceSeconds;
            _lockOnBackground = st.LockOnBackground;
            OnPropertyChanged(nameof(LockOnBackground));

            var logs = await _biometricService.GetAuditLogsAsync(15, ct).ConfigureAwait(true);
            BiometricAuditLogs.Clear();
            foreach (var l in logs) BiometricAuditLogs.Add(l);

            _coordinator?.ShowToast(
                msg,
                updated ? ActivityLogLevel.Success : ActivityLogLevel.Warn);
        }
        finally
        {
            IsBiometricAuthenticating = false;
        }
    }

    private async Task SetGracePeriodAsync(string? secStr, CancellationToken ct)
    {
        if (_biometricService is null || !int.TryParse(secStr, out var sec)) return;
        SelectedGraceSeconds = sec;
        var (_, msg, st) = await _biometricService.UpdatePolicyAsync(LockOnBackground, sec, ct).ConfigureAwait(true);
        BiometricState = st;
        if (!string.IsNullOrEmpty(msg)) _coordinator?.ShowToast(msg, ActivityLogLevel.Info);
    }

    private async Task ToggleLockOnBackgroundAsync(CancellationToken ct)
    {
        if (_biometricService is null) return;
        var next = !_lockOnBackground;
        _lockOnBackground = next;
        OnPropertyChanged(nameof(LockOnBackground));
        var (_, _, st) = await _biometricService.UpdatePolicyAsync(next, SelectedGraceSeconds, ct).ConfigureAwait(true);
        BiometricState = st;
    }

    private async Task LockAppNowAsync(CancellationToken ct)
    {
        if (_biometricService is null) return;
        BiometricState = await _biometricService.LockNowAsync("USER_MANUAL_LOCK", ct).ConfigureAwait(true);
    }

    private async Task OpenBiometricEnrollAsync(CancellationToken ct)
    {
        if (_biometricBridge is not null)
        {
            _biometricService?.SuppressNextBackgroundLockOnce();
            await _biometricBridge.OpenBiometricEnrollSettingsAsync(ct).ConfigureAwait(true);
        }
    }
}
