using System.ComponentModel;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.Maui.Core.ViewModels;
using Hasyim56.BatchUploader.Maui.Graphics;

namespace Hasyim56.BatchUploader.Maui.Controls;

public partial class BiometricLockView : ContentView
{
    private readonly FingerprintScannerDrawable _scanner = new();
    private readonly AmbientGlowDrawable _ambient = new();
    private IDispatcherTimer? _timer;
    private BiometricLockViewModel? _boundVm;

    public BiometricLockView()
    {
        InitializeComponent();
        ScannerCanvas.Drawable = _scanner;
        AmbientCanvas.Drawable = _ambient;
        BindingContextChanged += OnBindingContextChanged;
    }

    public void SyncTheme(IAdvancedThemeService? themeService)
    {
        if (themeService is null) return;
        _scanner.ThemeId = themeService.CurrentThemeId;
        _scanner.ReducedMotion = themeService.CurrentVisualOptions.ReducedMotion;
        _ambient.ThemeId = themeService.CurrentThemeId;
        _ambient.GlowEnabled = themeService.CurrentVisualOptions.Glow;
        _ambient.GlowIntensity = themeService.CurrentVisualOptions.GlowIntensity;
        AmbientCanvas.Invalidate();
        ScannerCanvas.Invalidate();
    }

    private void OnBindingContextChanged(object? sender, EventArgs e)
    {
        if (_boundVm is not null) _boundVm.PropertyChanged -= OnVmPropertyChanged;
        _boundVm = BindingContext as BiometricLockViewModel;
        if (_boundVm is not null)
        {
            _boundVm.PropertyChanged += OnVmPropertyChanged;
            _scanner.VisualState = _boundVm.VisualState;
            UpdateTimerState();
            if (_boundVm.IsVisible)
            {
                _ = _boundVm.TriggerAutoPromptIfLockedAsync();
            }
        }
    }

    private void OnVmPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (_boundVm is null) return;
        if (e.PropertyName is nameof(BiometricLockViewModel.VisualState) or nameof(BiometricLockViewModel.IsVisible))
        {
            _scanner.VisualState = _boundVm.VisualState;
            UpdateTimerState();
            ScannerCanvas.Invalidate();

            if (e.PropertyName == nameof(BiometricLockViewModel.IsVisible) && _boundVm.IsVisible)
            {
                _ = _boundVm.TriggerAutoPromptIfLockedAsync();
            }
        }
    }

    private void UpdateTimerState()
    {
        var shouldAnimate = _boundVm?.IsVisible == true
            && _scanner.VisualState == Core.Models.BiometricScannerVisualState.Scanning
            && !_scanner.ReducedMotion;

        if (shouldAnimate)
        {
            if (_timer is null)
            {
                _timer = Dispatcher.CreateTimer();
                _timer.Interval = TimeSpan.FromMilliseconds(33);
                _timer.Tick += (_, _) =>
                {
                    _scanner.ScanProgress01 = (_scanner.ScanProgress01 + 0.015f) % 1f;
                    ScannerCanvas.Invalidate();
                };
            }
            if (!_timer.IsRunning) _timer.Start();
        }
        else
        {
            _timer?.Stop();
        }
    }
}
