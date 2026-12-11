namespace Hasyim56.BatchUploader.Maui.Core.Models;

public enum BiometricCapabilityCode
{
    Available,
    NoHardware,
    HwUnavailable,
    NoneEnrolled,
    SecurityUpdateRequired,
    Unsupported
}

public enum BiometricGateState
{
    Unlocked,
    LockedStage1,
    LockedStage2,
    TamperLocked
}

public enum BiometricScannerVisualState
{
    Idle,
    Scanning,
    Success,
    Error,
    Cancelled
}

public sealed record BiometricCapability(
    BiometricCapabilityCode Status,
    bool IsSupported,
    bool IsEnrolled,
    string Message);

public sealed record BiometricMetadata(
    long LastAuthEpochMs,
    int LastAuthStageCompleted,
    int FailedAttemptCount,
    long LockoutUntilMs,
    string DeviceCapabilityCode,
    int TotalSuccessfulUnlocks,
    int TotalFailedAttempts,
    int TamperEventsDetected,
    string LastEventCode);

public sealed record BiometricSecurityState(
    bool Enabled,
    bool RequireTwoStep,
    bool LockOnBackground,
    int ReauthGraceSeconds,
    string KeystoreKeyAlias,
    bool KeystoreKeyPresent,
    bool IntegrityValid,
    bool TamperDetected,
    string StorageEngine,
    BiometricGateState GateState,
    bool IsUnlocked,
    bool Stage1Completed,
    bool Stage2Completed,
    string LastLockReason,
    BiometricCapability Capability,
    BiometricMetadata Metadata);

public sealed record BiometricAuthStepResponse(
    bool Verified,
    int Stage,
    string Outcome,
    string Message,
    BiometricSecurityState State);

public sealed record BiometricAuditEvent(
    string Id,
    long TimestampMs,
    string EventCode,
    int Stage,
    string Outcome,
    string Message,
    string? DeviceInfo = null);

public static class BiometricCopy
{
    public const string HeaderMessage = "Aplikasi ini dilindungi dengan sidik jari. Gunakan sidik jari Anda untuk verifikasi.";
    public const string PlaceFinger = "Letakkan jari Anda pada sensor sidik jari";
    public const string Success = "Verifikasi sidik jari berhasil";
    public const string Failed = "Sidik jari tidak dikenali. Silakan coba kembali";
    public const string Cancelled = "Autentikasi dibatalkan";
    public const string Stage1DoneContinueStage2 = "Tahap 1 selesai. Lanjutkan konfirmasi sidik jari Tahap 2.";
    public const string Stage1Prompt = "Letakkan jari Anda pada sensor sidik jari (Tahap 1/2)";
    public const string Stage1Sub = "Sentuh sensor biometrik untuk memulai sesi.";
    public const string Stage2Prompt = Stage1DoneContinueStage2;
    public const string Stage2Sub = "Konfirmasi ulang sidik jari untuk membuka akses penuh.";
}
