using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Services;

public sealed class MauiThemeService : IAdvancedThemeService
{
    public event EventHandler? ThemeChanged;

    public AppThemePreference CurrentTheme { get; private set; } = AppThemePreference.Nocturne;
    public AppThemeId CurrentThemeId { get; private set; } = AppThemeId.Nocturne;
    public ThemeVisualOptions CurrentVisualOptions { get; private set; } = new();
    public ThemeDefinition CurrentThemeDefinition => AppThemesRegistry.Get(CurrentThemeId);

    public void ApplyTheme(AppThemePreference preference)
    {
        var id = preference switch
        {
            AppThemePreference.Dark => AppThemeId.Dark,
            AppThemePreference.Light => AppThemeId.Light,
            AppThemePreference.CrimsonOneUi => AppThemeId.CrimsonOneUi,
            AppThemePreference.Noir => AppThemeId.Noir,
            AppThemePreference.System => Application.Current?.RequestedTheme == AppTheme.Light
                ? AppThemeId.Light
                : AppThemeId.Nocturne,
            _ => AppThemeId.Nocturne
        };
        CurrentTheme = preference;
        ApplyTheme(id, CurrentVisualOptions);
    }

    public void ApplyTheme(AppThemeId themeId, ThemeVisualOptions? visualOptions = null)
    {
        CurrentThemeId = themeId;
        CurrentTheme = BatchUploaderConfiguration.ToThemePreference(themeId);
        if (visualOptions is not null)
        {
            CurrentVisualOptions = visualOptions.Sanitize();
        }

        var def = AppThemesRegistry.Get(themeId);

        void ApplyOnUiThread()
        {
            var app = Application.Current;
            if (app is null) return;

            app.UserAppTheme = themeId == AppThemeId.Light ? AppTheme.Light : AppTheme.Dark;
            var res = app.Resources;
            var p = def.Palette;

            res["AppBgColor"] = Color.FromArgb(p.Bg);
            res["AppSurfaceColor"] = Color.FromArgb(p.Surface);
            res["AppSurfaceElevatedColor"] = Color.FromArgb(p.SurfaceElevated);
            res["AppTextColor"] = Color.FromArgb(p.Text);
            res["AppMutedColor"] = Color.FromArgb(p.Muted);
            res["AppBorderColor"] = Color.FromArgb(p.Border);
            res["AppLineColor"] = Color.FromArgb(p.SubtleLine);
            res["AppAccentColor"] = Color.FromArgb(p.Accent);
            res["AppOnAccentColor"] = Color.FromArgb(p.AccentText);
            res["AppOkColor"] = Color.FromArgb(p.Ok);
            res["AppErrColor"] = Color.FromArgb(p.Err);
            res["AppWarnColor"] = Color.FromArgb(themeId == AppThemeId.Nocturne ? "#D4B475" : "#FFB000");
            res["AppShadowColor"] = Color.FromArgb(p.ShadowColor);

            res["AppBorderBrush"] = new SolidColorBrush(Color.FromArgb(p.Border));
            res["AppLineBrush"] = new SolidColorBrush(Color.FromArgb(p.SubtleLine));
            res["AppAccentBrush"] = new SolidColorBrush(Color.FromArgb(p.Accent));
            res["AppOkBrush"] = new SolidColorBrush(Color.FromArgb(p.Ok));
            res["AppErrBrush"] = new SolidColorBrush(Color.FromArgb(p.Err));

            res["AppDisplayFont"] = def.DisplayFontFamily;
            res["AppBodyFont"] = def.BodyFontFamily;
            res["AppBodyBoldFont"] = def.BodyBoldFontFamily;
            res["AppMonoFont"] = def.MonoFontFamily;

            res["AppBorderThickness"] = def.BorderThickness;
            res["AppCardCornerRadius"] = new CornerRadius(def.CardCornerRadius);
            res["AppInputCornerRadius"] = new CornerRadius(def.InputCornerRadius);
            res["AppButtonCornerRadiusInt"] = (int)def.ButtonCornerRadius;
            res["AppGlassAlpha"] = (def.SupportsVisualEffects && CurrentVisualOptions.Glass) ? 0.88 : 1.0;

#if ANDROID
            try
            {
                var activity = Platform.CurrentActivity;
                var window = activity?.Window;
                if (window is not null)
                {
                    var barColor = global::Android.Graphics.Color.ParseColor(def.StatusBarColor);
                    if (!OperatingSystem.IsAndroidVersionAtLeast(35))
                    {
                        window.SetStatusBarColor(barColor);
                        window.SetNavigationBarColor(barColor);
                    }
                    else
                    {
                        window.DecorView?.SetBackgroundColor(barColor);
                    }
                    if (OperatingSystem.IsAndroidVersionAtLeast(30))
                    {
                        var ctrl = window.InsetsController;
                        if (ctrl is not null)
                        {
                            var flag = (int)(global::Android.Views.WindowInsetsControllerAppearance.LightStatusBars
                                | global::Android.Views.WindowInsetsControllerAppearance.LightNavigationBars);
                            ctrl.SetSystemBarsAppearance(def.IsLightBar ? flag : 0, flag);
                        }
                    }
                }
            }
            catch
            {
                // Ignore window decoration timing issues during early boot
            }
#endif
            ThemeChanged?.Invoke(this, EventArgs.Empty);
        }

        if (MainThread.IsMainThread)
        {
            ApplyOnUiThread();
        }
        else
        {
            MainThread.BeginInvokeOnMainThread(ApplyOnUiThread);
        }
    }
}
