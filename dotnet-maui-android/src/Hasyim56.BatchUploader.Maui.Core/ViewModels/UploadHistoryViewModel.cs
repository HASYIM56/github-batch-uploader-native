using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class UploadHistoryViewModel : BaseViewModel
{
    private readonly IUploadHistoryRepository _historyRepository;
    private readonly IDialogService _dialogService;
    private string _statusFilter = "all";
    private readonly List<UploadHistoryRecord> _allRecords = new();

    public UploadHistoryViewModel(
        IUploadHistoryRepository historyRepository,
        IDialogService dialogService)
    {
        _historyRepository = historyRepository;
        _dialogService = dialogService;

        Title = "Upload History";
        EmptyMessage = "Belum ada riwayat commit atau simulasi upload.";

        LoadHistoryCommand = new AsyncRelayCommand(LoadAsync, onError: SetError);
        ClearHistoryCommand = new AsyncRelayCommand(ClearAsync, () => _allRecords.Count > 0, SetError);
        SetFilterCommand = new RelayCommand<string>(SetFilter);
    }

    public ObservableCollection<UploadHistoryRecord> HistoryItems { get; } = new();

    public string StatusFilter
    {
        get => _statusFilter;
        private set => SetProperty(ref _statusFilter, value);
    }

    public AsyncRelayCommand LoadHistoryCommand { get; }
    public AsyncRelayCommand ClearHistoryCommand { get; }
    public RelayCommand<string> SetFilterCommand { get; }

    public async Task LoadAsync(CancellationToken ct = default)
    {
        IsLoading = true;
        ClearError();
        try
        {
            var items = await _historyRepository.GetAllAsync(ct).ConfigureAwait(true);
            _allRecords.Clear();
            _allRecords.AddRange(items);
            ApplyFilter();
        }
        catch (Exception ex)
        {
            SetError(ex);
        }
        finally
        {
            IsLoading = false;
        }
    }

    private async Task ClearAsync(CancellationToken ct)
    {
        var ok = await _dialogService.ShowConfirmationAsync(
            "Bersihkan Riwayat",
            "Hapus seluruh catatan riwayat upload lokal?",
            "Hapus Semua",
            "Batal").ConfigureAwait(true);
        if (!ok) return;

        await _historyRepository.ClearAsync(ct).ConfigureAwait(true);
        _allRecords.Clear();
        ApplyFilter();
    }

    private void SetFilter(string? filter)
    {
        StatusFilter = string.IsNullOrWhiteSpace(filter) ? "all" : filter.Trim().ToLowerInvariant();
        ApplyFilter();
    }

    private void ApplyFilter()
    {
        HistoryItems.Clear();
        var filtered = StatusFilter == "all"
            ? _allRecords
            : _allRecords.Where(r => string.Equals(r.Status, StatusFilter, StringComparison.OrdinalIgnoreCase));

        foreach (var item in filtered)
        {
            HistoryItems.Add(item);
        }
        IsEmpty = HistoryItems.Count == 0;
        ClearHistoryCommand.RaiseCanExecuteChanged();
    }
}
