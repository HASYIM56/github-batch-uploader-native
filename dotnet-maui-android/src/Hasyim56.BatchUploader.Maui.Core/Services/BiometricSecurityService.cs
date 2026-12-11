using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hasyim56.BatchUploader.Maui.Core.Models;

namespace Hasyim56.BatchUploader.Maui.Core.Services;

public sealed class BiometricSecurityService : IBiometricSecurityService
{
    private readonly IPlatformBiometricBridge _platformBridge;
    private readonly string _stateFilePath;
    private readonly string _auditFilePath;
    private readonly string _hmacKeyPath;
    private readonly object _sync = new();

    private PersistedBioConfig _config = new();
    private List<BiometricAuditEvent> _auditLogs = [];
    private bool _stage1Verified;
    private bool _unlocked = true;
    private bool _tamperDetected;
    private string _lastLockReason = "PROTECTION_DISABLED";
    private long _backgroundedAtMs;
    private long _lockoutUntilMs;
    private int _promptInFlightCount;
    private int _externalActivityCount;
    private bool _suppressNextBackgroundCycle;

    public event EventHandler<BiometricSecurityState>? StateChanged;

    public bool IsSuppressingBackgroundLock
    {
        get
        {
            lock (_sync)
            {
                return _promptInFlightCount > 0 || _externalActivityCount > 0 || _suppressNextBackgroundCycle;
            }
        }
    }

    public BiometricSecurityService(IPlatformBiometricBridge platformBridge, string storageDirectory)
    {
        _platformBridge = platformBridge ?? throw new ArgumentNullException(nameof(platformBridge));
        ArgumentException.ThrowIfNullOrWhiteSpace(storageDirectory);
        Directory.CreateDirectory(storageDirectory);
        _stateFilePath = Path.Combine(storageDirectory, "biometric_security_config.json");
        _auditFilePath = Path.Combine(storageDirectory, "biometric_audit_log.json");
        _hmacKeyPath = Path.Combine(storageDirectory, "biometric_integrity.key");

        LoadPersistedState();
        ApplyBootLock();
    }

    public void BeginExternalSystemActivity()
    {
        lock (_sync)
        {
            _externalActivityCount++;
        }
    }

    public void EndExternalSystemActivity()
    {
        lock (_sync)
        {
            if (_externalActivityCount > 0)
            {
                _externalActivityCount--;
            }
            _backgroundedAtMs = 0;
        }
    }

    public void SuppressNextBackgroundLockOnce()
    {
        lock (_sync)
        {
            _suppressNextBackgroundCycle = true;
            _backgroundedAtMs = 0;
        }
    }

    public async Task<BiometricSecurityState> GetSecurityStateAsync(CancellationToken ct = default)
    {
        var cap = await _platformBridge.GetCapabilityAsync(ct).ConfigureAwait(false);
        return BuildSnapshot(cap);
    }

    public Task<BiometricAuthStepResponse> AuthenticateStepAsync(
        int stage,
        string? simulatedOutcome = null,
        CancellationToken ct = default)
    {
        return AuthenticateCoreAsync(stage, useDeviceCredentialFallback: false, simulatedOutcome, ct);
    }

    public Task<BiometricAuthStepResponse> AuthenticateDeviceCredentialStepAsync(
        int stage,
        CancellationToken ct = default)
    {
        return AuthenticateCoreAsync(stage, useDeviceCredentialFallback: true, simulatedOutcome: null, ct);
    }

    private async Task<BiometricAuthStepResponse> AuthenticateCoreAsync(
        int stage,
        bool useDeviceCredentialFallback,
        string? simulatedOutcome,
        CancellationToken ct)
    {
        var safeStage = stage == 2 ? 2 : 1;
        var cap = await _platformBridge.GetCapabilityAsync(ct).ConfigureAwait(false);

        if (!useDeviceCredentialFallback && cap.Status != BiometricCapabilityCode.Available)
        {
            var blocked = BuildSnapshot(cap);
            return new BiometricAuthStepResponse(false, safeStage, cap.Status.ToString().ToLowerInvariant(), cap.Message, blocked);
        }

        if (useDeviceCredentialFallback && !_platformBridge.SupportsDeviceCredentialFallback)
        {
            var blocked = BuildSnapshot(cap);
            return new BiometricAuthStepResponse(false, safeStage, "unsupported", "PIN / Sandi perangkat belum dikonfigurasi pada perangkat ini.", blocked);
        }

        bool stage1Ready;
        lock (_sync)
        {
            stage1Ready = _stage1Verified;
        }

        if (safeStage == 2 && !stage1Ready)
        {
            var errState = BuildSnapshot(cap);
            return new BiometricAuthStepResponse(false, 2, "stage_1_required", "Verifikasi Tahap 1 wajib diselesaikan terlebih dahulu.", errState);
        }

        bool verified;
        string outcome;
        string message;

        if (!string.IsNullOrWhiteSpace(simulatedOutcome))
        {
            (verified, outcome, message) = simulatedOutcome switch
            {
                "cancelled" => (false, "cancelled", BiometricCopy.Cancelled),
                "failed" => (false, "failed", BiometricCopy.Failed),
                "timeout" => (false, "timeout", "Waktu pemindaian sidik jari habis. Silakan coba lagi."),
                "locked_out" => (false, "locked_out", "Terlalu banyak percobaan gagal. Sensor biometrik terkunci sementara."),
                _ => (true, "success", BiometricCopy.Success)
            };
        }
        else
        {
            var reason = useDeviceCredentialFallback
                ? (safeStage == 1
                    ? "Verifikasi PIN/Pola/Sandi perangkat (Tahap 1/2)"
                    : "Konfirmasi PIN/Pola/Sandi perangkat (Tahap 2/2)")
                : (safeStage == 1
                    ? "Verifikasi Tahap 1/2 untuk membuka Batch Uploader"
                    : "Konfirmasi Tahap 2/2 untuk otorisasi penuh sesi");

            lock (_sync)
            {
                _promptInFlightCount++;
            }

            try
            {
                (verified, outcome, message) = useDeviceCredentialFallback
                    ? await _platformBridge.AuthenticateDeviceCredentialFallbackAsync(safeStage, reason, ct).ConfigureAwait(false)
                    : await _platformBridge.AuthenticateNativePromptAsync(safeStage, reason, ct).ConfigureAwait(false);
            }
            finally
            {
                lock (_sync)
                {
                    if (_promptInFlightCount > 0)
                    {
                        _promptInFlightCount--;
                    }
                    _backgroundedAtMs = 0;
                }
            }
        }

        if (!verified)
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            lock (_sync)
            {
                if (outcome is "failed" or "locked_out" or "locked_out_permanent")
                {
                    _config.FailedAttemptCount++;
                    _config.TotalFailedAttempts++;
                    _config.LastEventCode = outcome == "failed" ? "AUTH_FAILED" : "AUTH_LOCKOUT";
                    if (outcome == "locked_out")
                    {
                        _lockoutUntilMs = now + 30_000;
                    }
                    else if (outcome == "locked_out_permanent")
                    {
                        _lockoutUntilMs = now + 300_000;
                    }
                    SaveConfigLocked();
                }

                var auditCode = outcome switch
                {
                    "cancelled" => "AUTH_CANCELLED",
                    "timeout" => "AUTH_TIMEOUT",
                    "locked_out" or "locked_out_permanent" => "AUTH_LOCKOUT",
                    "unavailable" or "hw_unavailable" or "no_hardware" or "none_enrolled" or "busy" => "AUTH_UNAVAILABLE",
                    _ => "AUTH_FAILED"
                };
                AppendAuditLocked(auditCode, safeStage, outcome, message);
            }

            var failState = BuildSnapshot(cap);
            StateChanged?.Invoke(this, failState);
            return new BiometricAuthStepResponse(false, safeStage, outcome, message, failState);
        }

        lock (_sync)
        {
            _config.FailedAttemptCount = 0;
            _lockoutUntilMs = 0;
            _backgroundedAtMs = 0;
            _config.LastAuthStageCompleted = safeStage;
            if (safeStage == 1)
            {
                _stage1Verified = true;
                _config.LastEventCode = useDeviceCredentialFallback ? "AUTH_CREDENTIAL_STAGE_1_OK" : "AUTH_STAGE_1_OK";
                AppendAuditLocked(
                    _config.LastEventCode,
                    1,
                    "success",
                    useDeviceCredentialFallback
                        ? "Verifikasi PIN/Sandi perangkat tahap 1 berhasil."
                        : "Verifikasi sidik jari tahap 1 berhasil.");
            }
            else
            {
                _unlocked = true;
                _tamperDetected = false;
                _lastLockReason = useDeviceCredentialFallback ? "AUTHENTICATED_CREDENTIAL" : "AUTHENTICATED";
                _config.LastAuthEpochMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                _config.TotalSuccessfulUnlocks++;
                _config.LastEventCode = useDeviceCredentialFallback ? "AUTH_CREDENTIAL_STAGE_2_OK" : "AUTH_STAGE_2_OK";
                AppendAuditLocked(
                    _config.LastEventCode,
                    2,
                    "success",
                    useDeviceCredentialFallback
                        ? "Verifikasi PIN/Sandi perangkat berhasil (2 tahap selesai)."
                        : "Verifikasi sidik jari berhasil (2 tahap selesai).");
            }
            SaveConfigLocked();
        }

        var okState = BuildSnapshot(cap);
        StateChanged?.Invoke(this, okState);
        return new BiometricAuthStepResponse(true, safeStage, "success", BiometricCopy.Success, okState);
    }

    public async Task<(bool Updated, string Outcome, string Message, BiometricSecurityState State)> SetFingerprintEnabledAsync(
        bool enabled,
        bool? lockOnBackground = null,
        int? reauthGraceSeconds = null,
        CancellationToken ct = default)
    {
        var cap = await _platformBridge.GetCapabilityAsync(ct).ConfigureAwait(false);
        if (enabled && cap.Status != BiometricCapabilityCode.Available)
        {
            var blockedState = BuildSnapshot(cap);
            lock (_sync)
            {
                AppendAuditLocked("ENABLE_BLOCKED_UNAVAILABLE", 0, cap.Status.ToString().ToLowerInvariant(), cap.Message);
            }
            StateChanged?.Invoke(this, blockedState);
            return (false, cap.Status.ToString().ToLowerInvariant(), cap.Message, blockedState);
        }

        bool currentlyEnabled;
        lock (_sync)
        {
            currentlyEnabled = _config.Enabled;
        }

        if (enabled && !currentlyEnabled)
        {
            bool verified;
            string outcome;
            string authMessage;

            lock (_sync)
            {
                _promptInFlightCount++;
            }

            try
            {
                (verified, outcome, authMessage) = await _platformBridge
                    .AuthenticateNativePromptAsync(0, "Verifikasi sidik jari untuk mengaktifkan kunci biometrik", ct)
                    .ConfigureAwait(false);
            }
            finally
            {
                lock (_sync)
                {
                    if (_promptInFlightCount > 0)
                    {
                        _promptInFlightCount--;
                    }
                    _backgroundedAtMs = 0;
                }
            }

            if (!verified)
            {
                var safeOutcome = string.IsNullOrWhiteSpace(outcome) ? "cancelled" : outcome;
                var safeMessage = string.IsNullOrWhiteSpace(authMessage) ? BiometricCopy.Cancelled : authMessage;
                lock (_sync)
                {
                    AppendAuditLocked(
                        safeOutcome == "cancelled" ? "ENABLE_AUTH_CANCELLED" : "ENABLE_AUTH_FAILED",
                        0,
                        safeOutcome,
                        safeMessage);
                }

                var preservedState = BuildSnapshot(cap);
                StateChanged?.Invoke(this, preservedState);
                return (false, safeOutcome, safeMessage, preservedState);
            }
        }

        lock (_sync)
        {
            _config.Enabled = enabled;
            if (lockOnBackground.HasValue) _config.LockOnBackground = lockOnBackground.Value;
            if (reauthGraceSeconds.HasValue) _config.ReauthGraceSeconds = Math.Clamp(reauthGraceSeconds.Value, 0, 600);
            _config.LastEventCode = enabled ? "CONFIG_ENABLED" : "CONFIG_DISABLED";
            if (enabled)
            {
                _config.LastAuthEpochMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            }
            _lockoutUntilMs = 0;
            _backgroundedAtMs = 0;
            _stage1Verified = true;
            _unlocked = true;
            _lastLockReason = enabled ? "AUTHENTICATED" : "PROTECTION_DISABLED";
            SaveConfigLocked();
            AppendAuditLocked(
                _config.LastEventCode,
                0,
                "success",
                enabled ? "Perlindungan sidik jari 2-tahap diaktifkan." : "Perlindungan sidik jari dinonaktifkan.");
        }

        var state = BuildSnapshot(cap);
        StateChanged?.Invoke(this, state);
        return (true, "success", enabled ? "Perlindungan sidik jari 2-tahap diaktifkan." : "Perlindungan sidik jari dinonaktifkan.", state);
    }

    public async Task<(bool Updated, string? Message, BiometricSecurityState State)> UpdatePolicyAsync(
        bool? lockOnBackground = null,
        int? reauthGraceSeconds = null,
        CancellationToken ct = default)
    {
        var cap = await _platformBridge.GetCapabilityAsync(ct).ConfigureAwait(false);
        lock (_sync)
        {
            if (lockOnBackground.HasValue) _config.LockOnBackground = lockOnBackground.Value;
            if (reauthGraceSeconds.HasValue) _config.ReauthGraceSeconds = Math.Clamp(reauthGraceSeconds.Value, 0, 600);
            _config.LastEventCode = "POLICY_UPDATED";
            SaveConfigLocked();
            AppendAuditLocked("POLICY_UPDATED", 0, "success", "Kebijakan keamanan biometrik diperbarui.");
        }

        var state = BuildSnapshot(cap);
        StateChanged?.Invoke(this, state);
        return (true, "Kebijakan diperbarui.", state);
    }

    public async Task<BiometricSecurityState> LockNowAsync(string reason = "USER_LOCK", CancellationToken ct = default)
    {
        var cap = await _platformBridge.GetCapabilityAsync(ct).ConfigureAwait(false);
        lock (_sync)
        {
            _stage1Verified = false;
            _unlocked = false;
            _backgroundedAtMs = 0;
            _lastLockReason = reason;
            _config.LastEventCode = "SESSION_LOCKED";
            SaveConfigLocked();
            AppendAuditLocked("SESSION_LOCKED", 0, "locked", $"Sesi dikunci ({reason}).");
        }

        var state = BuildSnapshot(cap);
        StateChanged?.Invoke(this, state);
        return state;
    }

    public Task HandleAppBackgroundedAsync(CancellationToken ct = default)
    {
        lock (_sync)
        {
            if (_promptInFlightCount > 0 || _externalActivityCount > 0 || _suppressNextBackgroundCycle)
            {
                return Task.CompletedTask;
            }
            _backgroundedAtMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }
        return Task.CompletedTask;
    }

    public async Task HandleAppResumedAsync(CancellationToken ct = default)
    {
        bool shouldLock;
        lock (_sync)
        {
            if (_promptInFlightCount > 0 || _externalActivityCount > 0 || _suppressNextBackgroundCycle)
            {
                _suppressNextBackgroundCycle = false;
                _backgroundedAtMs = 0;
                return;
            }

            if (!_config.Enabled || !_config.LockOnBackground || !_unlocked)
            {
                _backgroundedAtMs = 0;
                return;
            }

            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var elapsedSec = _backgroundedAtMs > 0 ? (now - _backgroundedAtMs) / 1000.0 : 0.0;
            _backgroundedAtMs = 0;
            shouldLock = elapsedSec > _config.ReauthGraceSeconds;
        }

        if (shouldLock)
        {
            await LockNowAsync("BACKGROUND_TIMEOUT", ct).ConfigureAwait(false);
        }
    }

    public Task<IReadOnlyList<BiometricAuditEvent>> GetAuditLogsAsync(int limit = 20, CancellationToken ct = default)
    {
        lock (_sync)
        {
            return Task.FromResult<IReadOnlyList<BiometricAuditEvent>>(_auditLogs.Take(Math.Clamp(limit, 1, 50)).ToList());
        }
    }

    public async Task<BiometricSecurityState> EmergencyResetAsync(CancellationToken ct = default)
    {
        var cap = await _platformBridge.GetCapabilityAsync(ct).ConfigureAwait(false);
        lock (_sync)
        {
            _config.Enabled = false;
            _config.FailedAttemptCount = 0;
            _config.LastEventCode = "EMERGENCY_RESET";
            _lockoutUntilMs = 0;
            _backgroundedAtMs = 0;
            _stage1Verified = true;
            _unlocked = true;
            _tamperDetected = false;
            _lastLockReason = "EMERGENCY_RESET";
            SaveConfigLocked();
            AppendAuditLocked("EMERGENCY_RESET", 0, "reset", "Proteksi biometrik direset ke default.");
        }

        var state = BuildSnapshot(cap);
        StateChanged?.Invoke(this, state);
        return state;
    }

    private BiometricSecurityState BuildSnapshot(BiometricCapability cap)
    {
        lock (_sync)
        {
            var isUnlocked = (!_config.Enabled || _unlocked) && !_tamperDetected;
            var gate = _tamperDetected
                ? BiometricGateState.TamperLocked
                : isUnlocked
                    ? BiometricGateState.Unlocked
                    : _stage1Verified
                        ? BiometricGateState.LockedStage2
                        : BiometricGateState.LockedStage1;

            return new BiometricSecurityState(
                Enabled: _config.Enabled,
                RequireTwoStep: true,
                LockOnBackground: _config.LockOnBackground,
                ReauthGraceSeconds: _config.ReauthGraceSeconds,
                KeystoreKeyAlias: "hasyim56_bio_hmac_v1",
                KeystoreKeyPresent: File.Exists(_hmacKeyPath),
                IntegrityValid: !_tamperDetected,
                TamperDetected: _tamperDetected,
                StorageEngine: "maui-keystore-hmac-store",
                GateState: gate,
                IsUnlocked: isUnlocked,
                Stage1Completed: isUnlocked || _stage1Verified,
                Stage2Completed: isUnlocked,
                LastLockReason: _lastLockReason,
                Capability: cap,
                Metadata: new BiometricMetadata(
                    LastAuthEpochMs: _config.LastAuthEpochMs,
                    LastAuthStageCompleted: _config.LastAuthStageCompleted,
                    FailedAttemptCount: _config.FailedAttemptCount,
                    LockoutUntilMs: _lockoutUntilMs,
                    DeviceCapabilityCode: cap.Status.ToString().ToUpperInvariant(),
                    TotalSuccessfulUnlocks: _config.TotalSuccessfulUnlocks,
                    TotalFailedAttempts: _config.TotalFailedAttempts,
                    TamperEventsDetected: _config.TamperEventsDetected,
                    LastEventCode: _config.LastEventCode));
        }
    }

    private void ApplyBootLock()
    {
        lock (_sync)
        {
            if (_config.Enabled || _tamperDetected)
            {
                _stage1Verified = false;
                _unlocked = false;
                _lastLockReason = _tamperDetected ? "TAMPER_DETECTED" : "APP_BOOT";
            }
            else
            {
                _stage1Verified = true;
                _unlocked = true;
                _lastLockReason = "PROTECTION_DISABLED";
            }
        }
    }

    private byte[] GetOrCreateHmacKey()
    {
        if (File.Exists(_hmacKeyPath))
        {
            var b64 = File.ReadAllText(_hmacKeyPath, Encoding.UTF8).Trim();
            if (!string.IsNullOrEmpty(b64))
            {
                return Convert.FromBase64String(b64);
            }
        }
        var key = RandomNumberGenerator.GetBytes(32);
        File.WriteAllText(_hmacKeyPath, Convert.ToBase64String(key), Encoding.UTF8);
        return key;
    }

    private string ComputeHmac(PersistedBioConfig cfg)
    {
        var payload = $"{cfg.Enabled}|{cfg.LockOnBackground}|{cfg.ReauthGraceSeconds}|{cfg.TotalSuccessfulUnlocks}|{cfg.TotalFailedAttempts}";
        var key = GetOrCreateHmacKey();
        using var hmac = new HMACSHA256(key);
        return Convert.ToHexString(hmac.ComputeHash(Encoding.UTF8.GetBytes(payload)));
    }

    private void LoadPersistedState()
    {
        lock (_sync)
        {
            if (File.Exists(_stateFilePath))
            {
                try
                {
                    var envelope = JsonSerializer.Deserialize<PersistedBioEnvelope>(File.ReadAllText(_stateFilePath));
                    if (envelope?.Config is not null)
                    {
                        var expected = ComputeHmac(envelope.Config);
                        if (!string.Equals(expected, envelope.HmacSignature, StringComparison.OrdinalIgnoreCase))
                        {
                            _tamperDetected = true;
                            envelope.Config.TamperEventsDetected++;
                            envelope.Config.LastEventCode = "TAMPER_ALERT";
                        }
                        _config = envelope.Config;
                    }
                }
                catch
                {
                    _config = new PersistedBioConfig();
                }
            }

            if (File.Exists(_auditFilePath))
            {
                try
                {
                    _auditLogs = JsonSerializer.Deserialize<List<BiometricAuditEvent>>(File.ReadAllText(_auditFilePath)) ?? [];
                }
                catch
                {
                    _auditLogs = [];
                }
            }
        }
    }

    private void SaveConfigLocked()
    {
        var envelope = new PersistedBioEnvelope
        {
            Config = _config,
            HmacSignature = ComputeHmac(_config)
        };
        File.WriteAllText(_stateFilePath, JsonSerializer.Serialize(envelope, new JsonSerializerOptions { WriteIndented = true }));
    }

    private void AppendAuditLocked(string code, int stage, string outcome, string message)
    {
        var entry = new BiometricAuditEvent(
            Id: $"bio-{Guid.NewGuid():N}"[..16],
            TimestampMs: DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            EventCode: code,
            Stage: stage,
            Outcome: outcome,
            Message: message);
        _auditLogs.Insert(0, entry);
        if (_auditLogs.Count > 50)
        {
            _auditLogs = _auditLogs.Take(50).ToList();
        }
        File.WriteAllText(_auditFilePath, JsonSerializer.Serialize(_auditLogs));
    }

    private sealed class PersistedBioConfig
    {
        public bool Enabled { get; set; }
        public bool LockOnBackground { get; set; } = true;
        public int ReauthGraceSeconds { get; set; }
        public long LastAuthEpochMs { get; set; }
        public int LastAuthStageCompleted { get; set; }
        public int FailedAttemptCount { get; set; }
        public int TotalSuccessfulUnlocks { get; set; }
        public int TotalFailedAttempts { get; set; }
        public int TamperEventsDetected { get; set; }
        public string LastEventCode { get; set; } = "INIT";
    }

    private sealed class PersistedBioEnvelope
    {
        public PersistedBioConfig Config { get; set; } = new();
        public string HmacSignature { get; set; } = string.Empty;
    }
}
