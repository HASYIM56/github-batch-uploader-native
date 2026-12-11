using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Controls;

public partial class WorkspaceSectionView : ContentView
{
    public WorkspaceSectionView()
    {
        InitializeComponent();
    }

    public void SyncTheme(IAdvancedThemeService? themeService)
    {
        // Colors and typography adapt via DynamicResource bindings
    }
}
