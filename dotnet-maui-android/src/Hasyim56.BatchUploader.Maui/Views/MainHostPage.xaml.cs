using System.ComponentModel;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.Maui.Core.ViewModels;
using Hasyim56.BatchUploader.Maui.Graphics;

namespace Hasyim56.BatchUploader.Maui.Views;

public partial class MainHostPage : ContentPage
{
    private readonly MainShellViewModel _vm;
    private readonly IAdvancedThemeService? _themeService;
    private readonly AmbientGlowDrawable _ambient = new();
    private bool _initialized;

    public MainHostPage(MainShellViewModel vm, IThemeService themeService)
    {
        InitializeComponent();
        _vm = vm;
        _themeService = themeService as IAdvancedThemeService;
        BindingContext = _vm;

        AmbientBackdropCanvas.Drawable = _ambient;
        if (_themeService is not null)
        {
            _themeService.ThemeChanged += (_, _) => SyncAllThemeDrawables();
        }
        _vm.PropertyChanged += OnVmPropertyChanged;
    }

    protected override async void OnAppearing()
    {
        base.OnAppearing();
        SyncAllThemeDrawables();
        if (!_initialized)
        {
            _initialized = true;
            await _vm.InitializeAsync().ConfigureAwait(true);
            SyncAllThemeDrawables();
        }
    }

    private void OnVmPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(MainShellViewModel.ActiveSection))
        {
            _ = MainScrollView.ScrollToAsync(0, 0, animated: false);
        }
    }

    private void SyncAllThemeDrawables()
    {
        if (_themeService is null) return;
        _ambient.ThemeId = _themeService.CurrentThemeId;
        _ambient.GlowEnabled = _themeService.CurrentVisualOptions.Glow;
        _ambient.GlowIntensity = _themeService.CurrentVisualOptions.GlowIntensity;
        AmbientBackdropCanvas.Invalidate();

        HeroView.SyncTheme(_themeService);
        WorkspaceView.SyncTheme(_themeService);
        ExplorerView.SyncTheme(_themeService);
        FooterView.SyncTheme(_themeService);
        BiometricOverlay.SyncTheme(_themeService);
        SplashOverlay.SyncTheme(_themeService);
    }
}
