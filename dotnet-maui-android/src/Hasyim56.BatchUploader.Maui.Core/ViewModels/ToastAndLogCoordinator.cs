using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class ToastAndLogCoordinator : ObservableObject
{
    private readonly IPlatformUtilityService? _utilityService;
    private readonly IUiDispatcher _uiDispatcher;

    public ObservableCollection<ToastNotificationItem> Toasts { get; } = [];
    public ObservableCollection<ActivityLogEntry> Logs { get; } = [];

    public ToastAndLogCoordinator(IPlatformUtilityService? utilityService = null, IUiDispatcher? uiDispatcher = null)
    {
        _utilityService = utilityService;
        _uiDispatcher = uiDispatcher ?? InlineUiDispatcher.Instance;
        DismissToastCommand = new RelayCommand<string>(DismissToast);
        ClearLogsCommand = new RelayCommand(ClearLogs);
        CopyLogsCommand = new AsyncRelayCommand(CopyLogsAsync);
        ExportLogsCommand = new AsyncRelayCommand(ExportLogsAsync);
    }

    public RelayCommand<string> DismissToastCommand { get; }
    public RelayCommand ClearLogsCommand { get; }
    public AsyncRelayCommand CopyLogsCommand { get; }
    public AsyncRelayCommand ExportLogsCommand { get; }

    public int LogCount => Logs.Count;

    public void AddLog(string message, ActivityLogLevel level = ActivityLogLevel.Info)
    {
        var safeMsg = SecretRedactor.Redact(message);
        var time = DateTime.Now.ToString("HH:mm:ss");
        var entry = new ActivityLogEntry($"log-{Guid.NewGuid():N}"[..14], time, safeMsg, level);
        _uiDispatcher.Post(() =>
        {
            Logs.Insert(0, entry);
            while (Logs.Count > 150)
            {
                Logs.RemoveAt(Logs.Count - 1);
            }
            OnPropertyChanged(nameof(LogCount));
        });
    }

    public void ShowToast(string message, ActivityLogLevel level = ActivityLogLevel.Info, int durationMs = 3600)
    {
        var safeMsg = SecretRedactor.Redact(message);
        var id = $"toast-{Guid.NewGuid():N}"[..14];
        var item = new ToastNotificationItem(id, safeMsg, level);
        _uiDispatcher.Post(() =>
        {
            Toasts.Add(item);
            while (Toasts.Count > 4)
            {
                Toasts.RemoveAt(0);
            }
        });

        if (durationMs > 0)
        {
            _ = AutoDismissAsync(id, durationMs);
        }
    }

    public void DismissToast(string? id)
    {
        if (string.IsNullOrEmpty(id)) return;
        _uiDispatcher.Post(() =>
        {
            var match = Toasts.FirstOrDefault(t => t.Id == id);
            if (match is not null)
            {
                Toasts.Remove(match);
            }
        });
    }

    public void ClearLogs()
    {
        _uiDispatcher.Post(() =>
        {
            Logs.Clear();
            OnPropertyChanged(nameof(LogCount));
        });
        ShowToast("Log aktivitas dibersihkan.", ActivityLogLevel.Info);
    }

    public string FormatLogsText() =>
        string.Join(Environment.NewLine, Logs.Select(l => $"[{l.Time}] [{l.Level.ToString().ToUpperInvariant()}] {l.Message}"));

    private async Task CopyLogsAsync()
    {
        if (Logs.Count == 0 || _utilityService is null)
        {
            ShowToast("Belum ada log untuk disalin.", ActivityLogLevel.Warn);
            return;
        }
        var ok = await _utilityService.CopyToClipboardAsync(FormatLogsText()).ConfigureAwait(true);
        ShowToast(ok ? "Log disalin ke clipboard." : "Gagal menyalin log.", ok ? ActivityLogLevel.Success : ActivityLogLevel.Error);
    }

    private async Task ExportLogsAsync()
    {
        if (Logs.Count == 0 || _utilityService is null)
        {
            ShowToast("Belum ada log untuk diekspor.", ActivityLogLevel.Warn);
            return;
        }
        var fileName = $"batch-uploader-logs-{DateTime.Now:yyyyMMdd-HHmmss}.txt";
        var (saved, path) = await _utilityService.ExportLogFileAsync(fileName, FormatLogsText()).ConfigureAwait(true);
        ShowToast(
            saved ? $"Log disimpan: {path}" : "Gagal mengekspor file log.",
            saved ? ActivityLogLevel.Success : ActivityLogLevel.Error);
    }

    private async Task AutoDismissAsync(string id, int durationMs)
    {
        try
        {
            await Task.Delay(durationMs).ConfigureAwait(false);
            DismissToast(id);
        }
        catch
        {
            // Ignore cleanup timing issues
        }
    }
}
