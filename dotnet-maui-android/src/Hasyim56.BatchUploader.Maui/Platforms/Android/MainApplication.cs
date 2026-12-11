using Android.App;
using Android.Runtime;

namespace Hasyim56.BatchUploader.Maui;

[Application(AllowBackup = false, UsesCleartextTraffic = false)]
public class MainApplication : MauiApplication
{
    public MainApplication(IntPtr handle, JniHandleOwnership ownership)
        : base(handle, ownership)
    {
    }

    protected override MauiApp CreateMauiApp() => MauiProgram.CreateMauiApp();
}
