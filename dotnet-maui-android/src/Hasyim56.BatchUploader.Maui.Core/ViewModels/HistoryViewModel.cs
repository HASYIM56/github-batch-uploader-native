using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class HistoryViewModel : BaseViewModel
{
    private readonly IUploadHistoryRepository _historyRepository;
    private readonly IDialogService _dialogService;
    private readonly IPlatformUtilityService? _utilityService;
    private readonly ToastAndLogCoordinator? _coordinator;

    public HistoryViewModel(
        IUploadHistoryRepository historyRepository,
        IDialogService dialogService,
        IPlatformUtilityService? utilityService = null,
        ToastAndLogCoordinator? coordinator = null)
    {
        _historyRepository = historyRepository ?? throw new ArgumentNullException(nameof(historyRepository));
        _dialogService = dialogService ?? throw new ArgumentNullException(nameof(dialogService));
        _utilityService = utilityService;
        _coordinator = coordinator;

        Title = "Riwayat Upload";
        LoadCommand = new AsyncRelayCommand(LoadAsync, onError: SetError);
        ClearCommand = new AsyncRelayCommand(ClearAsync, () => Items.Count > 0, SetError);
        OpenCommitUrlCommand = new AsyncRelayCommand<string>(OpenUrlAsync);
    }

    public ObservableCollection<UploadHistoryRecord> Items { get; } = [];
    public int TotalCount => Items.Count;

    public AsyncRelayCommand LoadCommand { get; }
    public AsyncRelayCommand ClearCommand { get; }
    public AsyncRelayCommand<string> OpenCommitUrlCommand { get; }

    public async Task LoadAsync(CancellationToken ct = default)
    {
        IsLoading = true;
        try
        {
            var records = await _historyRepository.GetAllAsync(ct).ConfigureAwait(true);
            Items.Clear();
            foreach (var r in records)
            {
                Items.Add(r);
            }
            IsEmpty = Items.Count == 0;
            OnPropertyChanged(nameof(TotalCount));
            ClearCommand.RaiseCanExecuteChanged();
        }
        finally
        {
            IsLoading = false;
        }
    }

    public async Task ClearAsync(CancellationToken ct = default)
    {
        var ok = await _dialogService.ShowConfirmationAsync(
            "Bersihkan Riwayat Upload",
            "Hapus seluruh catatan riwayat commit lokal?",
            "Hapus",
            "Batal").ConfigureAwait(true);
        if (!ok) return;

        await _historyRepository.ClearAsync(ct).ConfigureAwait(true);
        Items.Clear();
        IsEmpty = true;
        OnPropertyChanged(nameof(TotalCount));
        ClearCommand.RaiseCanExecuteChanged();
        _coordinator?.ShowToast("Riwayat upload dibersihkan.", ActivityLogLevel.Info);
    }

    private async Task OpenUrlAsync(string? url)
    {
        if (string.IsNullOrWhiteSpace(url) || _utilityService is null) return;
        await _utilityService.OpenExternalUrlAsync(url).ConfigureAwait(true);
    }
}
