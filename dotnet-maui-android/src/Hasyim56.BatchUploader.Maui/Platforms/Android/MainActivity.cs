using Android.App;
using Android.Content;
using Android.Content.PM;
using Android.OS;
using AndroidX.Core.View;
using AndroidX.Lifecycle;
using Hasyim56.BatchUploader.Maui.Platforms.Android.Services;

namespace Hasyim56.BatchUploader.Maui;

[Activity(
    Theme = "@style/Maui.SplashTheme",
    MainLauncher = true,
    LaunchMode = LaunchMode.SingleTop,
    ConfigurationChanges = ConfigChanges.ScreenSize | ConfigChanges.Orientation | ConfigChanges.UiMode | ConfigChanges.ScreenLayout | ConfigChanges.SmallestScreenSize | ConfigChanges.Density)]
public class MainActivity : MauiAppCompatActivity
{
    private static readonly object LifecycleSync = new();
    private static TaskCompletionSource<bool>? _resumedWaiter;

    public static bool IsResumedState { get; private set; }

    public static async Task<bool> WaitUntilResumedAsync(int timeoutMs = 1500, CancellationToken ct = default)
    {
        if (IsResumedState &&
            Microsoft.Maui.ApplicationModel.Platform.CurrentActivity is AndroidX.Fragment.App.FragmentActivity fa &&
            fa.Lifecycle.CurrentState.IsAtLeast(AndroidX.Lifecycle.Lifecycle.State.Resumed!))
        {
            return true;
        }

        Task<bool> waitTask;
        lock (LifecycleSync)
        {
            if (IsResumedState)
            {
                return true;
            }
            _resumedWaiter ??= new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            waitTask = _resumedWaiter.Task;
        }

        using var delayCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        delayCts.CancelAfter(Math.Clamp(timeoutMs, 200, 5000));
        try
        {
            var completed = await Task.WhenAny(waitTask, Task.Delay(Timeout.Infinite, delayCts.Token)).ConfigureAwait(false);
            return completed == waitTask && await waitTask.ConfigureAwait(false);
        }
        catch (global::System.OperationCanceledException)
        {
            return false;
        }
    }

    protected override void OnActivityResult(int requestCode, Result resultCode, Intent? data)
    {
        base.OnActivityResult(requestCode, resultCode, data);
        AndroidFolderPickerBridge.HandleActivityResult(requestCode, resultCode, data);
    }

    protected override void OnCreate(Bundle? savedInstanceState)
    {
        base.OnCreate(savedInstanceState);

        // Enforce native Android 15/16 edge-to-edge system bar & cutout safe insets
        var contentRoot = FindViewById(global::Android.Resource.Id.Content);
        if (contentRoot is not null)
        {
            ViewCompat.SetOnApplyWindowInsetsListener(contentRoot, new SafeInsetsListener());
            ViewCompat.RequestApplyInsets(contentRoot);
        }

        if (OperatingSystem.IsAndroidVersionAtLeast(33))
        {
            if (CheckSelfPermission(Android.Manifest.Permission.PostNotifications) != Permission.Granted)
            {
                RequestPermissions([Android.Manifest.Permission.PostNotifications], 4010);
            }
        }
    }

    protected override void OnResume()
    {
        base.OnResume();
        lock (LifecycleSync)
        {
            IsResumedState = true;
            _resumedWaiter?.TrySetResult(true);
            _resumedWaiter = null;
        }
    }

    protected override void OnPause()
    {
        lock (LifecycleSync)
        {
            IsResumedState = false;
        }
        base.OnPause();
    }

    private sealed class SafeInsetsListener : Java.Lang.Object, IOnApplyWindowInsetsListener
    {
        public WindowInsetsCompat? OnApplyWindowInsets(global::Android.Views.View? v, WindowInsetsCompat? insets)
        {
            if (v is not null && insets is not null)
            {
                var mask = WindowInsetsCompat.Type.SystemBars()
                    | WindowInsetsCompat.Type.DisplayCutout()
                    | WindowInsetsCompat.Type.Ime();
                var sys = insets.GetInsets(mask);
                if (sys is not null)
                {
                    v.SetPadding(sys.Left, sys.Top, sys.Right, sys.Bottom);
                }
            }
            return WindowInsetsCompat.Consumed;
        }
    }
}
