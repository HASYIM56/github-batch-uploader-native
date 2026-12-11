using Octokit;

namespace Hasyim56.BatchUploader.OctokitProvider;

public sealed record RepositoryValidationResult(
    string Owner,
    string Repository,
    string Branch,
    bool BranchExists,
    bool CanPush,
    string? HeadCommitSha,
    string? BaseTreeSha,
    bool IsRepositoryEmpty = false
);

/// <summary>
/// Wraps official Octokit.NET GitHubClient Git Database APIs (Blobs, Trees, Commits, References)
/// with permission checks, fast-forward conflict detection, chunked tree creation, empty-repo initialization, and exponential backoff.
/// </summary>
public sealed class GitHubCommitService
{
    private const int TreeChunkMaxEntries = 2000;
    private static readonly TimeSpan DefaultRequestTimeout = TimeSpan.FromSeconds(45);
    private readonly Func<string, IGitHubClient>? _clientFactory;

    public GitHubCommitService()
    {
    }

    public GitHubCommitService(Func<string, IGitHubClient>? clientFactory)
    {
        _clientFactory = clientFactory;
    }

    public static string SanitizeToken(string? personalAccessToken)
    {
        var cleaned = (personalAccessToken ?? string.Empty)
            .Replace("\r", string.Empty, StringComparison.Ordinal)
            .Replace("\n", string.Empty, StringComparison.Ordinal)
            .Trim();

        if (cleaned.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
        {
            cleaned = cleaned["Bearer ".Length..].Trim();
        }
        else if (cleaned.StartsWith("token ", StringComparison.OrdinalIgnoreCase))
        {
            cleaned = cleaned["token ".Length..].Trim();
        }

        return cleaned;
    }

    public IGitHubClient CreateClient(string personalAccessToken)
    {
        var cleaned = SanitizeToken(personalAccessToken);
        if (string.IsNullOrWhiteSpace(cleaned))
        {
            throw new ArgumentException("GitHub Personal Access Token cannot be empty.", nameof(personalAccessToken));
        }

        if (_clientFactory is not null)
        {
            return _clientFactory(cleaned);
        }

        var client = new GitHubClient(new ProductHeaderValue("Hasyim56-GitHub-Batch-Uploader", "1.0.0"))
        {
            Credentials = new Credentials(cleaned, AuthenticationType.Bearer)
        };
        client.SetRequestTimeout(DefaultRequestTimeout);
        return client;
    }

    public async Task<RepositoryValidationResult> ValidateRepositoryAndPermissionsAsync(
        IGitHubClient client,
        string owner,
        string repoName,
        string branch,
        CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        var repo = await ExecuteWithBackoffAsync(
            2,
            () => client.Repository.Get(owner, repoName),
            ct).ConfigureAwait(false);

        var canPush = repo.Permissions is null || repo.Permissions.Push || repo.Permissions.Admin || repo.Permissions.Maintain;
        if (!canPush)
        {
            throw new UnauthorizedAccessException($"Token does not have push/admin permission on {owner}/{repoName}.");
        }

        var branchExists = false;
        var isRepositoryEmpty = false;
        string? headCommitSha = null;
        string? baseTreeSha = null;

        try
        {
            var reference = await ExecuteWithBackoffAsync(
                2,
                () => client.Git.Reference.Get(owner, repoName, $"heads/{branch}"),
                ct).ConfigureAwait(false);
            if (!string.IsNullOrWhiteSpace(reference.Object?.Sha))
            {
                branchExists = true;
                headCommitSha = reference.Object.Sha;
                var commit = await ExecuteWithBackoffAsync(
                    2,
                    () => client.Git.Commit.Get(owner, repoName, headCommitSha),
                    ct).ConfigureAwait(false);
                baseTreeSha = commit.Tree?.Sha;
            }
        }
        catch (NotFoundException)
        {
            branchExists = false;
            try
            {
                var existingBranches = await ExecuteWithBackoffAsync(
                    1,
                    () => client.Repository.Branch.GetAll(owner, repoName, new ApiOptions { PageSize = 1, PageCount = 1 }),
                    ct).ConfigureAwait(false);
                isRepositoryEmpty = existingBranches.Count == 0;
            }
            catch (ApiException ex) when ((int)ex.StatusCode == 409)
            {
                isRepositoryEmpty = true;
            }
            catch (NotFoundException)
            {
                isRepositoryEmpty = repo.Size == 0;
            }
        }
        catch (ApiException ex) when ((int)ex.StatusCode == 409)
        {
            branchExists = false;
            isRepositoryEmpty = true;
        }

        return new RepositoryValidationResult(owner, repoName, branch, branchExists, canPush, headCommitSha, baseTreeSha, isRepositoryEmpty);
    }

    public async Task<(string CommitSha, string? TreeSha)> CreateInitialFileCommitAsync(
        IGitHubClient client,
        string owner,
        string repoName,
        string branch,
        string repositoryPath,
        string commitMessage,
        NewBlob payload,
        int maxRetries,
        CancellationToken ct = default)
    {
        var convertToBase64 = payload.Encoding == EncodingType.Utf8;
        var request = new CreateFileRequest(commitMessage, payload.Content, branch, convertToBase64);
        var changeSet = await ExecuteWithBackoffAsync(
            maxRetries,
            () => client.Repository.Content.CreateFile(owner, repoName, repositoryPath, request),
            ct).ConfigureAwait(false);

        var commitSha = changeSet.Commit?.Sha;
        if (string.IsNullOrWhiteSpace(commitSha))
        {
            var latestRef = await ExecuteWithBackoffAsync(
                2,
                () => client.Git.Reference.Get(owner, repoName, $"heads/{branch}"),
                ct).ConfigureAwait(false);
            commitSha = latestRef.Object?.Sha
                ?? throw new InvalidOperationException("GitHub did not return an initial commit SHA.");
        }

        var treeSha = changeSet.Commit?.Tree?.Sha;
        if (string.IsNullOrWhiteSpace(treeSha))
        {
            var commit = await ExecuteWithBackoffAsync(
                2,
                () => client.Git.Commit.Get(owner, repoName, commitSha),
                ct).ConfigureAwait(false);
            treeSha = commit.Tree?.Sha;
        }

        return (commitSha, treeSha);
    }

    public async Task EnsureNoBranchConflictAsync(
        IGitHubClient client,
        string owner,
        string repoName,
        string branch,
        string? expectedParentSha,
        bool forcePush,
        CancellationToken ct = default)
    {
        if (forcePush) return;
        ct.ThrowIfCancellationRequested();
        try
        {
            var latestRef = await ExecuteWithBackoffAsync(
                2,
                () => client.Git.Reference.Get(owner, repoName, $"heads/{branch}"),
                ct).ConfigureAwait(false);
            var currentSha = latestRef.Object?.Sha;
            if (expectedParentSha is null && currentSha is not null)
            {
                throw new InvalidOperationException($"Branch '{branch}' already received commit {currentSha[..Math.Min(7, currentSha.Length)]} remotely.");
            }
            if (expectedParentSha is not null && currentSha is not null && expectedParentSha != currentSha)
            {
                throw new InvalidOperationException($"Fast-forward branch conflict on '{branch}': expected {expectedParentSha[..Math.Min(7, expectedParentSha.Length)]}, remote has {currentSha[..Math.Min(7, currentSha.Length)]}.");
            }
        }
        catch (NotFoundException)
        {
            // Branch not yet created; safe to proceed
        }
        catch (ApiException ex) when ((int)ex.StatusCode == 409)
        {
            // Repository still empty before initial commit
        }
    }

    public async Task<string> CreateBlobWithRetryAsync(
        IGitHubClient client,
        string owner,
        string repoName,
        NewBlob newBlob,
        int maxRetries,
        CancellationToken ct = default)
    {
        var result = await ExecuteWithBackoffAsync(
            maxRetries,
            () => client.Git.Blob.Create(owner, repoName, newBlob),
            ct).ConfigureAwait(false);
        return result.Sha;
    }

    public async Task<string> CreateChunkedTreeAsync(
        IGitHubClient client,
        string owner,
        string repoName,
        IReadOnlyList<NewTreeItem> items,
        string? initialBaseTreeSha,
        int maxRetries,
        CancellationToken ct = default)
    {
        var currentBase = initialBaseTreeSha;
        foreach (var chunk in items.Chunk(TreeChunkMaxEntries))
        {
            var newTree = new NewTree { BaseTree = currentBase };
            foreach (var entry in chunk)
            {
                newTree.Tree.Add(entry);
            }
            var created = await ExecuteWithBackoffAsync(
                maxRetries,
                () => client.Git.Tree.Create(owner, repoName, newTree),
                ct).ConfigureAwait(false);
            currentBase = created.Sha;
        }

        return currentBase ?? throw new InvalidOperationException("GitHub did not return a root tree SHA.");
    }

    public async Task<Commit> CreateCommitAndUpdateRefAsync(
        IGitHubClient client,
        string owner,
        string repoName,
        string branch,
        string commitMessage,
        string treeSha,
        string? parentCommitSha,
        bool branchExists,
        bool forcePush,
        CancellationToken ct = default)
    {
        var newCommit = parentCommitSha is null
            ? new NewCommit(commitMessage, treeSha)
            : new NewCommit(commitMessage, treeSha, new[] { parentCommitSha });

        var createdCommit = await ExecuteWithBackoffAsync(
            2,
            () => client.Git.Commit.Create(owner, repoName, newCommit),
            ct).ConfigureAwait(false);

        if (branchExists)
        {
            await ExecuteWithBackoffAsync(
                2,
                () => client.Git.Reference.Update(
                    owner,
                    repoName,
                    $"heads/{branch}",
                    new ReferenceUpdate(createdCommit.Sha, forcePush)),
                ct).ConfigureAwait(false);
        }
        else
        {
            await ExecuteWithBackoffAsync(
                2,
                () => client.Git.Reference.Create(
                    owner,
                    repoName,
                    new NewReference($"refs/heads/{branch}", createdCommit.Sha)),
                ct).ConfigureAwait(false);
        }

        return createdCommit;
    }

    public async Task<bool> VerifyRemoteCommitAsync(
        IGitHubClient client,
        string owner,
        string repoName,
        string branch,
        string expectedCommitSha,
        CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        var latestRef = await ExecuteWithBackoffAsync(
            2,
            () => client.Git.Reference.Get(owner, repoName, $"heads/{branch}"),
            ct).ConfigureAwait(false);
        return string.Equals(latestRef.Object?.Sha, expectedCommitSha, StringComparison.OrdinalIgnoreCase);
    }

    public static async Task<T> ExecuteWithBackoffAsync<T>(
        int maxRetries,
        Func<Task<T>> action,
        CancellationToken ct = default)
    {
        var attempt = 0;
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            try
            {
                return await action().WaitAsync(ct).ConfigureAwait(false);
            }
            catch (Exception ex) when (IsTransient(ex, ct) && attempt < maxRetries)
            {
                attempt++;
                var jitter = Random.Shared.Next(150, 650);
                var delayMs = Math.Min(30_000, (int)(1200 * Math.Pow(2, attempt - 1)) + jitter);

                if (ex is RateLimitExceededException rle)
                {
                    var remainingWait = rle.Reset - DateTimeOffset.UtcNow;
                    if (remainingWait > TimeSpan.FromSeconds(60))
                    {
                        throw;
                    }
                    if (remainingWait > TimeSpan.Zero)
                    {
                        delayMs = Math.Clamp((int)remainingWait.TotalMilliseconds + 250, 1000, 60_000);
                    }
                }

                await Task.Delay(delayMs, ct).ConfigureAwait(false);
            }
        }
    }

    private static bool IsTransient(Exception ex, CancellationToken ct) => ex switch
    {
        SecondaryRateLimitExceededException => true,
        RateLimitExceededException rle => (rle.Reset - DateTimeOffset.UtcNow) <= TimeSpan.FromSeconds(60),
        HttpRequestException => true,
        IOException => true,
        TimeoutException => true,
        OperationCanceledException when !ct.IsCancellationRequested => true,
        ApiException api when (int)api.StatusCode is 408 or 429 or >= 500 => true,
        _ => false
    };
}
