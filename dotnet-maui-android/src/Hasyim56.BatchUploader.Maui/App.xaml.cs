using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui;

public partial class App : Application
{
    private readonly IServiceProvider _services;

    public App(IServiceProvider services)
    {
        InitializeComponent();
        _services = services;

        var themeService = services.GetRequiredService<IThemeService>();
        var configService = services.GetRequiredService<IConfigurationService>();
        _ = InitializeThemeAsync(configService, themeService);
    }

    protected override Window CreateWindow(IActivationState? activationState)
    {
        var shell = _services.GetRequiredService<AppShell>();
        var window = new Window(shell);
        var bioService = _services.GetService<IBiometricSecurityService>();
        var mainShellVm = _services.GetService<Core.ViewModels.MainShellViewModel>();

        if (bioService is not null)
        {
            window.Stopped += (_, _) =>
            {
#if ANDROID
                if (Microsoft.Maui.ApplicationModel.Platform.CurrentActivity?.IsChangingConfigurations == true)
                {
                    return;
                }
#endif
                if (!bioService.IsSuppressingBackgroundLock)
                {
                    _ = bioService.HandleAppBackgroundedAsync();
                }
            };

            window.Resumed += async (_, _) =>
            {
                await bioService.HandleAppResumedAsync().ConfigureAwait(true);
                if (mainShellVm is not null)
                {
                    await mainShellVm.BiometricLock.TriggerAutoPromptIfLockedAsync().ConfigureAwait(true);
                }
            };
        }
        return window;
    }

    private static async Task InitializeThemeAsync(
        IConfigurationService configService,
        IThemeService themeService)
    {
        try
        {
            var cfg = await configService.LoadAsync().ConfigureAwait(false);
            if (themeService is IAdvancedThemeService adv)
            {
                adv.ApplyTheme(cfg.ResolveThemeId(), cfg.ThemeVisualOptions);
            }
            else
            {
                themeService.ApplyTheme(cfg.ThemePreference);
            }
        }
        catch
        {
            // Keep default dark theme if config read fails
        }
    }
}
