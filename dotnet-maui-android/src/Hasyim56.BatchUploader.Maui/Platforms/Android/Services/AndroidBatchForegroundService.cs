using Android.App;
using Android.Content;
using Android.Content.PM;
using Android.OS;
using AndroidX.Core.App;

namespace Hasyim56.BatchUploader.Maui.Platforms.Android.Services;

[Service(Exported = false, ForegroundServiceType = ForegroundService.TypeDataSync)]
public sealed class AndroidBatchForegroundService : Service
{
    public const string ChannelId = "maui_octokit_batch_sync_v1";
    public const int NotificationId = 5601;
    public const string ActionStart = "com.hasyim56.batchuploader.maui.START";
    public const string ActionUpdate = "com.hasyim56.batchuploader.maui.UPDATE";
    public const string ActionStop = "com.hasyim56.batchuploader.maui.STOP";
    public const string ExtraTitle = "extra_title";
    public const string ExtraSubtitle = "extra_subtitle";
    public const string ExtraProgress = "extra_progress";

    public override IBinder? OnBind(Intent? intent) => null;

    public override StartCommandResult OnStartCommand(Intent? intent, StartCommandFlags flags, int startId)
    {
        EnsureNotificationChannel(this);

        var action = intent?.Action ?? ActionStart;
        if (action == ActionStop)
        {
            if (OperatingSystem.IsAndroidVersionAtLeast(24))
            {
                StopForeground(StopForegroundFlags.Remove);
            }
            else
            {
#pragma warning disable CS0618
                StopForeground(true);
#pragma warning restore CS0618
            }
            StopSelf();
            return StartCommandResult.NotSticky;
        }

        var title = intent?.GetStringExtra(ExtraTitle) ?? "GitHub Batch Upload (Octokit.NET)";
        var subtitle = intent?.GetStringExtra(ExtraSubtitle) ?? "Memproses sinkronisasi batch...";
        var progress = Math.Clamp(intent?.GetIntExtra(ExtraProgress, 0) ?? 0, 0, 100);

        var notification = BuildNotification(this, title, subtitle, progress, action == ActionStart || progress < 100);
        if (OperatingSystem.IsAndroidVersionAtLeast(29))
        {
            StartForeground(NotificationId, notification, ForegroundService.TypeDataSync);
        }
        else
        {
            StartForeground(NotificationId, notification);
        }

        return StartCommandResult.NotSticky;
    }

    public static void UpdateProgressNotification(Context ctx, string title, string subtitle, int progress)
    {
        try
        {
            if (!CanPostNotifications(ctx)) return;
            EnsureNotificationChannel(ctx);
            var safeProgress = Math.Clamp(progress, 0, 100);
            var notification = BuildNotification(ctx, title, subtitle, safeProgress, ongoing: safeProgress < 100);
            NotificationManagerCompat.From(ctx)?.Notify(NotificationId, notification);
        }
        catch
        {
            // Never allow notification updates to abort background upload execution
        }
    }

    public static void ShowCompletionNotification(Context ctx, bool success, string message)
    {
        try
        {
            if (!CanPostNotifications(ctx)) return;
            EnsureNotificationChannel(ctx);
            var title = success ? "Batch Upload Selesai" : "Batch Upload Berhenti";
            var builder = new NotificationCompat.Builder(ctx, ChannelId);
            builder.SetContentTitle(title);
            builder.SetContentText(message);
            builder.SetSmallIcon(success ? global::Android.Resource.Drawable.StatSysUploadDone : global::Android.Resource.Drawable.StatNotifyError);
            builder.SetAutoCancel(true);
            builder.SetOngoing(false);
            builder.SetPriority(NotificationCompat.PriorityDefault);
            var notification = builder.Build();
            if (notification is not null)
            {
                NotificationManagerCompat.From(ctx)?.Notify(NotificationId + 1, notification);
            }
        }
        catch
        {
            // Best-effort completion notification
        }
    }

    private static bool CanPostNotifications(Context ctx)
    {
        if (OperatingSystem.IsAndroidVersionAtLeast(33))
        {
            return ctx.CheckSelfPermission(global::Android.Manifest.Permission.PostNotifications) == Permission.Granted;
        }
        return true;
    }

    private static Notification BuildNotification(Context ctx, string title, string subtitle, int progress, bool ongoing)
    {
        var builder = new NotificationCompat.Builder(ctx, ChannelId);
        builder.SetContentTitle(title);
        builder.SetContentText(subtitle);
        builder.SetSmallIcon(global::Android.Resource.Drawable.StatSysUpload);
        builder.SetOnlyAlertOnce(true);
        builder.SetOngoing(ongoing);
        builder.SetPriority(NotificationCompat.PriorityDefault);

        if (ongoing && progress > 0)
        {
            builder.SetProgress(100, progress, false);
        }
        else if (ongoing)
        {
            builder.SetProgress(100, 0, true);
        }

        return builder.Build()!;
    }

    private static void EnsureNotificationChannel(Context ctx)
    {
        if (!OperatingSystem.IsAndroidVersionAtLeast(26))
        {
            return;
        }

        var manager = ctx.GetSystemService(NotificationService) as NotificationManager;
        if (manager?.GetNotificationChannel(ChannelId) is not null)
        {
            return;
        }

        var channel = new NotificationChannel(
            ChannelId,
            "Batch Upload Octokit.NET",
            NotificationImportance.Default)
        {
            Description = "Notifikasi progres unggahan batch GitHub pada perangkat Android."
        };
        manager?.CreateNotificationChannel(channel);
    }
}
