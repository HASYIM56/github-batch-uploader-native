using System.Collections.ObjectModel;
using System.Text;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;
using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public sealed class ExplorerViewModel : BaseViewModel
{
    private const int ReposPerPage = 12;

    private readonly IGitHubExplorerService _explorerService;
    private readonly ISecureTokenStore _tokenStore;
    private readonly IPlatformUtilityService? _utilityService;
    private readonly ToastAndLogCoordinator _coordinator;
    private readonly IUiDispatcher _uiDispatcher;

    private string _sessionToken = string.Empty;
    private string _patLoginInput = string.Empty;
    private bool _hasWorkspaceToken;
    private bool _isAuthenticated;
    private ExplorerUser? _currentUser;

    private ExplorerSubRoute _activeRoute = ExplorerSubRoute.Dashboard;
    private bool _isSidebarCollapsed;
    private bool _isMobileDrawerOpen;

    // Dashboard & Repos filters
    private string _repoSearchQuery = string.Empty;
    private string _repoVisibilityFilter = "all"; // all | public | private
    private string _repoLanguageFilter = "all";
    private string _repoSortBy = "updated"; // updated | stars | name
    private bool _isRepoGridView = true;
    private int _currentPage = 1;
    private int _totalPages = 1;
    private string _reposLoadingStatus = string.Empty;

    // KPI summaries
    private int _totalReposCount;
    private int _totalStarsCount;
    private int _publicReposCount;
    private int _privateReposCount;
    private int _forksCount;

    // RepoDetail state
    private ExplorerRepo? _selectedRepo;
    private ExplorerDetailTab _activeDetailTab = ExplorerDetailTab.Code;
    private string _selectedBranch = "main";
    private string _currentPath = string.Empty;
    private bool _isStarred;
    private int _starCount;
    private string _treeLoadingNote = string.Empty;
    private Dictionary<string, IReadOnlyList<ExplorerContentItem>>? _cachedTreeIndex;
    private ExplorerContentItem? _selectedFile;
    private string _decodedFileContent = string.Empty;
    private bool _isMarkdownFile;
    private bool _isImageFile;
    private string _issueStateFilter = "open";
    private string _pullStateFilter = "open";

    // Modals
    private ExplorerModalKind _activeModal = ExplorerModalKind.None;
    private string _modalRepoName = string.Empty;
    private string _modalRepoDescription = string.Empty;
    private bool _modalRepoPrivate = true;
    private bool _modalRepoAutoInit = true;
    private string _modalIssueTitle = string.Empty;
    private string _modalIssueBody = string.Empty;
    private ExplorerIssue? _inspectedIssue;
    private ExplorerPull? _inspectedPull;

    private readonly List<ExplorerRepo> _allRepos = [];

    public ExplorerViewModel(
        IGitHubExplorerService explorerService,
        ISecureTokenStore tokenStore,
        ToastAndLogCoordinator coordinator,
        IPlatformUtilityService? utilityService = null,
        IUiDispatcher? uiDispatcher = null)
    {
        _explorerService = explorerService ?? throw new ArgumentNullException(nameof(explorerService));
        _tokenStore = tokenStore ?? throw new ArgumentNullException(nameof(tokenStore));
        _coordinator = coordinator ?? throw new ArgumentNullException(nameof(coordinator));
        _utilityService = utilityService;
        _uiDispatcher = uiDispatcher ?? InlineUiDispatcher.Instance;

        _explorerService.RateLimitUpdated += (_, rl) =>
        {
            _uiDispatcher.Post(() =>
            {
                LatestRateLimit = rl;
                RateLimitUpdated?.Invoke(this, rl);
            });
        };
        _explorerService.ScopesUpdated += (_, scopes) =>
        {
            _uiDispatcher.Post(() =>
            {
                OAuthScopes.Clear();
                foreach (var s in scopes) OAuthScopes.Add(s);
            });
        };

        LoginWithPatCommand = new AsyncRelayCommand(LoginWithPatAsync, onError: HandleError);
        QuickUseWorkspacePatCommand = new AsyncRelayCommand(QuickUseWorkspacePatAsync, onError: HandleError);
        RefreshCommand = new AsyncRelayCommand(RefreshRepositoriesAsync, onError: HandleError);
        LogoutCommand = new RelayCommand(Logout);
        SetRouteCommand = new RelayCommand<string>(SetRoute);
        ToggleSidebarCommand = new RelayCommand(() => IsSidebarCollapsed = !IsSidebarCollapsed);
        ToggleMobileDrawerCommand = new RelayCommand(() => IsMobileDrawerOpen = !IsMobileDrawerOpen);

        SetRepoVisibilityFilterCommand = new RelayCommand<string>(f => { RepoVisibilityFilter = f ?? "all"; CurrentPage = 1; ApplyRepoFilters(); });
        SetRepoLanguageFilterCommand = new RelayCommand<string>(l => { RepoLanguageFilter = l ?? "all"; CurrentPage = 1; ApplyRepoFilters(); });
        SetRepoSortCommand = new RelayCommand<string>(s => { RepoSortBy = s ?? "updated"; CurrentPage = 1; ApplyRepoFilters(); });
        ToggleRepoViewModeCommand = new RelayCommand<string>(m => IsRepoGridView = string.Equals(m, "grid", StringComparison.OrdinalIgnoreCase));
        PrevPageCommand = new RelayCommand(() => { if (CurrentPage > 1) { CurrentPage--; ApplyRepoFilters(); } });
        NextPageCommand = new RelayCommand(() => { if (CurrentPage < TotalPages) { CurrentPage++; ApplyRepoFilters(); } });

        OpenRepoDetailCommand = new AsyncRelayCommand<ExplorerRepo>(OpenRepoDetailAsync, onError: HandleError);
        SelectBranchCommand = new AsyncRelayCommand<string>(SelectBranchAsync, onError: HandleError);
        SetDetailTabCommand = new AsyncRelayCommand<string>(SetDetailTabAsync, onError: HandleError);
        NavigateFolderCommand = new AsyncRelayCommand<ExplorerContentItem>(NavigateContentItemAsync, onError: HandleError);
        NavigateBreadcrumbCommand = new AsyncRelayCommand<string>(NavigateBreadcrumbAsync, onError: HandleError);
        CloseFileViewerCommand = new RelayCommand(() => SelectedFile = null);
        ToggleStarCommand = new AsyncRelayCommand(ToggleStarAsync, onError: HandleError);
        SendToWorkspaceCommand = new RelayCommand(SendSelectedRepoToWorkspace);
        CopyCloneUrlCommand = new AsyncRelayCommand(CopyCloneUrlAsync);
        OpenExternalRepoUrlCommand = new AsyncRelayCommand<string>(OpenExternalUrlAsync);

        SetIssueStateFilterCommand = new AsyncRelayCommand<string>(SetIssueStateFilterAsync, onError: HandleError);
        SetPullStateFilterCommand = new AsyncRelayCommand<string>(SetPullStateFilterAsync, onError: HandleError);

        OpenCreateRepoModalCommand = new RelayCommand(OpenCreateRepoModal);
        OpenEditRepoModalCommand = new RelayCommand(OpenEditRepoModal);
        OpenCreateIssueModalCommand = new RelayCommand(OpenCreateIssueModal);
        InspectIssueCommand = new RelayCommand<ExplorerIssue>(issue => { InspectedIssue = issue; ActiveModal = ExplorerModalKind.IssueDetail; });
        InspectPullCommand = new RelayCommand<ExplorerPull>(pr => { InspectedPull = pr; ActiveModal = ExplorerModalKind.PullDetail; });
        CloseModalCommand = new RelayCommand(() => ActiveModal = ExplorerModalKind.None);

        SubmitCreateRepoCommand = new AsyncRelayCommand(SubmitCreateRepoAsync, onError: HandleError);
        SubmitEditRepoCommand = new AsyncRelayCommand(SubmitEditRepoAsync, onError: HandleError);
        SubmitCreateIssueCommand = new AsyncRelayCommand(SubmitCreateIssueAsync, onError: HandleError);
    }

    public event EventHandler<RateLimitInfo>? RateLimitUpdated;
    public event EventHandler<(string Owner, string Repo, string Branch, bool IsPrivate)>? SendToWorkspaceRequested;
    public event EventHandler? TokenSavedInExplorer;

    public ObservableCollection<ExplorerRepo> PinnedRepos { get; } = [];
    public ObservableCollection<ExplorerRepo> RecentRepos { get; } = [];
    public ObservableCollection<ExplorerRepo> PagedRepos { get; } = [];
    public ObservableCollection<LanguageStatItem> LanguageStats { get; } = [];
    public ObservableCollection<string> AvailableLanguages { get; } = ["all"];
    public ObservableCollection<string> OAuthScopes { get; } = [];

    public ObservableCollection<ExplorerBranch> RepoBranches { get; } = [];
    public ObservableCollection<ExplorerContentItem> CurrentDirectoryItems { get; } = [];
    public ObservableCollection<string> BreadcrumbSegments { get; } = [];
    public ObservableCollection<MarkdownBlock> MarkdownBlocks { get; } = [];
    public ObservableCollection<ExplorerCommit> Commits { get; } = [];
    public ObservableCollection<ExplorerIssue> Issues { get; } = [];
    public ObservableCollection<ExplorerPull> Pulls { get; } = [];

    public string PatLoginInput { get => _patLoginInput; set => SetProperty(ref _patLoginInput, value); }
    public bool HasWorkspaceToken { get => _hasWorkspaceToken; private set => SetProperty(ref _hasWorkspaceToken, value); }
    public bool IsAuthenticated { get => _isAuthenticated; private set => SetProperty(ref _isAuthenticated, value); }
    public ExplorerUser? CurrentUser { get => _currentUser; private set => SetProperty(ref _currentUser, value); }
    public RateLimitInfo? LatestRateLimit { get; private set; }

    public ExplorerSubRoute ActiveRoute
    {
        get => _activeRoute;
        private set
        {
            if (SetProperty(ref _activeRoute, value))
            {
                OnPropertyChanged(nameof(IsDashboardRoute));
                OnPropertyChanged(nameof(IsReposRoute));
                OnPropertyChanged(nameof(IsRepoDetailRoute));
                OnPropertyChanged(nameof(IsProfileRoute));
                IsMobileDrawerOpen = false;
            }
        }
    }

    public bool IsDashboardRoute => ActiveRoute == ExplorerSubRoute.Dashboard;
    public bool IsReposRoute => ActiveRoute == ExplorerSubRoute.Repos;
    public bool IsRepoDetailRoute => ActiveRoute == ExplorerSubRoute.Detail;
    public bool IsProfileRoute => ActiveRoute == ExplorerSubRoute.Profile;

    public bool IsSidebarCollapsed { get => _isSidebarCollapsed; set => SetProperty(ref _isSidebarCollapsed, value); }
    public bool IsMobileDrawerOpen { get => _isMobileDrawerOpen; set => SetProperty(ref _isMobileDrawerOpen, value); }

    public int TotalReposCount { get => _totalReposCount; private set => SetProperty(ref _totalReposCount, value); }
    public int TotalStarsCount { get => _totalStarsCount; private set => SetProperty(ref _totalStarsCount, value); }
    public int PublicReposCount { get => _publicReposCount; private set => SetProperty(ref _publicReposCount, value); }
    public int PrivateReposCount { get => _privateReposCount; private set => SetProperty(ref _privateReposCount, value); }
    public int ForksCount { get => _forksCount; private set => SetProperty(ref _forksCount, value); }

    public string RepoSearchQuery
    {
        get => _repoSearchQuery;
        set { if (SetProperty(ref _repoSearchQuery, value)) { CurrentPage = 1; ApplyRepoFilters(); } }
    }
    public string RepoVisibilityFilter { get => _repoVisibilityFilter; private set => SetProperty(ref _repoVisibilityFilter, value); }
    public string RepoLanguageFilter { get => _repoLanguageFilter; private set => SetProperty(ref _repoLanguageFilter, value); }
    public string RepoSortBy { get => _repoSortBy; private set => SetProperty(ref _repoSortBy, value); }
    public bool IsRepoGridView { get => _isRepoGridView; private set { if (SetProperty(ref _isRepoGridView, value)) OnPropertyChanged(nameof(IsRepoTableView)); } }
    public bool IsRepoTableView => !IsRepoGridView;
    public int CurrentPage { get => _currentPage; private set { if (SetProperty(ref _currentPage, value)) OnPropertyChanged(nameof(PageIndicatorLabel)); } }
    public int TotalPages { get => _totalPages; private set { if (SetProperty(ref _totalPages, value)) OnPropertyChanged(nameof(PageIndicatorLabel)); } }
    public string PageIndicatorLabel => $"Halaman {CurrentPage} / {Math.Max(1, TotalPages)}";
    public string ReposLoadingStatus { get => _reposLoadingStatus; private set => SetProperty(ref _reposLoadingStatus, value); }

    public ExplorerRepo? SelectedRepo { get => _selectedRepo; private set => SetProperty(ref _selectedRepo, value); }
    public ExplorerDetailTab ActiveDetailTab
    {
        get => _activeDetailTab;
        private set
        {
            if (SetProperty(ref _activeDetailTab, value))
            {
                OnPropertyChanged(nameof(IsCodeTab));
                OnPropertyChanged(nameof(IsCommitsTab));
                OnPropertyChanged(nameof(IsIssuesTab));
                OnPropertyChanged(nameof(IsPullsTab));
            }
        }
    }
    public bool IsCodeTab => ActiveDetailTab == ExplorerDetailTab.Code;
    public bool IsCommitsTab => ActiveDetailTab == ExplorerDetailTab.Commits;
    public bool IsIssuesTab => ActiveDetailTab == ExplorerDetailTab.Issues;
    public bool IsPullsTab => ActiveDetailTab == ExplorerDetailTab.Pulls;

    public string SelectedBranch { get => _selectedBranch; private set => SetProperty(ref _selectedBranch, value); }
    public string CurrentPath { get => _currentPath; private set => SetProperty(ref _currentPath, value); }
    public bool IsStarred { get => _isStarred; private set => SetProperty(ref _isStarred, value); }
    public int StarCount { get => _starCount; private set => SetProperty(ref _starCount, value); }
    public string TreeLoadingNote { get => _treeLoadingNote; private set => SetProperty(ref _treeLoadingNote, value); }

    public ExplorerContentItem? SelectedFile
    {
        get => _selectedFile;
        private set { if (SetProperty(ref _selectedFile, value)) OnPropertyChanged(nameof(HasSelectedFile)); }
    }
    public bool HasSelectedFile => SelectedFile is not null;
    public string DecodedFileContent { get => _decodedFileContent; private set => SetProperty(ref _decodedFileContent, value); }
    public bool IsMarkdownFile { get => _isMarkdownFile; private set => SetProperty(ref _isMarkdownFile, value); }
    public bool IsImageFile { get => _isImageFile; private set => SetProperty(ref _isImageFile, value); }
    public string IssueStateFilter { get => _issueStateFilter; private set => SetProperty(ref _issueStateFilter, value); }
    public string PullStateFilter { get => _pullStateFilter; private set => SetProperty(ref _pullStateFilter, value); }

    public ExplorerModalKind ActiveModal
    {
        get => _activeModal;
        private set
        {
            if (SetProperty(ref _activeModal, value))
            {
                OnPropertyChanged(nameof(IsAnyModalOpen));
                OnPropertyChanged(nameof(IsCreateRepoModal));
                OnPropertyChanged(nameof(IsEditRepoModal));
                OnPropertyChanged(nameof(IsCreateIssueModal));
                OnPropertyChanged(nameof(IsIssueDetailModal));
                OnPropertyChanged(nameof(IsPrDetailModal));
            }
        }
    }

    public bool IsAnyModalOpen => ActiveModal != ExplorerModalKind.None;
    public bool IsCreateRepoModal => ActiveModal == ExplorerModalKind.CreateRepo;
    public bool IsEditRepoModal => ActiveModal == ExplorerModalKind.EditRepo;
    public bool IsCreateIssueModal => ActiveModal == ExplorerModalKind.CreateIssue;
    public bool IsIssueDetailModal => ActiveModal == ExplorerModalKind.IssueDetail;
    public bool IsPrDetailModal => ActiveModal == ExplorerModalKind.PullDetail;

    public string ModalRepoName { get => _modalRepoName; set => SetProperty(ref _modalRepoName, value); }
    public string ModalRepoDescription { get => _modalRepoDescription; set => SetProperty(ref _modalRepoDescription, value); }
    public bool ModalRepoPrivate { get => _modalRepoPrivate; set => SetProperty(ref _modalRepoPrivate, value); }
    public bool ModalRepoAutoInit { get => _modalRepoAutoInit; set => SetProperty(ref _modalRepoAutoInit, value); }
    public string ModalIssueTitle { get => _modalIssueTitle; set => SetProperty(ref _modalIssueTitle, value); }
    public string ModalIssueBody { get => _modalIssueBody; set => SetProperty(ref _modalIssueBody, value); }
    public ExplorerIssue? InspectedIssue { get => _inspectedIssue; private set => SetProperty(ref _inspectedIssue, value); }
    public ExplorerPull? InspectedPull { get => _inspectedPull; private set => SetProperty(ref _inspectedPull, value); }

    public AsyncRelayCommand LoginWithPatCommand { get; }
    public AsyncRelayCommand QuickUseWorkspacePatCommand { get; }
    public AsyncRelayCommand RefreshCommand { get; }
    public RelayCommand LogoutCommand { get; }
    public RelayCommand<string> SetRouteCommand { get; }
    public RelayCommand ToggleSidebarCommand { get; }
    public RelayCommand ToggleMobileDrawerCommand { get; }
    public RelayCommand<string> SetRepoVisibilityFilterCommand { get; }
    public RelayCommand<string> SetRepoLanguageFilterCommand { get; }
    public RelayCommand<string> SetRepoSortCommand { get; }
    public RelayCommand<string> ToggleRepoViewModeCommand { get; }
    public RelayCommand PrevPageCommand { get; }
    public RelayCommand NextPageCommand { get; }
    public AsyncRelayCommand<ExplorerRepo> OpenRepoDetailCommand { get; }
    public AsyncRelayCommand<string> SelectBranchCommand { get; }
    public AsyncRelayCommand<string> SetDetailTabCommand { get; }
    public AsyncRelayCommand<ExplorerContentItem> NavigateFolderCommand { get; }
    public AsyncRelayCommand<string> NavigateBreadcrumbCommand { get; }
    public RelayCommand CloseFileViewerCommand { get; }
    public AsyncRelayCommand ToggleStarCommand { get; }
    public RelayCommand SendToWorkspaceCommand { get; }
    public AsyncRelayCommand CopyCloneUrlCommand { get; }
    public AsyncRelayCommand<string> OpenExternalRepoUrlCommand { get; }
    public AsyncRelayCommand<string> SetIssueStateFilterCommand { get; }
    public AsyncRelayCommand<string> SetPullStateFilterCommand { get; }
    public RelayCommand OpenCreateRepoModalCommand { get; }
    public RelayCommand OpenEditRepoModalCommand { get; }
    public RelayCommand OpenCreateIssueModalCommand { get; }
    public RelayCommand<ExplorerIssue> InspectIssueCommand { get; }
    public RelayCommand<ExplorerPull> InspectPullCommand { get; }
    public RelayCommand CloseModalCommand { get; }
    public AsyncRelayCommand SubmitCreateRepoCommand { get; }
    public AsyncRelayCommand SubmitEditRepoCommand { get; }
    public AsyncRelayCommand SubmitCreateIssueCommand { get; }

    public async Task SyncWorkspaceTokenStatusAsync(CancellationToken ct = default)
    {
        try
        {
            var token = await _tokenStore.GetTokenAsync(ct).ConfigureAwait(true);
            HasWorkspaceToken = !string.IsNullOrWhiteSpace(GitHubCommitService.SanitizeToken(token));
        }
        catch
        {
            HasWorkspaceToken = false;
        }
    }

    public async Task TryRestoreFromSecureTokenAsync(CancellationToken ct = default)
    {
        var token = GitHubCommitService.SanitizeToken(await _tokenStore.GetTokenAsync(ct).ConfigureAwait(true));
        HasWorkspaceToken = !string.IsNullOrWhiteSpace(token);
        if (HasWorkspaceToken && !IsAuthenticated)
        {
            await AuthenticateSessionAsync(token, silent: true, ct).ConfigureAwait(true);
        }
    }

    public async Task OpenRepoFromWorkspaceAsync(string owner, string repoName, string branch, CancellationToken ct = default)
    {
        if (!IsAuthenticated)
        {
            await TryRestoreFromSecureTokenAsync(ct).ConfigureAwait(true);
        }
        var found = _allRepos.FirstOrDefault(r =>
            string.Equals(r.OwnerLogin, owner, StringComparison.OrdinalIgnoreCase) &&
            string.Equals(r.Name, repoName, StringComparison.OrdinalIgnoreCase));
        if (found is not null)
        {
            await OpenRepoDetailAsync(found, ct).ConfigureAwait(true);
        }
        else
        {
            ActiveRoute = ExplorerSubRoute.Repos;
            RepoSearchQuery = repoName;
        }
    }

    private async Task QuickUseWorkspacePatAsync(CancellationToken ct)
    {
        var token = GitHubCommitService.SanitizeToken(await _tokenStore.GetTokenAsync(ct).ConfigureAwait(true));
        if (string.IsNullOrWhiteSpace(token))
        {
            HasWorkspaceToken = false;
            _coordinator.ShowToast("Belum ada PAT tersimpan di Workspace.", ActivityLogLevel.Warn);
            return;
        }
        HasWorkspaceToken = true;
        await AuthenticateSessionAsync(token, silent: false, ct).ConfigureAwait(true);
    }

    private async Task LoginWithPatAsync(CancellationToken ct)
    {
        var raw = GitHubCommitService.SanitizeToken(PatLoginInput);
        if (string.IsNullOrWhiteSpace(raw))
        {
            _coordinator.ShowToast("Masukkan Personal Access Token GitHub.", ActivityLogLevel.Warn);
            return;
        }
        PatLoginInput = string.Empty;
        await AuthenticateSessionAsync(raw, silent: false, ct).ConfigureAwait(true);

        if (IsAuthenticated)
        {
            var existing = await _tokenStore.GetTokenAsync(ct).ConfigureAwait(true);
            if (string.IsNullOrWhiteSpace(existing))
            {
                await _tokenStore.SaveTokenAsync(raw, ct).ConfigureAwait(true);
                HasWorkspaceToken = true;
                TokenSavedInExplorer?.Invoke(this, EventArgs.Empty);
            }
        }
    }

    private async Task RefreshRepositoriesAsync(CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(_sessionToken))
        {
            await QuickUseWorkspacePatAsync(ct).ConfigureAwait(true);
            return;
        }

        await AuthenticateSessionAsync(_sessionToken, silent: false, ct).ConfigureAwait(true);
    }

    private async Task AuthenticateSessionAsync(string token, bool silent, CancellationToken ct)
    {
        ClearError();
        IsLoading = true;
        ReposLoadingStatus = "Memvalidasi PAT & memuat repository...";
        try
        {
            var cleaned = GitHubCommitService.SanitizeToken(token);
            var user = await _explorerService.ValidateAndGetUserAsync(cleaned, ct).ConfigureAwait(true);
            _sessionToken = cleaned;
            CurrentUser = user;
            IsAuthenticated = true;
            if (ActiveRoute == ExplorerSubRoute.Detail && SelectedRepo is null)
            {
                ActiveRoute = ExplorerSubRoute.Dashboard;
            }

            var progress = new SyncProgress(msg => _uiDispatcher.Post(() => ReposLoadingStatus = msg));
            var repos = await _explorerService.FetchAllRepositoriesAsync(cleaned, progress, ct).ConfigureAwait(true);
            PopulateRepositories(repos);
            ReposLoadingStatus = string.Empty;
            _coordinator.AddLog($"GitHub Explorer memuat {repos.Count} repository untuk @{user.Login}.", ActivityLogLevel.Info);

            if (!silent)
            {
                _coordinator.ShowToast($"GitHub Explorer aktif (@{user.Login})", ActivityLogLevel.Success);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            ReposLoadingStatus = string.Empty;
        }
        catch (Exception ex)
        {
            ReposLoadingStatus = string.Empty;
            SetError(ex);
            _coordinator.AddLog($"GitHub Explorer gagal memuat repository: {ErrorMessage}", ActivityLogLevel.Warn);
            if (!silent)
            {
                _coordinator.ShowToast(ErrorMessage, ActivityLogLevel.Error);
            }
        }
        finally
        {
            IsLoading = false;
        }
    }

    private void Logout()
    {
        _sessionToken = string.Empty;
        CurrentUser = null;
        IsAuthenticated = false;
        ClearError();
        _allRepos.Clear();
        PagedRepos.Clear();
        RecentRepos.Clear();
        PinnedRepos.Clear();
        SelectedRepo = null;
    }

    private sealed class SyncProgress(Action<string> onReport) : IProgress<string>
    {
        public void Report(string value) => onReport(value);
    }

    private void PopulateRepositories(IReadOnlyList<ExplorerRepo> repos)
    {
        _allRepos.Clear();
        _allRepos.AddRange(repos);

        TotalReposCount = repos.Count;
        TotalStarsCount = repos.Sum(r => r.StargazersCount);
        PublicReposCount = repos.Count(r => !r.IsPrivate);
        PrivateReposCount = repos.Count(r => r.IsPrivate);
        ForksCount = repos.Count(r => r.IsFork);

        PinnedRepos.Clear();
        foreach (var r in repos.OrderByDescending(r => r.StargazersCount).Take(5)) PinnedRepos.Add(r);

        RecentRepos.Clear();
        foreach (var r in repos.OrderByDescending(r => r.UpdatedAt).Take(6)) RecentRepos.Add(r);

        var langCounts = repos
            .GroupBy(r => string.IsNullOrWhiteSpace(r.Language) ? "Other" : r.Language!)
            .Select(g => (Lang: g.Key, Count: g.Count()))
            .OrderByDescending(x => x.Count)
            .ToList();

        LanguageStats.Clear();
        var total = Math.Max(1, repos.Count);
        foreach (var item in langCounts.Take(6))
        {
            var pct = Math.Round((item.Count * 100.0) / total, 1);
            LanguageStats.Add(new LanguageStatItem(item.Lang, item.Count, pct, ExplorerSyntaxAndMarkdownHelper.GetLanguageColor(item.Lang)));
        }

        AvailableLanguages.Clear();
        AvailableLanguages.Add("all");
        foreach (var item in langCounts) AvailableLanguages.Add(item.Lang);

        ApplyRepoFilters();
    }

    private void ApplyRepoFilters()
    {
        var q = RepoSearchQuery.Trim();
        var filtered = _allRepos.Where(r =>
        {
            if (RepoVisibilityFilter == "public" && r.IsPrivate) return false;
            if (RepoVisibilityFilter == "private" && !r.IsPrivate) return false;
            if (!string.Equals(RepoLanguageFilter, "all", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(r.Language ?? "Other", RepoLanguageFilter, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            if (!string.IsNullOrEmpty(q) &&
                !r.FullName.Contains(q, StringComparison.OrdinalIgnoreCase) &&
                !(r.Description ?? string.Empty).Contains(q, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            return true;
        });

        IEnumerable<ExplorerRepo> sorted = RepoSortBy switch
        {
            "stars" => filtered.OrderByDescending(r => r.StargazersCount),
            "name" => filtered.OrderBy(r => r.Name, StringComparer.OrdinalIgnoreCase),
            _ => filtered.OrderByDescending(r => r.UpdatedAt)
        };

        var list = sorted.ToList();
        TotalPages = Math.Max(1, (int)Math.Ceiling(list.Count / (double)ReposPerPage));
        if (CurrentPage > TotalPages) CurrentPage = TotalPages;

        PagedRepos.Clear();
        foreach (var item in list.Skip((CurrentPage - 1) * ReposPerPage).Take(ReposPerPage))
        {
            PagedRepos.Add(item);
        }
    }

    private void SetRoute(string? routeName)
    {
        ActiveRoute = routeName?.ToLowerInvariant() switch
        {
            "repos" => ExplorerSubRoute.Repos,
            "profile" => ExplorerSubRoute.Profile,
            _ => ExplorerSubRoute.Dashboard
        };
    }

    private async Task OpenRepoDetailAsync(ExplorerRepo? repo, CancellationToken ct)
    {
        if (repo is null || string.IsNullOrWhiteSpace(_sessionToken)) return;
        SelectedRepo = repo;
        SelectedBranch = string.IsNullOrWhiteSpace(repo.DefaultBranch) ? "main" : repo.DefaultBranch;
        StarCount = repo.StargazersCount;
        CurrentPath = string.Empty;
        SelectedFile = null;
        ActiveDetailTab = ExplorerDetailTab.Code;
        ActiveRoute = ExplorerSubRoute.Detail;

        IsLoading = true;
        try
        {
            var branchesTask = _explorerService.FetchBranchesAsync(_sessionToken, repo.OwnerLogin, repo.Name, ct);
            var starTask = _explorerService.IsStarredAsync(_sessionToken, repo.OwnerLogin, repo.Name, ct);
            await Task.WhenAll(branchesTask, starTask).ConfigureAwait(true);

            RepoBranches.Clear();
            foreach (var b in branchesTask.Result) RepoBranches.Add(b);
            IsStarred = starTask.Result;

            await LoadRepoTreeForBranchAsync(SelectedBranch, ct).ConfigureAwait(true);
        }
        finally
        {
            IsLoading = false;
        }
    }

    private async Task SelectBranchAsync(string? branch, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(branch) || SelectedRepo is null) return;
        SelectedBranch = branch;
        CurrentPath = string.Empty;
        SelectedFile = null;
        await LoadRepoTreeForBranchAsync(branch, ct).ConfigureAwait(true);
    }

    private async Task LoadRepoTreeForBranchAsync(string branch, CancellationToken ct)
    {
        if (SelectedRepo is null) return;
        TreeLoadingNote = "Memuat Git Trees...";
        try
        {
            var res = await _explorerService.FetchRepoTreeWithFallbackAsync(
                _sessionToken, SelectedRepo.OwnerLogin, SelectedRepo.Name, branch, null, ct).ConfigureAwait(true);
            _cachedTreeIndex = GitHubExplorerService.BuildDirectoryIndexFromTree(res.Tree);
            TreeLoadingNote = res.UsedSubtreeFallback
                ? $"BFS Tree fallback ({res.EntryCount} entri)"
                : $"{res.EntryCount} entri";
            await ShowDirectoryAsync(string.Empty, ct).ConfigureAwait(true);
        }
        catch
        {
            _cachedTreeIndex = null;
            TreeLoadingNote = "Fallback Contents API";
            await ShowDirectoryAsync(string.Empty, ct).ConfigureAwait(true);
        }
    }

    private async Task ShowDirectoryAsync(string path, CancellationToken ct)
    {
        if (SelectedRepo is null) return;
        CurrentPath = path;
        BreadcrumbSegments.Clear();
        if (!string.IsNullOrWhiteSpace(path))
        {
            foreach (var seg in path.Split('/', StringSplitOptions.RemoveEmptyEntries)) BreadcrumbSegments.Add(seg);
        }

        IReadOnlyList<ExplorerContentItem> items;
        if (_cachedTreeIndex is not null && _cachedTreeIndex.TryGetValue(path, out var cached))
        {
            items = cached;
        }
        else
        {
            items = await _explorerService.FetchDirectoryContentsAsync(_sessionToken, SelectedRepo.OwnerLogin, SelectedRepo.Name, path, SelectedBranch, ct).ConfigureAwait(true);
        }

        CurrentDirectoryItems.Clear();
        foreach (var item in items) CurrentDirectoryItems.Add(item);

        // Auto-render README if on root
        if (string.IsNullOrEmpty(path))
        {
            var readme = items.FirstOrDefault(i => i.Type == "file" && i.Name.StartsWith("README", StringComparison.OrdinalIgnoreCase));
            if (readme is not null)
            {
                await LoadFilePreviewAsync(readme, ct).ConfigureAwait(true);
            }
        }
    }

    private async Task NavigateContentItemAsync(ExplorerContentItem? item, CancellationToken ct)
    {
        if (item is null) return;
        if (item.Type == "dir")
        {
            SelectedFile = null;
            await ShowDirectoryAsync(item.Path, ct).ConfigureAwait(true);
        }
        else
        {
            await LoadFilePreviewAsync(item, ct).ConfigureAwait(true);
        }
    }

    private async Task NavigateBreadcrumbAsync(string? targetPath, CancellationToken ct)
    {
        SelectedFile = null;
        await ShowDirectoryAsync(targetPath ?? string.Empty, ct).ConfigureAwait(true);
    }

    private async Task LoadFilePreviewAsync(ExplorerContentItem item, CancellationToken ct)
    {
        if (SelectedRepo is null) return;
        var loaded = await _explorerService.FetchFileContentsAsync(
            _sessionToken, SelectedRepo.OwnerLogin, SelectedRepo.Name, item.Path, SelectedBranch, ct).ConfigureAwait(true);
        SelectedFile = loaded;
        IsImageFile = ExplorerSyntaxAndMarkdownHelper.IsImageFile(loaded.Name);
        IsMarkdownFile = ExplorerSyntaxAndMarkdownHelper.IsMarkdownFile(loaded.Name);
        DecodedFileContent = ExplorerSyntaxAndMarkdownHelper.DecodeBase64Utf8(loaded.Content);

        MarkdownBlocks.Clear();
        if (IsMarkdownFile)
        {
            foreach (var b in ExplorerSyntaxAndMarkdownHelper.ParseMarkdownBlocks(DecodedFileContent))
            {
                MarkdownBlocks.Add(b);
            }
        }
    }

    private async Task SetDetailTabAsync(string? tab, CancellationToken ct)
    {
        ActiveDetailTab = tab?.ToLowerInvariant() switch
        {
            "commits" => ExplorerDetailTab.Commits,
            "issues" => ExplorerDetailTab.Issues,
            "pulls" => ExplorerDetailTab.Pulls,
            _ => ExplorerDetailTab.Code
        };

        if (SelectedRepo is null) return;
        if (ActiveDetailTab == ExplorerDetailTab.Commits && Commits.Count == 0)
        {
            var (items, _) = await _explorerService.FetchCommitsAsync(_sessionToken, SelectedRepo.OwnerLogin, SelectedRepo.Name, SelectedBranch, 1, ct).ConfigureAwait(true);
            Commits.Clear();
            foreach (var c in items) Commits.Add(c);
        }
        else if (ActiveDetailTab == ExplorerDetailTab.Issues && Issues.Count == 0)
        {
            await LoadIssuesAsync(ct).ConfigureAwait(true);
        }
        else if (ActiveDetailTab == ExplorerDetailTab.Pulls && Pulls.Count == 0)
        {
            await LoadPullsAsync(ct).ConfigureAwait(true);
        }
    }

    private async Task SetIssueStateFilterAsync(string? state, CancellationToken ct)
    {
        IssueStateFilter = state ?? "open";
        await LoadIssuesAsync(ct).ConfigureAwait(true);
    }

    private async Task LoadIssuesAsync(CancellationToken ct)
    {
        if (SelectedRepo is null) return;
        var (items, _) = await _explorerService.FetchIssuesAsync(_sessionToken, SelectedRepo.OwnerLogin, SelectedRepo.Name, IssueStateFilter, 1, ct).ConfigureAwait(true);
        Issues.Clear();
        foreach (var i in items) Issues.Add(i);
    }

    private async Task SetPullStateFilterAsync(string? state, CancellationToken ct)
    {
        PullStateFilter = state ?? "open";
        await LoadPullsAsync(ct).ConfigureAwait(true);
    }

    private async Task LoadPullsAsync(CancellationToken ct)
    {
        if (SelectedRepo is null) return;
        var (items, _) = await _explorerService.FetchPullsAsync(_sessionToken, SelectedRepo.OwnerLogin, SelectedRepo.Name, PullStateFilter, 1, ct).ConfigureAwait(true);
        Pulls.Clear();
        foreach (var p in items) Pulls.Add(p);
    }

    private async Task ToggleStarAsync(CancellationToken ct)
    {
        if (SelectedRepo is null) return;
        var next = !IsStarred;
        await _explorerService.SetStarredAsync(_sessionToken, SelectedRepo.OwnerLogin, SelectedRepo.Name, next, ct).ConfigureAwait(true);
        IsStarred = next;
        StarCount = Math.Max(0, StarCount + (next ? 1 : -1));
        _coordinator.ShowToast(next ? "Repository dibintangi." : "Bintang repository dihapus.", ActivityLogLevel.Info);
    }

    private void SendSelectedRepoToWorkspace()
    {
        if (SelectedRepo is null) return;
        SendToWorkspaceRequested?.Invoke(this, (SelectedRepo.OwnerLogin, SelectedRepo.Name, SelectedBranch, SelectedRepo.IsPrivate));
    }

    private async Task CopyCloneUrlAsync()
    {
        if (SelectedRepo is null || _utilityService is null) return;
        await _utilityService.CopyToClipboardAsync(SelectedRepo.CloneUrl).ConfigureAwait(true);
        _coordinator.ShowToast("Clone URL disalin ke clipboard.", ActivityLogLevel.Success);
    }

    private async Task OpenExternalUrlAsync(string? url)
    {
        if (!string.IsNullOrWhiteSpace(url) && _utilityService is not null)
        {
            await _utilityService.OpenExternalUrlAsync(url).ConfigureAwait(true);
        }
    }

    private void OpenCreateRepoModal()
    {
        ModalRepoName = string.Empty;
        ModalRepoDescription = string.Empty;
        ModalRepoPrivate = true;
        ModalRepoAutoInit = true;
        ActiveModal = ExplorerModalKind.CreateRepo;
    }

    private void OpenEditRepoModal()
    {
        if (SelectedRepo is null) return;
        ModalRepoName = SelectedRepo.Name;
        ModalRepoDescription = SelectedRepo.Description ?? string.Empty;
        ModalRepoPrivate = SelectedRepo.IsPrivate;
        ActiveModal = ExplorerModalKind.EditRepo;
    }

    private void OpenCreateIssueModal()
    {
        ModalIssueTitle = string.Empty;
        ModalIssueBody = string.Empty;
        ActiveModal = ExplorerModalKind.CreateIssue;
    }

    private async Task SubmitCreateRepoAsync(CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(ModalRepoName)) return;
        var created = await _explorerService.CreateRepositoryAsync(_sessionToken, ModalRepoName, ModalRepoDescription, ModalRepoPrivate, ModalRepoAutoInit, ct).ConfigureAwait(true);
        ActiveModal = ExplorerModalKind.None;
        _allRepos.Insert(0, created);
        PopulateRepositories(_allRepos.ToList());
        _coordinator.ShowToast($"Repository {created.FullName} dibuat.", ActivityLogLevel.Success);
    }

    private async Task SubmitEditRepoAsync(CancellationToken ct)
    {
        if (SelectedRepo is null) return;
        var updated = await _explorerService.UpdateRepositoryAsync(_sessionToken, SelectedRepo.OwnerLogin, SelectedRepo.Name, ModalRepoDescription, ModalRepoPrivate, ct).ConfigureAwait(true);
        SelectedRepo = updated;
        ActiveModal = ExplorerModalKind.None;
        _coordinator.ShowToast($"Pengaturan {updated.FullName} diperbarui.", ActivityLogLevel.Success);
    }

    private async Task SubmitCreateIssueAsync(CancellationToken ct)
    {
        if (SelectedRepo is null || string.IsNullOrWhiteSpace(ModalIssueTitle)) return;
        var created = await _explorerService.CreateIssueAsync(_sessionToken, SelectedRepo.OwnerLogin, SelectedRepo.Name, ModalIssueTitle, ModalIssueBody, ct).ConfigureAwait(true);
        Issues.Insert(0, created);
        ActiveModal = ExplorerModalKind.None;
        _coordinator.ShowToast($"Issue #{created.Number} dibuat.", ActivityLogLevel.Success);
    }

    private void HandleError(Exception ex)
    {
        SetError(ex);
        _coordinator.ShowToast(ErrorMessage, ActivityLogLevel.Error);
    }
}
