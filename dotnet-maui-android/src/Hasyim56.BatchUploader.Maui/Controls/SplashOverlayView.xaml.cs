using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.Maui.Graphics;

namespace Hasyim56.BatchUploader.Maui.Controls;

public partial class SplashOverlayView : ContentView
{
    private readonly AmbientGlowDrawable _ambient = new();

    public SplashOverlayView()
    {
        InitializeComponent();
        AmbientCanvas.Drawable = _ambient;
    }

    public void SyncTheme(IAdvancedThemeService? themeService)
    {
        if (themeService is null) return;
        _ambient.ThemeId = themeService.CurrentThemeId;
        _ambient.GlowEnabled = themeService.CurrentVisualOptions.Glow;
        _ambient.GlowIntensity = themeService.CurrentVisualOptions.GlowIntensity;
        AmbientCanvas.Invalidate();
    }
}
