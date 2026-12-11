using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Services;

public sealed class MauiDialogService : IDialogService
{
    public Task ShowAlertAsync(string title, string message, string cancel = "Tutup") =>
        MainThread.InvokeOnMainThreadAsync(async () =>
        {
            var page = Shell.Current?.CurrentPage ?? Application.Current?.Windows.FirstOrDefault()?.Page;
            if (page is not null)
            {
                await page.DisplayAlertAsync(title, message, cancel);
            }
        });

    public Task<bool> ShowConfirmationAsync(string title, string message, string accept = "Lanjutkan", string cancel = "Batal") =>
        MainThread.InvokeOnMainThreadAsync(async () =>
        {
            var page = Shell.Current?.CurrentPage ?? Application.Current?.Windows.FirstOrDefault()?.Page;
            return page is not null && await page.DisplayAlertAsync(title, message, accept, cancel);
        });
}

public sealed class ShellNavigationService : INavigationService
{
    public Task GoToAsync(string route, IDictionary<string, object>? parameters = null) =>
        MainThread.InvokeOnMainThreadAsync(() =>
        {
            if (Shell.Current is null)
            {
                return Task.CompletedTask;
            }
            return parameters is null
                ? Shell.Current.GoToAsync(route)
                : Shell.Current.GoToAsync(route, parameters);
        });

    public Task GoBackAsync() =>
        MainThread.InvokeOnMainThreadAsync(() =>
            Shell.Current is null ? Task.CompletedTask : Shell.Current.GoToAsync(".."));
}

public sealed class MauiUiDispatcher : IUiDispatcher
{
    public void Post(Action action)
    {
        if (MainThread.IsMainThread)
        {
            action();
        }
        else
        {
            MainThread.BeginInvokeOnMainThread(action);
        }
    }
}

public sealed class MauiBackgroundExecutionBridge : IBackgroundExecutionBridge
{
    public void NotifyUploadStarted(string taskId, string title, string subtitle)
    {
#if ANDROID
        try
        {
            var ctx = global::Android.App.Application.Context;
            var intent = new global::Android.Content.Intent(ctx, typeof(Platforms.Android.Services.AndroidBatchForegroundService));
            intent.SetAction(Platforms.Android.Services.AndroidBatchForegroundService.ActionStart);
            intent.PutExtra(Platforms.Android.Services.AndroidBatchForegroundService.ExtraTitle, title);
            intent.PutExtra(Platforms.Android.Services.AndroidBatchForegroundService.ExtraSubtitle, subtitle);
            intent.PutExtra(Platforms.Android.Services.AndroidBatchForegroundService.ExtraProgress, 0);
            if (OperatingSystem.IsAndroidVersionAtLeast(26))
            {
                ctx.StartForegroundService(intent);
            }
            else
            {
                ctx.StartService(intent);
            }
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"StartForegroundService warning: {ex.Message}");
            Platforms.Android.Services.AndroidBatchForegroundService.UpdateProgressNotification(
                global::Android.App.Application.Context,
                title,
                subtitle,
                0);
        }
#endif
    }

    public void NotifyUploadProgress(string taskId, int progressPercent, string phase)
    {
#if ANDROID
        Platforms.Android.Services.AndroidBatchForegroundService.UpdateProgressNotification(
            global::Android.App.Application.Context,
            "GitHub Batch Upload (Octokit.NET)",
            phase,
            progressPercent);
#endif
    }

    public void NotifyUploadFinished(string taskId, bool success, string message)
    {
#if ANDROID
        var ctx = global::Android.App.Application.Context;
        try
        {
            var intent = new global::Android.Content.Intent(ctx, typeof(Platforms.Android.Services.AndroidBatchForegroundService));
            ctx.StopService(intent);
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"StopService warning: {ex.Message}");
        }

        Platforms.Android.Services.AndroidBatchForegroundService.ShowCompletionNotification(ctx, success, message);
#endif
    }
}
