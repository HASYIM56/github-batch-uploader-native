using Android.App;
using Android.Content;
using Android.OS;
using Android.Provider;
using Android.Security.Keystore;
using AndroidX.Biometric;
using AndroidX.Core.Content;
using AndroidX.Fragment.App;
using AndroidX.Lifecycle;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Java.Security;
using Javax.Crypto;
using BiometricManager = AndroidX.Biometric.BiometricManager;
using BiometricPrompt = AndroidX.Biometric.BiometricPrompt;

namespace Hasyim56.BatchUploader.Maui.Platforms.Android.Services;

public sealed class AndroidBiometricBridge : IPlatformBiometricBridge
{
    private const string KeyAlias = "hasyim56_maui_bio_aes_v2";
    private readonly SemaphoreSlim _authGate = new(1, 1);
    private readonly object _promptSync = new();
    private BiometricPrompt? _activePrompt;

    public event EventHandler<string>? AuthenticationAttemptFeedback;

    public bool SupportsDeviceCredentialFallback
    {
        get
        {
            var context = global::Android.App.Application.Context;
            if (OperatingSystem.IsAndroidVersionAtLeast(30))
            {
                var mgr = BiometricManager.From(context);
                return mgr.CanAuthenticate(BiometricManager.Authenticators.DeviceCredential) == BiometricManager.BiometricSuccess;
            }

            var keyguard = context.GetSystemService(Context.KeyguardService) as KeyguardManager;
            return keyguard?.IsDeviceSecure ?? false;
        }
    }

    public Task<BiometricCapability> GetCapabilityAsync(CancellationToken ct = default)
    {
        var context = global::Android.App.Application.Context;
        var mgr = BiometricManager.From(context);
        var strongResult = mgr.CanAuthenticate(BiometricManager.Authenticators.BiometricStrong);

        if (strongResult == BiometricManager.BiometricSuccess)
        {
            return Task.FromResult(new BiometricCapability(
                BiometricCapabilityCode.Available,
                true,
                true,
                "Sensor sidik jari aktif & siap (AndroidX BiometricStrong)."));
        }

        // Check weak biometric only as diagnostic hint if strong failed on older hardware
        var mapped = strongResult switch
        {
            BiometricManager.BiometricErrorNoneEnrolled => new BiometricCapability(
                BiometricCapabilityCode.NoneEnrolled,
                true,
                false,
                "Belum ada sidik jari terdaftar di Pengaturan Keamanan Android."),
            BiometricManager.BiometricErrorHwUnavailable => new BiometricCapability(
                BiometricCapabilityCode.HwUnavailable,
                true,
                false,
                "Sensor biometrik sementara tidak tersedia atau sedang digunakan."),
            BiometricManager.BiometricErrorSecurityUpdateRequired => new BiometricCapability(
                BiometricCapabilityCode.SecurityUpdateRequired,
                true,
                false,
                "Pembaruan keamanan Android diperlukan agar biometrik dapat digunakan."),
            BiometricManager.BiometricErrorUnsupported => new BiometricCapability(
                BiometricCapabilityCode.Unsupported,
                false,
                false,
                "Perangkat tidak mendukung autentikasi biometrik AndroidX."),
            _ => new BiometricCapability(
                BiometricCapabilityCode.NoHardware,
                false,
                false,
                "Perangkat tidak memiliki sensor sidik jari aktif.")
        };

        return Task.FromResult(mapped);
    }

    public Task<(bool Verified, string Outcome, string Message)> AuthenticateNativePromptAsync(
        int stage,
        string reason,
        CancellationToken ct = default)
    {
        return AuthenticateInternalAsync(stage, reason, useDeviceCredentialFallback: false, ct);
    }

    public Task<(bool Verified, string Outcome, string Message)> AuthenticateDeviceCredentialFallbackAsync(
        int stage,
        string reason,
        CancellationToken ct = default)
    {
        return AuthenticateInternalAsync(stage, reason, useDeviceCredentialFallback: true, ct);
    }

    private async Task<(bool Verified, string Outcome, string Message)> AuthenticateInternalAsync(
        int stage,
        string reason,
        bool useDeviceCredentialFallback,
        CancellationToken ct)
    {
        if (ct.IsCancellationRequested)
        {
            return (false, "cancelled", BiometricCopy.Cancelled);
        }

        // Brief coalescing wait avoids rapid Stage 1 -> Stage 2 teardown race while blocking concurrent double-taps
        if (!await _authGate.WaitAsync(TimeSpan.FromMilliseconds(250), ct).ConfigureAwait(false))
        {
            return (false, "busy", "Prompt biometrik sedang aktif. Selesaikan prompt yang tampil.");
        }

        try
        {
            if (useDeviceCredentialFallback)
            {
                if (!SupportsDeviceCredentialFallback)
                {
                    return (false, "no_device_credential", "PIN, pola, atau sandi perangkat belum diatur di Pengaturan Android.");
                }
            }
            else
            {
                var cap = await GetCapabilityAsync(ct).ConfigureAwait(false);
                if (cap.Status != BiometricCapabilityCode.Available)
                {
                    var code = cap.Status switch
                    {
                        BiometricCapabilityCode.NoneEnrolled => "none_enrolled",
                        BiometricCapabilityCode.HwUnavailable => "hw_unavailable",
                        BiometricCapabilityCode.SecurityUpdateRequired => "security_update_required",
                        BiometricCapabilityCode.Unsupported => "unsupported",
                        _ => "no_hardware"
                    };
                    return (false, code, cap.Message);
                }
            }

            // Ensure the foreground FragmentActivity has completed resuming so BiometricPrompt attaches reliably
            var resumed = await MainActivity.WaitUntilResumedAsync(1500, ct).ConfigureAwait(false);
            if (!resumed)
            {
                return (false, "unavailable", "Jendela aplikasi belum aktif. Silakan ketuk ulang sensor untuk memindai.");
            }

            var tcs = new TaskCompletionSource<(bool Verified, string Outcome, string Message)>(
                TaskCreationOptions.RunContinuationsAsynchronously);

            using var ctReg = ct.Register(() =>
            {
                CancelActivePromptSafe();
                tcs.TrySetResult((false, "cancelled", BiometricCopy.Cancelled));
            });

            await MainThread.InvokeOnMainThreadAsync(() =>
            {
                try
                {
                    var activity = Microsoft.Maui.ApplicationModel.Platform.CurrentActivity;
                    if (activity is not FragmentActivity fragmentActivity ||
                        fragmentActivity.IsFinishing ||
                        fragmentActivity.IsDestroyed ||
                        fragmentActivity.SupportFragmentManager.IsStateSaved ||
                        !fragmentActivity.Lifecycle.CurrentState.IsAtLeast(AndroidX.Lifecycle.Lifecycle.State.Resumed!))
                    {
                        tcs.TrySetResult((false, "unavailable", "Activity Android belum siap menampilkan prompt biometrik."));
                        return;
                    }

                    var mainExecutor = ContextCompat.GetMainExecutor(fragmentActivity);
                    if (mainExecutor is null)
                    {
                        tcs.TrySetResult((false, "unavailable", "Main executor Android tidak tersedia untuk menampilkan prompt biometrik."));
                        return;
                    }

                    var callback = new AndroidXPromptCallback(
                        tcs,
                        msg => AuthenticationAttemptFeedback?.Invoke(this, msg));

                    var prompt = new BiometricPrompt(fragmentActivity, mainExecutor, callback);
                    lock (_promptSync)
                    {
                        _activePrompt = prompt;
                    }

                    var title = useDeviceCredentialFallback
                        ? "Buka dengan PIN / Sandi"
                        : stage switch
                        {
                            0 => "Aktivasi Kunci Sidik Jari",
                            2 => "Konfirmasi Sidik Jari (2/2)",
                            _ => "Verifikasi Sidik Jari (1/2)"
                        };

                    var promptInfoBuilder = new BiometricPrompt.PromptInfo.Builder()
                        .SetTitle(title)
                        .SetSubtitle("GitHub Batch Uploader")
                        .SetDescription(reason);

                    if (useDeviceCredentialFallback)
                    {
                        if (OperatingSystem.IsAndroidVersionAtLeast(30))
                        {
                            promptInfoBuilder.SetAllowedAuthenticators(BiometricManager.Authenticators.DeviceCredential);
                        }
                        else
                        {
#pragma warning disable CS0618
                            promptInfoBuilder.SetDeviceCredentialAllowed(true);
#pragma warning restore CS0618
                        }

                        prompt.Authenticate(promptInfoBuilder.Build());
                    }
                    else
                    {
                        promptInfoBuilder
                            .SetNegativeButtonText("Batal")
                            .SetConfirmationRequired(true)
                            .SetAllowedAuthenticators(BiometricManager.Authenticators.BiometricStrong);

                        var promptInfo = promptInfoBuilder.Build();
                        var crypto = TryCreateAndroidXCryptoObject();
                        if (crypto is not null)
                        {
                            prompt.Authenticate(promptInfo, crypto);
                        }
                        else
                        {
                            prompt.Authenticate(promptInfo);
                        }
                    }
                }
                catch (Exception ex)
                {
                    tcs.TrySetResult((false, "failed", $"Gagal membuka prompt biometrik: {ex.Message}"));
                }
            }).ConfigureAwait(false);

            return await tcs.Task.ConfigureAwait(false);
        }
        finally
        {
            lock (_promptSync)
            {
                _activePrompt = null;
            }
            _authGate.Release();
        }
    }

    public Task OpenBiometricEnrollSettingsAsync(CancellationToken ct = default)
    {
        return MainThread.InvokeOnMainThreadAsync(() =>
        {
            var activity = Microsoft.Maui.ApplicationModel.Platform.CurrentActivity;
            if (activity is null || activity.IsFinishing || activity.IsDestroyed) return;

            Intent intent;
            if (OperatingSystem.IsAndroidVersionAtLeast(30))
            {
                intent = new Intent(Settings.ActionBiometricEnroll);
                intent.PutExtra(Settings.ExtraBiometricAuthenticatorsAllowed, BiometricManager.Authenticators.BiometricStrong);
            }
            else
            {
                intent = new Intent(Settings.ActionSecuritySettings);
            }
            intent.AddFlags(ActivityFlags.NewTask);
            activity.StartActivity(intent);
        });
    }

    private void CancelActivePromptSafe()
    {
        BiometricPrompt? prompt;
        lock (_promptSync)
        {
            prompt = _activePrompt;
        }
        if (prompt is null) return;

        MainThread.BeginInvokeOnMainThread(() =>
        {
            try
            {
                prompt.CancelAuthentication();
            }
            catch
            {
                // Ignore if already dismissed by FragmentManager
            }
        });
    }

    private static BiometricPrompt.CryptoObject? TryCreateAndroidXCryptoObject()
    {
        if (!OperatingSystem.IsAndroidVersionAtLeast(23))
        {
            return null;
        }

        try
        {
            var keyStore = KeyStore.GetInstance("AndroidKeyStore");
            keyStore?.Load(null);

            void GenerateFreshKey()
            {
                var keyGen = KeyGenerator.GetInstance(KeyProperties.KeyAlgorithmAes, "AndroidKeyStore");
                var specBuilder = new KeyGenParameterSpec.Builder(
                        KeyAlias,
                        KeyStorePurpose.Encrypt | KeyStorePurpose.Decrypt)
                    .SetBlockModes(KeyProperties.BlockModeGcm)
                    .SetEncryptionPaddings(KeyProperties.EncryptionPaddingNone)
                    .SetUserAuthenticationRequired(true);

                if (OperatingSystem.IsAndroidVersionAtLeast(24))
                {
                    specBuilder.SetInvalidatedByBiometricEnrollment(true);
                }

                keyGen?.Init(specBuilder.Build());
                keyGen?.GenerateKey();
            }

            if (keyStore is null || !keyStore.ContainsAlias(KeyAlias))
            {
                GenerateFreshKey();
            }

            var secretKey = keyStore?.GetKey(KeyAlias, null);
            var cipher = Cipher.GetInstance($"{KeyProperties.KeyAlgorithmAes}/{KeyProperties.BlockModeGcm}/{KeyProperties.EncryptionPaddingNone}");
            try
            {
                cipher?.Init(CipherMode.EncryptMode, secretKey);
            }
            catch (KeyPermanentlyInvalidatedException)
            {
                keyStore?.DeleteEntry(KeyAlias);
                GenerateFreshKey();
                secretKey = keyStore?.GetKey(KeyAlias, null);
                cipher?.Init(CipherMode.EncryptMode, secretKey);
            }

            return cipher is not null ? new BiometricPrompt.CryptoObject(cipher) : null;
        }
        catch
        {
            // Fallback cleanly when hardware-backed Keystore cipher is unsupported on emulator/OEM
            return null;
        }
    }

    private sealed class AndroidXPromptCallback(
        TaskCompletionSource<(bool Verified, string Outcome, string Message)> tcs,
        Action<string> onAttemptFeedback) : BiometricPrompt.AuthenticationCallback
    {
#pragma warning disable CS8765
        public override void OnAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result)
        {
            base.OnAuthenticationSucceeded(result);
            tcs.TrySetResult((true, "success", BiometricCopy.Success));
        }

        public override void OnAuthenticationFailed()
        {
            base.OnAuthenticationFailed();
            onAttemptFeedback(BiometricCopy.Failed);
        }

        public override void OnAuthenticationError(int errorCode, Java.Lang.ICharSequence errString)
        {
            base.OnAuthenticationError(errorCode, errString);
            var nativeText = errString?.ToString();

            var mapped = errorCode switch
            {
                BiometricPrompt.ErrorCanceled or BiometricPrompt.ErrorUserCanceled or BiometricPrompt.ErrorNegativeButton =>
                    ("cancelled", BiometricCopy.Cancelled),
                BiometricPrompt.ErrorTimeout =>
                    ("timeout", "Waktu pemindaian sidik jari habis. Silakan coba lagi."),
                BiometricPrompt.ErrorLockout =>
                    ("locked_out", string.IsNullOrWhiteSpace(nativeText)
                        ? "Terlalu banyak percobaan gagal. Sensor biometrik terkunci sementara (~30 detik)."
                        : nativeText!),
                BiometricPrompt.ErrorLockoutPermanent =>
                    ("locked_out_permanent", "Sensor biometrik terkunci permanen oleh sistem Android. Gunakan PIN / Sandi perangkat."),
                BiometricPrompt.ErrorNoBiometrics =>
                    ("none_enrolled", "Belum ada sidik jari terdaftar di Pengaturan Android."),
                BiometricPrompt.ErrorNoDeviceCredential =>
                    ("no_device_credential", "PIN / Pola / Sandi perangkat belum dikonfigurasi di Android."),
                BiometricPrompt.ErrorHwUnavailable =>
                    ("hw_unavailable", string.IsNullOrWhiteSpace(nativeText)
                        ? "Sensor sidik jari sementara tidak tersedia atau sibuk."
                        : nativeText!),
                BiometricPrompt.ErrorHwNotPresent =>
                    ("no_hardware", "Perangkat tidak memiliki sensor biometrik."),
                BiometricPrompt.ErrorSecurityUpdateRequired =>
                    ("security_update_required", "Pembaruan keamanan Android diperlukan untuk autentikasi biometrik."),
                _ =>
                    ("failed", string.IsNullOrWhiteSpace(nativeText) ? BiometricCopy.Failed : nativeText!)
            };

            tcs.TrySetResult((false, mapped.Item1, mapped.Item2));
        }
#pragma warning restore CS8765
    }
}
