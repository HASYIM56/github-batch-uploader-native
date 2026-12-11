using System.Collections.ObjectModel;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class RepositoryManagementViewModel : BaseViewModel
{
    private readonly IGitHubRepositoryService _repoService;
    private readonly ISecureTokenStore _tokenStore;
    private readonly IDialogService _dialogService;

    private string _patInput = string.Empty;
    private string _maskedTokenPreview = "Tidak tersimpan";
    private string _authenticatedLogin = "Belum terhubung";
    private string _searchQuery = string.Empty;
    private string _newRepoName = string.Empty;
    private string _newRepoDescription = string.Empty;
    private bool _newRepoPrivate = true;
    private RepositorySummary? _selectedRepository;
    private readonly List<RepositorySummary> _allRepositories = new();

    public RepositoryManagementViewModel(
        IGitHubRepositoryService repoService,
        ISecureTokenStore tokenStore,
        IDialogService dialogService)
    {
        _repoService = repoService;
        _tokenStore = tokenStore;
        _dialogService = dialogService;

        Title = "Repositories";
        EmptyMessage = "Simpan PAT terenkripsi lalu muat daftar repository GitHub Anda.";

        SaveTokenCommand = new AsyncRelayCommand(SaveTokenAsync, onError: SetError);
        ClearTokenCommand = new AsyncRelayCommand(ClearTokenAsync, onError: SetError);
        LoadRepositoriesCommand = new AsyncRelayCommand(LoadRepositoriesAsync, onError: SetError);
        CreateRepositoryCommand = new AsyncRelayCommand(CreateRepositoryAsync, onError: SetError);
        SelectRepositoryCommand = new AsyncRelayCommand<RepositorySummary>(SelectRepositoryAsync, onError: SetError);
    }

    public ObservableCollection<RepositorySummary> Repositories { get; } = new();
    public ObservableCollection<BranchSummary> SelectedRepoBranches { get; } = new();

    // Never populated from storage — write-only input cleared immediately after SecureStorage persistence
    public string PatInput { get => _patInput; set => SetProperty(ref _patInput, value); }
    public string MaskedTokenPreview { get => _maskedTokenPreview; private set => SetProperty(ref _maskedTokenPreview, value); }
    public string AuthenticatedLogin { get => _authenticatedLogin; private set => SetProperty(ref _authenticatedLogin, value); }
    public string SearchQuery
    {
        get => _searchQuery;
        set
        {
            if (SetProperty(ref _searchQuery, value))
            {
                ApplyFilter();
            }
        }
    }

    public string NewRepoName { get => _newRepoName; set => SetProperty(ref _newRepoName, value); }
    public string NewRepoDescription { get => _newRepoDescription; set => SetProperty(ref _newRepoDescription, value); }
    public bool NewRepoPrivate { get => _newRepoPrivate; set => SetProperty(ref _newRepoPrivate, value); }

    public RepositorySummary? SelectedRepository
    {
        get => _selectedRepository;
        private set => SetProperty(ref _selectedRepository, value);
    }

    public AsyncRelayCommand SaveTokenCommand { get; }
    public AsyncRelayCommand ClearTokenCommand { get; }
    public AsyncRelayCommand LoadRepositoriesCommand { get; }
    public AsyncRelayCommand CreateRepositoryCommand { get; }
    public AsyncRelayCommand<RepositorySummary> SelectRepositoryCommand { get; }

    public async Task InitializeAsync(CancellationToken ct = default)
    {
        ClearError();
        try
        {
            var status = await _repoService.ValidateTokenAndGetStatusAsync(ct).ConfigureAwait(true);
            MaskedTokenPreview = status.MaskedPreview;
            AuthenticatedLogin = status.HasToken
                ? $"@{status.AuthenticatedLogin ?? "terautentikasi"}"
                : "Belum terhubung";
        }
        catch (Exception ex)
        {
            AuthenticatedLogin = "Token invalid / offline";
            SetError(ex);
        }
    }

    private async Task SaveTokenAsync(CancellationToken ct)
    {
        ClearError();
        if (string.IsNullOrWhiteSpace(PatInput))
        {
            SetErrorMessage("Masukkan Personal Access Token (PAT) terlebih dahulu.");
            return;
        }

        IsBusy = true;
        try
        {
            var raw = PatInput.Trim();
            await _tokenStore.SaveTokenAsync(raw, ct).ConfigureAwait(true);
            // Wipe input box immediately so token is never left visible in UI memory
            PatInput = string.Empty;

            var status = await _repoService.ValidateTokenAndGetStatusAsync(ct).ConfigureAwait(true);
            MaskedTokenPreview = status.MaskedPreview;
            AuthenticatedLogin = $"@{status.AuthenticatedLogin ?? "terautentikasi"}";

            await LoadRepositoriesAsync(ct).ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            SetError(ex);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task ClearTokenAsync(CancellationToken ct)
    {
        var confirm = await _dialogService.ShowConfirmationAsync(
            "Hapus Token PAT",
            "Hapus Personal Access Token dari Android SecureStorage?",
            "Hapus",
            "Batal").ConfigureAwait(true);
        if (!confirm) return;

        await _tokenStore.ClearTokenAsync(ct).ConfigureAwait(true);
        PatInput = string.Empty;
        MaskedTokenPreview = "Tidak tersimpan";
        AuthenticatedLogin = "Belum terhubung";
        _allRepositories.Clear();
        Repositories.Clear();
        SelectedRepoBranches.Clear();
        SelectedRepository = null;
        IsEmpty = true;
    }

    private async Task LoadRepositoriesAsync(CancellationToken ct)
    {
        IsLoading = true;
        ClearError();
        try
        {
            var list = await _repoService.GetUserRepositoriesAsync(ct).ConfigureAwait(true);
            _allRepositories.Clear();
            _allRepositories.AddRange(list);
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

    private async Task CreateRepositoryAsync(CancellationToken ct)
    {
        ClearError();
        if (string.IsNullOrWhiteSpace(NewRepoName))
        {
            SetErrorMessage("Nama repository baru wajib diisi.");
            return;
        }

        IsBusy = true;
        try
        {
            var created = await _repoService.CreateRepositoryAsync(
                new CreateRepositoryRequest(NewRepoName.Trim(), NewRepoDescription.Trim(), NewRepoPrivate, true),
                ct).ConfigureAwait(true);

            _allRepositories.Insert(0, created);
            ApplyFilter();
            NewRepoName = string.Empty;
            NewRepoDescription = string.Empty;
            await SelectRepositoryAsync(created, ct).ConfigureAwait(true);
            await _dialogService.ShowAlertAsync("Repository Dibuat", $"Repository '{created.FullName}' berhasil dibuat.").ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            SetError(ex);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task SelectRepositoryAsync(RepositorySummary? repo, CancellationToken ct)
    {
        if (repo is null) return;
        SelectedRepository = repo;
        SelectedRepoBranches.Clear();
        try
        {
            var branches = await _repoService.GetBranchesAsync(repo.Owner, repo.Name, ct).ConfigureAwait(true);
            foreach (var branch in branches)
            {
                SelectedRepoBranches.Add(branch);
            }
        }
        catch (Exception ex)
        {
            SetError(ex);
        }
    }

    private void ApplyFilter()
    {
        Repositories.Clear();
        var query = SearchQuery.Trim();
        var filtered = string.IsNullOrEmpty(query)
            ? _allRepositories
            : _allRepositories.Where(r =>
                r.FullName.Contains(query, StringComparison.OrdinalIgnoreCase) ||
                r.Description.Contains(query, StringComparison.OrdinalIgnoreCase));

        foreach (var item in filtered)
        {
            Repositories.Add(item);
        }

        IsEmpty = Repositories.Count == 0;
    }
}
