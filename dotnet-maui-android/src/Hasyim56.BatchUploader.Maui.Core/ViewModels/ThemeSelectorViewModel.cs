using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class ThemeSelectorViewModel : BaseViewModel
{
    private readonly IThemeService _themeService;
    private readonly IConfigurationService _configService;
    private readonly ToastAndLogCoordinator? _coordinator;

    private bool _isOpen;
    private AppThemeId _committedTheme = AppThemeId.Nocturne;
    private AppThemeId _stagedTheme = AppThemeId.Nocturne;
    private ThemeVisualOptions _committedVisualOptions = new();
    private ThemeVisualOptions _stagedVisualOptions = new();

    public ThemeSelectorViewModel(
        IThemeService themeService,
        IConfigurationService configService,
        ToastAndLogCoordinator? coordinator = null)
    {
        _themeService = themeService ?? throw new ArgumentNullException(nameof(themeService));
        _configService = configService ?? throw new ArgumentNullException(nameof(configService));
        _coordinator = coordinator;

        StageThemeCommand = new RelayCommand<string>(StageTheme);
        ApplyCommand = new AsyncRelayCommand(ApplyAsync, onError: SetError);
        CancelCommand = new RelayCommand(Cancel);
    }

    public IReadOnlyList<ThemeDefinition> AvailableThemes => AppThemesRegistry.All;

    public bool IsOpen
    {
        get => _isOpen;
        private set => SetProperty(ref _isOpen, value);
    }

    public AppThemeId StagedTheme
    {
        get => _stagedTheme;
        set
        {
            if (SetProperty(ref _stagedTheme, value))
            {
                OnPropertyChanged(nameof(StagedThemeDefinition));
                OnPropertyChanged(nameof(SupportsVisualEffects));
                PreviewCurrent();
            }
        }
    }

    public ThemeDefinition StagedThemeDefinition => AppThemesRegistry.Get(StagedTheme);
    public bool SupportsVisualEffects => StagedThemeDefinition.SupportsVisualEffects;

    public bool GlowEnabled
    {
        get => _stagedVisualOptions.Glow;
        set
        {
            if (_stagedVisualOptions.Glow != value)
            {
                _stagedVisualOptions = _stagedVisualOptions with { Glow = value };
                OnPropertyChanged();
                PreviewCurrent();
            }
        }
    }

    public int GlowIntensity
    {
        get => _stagedVisualOptions.GlowIntensity;
        set
        {
            var clamped = Math.Clamp(value, 0, 150);
            if (_stagedVisualOptions.GlowIntensity != clamped)
            {
                _stagedVisualOptions = _stagedVisualOptions with { GlowIntensity = clamped };
                OnPropertyChanged();
                PreviewCurrent();
            }
        }
    }

    public bool GlassEnabled
    {
        get => _stagedVisualOptions.Glass;
        set
        {
            if (_stagedVisualOptions.Glass != value)
            {
                _stagedVisualOptions = _stagedVisualOptions with { Glass = value };
                OnPropertyChanged();
                PreviewCurrent();
            }
        }
    }

    public bool ReducedMotion
    {
        get => _stagedVisualOptions.ReducedMotion;
        set
        {
            if (_stagedVisualOptions.ReducedMotion != value)
            {
                _stagedVisualOptions = _stagedVisualOptions with { ReducedMotion = value };
                OnPropertyChanged();
                PreviewCurrent();
            }
        }
    }

    public RelayCommand<string> StageThemeCommand { get; }
    public AsyncRelayCommand ApplyCommand { get; }
    public RelayCommand CancelCommand { get; }

    public void Open(AppThemeId currentTheme, ThemeVisualOptions visualOptions)
    {
        _committedTheme = currentTheme;
        _committedVisualOptions = visualOptions.Sanitize();
        _stagedTheme = currentTheme;
        _stagedVisualOptions = _committedVisualOptions;
        OnPropertyChanged(nameof(StagedTheme));
        OnPropertyChanged(nameof(StagedThemeDefinition));
        OnPropertyChanged(nameof(SupportsVisualEffects));
        OnPropertyChanged(nameof(GlowEnabled));
        OnPropertyChanged(nameof(GlowIntensity));
        OnPropertyChanged(nameof(GlassEnabled));
        OnPropertyChanged(nameof(ReducedMotion));
        IsOpen = true;
    }

    public async Task ApplyThemeDirectlyAsync(AppThemeId themeId, ThemeVisualOptions? visualOptions = null, CancellationToken ct = default)
    {
        _committedTheme = themeId;
        _stagedTheme = themeId;
        if (visualOptions is not null)
        {
            _committedVisualOptions = visualOptions.Sanitize();
            _stagedVisualOptions = _committedVisualOptions;
        }
        ApplyToService(themeId, _committedVisualOptions);

        var cfg = await _configService.LoadAsync(ct).ConfigureAwait(true);
        cfg.ThemePreference = BatchUploaderConfiguration.ToThemePreference(themeId);
        cfg.ThemeVisualOptions = _committedVisualOptions;
        await _configService.SaveAsync(cfg, ct).ConfigureAwait(true);

        OnPropertyChanged(nameof(StagedTheme));
        OnPropertyChanged(nameof(StagedThemeDefinition));
        OnPropertyChanged(nameof(SupportsVisualEffects));
    }

    private void StageTheme(string? wireOrEnum)
    {
        StagedTheme = AppThemesRegistry.Normalize(wireOrEnum, StagedTheme);
    }

    private async Task ApplyAsync(CancellationToken ct)
    {
        await ApplyThemeDirectlyAsync(StagedTheme, _stagedVisualOptions, ct).ConfigureAwait(true);
        IsOpen = false;
        _coordinator?.AddLog($"Tema diubah ke {StagedThemeDefinition.Name}.", ActivityLogLevel.Info);
        _coordinator?.ShowToast($"Tema aktif: {StagedThemeDefinition.ShortLabel}", ActivityLogLevel.Success);
    }

    public void Cancel()
    {
        ApplyToService(_committedTheme, _committedVisualOptions);
        _stagedTheme = _committedTheme;
        _stagedVisualOptions = _committedVisualOptions;
        IsOpen = false;
    }

    private void PreviewCurrent()
    {
        ApplyToService(StagedTheme, _stagedVisualOptions);
    }

    private void ApplyToService(AppThemeId themeId, ThemeVisualOptions options)
    {
        if (_themeService is IAdvancedThemeService adv)
        {
            adv.ApplyTheme(themeId, options);
        }
        else
        {
            _themeService.ApplyTheme(BatchUploaderConfiguration.ToThemePreference(themeId));
        }
    }
}
