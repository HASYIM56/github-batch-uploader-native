using System.Collections.Concurrent;
using System.Net;
using System.Text;
using Octokit;
using Octokit.Internal;
using Hasyim56.BatchUploader.OctokitProvider;
using Xunit;

namespace Hasyim56.BatchUploader.OctokitProvider.Tests;

public sealed class GitHubBatchUploadTests
{
    [Fact]
    public void Resolver_RegistersOctokitProvider_WithoutReplacingLegacyDefault()
    {
        var resolver = new UploadMethodResolver();
        var provider = new GitHubBatchUploadProvider(new InMemorySecureTokenStore());
        resolver.RegisterProvider(provider);

        var descriptors = resolver.ListDescriptors();
        Assert.Equal(2, descriptors.Count);
        Assert.True(descriptors[0].IsDefault);
        Assert.Equal("Default Batch Upload (Legacy)", descriptors[0].DisplayName);
        Assert.Equal("GitHub Batch Upload (Octokit.NET)", descriptors[1].DisplayName);
        Assert.Same(provider, resolver.Resolve(UploadMethodId.GitHubBatchOctokitNet));
        Assert.Null(resolver.Resolve(UploadMethodId.LegacyDefault));
    }

    [Fact]
    public void Queue_Evaluates100MbBatchTarget_AndFlagsSingleFilesOver100MiBForLfs()
    {
        var queue = new GitHubUploadQueue();
        var batch = new[]
        {
            new QueuedLocalFile("1", "/tmp/a.bin", "assets/a.bin", 60L * 1024 * 1024),
            new QueuedLocalFile("2", "/tmp/b.bin", "assets/b.bin", 60L * 1024 * 1024),
            new QueuedLocalFile("3", "/tmp/giant.zip", "releases/giant.zip", 105L * 1024 * 1024)
        };

        var report = queue.EvaluateBatch(batch);
        Assert.Equal(3, report.TotalFiles);
        Assert.Equal(2, report.EligibleRegularGitFiles);
        Assert.Equal(1, report.RequiresLfsCount);
        Assert.True(report.TotalBatchBytes > 100L * 1024 * 1024);
        Assert.False(report.WithinRegularGitBlobLimits);
        Assert.Equal("*.zip", report.Candidates[0].RecommendedTrackPattern);
    }

    [Fact]
    public async Task Queue_SelectsUtf8ForCleanText_AndBase64ForBinary()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"octokit-test-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        try
        {
            var txtPath = Path.Combine(tempDir, "hello.md");
            await File.WriteAllTextAsync(txtPath, "# Hello Octokit.NET");

            var binPath = Path.Combine(tempDir, "data.bin");
            await File.WriteAllBytesAsync(binPath, new byte[] { 0x00, 0x01, 0xFE, 0xFF });

            var queue = new GitHubUploadQueue();
            var (textBlob, textSha) = await queue.ReadAsNewBlobAsync(
                new QueuedLocalFile("t", txtPath, "docs/hello.md", new FileInfo(txtPath).Length, "text/markdown"));
            Assert.Equal(EncodingType.Utf8, textBlob.Encoding);
            Assert.Equal("# Hello Octokit.NET", textBlob.Content);
            Assert.Equal(64, textSha.Length);

            var (binBlob, _) = await queue.ReadAsNewBlobAsync(
                new QueuedLocalFile("b", binPath, "assets/data.bin", new FileInfo(binPath).Length));
            Assert.Equal(EncodingType.Base64, binBlob.Encoding);
            Assert.Equal(Convert.ToBase64String(new byte[] { 0x00, 0x01, 0xFE, 0xFF }), binBlob.Content);
        }
        finally
        {
            Directory.Delete(tempDir, recursive: true);
        }
    }

    [Fact]
    public async Task StateStore_PersistsAndRecoversTaskCheckpointAtomically()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"octokit-state-{Guid.NewGuid():N}");
        var store = new GitHubUploadStateStore(tempDir);
        try
        {
            var checkpoint = new PersistedTaskCheckpoint(
                TaskId: "task-123",
                Owner: "octocat",
                Repository: "hello-world",
                Branch: "main",
                CommitMessage: "feat: checkpoint",
                ForcePush: false,
                DryRun: false,
                Status: "paused",
                CurrentPhase: "Paused at 1/2",
                ExpectedParentSha: "abc1234",
                CommitSha: null,
                Files: new[]
                {
                    new QueuedLocalFile("1", "/tmp/a.txt", "a.txt", 12, BlobSha: "blob123")
                },
                UpdatedAtUtc: DateTimeOffset.UtcNow
            );

            await store.SaveCheckpointAsync(checkpoint);
            var loaded = await store.LoadCheckpointAsync("task-123");
            Assert.NotNull(loaded);
            Assert.Equal("abc1234", loaded!.ExpectedParentSha);
            Assert.Single(loaded.Files);
            Assert.Equal("blob123", loaded.Files[0].BlobSha);
        }
        finally
        {
            if (Directory.Exists(tempDir)) Directory.Delete(tempDir, recursive: true);
        }
    }

    [Fact]
    public async Task Provider_ExecutesDryRunAndNormalizesDirectoryHierarchy()
    {
        var queue = new GitHubUploadQueue();
        Assert.Equal("src/app/Program.cs", queue.NormalizeRepositoryPath("/../src\\app//./Program.cs"));

        var provider = new GitHubBatchUploadProvider(new InMemorySecureTokenStore());
        var updates = new List<BatchUploadProgress>();
        var progress = new Progress<BatchUploadProgress>(p => updates.Add(p));

        var result = await provider.ExecuteBatchUploadAsync(
            new BatchUploadOptions("octocat", "demo", "main", "chore: dry run", DryRun: true),
            new[]
            {
                new QueuedLocalFile("1", "/tmp/a.txt", "docs/a.txt", 128),
                new QueuedLocalFile("2", "/tmp/b.txt", "docs/b.txt", 256)
            },
            progress);

        Assert.Equal("completed", result.Status);
        Assert.Equal("dry-run", result.CommitSha);
        Assert.Equal(2, result.CompletedFiles);
        Assert.Equal(384, result.UploadedBytes);
    }

    [Fact]
    public void CommitService_SanitizesTokenAndConfiguresBearerAuth()
    {
        var expected = "ghp_" + "TestTokenSanitize123456";
        Assert.Equal(expected, GitHubCommitService.SanitizeToken($"  Bearer {expected}\r\n "));
        Assert.Equal("github_pat_" + "FineGrained999", GitHubCommitService.SanitizeToken("token github_pat_" + "FineGrained999\n"));
        Assert.Equal(string.Empty, GitHubCommitService.SanitizeToken("   \r\n  "));

        var service = new GitHubCommitService();
        var client = service.CreateClient($"  Bearer {expected}\n");
        Assert.Equal(AuthenticationType.Bearer, client.Connection.Credentials.AuthenticationType);
        Assert.Equal(expected, client.Connection.Credentials.GetToken());
        Assert.Throws<ArgumentException>(() => service.CreateClient("   "));
    }

    [Fact]
    public async Task CommitService_ExecuteWithBackoffAsync_RetriesTransientErrorsAndCancelsHungCalls()
    {
        var attempts = 0;
        var result = await GitHubCommitService.ExecuteWithBackoffAsync(
            2,
            () =>
            {
                attempts++;
                if (attempts < 3)
                {
                    return Task.FromException<string>(new HttpRequestException("transient network glitch"));
                }
                return Task.FromResult("ok");
            });

        Assert.Equal("ok", result);
        Assert.Equal(3, attempts);

        using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(50));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            GitHubCommitService.ExecuteWithBackoffAsync<string>(
                2,
                () => Task.Delay(TimeSpan.FromSeconds(30)).ContinueWith(_ => "never", TaskContinuationOptions.None),
                cts.Token));
    }

    [Fact]
    public async Task Worker_InitializesEmptyRepository409ViaContentsApi_AndCommitsRemainingFiles()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"octokit-empty-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        try
        {
            var readme = Path.Combine(tempDir, "README.md");
            var code = Path.Combine(tempDir, "Program.cs");
            await File.WriteAllTextAsync(readme, "# Empty Repo Test");
            await File.WriteAllTextAsync(code, "Console.WriteLine(42);");

            string? currentHeadSha = null;
            var calls = new ConcurrentQueue<string>();

            HttpResponseMessage HandleRequest(HttpRequestMessage req)
            {
                var path = req.RequestUri!.AbsolutePath;
                calls.Enqueue($"{req.Method} {path}");
                Assert.Equal("Bearer", req.Headers.Authorization?.Scheme);

                if (req.Method == HttpMethod.Get && path == "/repos/octocat/empty-repo")
                {
                    return Json(HttpStatusCode.OK, """{"id":1,"name":"empty-repo","full_name":"octocat/empty-repo","private":false,"default_branch":"main","size":0,"permissions":{"admin":true,"maintain":true,"push":true,"pull":true}}""");
                }

                if (req.Method == HttpMethod.Get && path.Contains("/git/ref", StringComparison.Ordinal))
                {
                    if (currentHeadSha is null)
                    {
                        return Json(HttpStatusCode.Conflict, """{"message":"Git Repository is empty."}""");
                    }
                    return Json(HttpStatusCode.OK, $"{{\"ref\":\"refs/heads/main\",\"object\":{{\"type\":\"commit\",\"sha\":\"{currentHeadSha}\"}}}}");
                }

                if (req.Method == HttpMethod.Put && path.StartsWith("/repos/octocat/empty-repo/contents/", StringComparison.Ordinal))
                {
                    currentHeadSha = "initcommit111111111111111111111111111111";
                    return Json(HttpStatusCode.Created, $"{{\"content\":{{\"name\":\"README.md\",\"path\":\"README.md\",\"sha\":\"blob000\"}},\"commit\":{{\"sha\":\"{currentHeadSha}\",\"tree\":{{\"sha\":\"inittree11111111111111111111111111111111\"}}}}}}");
                }

                if (req.Method == HttpMethod.Post && path == "/repos/octocat/empty-repo/git/blobs")
                {
                    return Json(HttpStatusCode.Created, """{"sha":"blob2222222222222222222222222222222222"}""");
                }

                if (req.Method == HttpMethod.Post && path == "/repos/octocat/empty-repo/git/trees")
                {
                    return Json(HttpStatusCode.Created, """{"sha":"finaltree333333333333333333333333333333","truncated":false,"tree":[]}""");
                }

                if (req.Method == HttpMethod.Post && path == "/repos/octocat/empty-repo/git/commits")
                {
                    return Json(HttpStatusCode.Created, """{"sha":"finalcommit44444444444444444444444444444"}""");
                }

                if (req.Method == HttpMethod.Patch && path.Contains("/git/ref", StringComparison.Ordinal))
                {
                    currentHeadSha = "finalcommit44444444444444444444444444444";
                    return Json(HttpStatusCode.OK, $"{{\"ref\":\"refs/heads/main\",\"object\":{{\"type\":\"commit\",\"sha\":\"{currentHeadSha}\"}}}}");
                }

                return Json(HttpStatusCode.NotFound, $"{{\"message\":\"Unhandled {req.Method} {path}\"}}");
            }

            var commitService = new GitHubCommitService(token =>
            {
                var connection = new Connection(
                    new ProductHeaderValue("Hasyim56-Test"),
                    new HttpClientAdapter(() => new DelegateHttpMessageHandler(HandleRequest)));
                return new GitHubClient(connection)
                {
                    Credentials = new Credentials(token, AuthenticationType.Bearer)
                };
            });

            var tokenStore = new InMemorySecureTokenStore();
            await tokenStore.SaveTokenAsync("ghp_" + "UnitTestEmptyRepoToken999");

            var stateStore = new GitHubUploadStateStore(tempDir);
            var provider = new GitHubBatchUploadProvider(tokenStore, stateStore, commitService);
            var updates = new List<BatchUploadProgress>();
            var progress = new SynchronousProgress<BatchUploadProgress>(p => updates.Add(p));

            var result = await provider.ExecuteBatchUploadAsync(
                new BatchUploadOptions("octocat", "empty-repo", "main", "init: empty repo batch"),
                new[]
                {
                    new QueuedLocalFile("1", readme, "README.md", new FileInfo(readme).Length),
                    new QueuedLocalFile("2", code, "src/Program.cs", new FileInfo(code).Length)
                },
                progress);

            Assert.Equal("completed", result.Status);
            Assert.Equal(100, result.ProgressPercent);
            Assert.Equal(2, result.CompletedFiles);
            Assert.Equal("finalcommit44444444444444444444444444444", result.CommitSha);
            Assert.Contains(calls, c => c == "PUT /repos/octocat/empty-repo/contents/README.md");
            Assert.Contains(calls, c => c == "POST /repos/octocat/empty-repo/git/commits");
            Assert.Equal("completed", updates[^1].Status);
        }
        finally
        {
            Directory.Delete(tempDir, recursive: true);
        }
    }

    [Fact]
    public async Task Worker_DeduplicatesPaths_AndTransitionsToFailedOnMissingLocalFile()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"octokit-missing-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        try
        {
            var missingFile = Path.Combine(tempDir, "gone.txt");

            HttpResponseMessage HandleRequest(HttpRequestMessage req)
            {
                var path = req.RequestUri!.AbsolutePath;
                if (path == "/repos/octocat/demo")
                {
                    return Json(HttpStatusCode.OK, """{"id":2,"name":"demo","full_name":"octocat/demo","private":false,"default_branch":"main","size":10,"permissions":{"admin":true,"maintain":true,"push":true,"pull":true}}""");
                }
                if (path.Contains("/git/ref", StringComparison.Ordinal))
                {
                    return Json(HttpStatusCode.OK, """{"ref":"refs/heads/main","object":{"type":"commit","sha":"head111"}}""");
                }
                if (path.Contains("/git/commits/head111", StringComparison.Ordinal))
                {
                    return Json(HttpStatusCode.OK, """{"sha":"head111","tree":{"sha":"tree111"}}""");
                }
                return Json(HttpStatusCode.NotFound, "{}");
            }

            var commitService = new GitHubCommitService(token =>
            {
                var connection = new Connection(
                    new ProductHeaderValue("Hasyim56-Test"),
                    new HttpClientAdapter(() => new DelegateHttpMessageHandler(HandleRequest)));
                return new GitHubClient(connection)
                {
                    Credentials = new Credentials(token, AuthenticationType.Bearer)
                };
            });

            var tokenStore = new InMemorySecureTokenStore();
            await tokenStore.SaveTokenAsync("ghp_" + "MissingFileTestToken999");

            var stateStore = new GitHubUploadStateStore(tempDir);
            var worker = new GitHubBackgroundWorker(new GitHubUploadQueue(), commitService, stateStore, tokenStore);
            var updates = new List<BatchUploadProgress>();
            var progress = new SynchronousProgress<BatchUploadProgress>(p => updates.Add(p));

            await Assert.ThrowsAsync<FileNotFoundException>(() => worker.RunAsync(
                "missing-task",
                new BatchUploadOptions("octocat", "demo", "main", "test"),
                new[]
                {
                    new QueuedLocalFile("1", missingFile, "./docs\\gone.txt", 42),
                    new QueuedLocalFile("2", missingFile, "docs/gone.txt", 42)
                },
                progress));

            Assert.NotEmpty(updates);
            Assert.Equal(1, updates[^1].TotalFiles);
            Assert.Equal("failed", updates[^1].Status);

            var checkpoint = await stateStore.LoadCheckpointAsync("missing-task");
            Assert.NotNull(checkpoint);
            Assert.Equal("failed", checkpoint!.Status);
        }
        finally
        {
            Directory.Delete(tempDir, recursive: true);
        }
    }

    [Fact]
    public async Task StateStore_SupportsConcurrentCheckpointWritesOnSameTaskId()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"octokit-concurrent-{Guid.NewGuid():N}");
        var store = new GitHubUploadStateStore(tempDir);
        try
        {
            var writes = Enumerable.Range(0, 12).Select(i => store.SaveCheckpointAsync(
                new PersistedTaskCheckpoint(
                    TaskId: "shared-task-id",
                    Owner: "octocat",
                    Repository: "demo",
                    Branch: "main",
                    CommitMessage: $"msg-{i}",
                    ForcePush: false,
                    DryRun: false,
                    Status: "running",
                    CurrentPhase: $"Blob {i}/12",
                    ExpectedParentSha: "sha1",
                    CommitSha: null,
                    Files: new[] { new QueuedLocalFile("1", "/tmp/a.txt", "a.txt", 10, BlobSha: $"b{i}") },
                    UpdatedAtUtc: DateTimeOffset.UtcNow)));

            await Task.WhenAll(writes);
            var loaded = await store.LoadCheckpointAsync("shared-task-id");
            Assert.NotNull(loaded);
            Assert.Equal("shared-task-id", loaded!.TaskId);
        }
        finally
        {
            if (Directory.Exists(tempDir)) Directory.Delete(tempDir, recursive: true);
        }
    }

    private static HttpResponseMessage Json(HttpStatusCode code, string json) =>
        new(code) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private sealed class DelegateHttpMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> handler) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(handler(request));
    }

    private sealed class SynchronousProgress<T>(Action<T> onReport) : IProgress<T>
    {
        public void Report(T value) => onReport(value);
    }
}
