using System.Text.Json;
using Hasyim56.BatchUploader.OctokitProvider;

if (args.Length == 0 || args[0] is "--help" or "-h")
{
    Console.WriteLine(JsonSerializer.Serialize(new
    {
        provider = UploadMethodResolver.OctokitNetDescriptor.DisplayName,
        wireId = UploadMethodResolver.OctokitNetDescriptor.WireId,
        commands = new[] { "info", "evaluate", "upload" }
    }));
    return 0;
}

var command = args[0].Trim().ToLowerInvariant();

if (command == "info")
{
    var resolver = new UploadMethodResolver();
    resolver.RegisterProvider(new GitHubBatchUploadProvider(new InMemorySecureTokenStore()));
    Console.WriteLine(JsonSerializer.Serialize(new
    {
        ok = true,
        runtime = "dotnet-8.0-octokit",
        methods = resolver.ListDescriptors()
    }));
    return 0;
}

var stdinText = await Console.In.ReadToEndAsync();
if (string.IsNullOrWhiteSpace(stdinText))
{
    Console.Error.WriteLine("Expected JSON payload on stdin.");
    return 2;
}

if (command == "evaluate")
{
    var payload = JsonSerializer.Deserialize<EvaluateRequest>(
        stdinText,
        new JsonSerializerOptions { PropertyNameCaseInsensitive = true })
        ?? new EvaluateRequest(Array.Empty<QueuedLocalFile>());

    var queue = new GitHubUploadQueue();
    var report = queue.EvaluateBatch(payload.Files ?? Array.Empty<QueuedLocalFile>());
    Console.WriteLine(JsonSerializer.Serialize(report));
    return 0;
}

if (command == "upload")
{
    var req = JsonSerializer.Deserialize<UploadRequest>(
        stdinText,
        new JsonSerializerOptions { PropertyNameCaseInsensitive = true });

    if (req is null || string.IsNullOrWhiteSpace(req.Owner) || string.IsNullOrWhiteSpace(req.Repository))
    {
        Console.Error.WriteLine("Invalid upload request payload.");
        return 2;
    }

    var tokenStore = new InMemorySecureTokenStore();
    var envToken = Environment.GetEnvironmentVariable("OCTOKIT_GITHUB_TOKEN");
    if (!string.IsNullOrWhiteSpace(envToken))
    {
        await tokenStore.SaveTokenAsync(envToken);
    }

    var provider = new GitHubBatchUploadProvider(tokenStore);
    var progress = new Progress<BatchUploadProgress>(snap =>
    {
        Console.WriteLine(JsonSerializer.Serialize(new { type = "progress", data = snap }));
    });

    var finalResult = await provider.ExecuteBatchUploadAsync(
        new BatchUploadOptions(
            Owner: req.Owner,
            Repository: req.Repository,
            Branch: string.IsNullOrWhiteSpace(req.Branch) ? "main" : req.Branch,
            CommitMessage: string.IsNullOrWhiteSpace(req.CommitMessage)
                ? "Upload via GitHub Batch Upload (Octokit.NET)"
                : req.CommitMessage,
            ForcePush: req.ForcePush,
            DryRun: req.DryRun,
            MaxConcurrency: req.MaxConcurrency <= 0 ? 3 : req.MaxConcurrency,
            MaxRetries: req.MaxRetries <= 0 ? 4 : req.MaxRetries
        ),
        req.Files ?? Array.Empty<QueuedLocalFile>(),
        progress);

    Console.WriteLine(JsonSerializer.Serialize(new { type = "completed", data = finalResult }));
    return 0;
}

Console.Error.WriteLine($"Unknown command: {command}");
return 2;

internal sealed record EvaluateRequest(IReadOnlyList<QueuedLocalFile>? Files);

internal sealed record UploadRequest(
    string Owner,
    string Repository,
    string Branch,
    string CommitMessage,
    bool ForcePush,
    bool DryRun,
    int MaxConcurrency,
    int MaxRetries,
    IReadOnlyList<QueuedLocalFile>? Files
);
