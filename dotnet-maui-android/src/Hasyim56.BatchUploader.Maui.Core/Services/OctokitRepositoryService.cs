using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.OctokitProvider;
using Microsoft.Extensions.Logging;
using Octokit;

namespace Hasyim56.BatchUploader.Maui.Core.Services;

/// <summary>
/// Reuses the existing GitHubCommitService and ISecureTokenStore from Hasyim56.BatchUploader.OctokitProvider
/// to perform GitHub repository discovery, branch listing, repository creation, and permission validation.
/// </summary>
public sealed class OctokitRepositoryService : IGitHubRepositoryService
{
    private readonly GitHubCommitService _commitService;
    private readonly ISecureTokenStore _tokenStore;
    private readonly ILogger<OctokitRepositoryService> _logger;

    public OctokitRepositoryService(
        GitHubCommitService commitService,
        ISecureTokenStore tokenStore,
        ILogger<OctokitRepositoryService> logger)
    {
        _commitService = commitService ?? throw new ArgumentNullException(nameof(commitService));
        _tokenStore = tokenStore ?? throw new ArgumentNullException(nameof(tokenStore));
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
    }

    public async Task<TokenStatusInfo> ValidateTokenAndGetStatusAsync(CancellationToken ct = default)
    {
        var token = await _tokenStore.GetTokenAsync(ct).ConfigureAwait(false);
        var cleaned = GitHubCommitService.SanitizeToken(token);
        if (string.IsNullOrWhiteSpace(cleaned))
        {
            return new TokenStatusInfo(false, "Tidak tersimpan", null, null, null, null);
        }

        var client = _commitService.CreateClient(cleaned);
        try
        {
            var user = await GitHubCommitService.ExecuteWithBackoffAsync(
                2,
                () => client.User.Current(),
                ct).ConfigureAwait(false);
            var rateInfo = client.GetLastApiInfo()?.RateLimit;

            return new TokenStatusInfo(
                HasToken: true,
                MaskedPreview: SecretRedactor.MaskTokenPreview(cleaned),
                AuthenticatedLogin: user.Login,
                RateLimitRemaining: rateInfo?.Remaining,
                RateLimitTotal: rateInfo?.Limit,
                RateLimitResetUtc: rateInfo?.Reset);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            var safe = TranslateException("Validasi token", ex);
            _logger.LogWarning("Token validation failed: {Reason}", safe);
            throw new InvalidOperationException(safe, ex);
        }
    }

    public async Task<IReadOnlyList<RepositorySummary>> GetUserRepositoriesAsync(CancellationToken ct = default)
    {
        var client = await CreateAuthorizedClientAsync(ct).ConfigureAwait(false);
        try
        {
            var repos = await GitHubCommitService.ExecuteWithBackoffAsync(
                3,
                () => client.Repository.GetAllForCurrent(
                    new RepositoryRequest
                    {
                        Sort = RepositorySort.Updated,
                        Direction = SortDirection.Descending
                    },
                    new ApiOptions { PageSize = 100 }),
                ct).ConfigureAwait(false);

            return repos.Select(r => new RepositorySummary(
                Id: r.Id,
                Owner: r.Owner?.Login ?? string.Empty,
                Name: r.Name,
                FullName: r.FullName,
                DefaultBranch: string.IsNullOrWhiteSpace(r.DefaultBranch) ? "main" : r.DefaultBranch,
                IsPrivate: r.Private,
                CanPush: r.Permissions is null || r.Permissions.Push || r.Permissions.Admin || r.Permissions.Maintain,
                HtmlUrl: r.HtmlUrl,
                Description: r.Description ?? string.Empty,
                UpdatedAtUtc: r.UpdatedAt
            )).ToList();
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            var safe = TranslateException("Memuat daftar repository", ex);
            _logger.LogWarning("Repository loading failed: {Reason}", safe);
            throw new InvalidOperationException(safe, ex);
        }
    }

    public async Task<IReadOnlyList<BranchSummary>> GetBranchesAsync(string owner, string repository, CancellationToken ct = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(owner);
        ArgumentException.ThrowIfNullOrWhiteSpace(repository);

        var client = await CreateAuthorizedClientAsync(ct).ConfigureAwait(false);
        try
        {
            var branches = await GitHubCommitService.ExecuteWithBackoffAsync(
                3,
                () => client.Repository.Branch.GetAll(owner.Trim(), repository.Trim(), new ApiOptions { PageSize = 100 }),
                ct).ConfigureAwait(false);

            return branches.Select(b => new BranchSummary(
                Name: b.Name,
                CommitSha: b.Commit?.Sha ?? string.Empty,
                IsProtected: b.Protected)).ToList();
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException(TranslateException($"Memuat branch {owner.Trim()}/{repository.Trim()}", ex), ex);
        }
    }

    public async Task<RepositorySummary> CreateRepositoryAsync(CreateRepositoryRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentException.ThrowIfNullOrWhiteSpace(request.Name);

        var client = await CreateAuthorizedClientAsync(ct).ConfigureAwait(false);
        var newRepo = new NewRepository(request.Name.Trim())
        {
            Description = request.Description.Trim(),
            Private = request.IsPrivate,
            AutoInit = request.AutoInit
        };

        try
        {
            var created = await GitHubCommitService.ExecuteWithBackoffAsync(
                1,
                () => client.Repository.Create(newRepo),
                ct).ConfigureAwait(false);

            return new RepositorySummary(
                Id: created.Id,
                Owner: created.Owner?.Login ?? string.Empty,
                Name: created.Name,
                FullName: created.FullName,
                DefaultBranch: string.IsNullOrWhiteSpace(created.DefaultBranch) ? "main" : created.DefaultBranch,
                IsPrivate: created.Private,
                CanPush: true,
                HtmlUrl: created.HtmlUrl,
                Description: created.Description ?? string.Empty,
                UpdatedAtUtc: created.UpdatedAt);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException(TranslateException("Membuat repository", ex), ex);
        }
    }

    public async Task<RepositoryValidationResult> ValidateTargetAsync(string owner, string repository, string branch, CancellationToken ct = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(owner);
        ArgumentException.ThrowIfNullOrWhiteSpace(repository);
        ArgumentException.ThrowIfNullOrWhiteSpace(branch);

        var client = await CreateAuthorizedClientAsync(ct).ConfigureAwait(false);
        try
        {
            return await _commitService.ValidateRepositoryAndPermissionsAsync(
                client,
                owner.Trim(),
                repository.Trim(),
                branch.Trim(),
                ct).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException(TranslateException($"Verifikasi target {owner.Trim()}/{repository.Trim()}", ex), ex);
        }
    }

    private async Task<IGitHubClient> CreateAuthorizedClientAsync(CancellationToken ct)
    {
        var token = await _tokenStore.GetTokenAsync(ct).ConfigureAwait(false);
        var cleaned = GitHubCommitService.SanitizeToken(token);
        if (string.IsNullOrWhiteSpace(cleaned))
        {
            throw new InvalidOperationException("GitHub Personal Access Token belum dikonfigurasi di Secure Token Store.");
        }

        return _commitService.CreateClient(cleaned);
    }

    private static string TranslateException(string operation, Exception ex) => ex switch
    {
        AuthorizationException => $"{operation} gagal: PAT tidak valid, dicabut, atau kedaluwarsa (401 Unauthorized).",
        RateLimitExceededException rle => $"{operation} gagal: Batas rate limit GitHub tercapai hingga {rle.Reset.LocalDateTime:HH:mm:ss}.",
        ForbiddenException => $"{operation} gagal: Izin/scope PAT tidak mencukupi (403 Forbidden — pastikan scope 'repo' aktif).",
        NotFoundException => $"{operation} gagal: Repository atau resource tidak ditemukan (404 — cek izin repo private).",
        TimeoutException or OperationCanceledException => $"{operation} timeout: koneksi ke api.github.com lambat atau terputus.",
        HttpRequestException => $"{operation} gagal: Tidak dapat terhubung ke GitHub API ({SecretRedactor.Redact(ex.Message)}).",
        _ => $"{operation} gagal: {SecretRedactor.Redact(ex.Message)}"
    };
}
