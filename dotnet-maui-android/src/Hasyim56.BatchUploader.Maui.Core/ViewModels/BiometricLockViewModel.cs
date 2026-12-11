using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class BiometricLockViewModel : BaseViewModel
{
    private readonly IBiometricSecurityService _biometricService;
    private readonly IPlatformBiometricBridge? _platformBridge;
    private readonly ToastAndLogCoordinator? _coordinator;
    private readonly IUiDispatcher _uiDispatcher;

    private BiometricSecurityState? _securityState;
    private BiometricScannerVisualState _visualState = BiometricScannerVisualState.Idle;
    private string _statusMessage = BiometricCopy.Stage1Prompt;
    private string _subMessage = BiometricCopy.Stage1Sub;
    private int _currentStage = 1;
    private bool _isVisible;
    private bool _isLockedOut;
    private bool _needsEnrollment;
    private bool _preserveOutcomeMessage;
    private bool _autoPromptAttemptedForLockCycle;

    public BiometricLockViewModel(
        IBiometricSecurityService biometricService,
        ToastAndLogCoordinator? coordinator = null,
        IPlatformBiometricBridge? platformBridge = null,
        IUiDispatcher? uiDispatcher = null)
    {
        _biometricService = biometricService ?? throw new ArgumentNullException(nameof(biometricService));
        _coordinator = coordinator;
        _platformBridge = platformBridge;
        _uiDispatcher = uiDispatcher ?? InlineUiDispatcher.Instance;

        _biometricService.StateChanged += OnSecurityStateChanged;
        if (_platformBridge is not null)
        {
            _platformBridge.AuthenticationAttemptFeedback += OnAttemptFeedback;
        }

        AuthenticateCommand = new AsyncRelayCommand(AuthenticateCurrentStageAsync, () => CanAuthenticate, SetError);
        AuthenticateWithDeviceCredentialCommand = new AsyncRelayCommand(
            AuthenticateDeviceCredentialAsync,
            () => CanUseDeviceCredentialFallback,
            SetError);
        OpenBiometricEnrollCommand = new AsyncRelayCommand(OpenBiometricEnrollAsync, onError: SetError);
        EmergencyResetCommand = new AsyncRelayCommand(EmergencyResetAsync, onError: SetError);
    }

    public BiometricSecurityState? SecurityState
    {
        get => _securityState;
        private set => SetProperty(ref _securityState, value);
    }

    public BiometricScannerVisualState VisualState
    {
        get => _visualState;
        private set => SetProperty(ref _visualState, value);
    }

    public string StatusMessage
    {
        get => _statusMessage;
        private set => SetProperty(ref _statusMessage, value);
    }

    public string SubMessage
    {
        get => _subMessage;
        private set => SetProperty(ref _subMessage, value);
    }

    public int CurrentStage
    {
        get => _currentStage;
        private set
        {
            if (SetProperty(ref _currentStage, value))
            {
                OnPropertyChanged(nameof(StagePillText));
                OnPropertyChanged(nameof(PrimaryActionLabel));
            }
        }
    }

    public bool IsVisible
    {
        get => _isVisible;
        private set
        {
            if (SetProperty(ref _isVisible, value) && !value)
            {
                _autoPromptAttemptedForLockCycle = false;
                _preserveOutcomeMessage = false;
            }
        }
    }

    public bool IsLockedOut
    {
        get => _isLockedOut;
        private set => SetProperty(ref _isLockedOut, value);
    }

    public bool NeedsEnrollment
    {
        get => _needsEnrollment;
        private set => SetProperty(ref _needsEnrollment, value);
    }

    public bool Stage1Done => SecurityState?.Stage1Completed ?? false;
    public bool Stage2Done => SecurityState?.Stage2Completed ?? false;
    public string StagePillText => $"TAHAP {CurrentStage} / 2";
    public string PrimaryActionLabel => IsBusy
        ? "Memverifikasi..."
        : (CurrentStage == 1 ? "Pindai Sidik Jari" : "Konfirmasi Tahap 2");
    public bool IsTamperLocked => SecurityState?.TamperDetected ?? false;
    public bool CanAuthenticate => !IsBusy && !IsTamperLocked;
    public bool SupportsDeviceCredentialFallback => _platformBridge?.SupportsDeviceCredentialFallback ?? false;
    public bool CanUseDeviceCredentialFallback => SupportsDeviceCredentialFallback && !IsBusy && !IsTamperLocked;

    public AsyncRelayCommand AuthenticateCommand { get; }
    public AsyncRelayCommand AuthenticateWithDeviceCredentialCommand { get; }
    public AsyncRelayCommand OpenBiometricEnrollCommand { get; }
    public AsyncRelayCommand EmergencyResetCommand { get; }

    public async Task RefreshStateAsync(CancellationToken ct = default)
    {
        var state = await _biometricService.GetSecurityStateAsync(ct).ConfigureAwait(false);
        _uiDispatcher.Post(() => ApplyState(state));
    }

    public async Task TriggerAutoPromptIfLockedAsync(CancellationToken ct = default)
    {
        if (!IsVisible || IsBusy || IsTamperLocked || IsLockedOut || NeedsEnrollment || _autoPromptAttemptedForLockCycle)
        {
            return;
        }

        _autoPromptAttemptedForLockCycle = true;
        await Task.Delay(140, ct).ConfigureAwait(true);

        if (!IsVisible || IsBusy || IsTamperLocked)
        {
            return;
        }

        await AuthenticateCurrentStageAsync(ct).ConfigureAwait(true);
    }

    public async Task AuthenticateCurrentStageAsync(CancellationToken ct = default)
    {
        await RunAuthenticationStepAsync(useDeviceCredentialFallback: false, ct).ConfigureAwait(true);
    }

    public async Task AuthenticateDeviceCredentialAsync(CancellationToken ct = default)
    {
        await RunAuthenticationStepAsync(useDeviceCredentialFallback: true, ct).ConfigureAwait(true);
    }

    private async Task RunAuthenticationStepAsync(bool useDeviceCredentialFallback, CancellationToken ct)
    {
        if (IsBusy || IsTamperLocked) return;

        IsBusy = true;
        _preserveOutcomeMessage = false;
        RaiseActionStates();

        VisualState = BiometricScannerVisualState.Scanning;
        StatusMessage = useDeviceCredentialFallback
            ? (CurrentStage == 1 ? "Verifikasi PIN / Sandi (Tahap 1/2)..." : "Konfirmasi PIN / Sandi (Tahap 2/2)...")
            : (CurrentStage == 1 ? "Memindai sensor biometrik (1/2)..." : "Mengonfirmasi sesi akhir (2/2)...");
        SubMessage = useDeviceCredentialFallback
            ? "Masukkan PIN, pola, atau sandi perangkat Android Anda."
            : "Tempelkan jari pada sensor perangkat.";

        var autoContinueStage2 = false;
        try
        {
            var stage = CurrentStage;
            var res = useDeviceCredentialFallback
                ? await _biometricService.AuthenticateDeviceCredentialStepAsync(stage, ct).ConfigureAwait(false)
                : await _biometricService.AuthenticateStepAsync(stage, null, ct).ConfigureAwait(false);

            _uiDispatcher.Post(() =>
            {
                _preserveOutcomeMessage = !res.Verified;
                ApplyState(res.State);

                if (res.Verified)
                {
                    IsLockedOut = false;
                    VisualState = BiometricScannerVisualState.Success;
                    StatusMessage = res.Stage == 1 ? BiometricCopy.Stage2Prompt : BiometricCopy.Success;
                    SubMessage = res.Stage == 1
                        ? BiometricCopy.Stage2Sub
                        : "Sesi dibuka dengan autentikasi biometrik 2-tahap.";

                    if (res.Stage == 2)
                    {
                        _coordinator?.ShowToast(BiometricCopy.Success, ActivityLogLevel.Success);
                        _coordinator?.AddLog("Kunci sidik jari 2-tahap dibuka.", ActivityLogLevel.Success);
                    }
                    else
                    {
                        autoContinueStage2 = !useDeviceCredentialFallback;
                    }
                }
                else if (res.Outcome == "cancelled")
                {
                    VisualState = BiometricScannerVisualState.Cancelled;
                    StatusMessage = BiometricCopy.Cancelled;
                    SubMessage = "Ketuk Pindai Sidik Jari atau gunakan PIN/Sandi perangkat.";
                }
                else if (res.Outcome is "locked_out" or "locked_out_permanent")
                {
                    IsLockedOut = true;
                    VisualState = BiometricScannerVisualState.Error;
                    StatusMessage = string.IsNullOrWhiteSpace(res.Message)
                        ? "Sensor sidik jari terkunci sementara."
                        : res.Message;
                    SubMessage = SupportsDeviceCredentialFallback
                        ? "Gunakan tombol PIN / Sandi Perangkat di bawah untuk membuka kunci."
                        : "Tunggu beberapa saat sebelum mencoba sidik jari kembali.";
                }
                else if (res.Outcome == "timeout")
                {
                    VisualState = BiometricScannerVisualState.Cancelled;
                    StatusMessage = string.IsNullOrWhiteSpace(res.Message)
                        ? "Waktu pemindaian habis."
                        : res.Message;
                    SubMessage = "Ketuk sensor atau tombol Pindai Ulang untuk mencoba lagi.";
                }
                else if (res.Outcome is "none_enrolled" or "no_hardware" or "hw_unavailable" or "security_update_required" or "unsupported")
                {
                    NeedsEnrollment = res.Outcome == "none_enrolled";
                    VisualState = BiometricScannerVisualState.Error;
                    StatusMessage = string.IsNullOrWhiteSpace(res.Message)
                        ? "Sensor biometrik tidak siap."
                        : res.Message;
                    SubMessage = SupportsDeviceCredentialFallback
                        ? "Anda tetap dapat membuka aplikasi memakai PIN / Sandi perangkat."
                        : "Periksa pengaturan keamanan biometrik perangkat Android.";
                }
                else
                {
                    VisualState = BiometricScannerVisualState.Error;
                    StatusMessage = string.IsNullOrWhiteSpace(res.Message) ? BiometricCopy.Failed : res.Message;
                    SubMessage = "Pastikan jari kering dan menempel tepat di sensor.";
                }
            });

            // Smoothly continue from Stage 1 success to Stage 2 prompt on native fingerprint flow
            if (autoContinueStage2)
            {
                await Task.Delay(260, ct).ConfigureAwait(false);
                await RunNextStageOnUiAsync(ct).ConfigureAwait(false);
            }
        }
        finally
        {
            _uiDispatcher.Post(() =>
            {
                IsBusy = false;
                RaiseActionStates();
            });
        }
    }

    private Task RunNextStageOnUiAsync(CancellationToken ct)
    {
        var tcs = new TaskCompletionSource();
        _uiDispatcher.Post(async () =>
        {
            try
            {
                IsBusy = false;
                if (IsVisible && CurrentStage == 2 && !IsTamperLocked)
                {
                    await RunAuthenticationStepAsync(useDeviceCredentialFallback: false, ct).ConfigureAwait(true);
                }
            }
            catch (Exception ex)
            {
                SetError(ex);
            }
            finally
            {
                tcs.TrySetResult();
            }
        });
        return tcs.Task;
    }

    private async Task OpenBiometricEnrollAsync(CancellationToken ct)
    {
        if (_platformBridge is null) return;
        _biometricService.SuppressNextBackgroundLockOnce();
        await _platformBridge.OpenBiometricEnrollSettingsAsync(ct).ConfigureAwait(true);
    }

    private async Task EmergencyResetAsync(CancellationToken ct)
    {
        var state = await _biometricService.EmergencyResetAsync(ct).ConfigureAwait(false);
        _uiDispatcher.Post(() =>
        {
            _preserveOutcomeMessage = false;
            ApplyState(state);
            _coordinator?.ShowToast("Proteksi biometrik direset karena integritas berubah.", ActivityLogLevel.Warn);
        });
    }

    private void OnSecurityStateChanged(object? sender, BiometricSecurityState state)
    {
        _uiDispatcher.Post(() => ApplyState(state));
    }

    private void OnAttemptFeedback(object? sender, string message)
    {
        _uiDispatcher.Post(() =>
        {
            if (IsBusy)
            {
                StatusMessage = string.IsNullOrWhiteSpace(message) ? BiometricCopy.Failed : message;
                SubMessage = "Coba tempelkan jari lagi pada sensor.";
            }
        });
    }

    private void ApplyState(BiometricSecurityState state)
    {
        var wasVisible = IsVisible;
        SecurityState = state;
        var nextVisible = state.Enabled && !state.IsUnlocked;
        if (!wasVisible && nextVisible)
        {
            _autoPromptAttemptedForLockCycle = false;
            _preserveOutcomeMessage = false;
            IsLockedOut = state.Metadata.LockoutUntilMs > DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }
        IsVisible = nextVisible;
        CurrentStage = state.GateState == BiometricGateState.LockedStage2 ? 2 : 1;
        NeedsEnrollment = state.Capability.Status == BiometricCapabilityCode.NoneEnrolled;

        if (!IsBusy && !_preserveOutcomeMessage)
        {
            if (state.TamperDetected)
            {
                VisualState = BiometricScannerVisualState.Error;
                StatusMessage = "Tamper integritas Keystore terdeteksi";
                SubMessage = "Lakukan reset darurat untuk memulihkan akses konfigurasi.";
            }
            else if (state.Capability.Status != BiometricCapabilityCode.Available)
            {
                VisualState = BiometricScannerVisualState.Error;
                StatusMessage = state.Capability.Message;
                SubMessage = SupportsDeviceCredentialFallback
                    ? "Gunakan PIN / Sandi perangkat atau periksa pengaturan biometrik."
                    : "Periksa pengaturan keamanan biometrik pada Android.";
            }
            else if (CurrentStage == 2)
            {
                VisualState = BiometricScannerVisualState.Idle;
                StatusMessage = BiometricCopy.Stage2Prompt;
                SubMessage = BiometricCopy.Stage2Sub;
            }
            else
            {
                VisualState = BiometricScannerVisualState.Idle;
                StatusMessage = BiometricCopy.Stage1Prompt;
                SubMessage = BiometricCopy.Stage1Sub;
            }
        }

        OnPropertyChanged(nameof(Stage1Done));
        OnPropertyChanged(nameof(Stage2Done));
        OnPropertyChanged(nameof(IsTamperLocked));
        RaiseActionStates();
    }

    private void RaiseActionStates()
    {
        OnPropertyChanged(nameof(PrimaryActionLabel));
        OnPropertyChanged(nameof(CanAuthenticate));
        OnPropertyChanged(nameof(SupportsDeviceCredentialFallback));
        OnPropertyChanged(nameof(CanUseDeviceCredentialFallback));
        AuthenticateCommand.RaiseCanExecuteChanged();
        AuthenticateWithDeviceCredentialCommand.RaiseCanExecuteChanged();
    }
}
