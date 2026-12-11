using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.Maui.Graphics;

namespace Hasyim56.BatchUploader.Maui.Controls;

public partial class ExplorerSectionView : ContentView
{
    private readonly ExplorerPrismDrawable _prism = new() { IsBauhausGlyph = false };

    public ExplorerSectionView()
    {
        InitializeComponent();
        ExplorerPrismCanvas.Drawable = _prism;
    }

    public void SyncTheme(IAdvancedThemeService? themeService)
    {
        if (themeService is null) return;
        _prism.ThemeId = themeService.CurrentThemeId;
        ExplorerPrismCanvas.Invalidate();
    }
}
