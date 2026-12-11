using Android.App;
using Android.Content;
using Android.Content.PM;
using Android.OS;
using Android.Provider;
using AndroidX.Core.App;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Platforms.Android.Services;

public sealed class AndroidNotificationDiagnosticsService : INotificationDiagnosticsService
{
    public const string AlertsChannelId = "maui_octokit_alerts_v1";
    public const string StatusChannelId = "maui_octokit_status_v1";
    public const string ProgressChannelId = AndroidBatchForegroundService.ChannelId;

    public Task<NotificationDiagnosticsInfo> GetDiagnosticsAsync(CancellationToken ct = default)
    {
        EnsureChannels();
        var ctx = global::Android.App.Application.Context;
        var sdk = (int)Build.VERSION.SdkInt;

        var postGranted = !OperatingSystem.IsAndroidVersionAtLeast(33) ||
            ctx.CheckSelfPermission(global::Android.Manifest.Permission.PostNotifications) == Permission.Granted;

        var areEnabled = NotificationManagerCompat.From(ctx)?.AreNotificationsEnabled() ?? true;
        var mgr = ctx.GetSystemService(Context.NotificationService) as NotificationManager;

        var alertsImp = 4;
        var statusImp = 3;
        var progImp = 3;
        var dndActive = false;

        if (OperatingSystem.IsAndroidVersionAtLeast(26) && mgr is not null)
        {
            alertsImp = (int)(mgr.GetNotificationChannel(AlertsChannelId)?.Importance ?? NotificationImportance.High);
            statusImp = (int)(mgr.GetNotificationChannel(StatusChannelId)?.Importance ?? NotificationImportance.Default);
            progImp = (int)(mgr.GetNotificationChannel(ProgressChannelId)?.Importance ?? NotificationImportance.Default);
            dndActive = mgr.CurrentInterruptionFilter is InterruptionFilter.Priority or InterruptionFilter.Alarms or InterruptionFilter.None;
        }

        var pm = ctx.GetSystemService(Context.PowerService) as PowerManager;
        var ignoringBattery = !OperatingSystem.IsAndroidVersionAtLeast(23) || (pm?.IsIgnoringBatteryOptimizations(ctx.PackageName) ?? false);

        var headsUpReady = postGranted && areEnabled && alertsImp >= 4 && !dndActive;
        var summary = headsUpReady
            ? "Heads-Up banner & Foreground Sync siap 100%."
            : !postGranted
                ? "Izin POST_NOTIFICATIONS belum diberikan."
                : !areEnabled
                    ? "Notifikasi aplikasi dinonaktifkan di Pengaturan Android."
                    : alertsImp < 4
                        ? "Importance channel Alerts perlu diset ke High/Urgent untuk banner pop-up."
                        : "Mode Do Not Disturb sedang aktif.";

        return Task.FromResult(new NotificationDiagnosticsInfo(
            SdkInt: sdk,
            PostNotificationsGranted: postGranted,
            AreNotificationsEnabled: areEnabled,
            AlertsChannelImportance: alertsImp,
            StatusChannelImportance: statusImp,
            ProgressChannelImportance: progImp,
            DndActive: dndActive,
            IgnoringBatteryOptimizations: ignoringBattery,
            HeadsUpReady: headsUpReady,
            StatusSummary: summary,
            Manufacturer: Build.Manufacturer ?? "Android"));
    }

    public async Task<NotificationDiagnosticsInfo> RequestNotificationPermissionAsync(CancellationToken ct = default)
    {
        if (OperatingSystem.IsAndroidVersionAtLeast(33))
        {
            await MainThread.InvokeOnMainThreadAsync(() =>
            {
                if (!OperatingSystem.IsAndroidVersionAtLeast(33)) return;
                var activity = Microsoft.Maui.ApplicationModel.Platform.CurrentActivity;
                if (activity is not null &&
                    activity.CheckSelfPermission(global::Android.Manifest.Permission.PostNotifications) != Permission.Granted)
                {
                    activity.RequestPermissions([global::Android.Manifest.Permission.PostNotifications], 4010);
                }
            }).ConfigureAwait(false);
            await Task.Delay(450, ct).ConfigureAwait(false);
        }
        return await GetDiagnosticsAsync(ct).ConfigureAwait(false);
    }

    public async Task<NotificationDiagnosticsInfo> OpenNotificationSettingsAsync(string? channelId = null, CancellationToken ct = default)
    {
        await MainThread.InvokeOnMainThreadAsync(() =>
        {
            var ctx = global::Android.App.Application.Context;
            Intent intent;
            if (!string.IsNullOrWhiteSpace(channelId) && OperatingSystem.IsAndroidVersionAtLeast(26))
            {
                intent = new Intent(Settings.ActionChannelNotificationSettings);
                intent.PutExtra(Settings.ExtraAppPackage, ctx.PackageName);
                intent.PutExtra(Settings.ExtraChannelId, channelId);
            }
            else if (OperatingSystem.IsAndroidVersionAtLeast(26))
            {
                intent = new Intent(Settings.ActionAppNotificationSettings);
                intent.PutExtra(Settings.ExtraAppPackage, ctx.PackageName);
            }
            else
            {
                intent = new Intent(Settings.ActionApplicationDetailsSettings);
                intent.SetData(global::Android.Net.Uri.Parse($"package:{ctx.PackageName}"));
            }
            intent.AddFlags(ActivityFlags.NewTask);
            ctx.StartActivity(intent);
        }).ConfigureAwait(false);

        return await GetDiagnosticsAsync(ct).ConfigureAwait(false);
    }

    public async Task<NotificationDiagnosticsInfo> OpenBatteryOptimizationSettingsAsync(CancellationToken ct = default)
    {
        await MainThread.InvokeOnMainThreadAsync(() =>
        {
            var ctx = global::Android.App.Application.Context;
            var intent = new Intent(Settings.ActionIgnoreBatteryOptimizationSettings);
            intent.AddFlags(ActivityFlags.NewTask);
            ctx.StartActivity(intent);
        }).ConfigureAwait(false);

        return await GetDiagnosticsAsync(ct).ConfigureAwait(false);
    }

    public async Task<(bool Sent, NotificationDiagnosticsInfo Diagnostics)> SendTestHeadsUpNotificationAsync(CancellationToken ct = default)
    {
        var diag = await GetDiagnosticsAsync(ct).ConfigureAwait(false);
        if (!diag.PostNotificationsGranted || !diag.AreNotificationsEnabled)
        {
            return (false, diag);
        }

        EnsureChannels();
        var ctx = global::Android.App.Application.Context;
        var builder = new NotificationCompat.Builder(ctx, AlertsChannelId);
        builder.SetSmallIcon(global::Android.Resource.Drawable.StatSysUploadDone);
        builder.SetContentTitle("GitHub Batch Uploader · Tes Heads-Up");
        builder.SetContentText("Channel Alerts HIGH aktif — progres & status selesai tampil real-time.");
        builder.SetPriority(NotificationCompat.PriorityHigh);
        builder.SetDefaults(NotificationCompat.DefaultAll);
        builder.SetAutoCancel(true);
        var notification = builder.Build();

        if (notification is not null)
        {
            NotificationManagerCompat.From(ctx)?.Notify(5699, notification);
        }
        return (notification is not null, diag);
    }

    private static void EnsureChannels()
    {
        if (!OperatingSystem.IsAndroidVersionAtLeast(26)) return;
        var ctx = global::Android.App.Application.Context;
        var mgr = ctx.GetSystemService(Context.NotificationService) as NotificationManager;
        if (mgr is null) return;

        if (mgr.GetNotificationChannel(AlertsChannelId) is null)
        {
            mgr.CreateNotificationChannel(new NotificationChannel(AlertsChannelId, "Alerts & Hasil Upload", NotificationImportance.High)
            {
                Description = "Banner Heads-Up saat batch upload selesai atau gagal."
            });
        }
        if (mgr.GetNotificationChannel(StatusChannelId) is null)
        {
            mgr.CreateNotificationChannel(new NotificationChannel(StatusChannelId, "Status Koneksi & Sinkronisasi", NotificationImportance.Default)
            {
                Description = "Status background worker dan koneksi jaringan."
            });
        }
        if (mgr.GetNotificationChannel(ProgressChannelId) is null)
        {
            mgr.CreateNotificationChannel(new NotificationChannel(ProgressChannelId, "Batch Upload Octokit.NET", NotificationImportance.Default)
            {
                Description = "Notifikasi progres unggahan batch GitHub pada perangkat Android."
            });
        }
    }
}
