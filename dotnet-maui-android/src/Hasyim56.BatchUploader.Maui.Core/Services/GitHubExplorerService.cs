using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.OctokitProvider;
using Octokit;

namespace Hasyim56.BatchUploader.Maui.Core.Services;

/// <summary>
/// Full GitHub Explorer API client that reuses the existing Octokit.NET transitive package
/// via OctokitBatchUploader while tracking rate-limit, X-OAuth-Scopes headers, Git Trees BFS fallback,
/// commits, issues, pull requests, starring, and repo creation/updates.
/// </summary>
public sealed class GitHubExplorerService : IGitHubExplorerService
{
    public const int GitTreesMaxEntries = 100_000;
    public const int GitTreesMaxResponseBytes = 7 * 1024 * 1024;

    private readonly GitHubCommitService _commitService;
    private readonly HttpClient _http;

    public event EventHandler<RateLimitInfo>? RateLimitUpdated;
    public event EventHandler<IReadOnlyList<string>>? ScopesUpdated;

    public GitHubExplorerService(GitHubCommitService commitService, HttpClient? httpClient = null)
    {
        _commitService = commitService ?? throw new ArgumentNullException(nameof(commitService));
        _http = httpClient ?? new HttpClient();
        if (!_http.DefaultRequestHeaders.UserAgent.Any())
        {
            _http.DefaultRequestHeaders.UserAgent.ParseAdd("Hasyim56-BatchUploader-MAUI/1.0");
        }
    }

    public async Task<ExplorerUser> ValidateAndGetUserAsync(string token, CancellationToken ct = default)
    {
        var doc = await SendJsonAsync<JsonElement>(token, HttpMethod.Get, "/user", null, ct).ConfigureAwait(false);
        return new ExplorerUser(
            Login: doc.GetProperty("login").GetString() ?? string.Empty,
            Name: doc.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() : null,
            AvatarUrl: doc.TryGetProperty("avatar_url", out var av) ? av.GetString() ?? string.Empty : string.Empty,
            HtmlUrl: doc.TryGetProperty("html_url", out var h) ? h.GetString() ?? string.Empty : string.Empty,
            Bio: doc.TryGetProperty("bio", out var b) && b.ValueKind == JsonValueKind.String ? b.GetString() : null,
            Company: doc.TryGetProperty("company", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString() : null,
            Location: doc.TryGetProperty("location", out var l) && l.ValueKind == JsonValueKind.String ? l.GetString() : null,
            Blog: doc.TryGetProperty("blog", out var bl) && bl.ValueKind == JsonValueKind.String ? bl.GetString() : null,
            Followers: doc.TryGetProperty("followers", out var flw) ? flw.GetInt32() : 0,
            Following: doc.TryGetProperty("following", out var flg) ? flg.GetInt32() : 0,
            PublicRepos: doc.TryGetProperty("public_repos", out var pr) ? pr.GetInt32() : 0,
            TotalPrivateRepos: doc.TryGetProperty("total_private_repos", out var tpr) && tpr.ValueKind == JsonValueKind.Number ? tpr.GetInt32() : null,
            CreatedAt: doc.TryGetProperty("created_at", out var cr) ? cr.GetString() ?? string.Empty : string.Empty);
    }

    public async Task<IReadOnlyList<ExplorerRepo>> FetchAllRepositoriesAsync(
        string token,
        IProgress<string>? progress = null,
        CancellationToken ct = default)
    {
        var all = new List<ExplorerRepo>();
        string? nextUrl = "/user/repos?per_page=100&page=1&sort=updated&affiliation=owner,collaborator,organization_member";
        var page = 1;

        while (!string.IsNullOrEmpty(nextUrl) && page <= 50)
        {
            progress?.Report($"Memuat halaman {page} ({all.Count} repository)...");
            var (items, headers, _) = await SendRawAsync<JsonElement[]>(token, HttpMethod.Get, nextUrl, null, ct).ConfigureAwait(false);
            if (items is not null)
            {
                all.AddRange(items.Select(ParseRepo));
            }
            nextUrl = ParseNextLink(headers);
            page++;
        }

        return all;
    }

    public async Task<ExplorerRepo> CreateRepositoryAsync(
        string token,
        string name,
        string? description,
        bool isPrivate,
        bool autoInit,
        CancellationToken ct = default)
    {
        var payload = new
        {
            name = name.Trim(),
            description = description?.Trim(),
            @private = isPrivate,
            auto_init = autoInit
        };
        var json = await SendJsonAsync<JsonElement>(token, HttpMethod.Post, "/user/repos", payload, ct).ConfigureAwait(false);
        return ParseRepo(json);
    }

    public async Task<ExplorerRepo> UpdateRepositoryAsync(
        string token,
        string owner,
        string repo,
        string? description,
        bool? isPrivate,
        CancellationToken ct = default)
    {
        var payload = new Dictionary<string, object?>();
        if (description is not null) payload["description"] = description;
        if (isPrivate.HasValue) payload["private"] = isPrivate.Value;

        var endpoint = $"/repos/{Uri.EscapeDataString(owner)}/{Uri.EscapeDataString(repo)}";
        var json = await SendJsonAsync<JsonElement>(token, HttpMethod.Patch, endpoint, payload, ct).ConfigureAwait(false);
        return ParseRepo(json);
    }

    public async Task<IReadOnlyList<ExplorerBranch>> FetchBranchesAsync(string token, string owner, string repo, CancellationToken ct = default)
    {
        var client = _commitService.CreateClient(token.Trim());
        var branches = await GitHubCommitService.ExecuteWithBackoffAsync(
            2,
            () => client.Repository.Branch.GetAll(owner.Trim(), repo.Trim()),
            ct).ConfigureAwait(false);

        EmitOctokitRateLimit(client);
        return branches.Select(b => new ExplorerBranch(b.Name, b.Commit?.Sha ?? string.Empty)).ToList();
    }

    public async Task<GitTreeFetchResultModel> FetchRepoTreeWithFallbackAsync(
        string token,
        string owner,
        string repo,
        string branchOrSha,
        IProgress<(int loaded, int pending)>? progress = null,
        CancellationToken ct = default)
    {
        var repoBase = $"/repos/{Uri.EscapeDataString(owner)}/{Uri.EscapeDataString(repo)}";
        var encodedRoot = Uri.EscapeDataString(branchOrSha);

        var useFallback = false;
        try
        {
            var res = await SendJsonAsync<JsonElement>(token, HttpMethod.Get, $"{repoBase}/git/trees/{encodedRoot}?recursive=1", null, ct).ConfigureAwait(false);
            var truncated = res.TryGetProperty("truncated", out var t) && t.ValueKind == JsonValueKind.True;
            var rootSha = res.TryGetProperty("sha", out var s) ? s.GetString() ?? branchOrSha : branchOrSha;
            var entries = ParseTreeEntries(res);

            if (!truncated)
            {
                return new GitTreeFetchResultModel(rootSha, entries, false, false, entries.Count);
            }
            useFallback = true;
        }
        catch (InvalidOperationException ex) when (ex.Message.Contains("422", StringComparison.Ordinal) || ex.Message.Contains("413", StringComparison.Ordinal))
        {
            useFallback = true;
        }

        // BFS Subtree fallback
        var byPath = new Dictionary<string, GitTreeEntryModel>(StringComparer.Ordinal);
        var queue = new Queue<(string Prefix, string Sha)>();
        queue.Enqueue((string.Empty, branchOrSha));
        var resolvedRoot = branchOrSha;
        var hitCap = false;

        while (queue.Count > 0 && !hitCap)
        {
            ct.ThrowIfCancellationRequested();
            var node = queue.Dequeue();
            var res = await SendJsonAsync<JsonElement>(token, HttpMethod.Get, $"{repoBase}/git/trees/{Uri.EscapeDataString(node.Sha)}", null, ct).ConfigureAwait(false);
            if (string.IsNullOrEmpty(node.Prefix) && res.TryGetProperty("sha", out var rs))
            {
                resolvedRoot = rs.GetString() ?? resolvedRoot;
            }

            foreach (var child in ParseTreeEntries(res))
            {
                if (byPath.Count >= GitTreesMaxEntries)
                {
                    hitCap = true;
                    break;
                }
                var fullPath = string.IsNullOrEmpty(node.Prefix) ? child.Path : $"{node.Prefix}/{child.Path}";
                byPath[fullPath] = child with { Path = fullPath };
                if (string.Equals(child.Type, "tree", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrEmpty(child.Sha))
                {
                    queue.Enqueue((fullPath, child.Sha));
                }
            }
            progress?.Report((byPath.Count, queue.Count));
        }

        var merged = byPath.Values.OrderBy(e => e.Path, StringComparer.Ordinal).ToList();
        return new GitTreeFetchResultModel(resolvedRoot, merged, hitCap, useFallback, merged.Count);
    }

    public static Dictionary<string, IReadOnlyList<ExplorerContentItem>> BuildDirectoryIndexFromTree(IEnumerable<GitTreeEntryModel> entries)
    {
        var dirMaps = new Dictionary<string, Dictionary<string, ExplorerContentItem>>(StringComparer.Ordinal)
        {
            [string.Empty] = new(StringComparer.Ordinal)
        };

        Dictionary<string, ExplorerContentItem> EnsureDir(string dirPath)
        {
            if (!dirMaps.TryGetValue(dirPath, out var map))
            {
                map = new Dictionary<string, ExplorerContentItem>(StringComparer.Ordinal);
                dirMaps[dirPath] = map;
            }
            return map;
        }

        foreach (var entry in entries)
        {
            if (string.IsNullOrWhiteSpace(entry.Path)) continue;
            var clean = entry.Path.Trim('/');
            if (string.IsNullOrEmpty(clean)) continue;
            var parts = clean.Split('/');
            var name = parts[^1];
            var parentPath = parts.Length > 1 ? string.Join('/', parts[..^1]) : string.Empty;

            for (var i = 1; i < parts.Length; i++)
            {
                var ancParent = i > 1 ? string.Join('/', parts[..(i - 1)]) : string.Empty;
                var ancPath = string.Join('/', parts[..i]);
                var ancMap = EnsureDir(ancParent);
                if (!ancMap.ContainsKey(ancPath))
                {
                    ancMap[ancPath] = new ExplorerContentItem(parts[i - 1], ancPath, "dir", 0);
                }
                EnsureDir(ancPath);
            }

            var mappedType = entry.Type switch
            {
                "tree" => "dir",
                "commit" => "submodule",
                _ => "file"
            };
            if (mappedType == "dir") EnsureDir(clean);

            EnsureDir(parentPath)[clean] = new ExplorerContentItem(name, clean, mappedType, entry.Size ?? 0);
        }

        return dirMaps.ToDictionary(
            kv => kv.Key,
            kv => (IReadOnlyList<ExplorerContentItem>)kv.Value.Values
                .OrderBy(i => i.Type == "dir" ? 0 : 1)
                .ThenBy(i => i.Name, StringComparer.OrdinalIgnoreCase)
                .ToList(),
            StringComparer.Ordinal);
    }

    public async Task<IReadOnlyList<ExplorerContentItem>> FetchDirectoryContentsAsync(
        string token,
        string owner,
        string repo,
        string path = "",
        string reference = "",
        CancellationToken ct = default)
    {
        var endpoint = BuildContentsEndpoint(owner, repo, path, reference);
        var json = await SendJsonAsync<JsonElement>(token, HttpMethod.Get, endpoint, null, ct).ConfigureAwait(false);
        if (json.ValueKind != JsonValueKind.Array)
        {
            return [ParseContentItem(json)];
        }
        return json.EnumerateArray().Select(ParseContentItem).ToList();
    }

    public async Task<ExplorerContentItem> FetchFileContentsAsync(
        string token,
        string owner,
        string repo,
        string path,
        string reference = "",
        CancellationToken ct = default)
    {
        var endpoint = BuildContentsEndpoint(owner, repo, path, reference);
        var json = await SendJsonAsync<JsonElement>(token, HttpMethod.Get, endpoint, null, ct).ConfigureAwait(false);
        return ParseContentItem(json);
    }

    public async Task<(IReadOnlyList<ExplorerCommit> Items, bool HasMore)> FetchCommitsAsync(
        string token,
        string owner,
        string repo,
        string sha = "",
        int page = 1,
        CancellationToken ct = default)
    {
        var shaParam = string.IsNullOrWhiteSpace(sha) ? string.Empty : $"&sha={Uri.EscapeDataString(sha)}";
        var endpoint = $"/repos/{Uri.EscapeDataString(owner)}/{Uri.EscapeDataString(repo)}/commits?per_page=30&page={page}{shaParam}";
        var (data, headers, _) = await SendRawAsync<JsonElement[]>(token, HttpMethod.Get, endpoint, null, ct).ConfigureAwait(false);
        var items = (data ?? []).Select(c =>
        {
            var commitObj = c.GetProperty("commit");
            var authorMeta = commitObj.TryGetProperty("author", out var am) && am.ValueKind == JsonValueKind.Object ? am : default;
            var userObj = c.TryGetProperty("author", out var u) && u.ValueKind == JsonValueKind.Object ? u : default;
            return new ExplorerCommit(
                Sha: c.GetProperty("sha").GetString() ?? string.Empty,
                HtmlUrl: c.GetProperty("html_url").GetString() ?? string.Empty,
                Message: commitObj.GetProperty("message").GetString() ?? string.Empty,
                AuthorName: authorMeta.ValueKind == JsonValueKind.Object && authorMeta.TryGetProperty("name", out var an) ? an.GetString() ?? "Unknown" : "Unknown",
                AuthorDate: authorMeta.ValueKind == JsonValueKind.Object && authorMeta.TryGetProperty("date", out var ad) ? ad.GetString() ?? string.Empty : string.Empty,
                AuthorLogin: userObj.ValueKind == JsonValueKind.Object && userObj.TryGetProperty("login", out var al) ? al.GetString() : null,
                AuthorAvatarUrl: userObj.ValueKind == JsonValueKind.Object && userObj.TryGetProperty("avatar_url", out var aa) ? aa.GetString() : null);
        }).ToList();

        return (items, ParseNextLink(headers) is not null);
    }

    public async Task<(IReadOnlyList<ExplorerIssue> Items, bool HasMore)> FetchIssuesAsync(
        string token,
        string owner,
        string repo,
        string state = "open",
        int page = 1,
        CancellationToken ct = default)
    {
        var endpoint = $"/repos/{Uri.EscapeDataString(owner)}/{Uri.EscapeDataString(repo)}/issues?state={Uri.EscapeDataString(state)}&per_page=30&page={page}";
        var (data, headers, _) = await SendRawAsync<JsonElement[]>(token, HttpMethod.Get, endpoint, null, ct).ConfigureAwait(false);
        var items = (data ?? [])
            .Where(i => !i.TryGetProperty("pull_request", out _))
            .Select(ParseIssue)
            .ToList();
        return (items, ParseNextLink(headers) is not null);
    }

    public async Task<ExplorerIssue> CreateIssueAsync(
        string token,
        string owner,
        string repo,
        string title,
        string? body,
        CancellationToken ct = default)
    {
        var endpoint = $"/repos/{Uri.EscapeDataString(owner)}/{Uri.EscapeDataString(repo)}/issues";
        var json = await SendJsonAsync<JsonElement>(token, HttpMethod.Post, endpoint, new { title = title.Trim(), body = body?.Trim() }, ct).ConfigureAwait(false);
        return ParseIssue(json);
    }

    public async Task<(IReadOnlyList<ExplorerPull> Items, bool HasMore)> FetchPullsAsync(
        string token,
        string owner,
        string repo,
        string state = "open",
        int page = 1,
        CancellationToken ct = default)
    {
        var endpoint = $"/repos/{Uri.EscapeDataString(owner)}/{Uri.EscapeDataString(repo)}/pulls?state={Uri.EscapeDataString(state)}&per_page=30&page={page}";
        var (data, headers, _) = await SendRawAsync<JsonElement[]>(token, HttpMethod.Get, endpoint, null, ct).ConfigureAwait(false);
        var items = (data ?? []).Select(p =>
        {
            var userObj = p.TryGetProperty("user", out var u) && u.ValueKind == JsonValueKind.Object ? u : default;
            var headObj = p.TryGetProperty("head", out var h) && h.ValueKind == JsonValueKind.Object ? h : default;
            var baseObj = p.TryGetProperty("base", out var b) && b.ValueKind == JsonValueKind.Object ? b : default;
            return new ExplorerPull(
                Id: p.GetProperty("id").GetInt64(),
                Number: p.GetProperty("number").GetInt32(),
                Title: p.GetProperty("title").GetString() ?? string.Empty,
                State: p.GetProperty("state").GetString() ?? "open",
                IsDraft: p.TryGetProperty("draft", out var d) && d.ValueKind == JsonValueKind.True,
                MergedAt: p.TryGetProperty("merged_at", out var m) && m.ValueKind == JsonValueKind.String ? m.GetString() : null,
                Body: p.TryGetProperty("body", out var bd) && bd.ValueKind == JsonValueKind.String ? bd.GetString() : null,
                UpdatedAt: p.GetProperty("updated_at").GetString() ?? string.Empty,
                HtmlUrl: p.GetProperty("html_url").GetString() ?? string.Empty,
                AuthorLogin: userObj.ValueKind == JsonValueKind.Object && userObj.TryGetProperty("login", out var ul) ? ul.GetString() : null,
                AuthorAvatarUrl: userObj.ValueKind == JsonValueKind.Object && userObj.TryGetProperty("avatar_url", out var ua) ? ua.GetString() : null,
                HeadRef: headObj.ValueKind == JsonValueKind.Object && headObj.TryGetProperty("ref", out var hr) ? hr.GetString() : null,
                BaseRef: baseObj.ValueKind == JsonValueKind.Object && baseObj.TryGetProperty("ref", out var br) ? br.GetString() : null);
        }).ToList();

        return (items, ParseNextLink(headers) is not null);
    }

    public async Task<bool> IsStarredAsync(string token, string owner, string repo, CancellationToken ct = default)
    {
        try
        {
            var (_, _, status) = await SendRawAsync<JsonElement?>(token, HttpMethod.Get, $"/user/starred/{Uri.EscapeDataString(owner)}/{Uri.EscapeDataString(repo)}", null, ct).ConfigureAwait(false);
            return status == 204;
        }
        catch
        {
            return false;
        }
    }

    public async Task<bool> SetStarredAsync(string token, string owner, string repo, bool star, CancellationToken ct = default)
    {
        var method = star ? HttpMethod.Put : HttpMethod.Delete;
        await SendRawAsync<JsonElement?>(token, method, $"/user/starred/{Uri.EscapeDataString(owner)}/{Uri.EscapeDataString(repo)}", null, ct).ConfigureAwait(false);
        return star;
    }

    private async Task<T> SendJsonAsync<T>(string token, HttpMethod method, string endpoint, object? body, CancellationToken ct)
    {
        var (data, _, _) = await SendRawAsync<T>(token, method, endpoint, body, ct).ConfigureAwait(false);
        return data!;
    }

    private static readonly TimeSpan PerRequestTimeout = TimeSpan.FromSeconds(45);

    private async Task<(T? Data, HttpResponseHeaders Headers, int StatusCode)> SendRawAsync<T>(
        string token,
        HttpMethod method,
        string endpoint,
        object? body,
        CancellationToken ct)
    {
        var url = endpoint.StartsWith("http", StringComparison.OrdinalIgnoreCase)
            ? endpoint
            : $"https://api.github.com{endpoint}";

        var cleanedToken = GitHubCommitService.SanitizeToken(token);
        var maxRetries = method == HttpMethod.Get ? 2 : 0;
        var attempt = 0;

        while (true)
        {
            ct.ThrowIfCancellationRequested();
            try
            {
                using var req = new HttpRequestMessage(method, url);
                req.Headers.Accept.ParseAdd("application/vnd.github+json");
                req.Headers.TryAddWithoutValidation("X-GitHub-Api-Version", "2022-11-28");
                if (!string.IsNullOrWhiteSpace(cleanedToken))
                {
                    req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", cleanedToken);
                }

                if (body is not null)
                {
                    req.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
                }

                using var timeoutCts = new CancellationTokenSource(PerRequestTimeout);
                using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(ct, timeoutCts.Token);

                using var res = await _http.SendAsync(req, linkedCts.Token).ConfigureAwait(false);
                EmitHeadersMeta(res.Headers, cleanedToken);

                var statusCode = (int)res.StatusCode;
                if (statusCode == 204)
                {
                    return (default, res.Headers, statusCode);
                }

                var rawText = await res.Content.ReadAsStringAsync(linkedCts.Token).ConfigureAwait(false);
                if (!res.IsSuccessStatusCode)
                {
                    if (attempt < maxRetries && statusCode is 408 or 429 or >= 500)
                    {
                        attempt++;
                        await Task.Delay(800 * attempt, ct).ConfigureAwait(false);
                        continue;
                    }

                    var hint = statusCode switch
                    {
                        401 => "PAT tidak valid atau kedaluwarsa (401)",
                        403 => "Akses ditolak / rate limit tercapai (403)",
                        404 => "Endpoint atau repository tidak ditemukan (404)",
                        _ => $"GitHub API Error ({statusCode})"
                    };
                    throw new InvalidOperationException($"{hint}: {SecretRedactor.Redact(rawText)}");
                }

                if (string.IsNullOrWhiteSpace(rawText))
                {
                    return (default, res.Headers, statusCode);
                }

                var parsed = JsonSerializer.Deserialize<T>(rawText);
                return (parsed, res.Headers, statusCode);
            }
            catch (Exception ex) when (attempt < maxRetries && IsTransientExplorerError(ex, ct))
            {
                attempt++;
                await Task.Delay(800 * attempt, ct).ConfigureAwait(false);
            }
        }
    }

    private static bool IsTransientExplorerError(Exception ex, CancellationToken ct) => ex switch
    {
        HttpRequestException => true,
        IOException => true,
        TimeoutException => true,
        OperationCanceledException when !ct.IsCancellationRequested => true,
        _ => false
    };

    private void EmitHeadersMeta(HttpResponseHeaders headers, string cleanedToken)
    {
        int? remaining = headers.TryGetValues("X-RateLimit-Remaining", out var remVals) && int.TryParse(remVals.FirstOrDefault(), out var r) ? r : null;
        int? limit = headers.TryGetValues("X-RateLimit-Limit", out var limVals) && int.TryParse(limVals.FirstOrDefault(), out var l) ? l : null;
        long? reset = headers.TryGetValues("X-RateLimit-Reset", out var rstVals) && long.TryParse(rstVals.FirstOrDefault(), out var rs) ? rs : null;
        if (remaining.HasValue && limit.HasValue)
        {
            RateLimitUpdated?.Invoke(this, new RateLimitInfo(remaining, limit, reset));
        }

        if (headers.TryGetValues("X-OAuth-Scopes", out var scopeVals))
        {
            var scopes = (scopeVals.FirstOrDefault() ?? string.Empty)
                .Split(',', StringSplitOptions.RemoveEmptyEntries)
                .Select(s => s.Trim())
                .Where(s => !string.IsNullOrEmpty(s))
                .ToList();
            ScopesUpdated?.Invoke(this, scopes);
        }
        else if (cleanedToken.StartsWith("github_pat_", StringComparison.Ordinal))
        {
            ScopesUpdated?.Invoke(this, ["fine-grained-pat"]);
        }
    }

    private void EmitOctokitRateLimit(IGitHubClient client)
    {
        var rl = client.GetLastApiInfo()?.RateLimit;
        if (rl is not null)
        {
            RateLimitUpdated?.Invoke(this, new RateLimitInfo(rl.Remaining, rl.Limit, rl.Reset.ToUnixTimeSeconds()));
        }
    }

    private static string BuildContentsEndpoint(string owner, string repo, string path, string reference)
    {
        var cleanPath = string.Join('/', path.Split('/', StringSplitOptions.RemoveEmptyEntries).Select(Uri.EscapeDataString));
        var query = string.IsNullOrWhiteSpace(reference) ? string.Empty : $"?ref={Uri.EscapeDataString(reference)}";
        return $"/repos/{Uri.EscapeDataString(owner)}/{Uri.EscapeDataString(repo)}/contents/{cleanPath}{query}";
    }

    private static string? ParseNextLink(HttpResponseHeaders headers)
    {
        if (!headers.TryGetValues("Link", out var links)) return null;
        foreach (var raw in links)
        {
            foreach (var part in raw.Split(','))
            {
                var idxStart = part.IndexOf('<');
                var idxEnd = part.IndexOf('>');
                if (idxStart >= 0 && idxEnd > idxStart && part.Contains("rel=\"next\"", StringComparison.OrdinalIgnoreCase))
                {
                    return part[(idxStart + 1)..idxEnd];
                }
            }
        }
        return null;
    }

    private static bool TryGetBool(JsonElement obj, string propName) =>
        obj.TryGetProperty(propName, out var el) && el.ValueKind == JsonValueKind.True;

    private static string GetStringOrEmpty(JsonElement obj, string propName) =>
        obj.TryGetProperty(propName, out var el) && el.ValueKind == JsonValueKind.String ? el.GetString() ?? string.Empty : string.Empty;

    private static int GetIntOrZero(JsonElement obj, string propName) =>
        obj.TryGetProperty(propName, out var el) && el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var val) ? val : 0;

    private static long GetLongOrZero(JsonElement obj, string propName) =>
        obj.TryGetProperty(propName, out var el) && el.ValueKind == JsonValueKind.Number && el.TryGetInt64(out var val) ? val : 0;

    private static ExplorerRepo ParseRepo(JsonElement r)
    {
        var hasOwner = r.TryGetProperty("owner", out var owner) && owner.ValueKind == JsonValueKind.Object;
        var topics = r.TryGetProperty("topics", out var t) && t.ValueKind == JsonValueKind.Array
            ? t.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString() ?? string.Empty).Where(s => !string.IsNullOrEmpty(s)).ToList()
            : [];
        string? license = null;
        if (r.TryGetProperty("license", out var lic) && lic.ValueKind == JsonValueKind.Object && lic.TryGetProperty("name", out var ln) && ln.ValueKind == JsonValueKind.String)
        {
            license = ln.GetString();
        }

        var defaultBranch = GetStringOrEmpty(r, "default_branch");
        return new ExplorerRepo(
            Id: GetLongOrZero(r, "id"),
            Name: GetStringOrEmpty(r, "name"),
            FullName: GetStringOrEmpty(r, "full_name"),
            OwnerLogin: hasOwner ? GetStringOrEmpty(owner, "login") : string.Empty,
            OwnerAvatarUrl: hasOwner && owner.TryGetProperty("avatar_url", out var oa) && oa.ValueKind == JsonValueKind.String ? oa.GetString() : null,
            IsPrivate: TryGetBool(r, "private"),
            IsFork: TryGetBool(r, "fork"),
            IsArchived: TryGetBool(r, "archived"),
            Description: r.TryGetProperty("description", out var desc) && desc.ValueKind == JsonValueKind.String ? desc.GetString() : null,
            Language: r.TryGetProperty("language", out var lng) && lng.ValueKind == JsonValueKind.String ? lng.GetString() : null,
            Topics: topics,
            StargazersCount: GetIntOrZero(r, "stargazers_count"),
            ForksCount: GetIntOrZero(r, "forks_count"),
            OpenIssuesCount: GetIntOrZero(r, "open_issues_count"),
            SizeKb: GetLongOrZero(r, "size"),
            DefaultBranch: string.IsNullOrWhiteSpace(defaultBranch) ? "main" : defaultBranch,
            UpdatedAt: GetStringOrEmpty(r, "updated_at"),
            HtmlUrl: GetStringOrEmpty(r, "html_url"),
            CloneUrl: GetStringOrEmpty(r, "clone_url"),
            LicenseName: license);
    }

    private static IReadOnlyList<GitTreeEntryModel> ParseTreeEntries(JsonElement res)
    {
        if (!res.TryGetProperty("tree", out var treeArr) || treeArr.ValueKind != JsonValueKind.Array)
        {
            return Array.Empty<GitTreeEntryModel>();
        }
        var list = new List<GitTreeEntryModel>();
        foreach (var item in treeArr.EnumerateArray())
        {
            var path = item.TryGetProperty("path", out var p) ? p.GetString() : null;
            if (string.IsNullOrEmpty(path)) continue;
            list.Add(new GitTreeEntryModel(
                Path: path,
                Mode: item.TryGetProperty("mode", out var m) && m.ValueKind == JsonValueKind.String ? m.GetString() ?? "100644" : "100644",
                Type: item.TryGetProperty("type", out var tp) && tp.ValueKind == JsonValueKind.String ? tp.GetString() ?? "blob" : "blob",
                Sha: item.TryGetProperty("sha", out var sh) && sh.ValueKind == JsonValueKind.String ? sh.GetString() ?? string.Empty : string.Empty,
                Size: item.TryGetProperty("size", out var sz) && sz.ValueKind == JsonValueKind.Number ? sz.GetInt64() : null));
        }
        return list;
    }

    private static ExplorerContentItem ParseContentItem(JsonElement item) =>
        new(
            Name: GetStringOrEmpty(item, "name"),
            Path: GetStringOrEmpty(item, "path"),
            Type: string.IsNullOrWhiteSpace(GetStringOrEmpty(item, "type")) ? "file" : GetStringOrEmpty(item, "type"),
            Size: item.TryGetProperty("size", out var sz) && sz.ValueKind == JsonValueKind.Number ? sz.GetInt64() : 0,
            Content: item.TryGetProperty("content", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString() : null,
            Encoding: item.TryGetProperty("encoding", out var e) && e.ValueKind == JsonValueKind.String ? e.GetString() : null,
            DownloadUrl: item.TryGetProperty("download_url", out var d) && d.ValueKind == JsonValueKind.String ? d.GetString() : null,
            HtmlUrl: item.TryGetProperty("html_url", out var h) && h.ValueKind == JsonValueKind.String ? h.GetString() : null);

    private static ExplorerIssue ParseIssue(JsonElement i)
    {
        var userObj = i.TryGetProperty("user", out var u) && u.ValueKind == JsonValueKind.Object ? u : default;
        var labels = i.TryGetProperty("labels", out var lbl) && lbl.ValueKind == JsonValueKind.Array
            ? lbl.EnumerateArray().Select(l => new ExplorerLabel(
                l.TryGetProperty("name", out var ln) && ln.ValueKind == JsonValueKind.String ? ln.GetString() ?? string.Empty : string.Empty,
                l.TryGetProperty("color", out var lc) && lc.ValueKind == JsonValueKind.String ? lc.GetString() ?? "888888" : "888888")).ToList()
            : [];

        return new ExplorerIssue(
            Id: GetLongOrZero(i, "id"),
            Number: GetIntOrZero(i, "number"),
            Title: GetStringOrEmpty(i, "title"),
            State: string.IsNullOrWhiteSpace(GetStringOrEmpty(i, "state")) ? "open" : GetStringOrEmpty(i, "state"),
            Body: i.TryGetProperty("body", out var bd) && bd.ValueKind == JsonValueKind.String ? bd.GetString() : null,
            Comments: GetIntOrZero(i, "comments"),
            CreatedAt: GetStringOrEmpty(i, "created_at"),
            HtmlUrl: GetStringOrEmpty(i, "html_url"),
            AuthorLogin: userObj.ValueKind == JsonValueKind.Object && userObj.TryGetProperty("login", out var ul) && ul.ValueKind == JsonValueKind.String ? ul.GetString() : null,
            AuthorAvatarUrl: userObj.ValueKind == JsonValueKind.Object && userObj.TryGetProperty("avatar_url", out var ua) && ua.ValueKind == JsonValueKind.String ? ua.GetString() : null,
            Labels: labels);
    }
}
