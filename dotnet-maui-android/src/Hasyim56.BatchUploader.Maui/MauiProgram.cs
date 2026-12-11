using Hasyim56.BatchUploader.Maui.Core.Providers;
using Hasyim56.BatchUploader.Maui.Core.Repositories;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.Maui.Core.ViewModels;
using Hasyim56.BatchUploader.Maui.Services;
using Hasyim56.BatchUploader.Maui.Views;
using Hasyim56.BatchUploader.OctokitProvider;
using Microsoft.Extensions.Logging;

namespace Hasyim56.BatchUploader.Maui;

public static class MauiProgram
{
    public static MauiApp CreateMauiApp()
    {
        var builder = MauiApp.CreateBuilder();
        builder
            .UseMauiApp<App>()
            .ConfigureFonts(fonts =>
            {
                fonts.AddFont("dm_sans_regular.ttf", "DMSansRegular");
                fonts.AddFont("dm_sans_medium.ttf", "DMSansMedium");
                fonts.AddFont("dm_sans_semibold.ttf", "DMSansSemiBold");
                fonts.AddFont("dm_sans_bold.ttf", "DMSansBold");
                fonts.AddFont("dm_serif_display_regular.ttf", "DMSerifDisplayRegular");
                fonts.AddFont("dm_serif_display_italic.ttf", "DMSerifDisplayItalic");
                fonts.AddFont("space_grotesk_regular.ttf", "SpaceGroteskRegular");
                fonts.AddFont("space_grotesk_bold.ttf", "SpaceGroteskBold");
                fonts.AddFont("space_mono_regular.ttf", "SpaceMonoRegular");
                fonts.AddFont("space_mono_bold.ttf", "SpaceMonoBold");
                fonts.AddFont("pixelify_sans_bold.ttf", "PixelifySansBold");
                fonts.AddFont("plus_jakarta_sans_regular.ttf", "PlusJakartaSansRegular");
                fonts.AddFont("plus_jakarta_sans_semibold.ttf", "PlusJakartaSansSemiBold");
                fonts.AddFont("plus_jakarta_sans_bold.ttf", "PlusJakartaSansBold");
                fonts.AddFont("plus_jakarta_sans_extrabold.ttf", "PlusJakartaSansExtraBold");
                fonts.AddFont("inter_regular.ttf", "InterRegular");
                fonts.AddFont("inter_semibold.ttf", "InterSemiBold");
                fonts.AddFont("inter_bold.ttf", "InterBold");
            });

#if DEBUG
        builder.Logging.AddDebug();
#endif

#if ANDROID
        ConfigureNativeAndroidHandlers();
#endif

        // 1. Existing Octokit.NET Provider Registrations (Reused directly without duplication)
        var appDataDir = FileSystem.AppDataDirectory;
        builder.Services.AddSingleton<ISecureTokenStore, MauiSecureTokenStore>();
        builder.Services.AddSingleton<GitHubUploadQueue>();
        builder.Services.AddSingleton<GitHubCommitService>();
        builder.Services.AddSingleton(_ => new GitHubUploadStateStore(Path.Combine(appDataDir, "octokit_state")));
        builder.Services.AddSingleton<UploadMethodResolver>();
        builder.Services.AddSingleton<IGitHubUploadProvider>(sp =>
            new GitHubBatchUploadProvider(
                sp.GetRequiredService<ISecureTokenStore>(),
                sp.GetRequiredService<GitHubUploadStateStore>(),
                sp.GetRequiredService<GitHubCommitService>()));
        builder.Services.AddSingleton<MauiOctokitProviderHost>();

        // 2. Repositories & Configuration
        builder.Services.AddSingleton<IWorkflowRepository>(_ => new JsonWorkflowRepository(appDataDir));
        builder.Services.AddSingleton<IUploadHistoryRepository>(_ => new JsonUploadHistoryRepository(appDataDir));
        builder.Services.AddSingleton<IConfigurationService>(_ => new JsonConfigurationService(appDataDir));

        // 3. Domain & Platform Services
        builder.Services.AddSingleton<IUiDispatcher, MauiUiDispatcher>();
        builder.Services.AddSingleton<IBackgroundExecutionBridge, MauiBackgroundExecutionBridge>();
        builder.Services.AddSingleton<IGitHubRepositoryService, OctokitRepositoryService>();
        builder.Services.AddSingleton<IGitHubExplorerService, GitHubExplorerService>();
        builder.Services.AddSingleton<IBatchUploadOrchestrator, OctokitBatchUploadOrchestrator>();
        builder.Services.AddSingleton<IFileSelectionService, MauiFileSelectionService>();
        builder.Services.AddSingleton<IDialogService, MauiDialogService>();
        builder.Services.AddSingleton<INavigationService, ShellNavigationService>();
        builder.Services.AddSingleton<IPlatformUtilityService, MauiPlatformUtilityService>();

        builder.Services.AddSingleton<MauiThemeService>();
        builder.Services.AddSingleton<IThemeService>(sp => sp.GetRequiredService<MauiThemeService>());
        builder.Services.AddSingleton<IAdvancedThemeService>(sp => sp.GetRequiredService<MauiThemeService>());

#if ANDROID
        builder.Services.AddSingleton<IPlatformBiometricBridge, Platforms.Android.Services.AndroidBiometricBridge>();
        builder.Services.AddSingleton<INotificationDiagnosticsService, Platforms.Android.Services.AndroidNotificationDiagnosticsService>();
#endif
        builder.Services.AddSingleton<IBiometricSecurityService>(sp =>
            new BiometricSecurityService(
                sp.GetRequiredService<IPlatformBiometricBridge>(),
                Path.Combine(appDataDir, "biometric_security")));

        // 4. Shared Coordinator & React-Parity ViewModels
        builder.Services.AddSingleton<ToastAndLogCoordinator>();
        builder.Services.AddSingleton<ThemeSelectorViewModel>();
        builder.Services.AddSingleton<BiometricLockViewModel>();
        builder.Services.AddSingleton<WorkspaceViewModel>();
        builder.Services.AddSingleton<ExplorerViewModel>();
        builder.Services.AddSingleton<HistoryViewModel>();
        builder.Services.AddSingleton<MainShellViewModel>();

        // Legacy/Secondary Route ViewModels preserved
        builder.Services.AddTransient<DashboardViewModel>();
        builder.Services.AddTransient<WorkflowBuilderViewModel>();
        builder.Services.AddTransient<WorkflowDetailViewModel>();
        builder.Services.AddTransient<RepositoryManagementViewModel>();
        builder.Services.AddTransient<BatchUploadManagerViewModel>();
        builder.Services.AddTransient<TaskMonitoringViewModel>();
        builder.Services.AddTransient<UploadHistoryViewModel>();
        builder.Services.AddTransient<SettingsViewModel>();

        // 5. Pages & Shell
        builder.Services.AddSingleton<AppShell>();
        builder.Services.AddSingleton<MainHostPage>();
        builder.Services.AddTransient<DashboardPage>();
        builder.Services.AddTransient<WorkflowBuilderPage>();
        builder.Services.AddTransient<WorkflowDetailPage>();
        builder.Services.AddTransient<RepositoryManagementPage>();
        builder.Services.AddTransient<BatchUploadManagerPage>();
        builder.Services.AddTransient<TaskMonitoringPage>();
        builder.Services.AddTransient<UploadHistoryPage>();
        builder.Services.AddTransient<SettingsPage>();

        return builder.Build();
    }

#if ANDROID
    private static void ConfigureNativeAndroidHandlers()
    {
        Microsoft.Maui.Handlers.EntryHandler.Mapper.AppendToMapping("HasyimNativeEntry", (handler, _) =>
        {
            handler.PlatformView.BackgroundTintList = global::Android.Content.Res.ColorStateList.ValueOf(global::Android.Graphics.Color.Transparent);
            handler.PlatformView.SetPadding(8, 6, 8, 6);
        });

        Microsoft.Maui.Handlers.EditorHandler.Mapper.AppendToMapping("HasyimNativeEditor", (handler, _) =>
        {
            handler.PlatformView.BackgroundTintList = global::Android.Content.Res.ColorStateList.ValueOf(global::Android.Graphics.Color.Transparent);
            handler.PlatformView.SetPadding(8, 6, 8, 6);
        });

        Microsoft.Maui.Handlers.ButtonHandler.Mapper.AppendToMapping("HasyimNativeButton", (handler, _) =>
        {
            handler.PlatformView.SetAllCaps(false);
        });

        Microsoft.Maui.Controls.Handlers.Items.CollectionViewHandler.Mapper.AppendToMapping("HasyimNativeCollectionView", (handler, _) =>
        {
            handler.PlatformView.NestedScrollingEnabled = true;
        });
    }
#endif
}
