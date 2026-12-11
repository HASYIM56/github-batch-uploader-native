using System.Globalization;
using Hasyim56.BatchUploader.Maui.Core.Models;

namespace Hasyim56.BatchUploader.Maui.Core.Services;

public static class GitPathUtility
{
    public const long WarningFileSizeBytes = 50L * 1024L * 1024L;
    public const long MaxFileSizeBytes = 100L * 1024L * 1024L;
    public const int DefaultConcurrentBlobs = 4;

    public static readonly HashSet<string> IgnoredNames = new(StringComparer.OrdinalIgnoreCase)
    {
        ".DS_Store",
        "Thumbs.db",
        "desktop.ini"
    };

    public static readonly HashSet<string> IgnoredDirs = new(StringComparer.OrdinalIgnoreCase)
    {
        ".git"
    };

    public static bool IsFileOverHardLimit(long sizeBytes) => sizeBytes >= MaxFileSizeBytes;

    public static bool IsFileAdvisoryLarge(long sizeBytes) =>
        sizeBytes > WarningFileSizeBytes && sizeBytes < MaxFileSizeBytes;

    public static string SanitizeGitPath(string? rawPath)
    {
        if (string.IsNullOrWhiteSpace(rawPath)) return string.Empty;
        var normalized = rawPath.Replace('\\', '/').Trim('/');
        var parts = normalized
            .Split('/', StringSplitOptions.RemoveEmptyEntries)
            .Where(seg => seg != "." && seg != "..");
        return string.Join('/', parts);
    }

    public static string FormatBytes(long bytes)
    {
        if (bytes <= 0) return "0 B";
        string[] sizes = ["B", "KB", "MB", "GB"];
        var i = Math.Min(sizes.Length - 1, (int)Math.Floor(Math.Log(bytes) / Math.Log(1024)));
        var value = bytes / Math.Pow(1024, i);
        return $"{value.ToString("0.##", CultureInfo.InvariantCulture)} {sizes[i]}";
    }

    public static string FormatSpeedBps(long? bps)
    {
        if (!bps.HasValue || bps.Value <= 0) return string.Empty;
        return $"{FormatBytes(bps.Value)}/s";
    }

    public static string FormatEtaSeconds(int? seconds)
    {
        if (!seconds.HasValue || seconds.Value <= 0) return string.Empty;
        if (seconds.Value < 60) return $"~{seconds.Value}d";
        var mins = seconds.Value / 60;
        var rem = seconds.Value % 60;
        return $"~{mins}m {rem}d";
    }

    public static IReadOnlyList<string> GetCustomIgnorePatterns(bool enabled, string? rawInput)
    {
        if (!enabled || string.IsNullOrWhiteSpace(rawInput)) return Array.Empty<string>();
        return rawInput
            .Split(',', StringSplitOptions.RemoveEmptyEntries)
            .Select(s => s.Trim())
            .Where(s => !string.IsNullOrEmpty(s))
            .ToArray();
    }

    public static bool MatchesCustomIgnore(string pathStr, string nameStr, IReadOnlyList<string> patterns)
    {
        if (patterns.Count == 0) return false;
        var segments = pathStr.Split('/', StringSplitOptions.RemoveEmptyEntries);
        foreach (var rawPat in patterns)
        {
            var pat = rawPat.TrimEnd('/');
            if (pat.StartsWith("*.", StringComparison.Ordinal))
            {
                var ext = pat[1..];
                if (nameStr.EndsWith(ext, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
            else if (string.Equals(nameStr, pat, StringComparison.OrdinalIgnoreCase) ||
                     segments.Any(s => string.Equals(s, pat, StringComparison.OrdinalIgnoreCase)))
            {
                return true;
            }
        }
        return false;
    }

    public static IReadOnlyList<QueuedFileItem> RecalculateFinalPaths(
        IEnumerable<QueuedFileItem> files,
        string? rawBasePath,
        bool keepRootFolder)
    {
        var basePath = SanitizeGitPath(rawBasePath);
        var map = new Dictionary<string, QueuedFileItem>(StringComparer.Ordinal);
        var order = new List<string>();

        foreach (var item in files)
        {
            var relative = item.RawPath;
            if (!keepRootFolder && item.HasRootFolder && relative.Contains('/'))
            {
                var idx = relative.IndexOf('/');
                relative = relative[(idx + 1)..];
            }

            var combined = SanitizeGitPath(string.IsNullOrEmpty(basePath) ? relative : $"{basePath}/{relative}");
            var finalPath = string.IsNullOrEmpty(combined) ? item.Name : combined;

            if (!map.ContainsKey(finalPath))
            {
                order.Add(finalPath);
            }
            map[finalPath] = item with { FinalPath = finalPath };
        }

        return order.Select(k => map[k]).ToList();
    }

    public static QueueStatsSummary ComputeQueueStats(IEnumerable<QueuedFileItem> files)
    {
        var folders = new HashSet<string>(StringComparer.Ordinal);
        long totalSize = 0;
        int total = 0;
        int success = 0;
        int failed = 0;
        int valid = 0;

        foreach (var f in files)
        {
            total++;
            totalSize += Math.Max(0L, f.Size);
            if (f.Status == QueueFileStatus.Success) success++;
            if (f.Status == QueueFileStatus.Error) failed++;
            if (!IsFileOverHardLimit(f.Size)) valid++;

            var parts = f.FinalPath.Split('/', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length > 1)
            {
                var acc = string.Empty;
                for (var i = 0; i < parts.Length - 1; i++)
                {
                    acc = string.IsNullOrEmpty(acc) ? parts[i] : $"{acc}/{parts[i]}";
                    folders.Add(acc);
                }
            }
        }

        return new QueueStatsSummary(total, folders.Count, totalSize, success, failed, valid);
    }

    public static IReadOnlyList<ExtensionCountTag> ExtractTopExtensions(IEnumerable<QueuedFileItem> files, int limit = 5)
    {
        var counts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var f in files)
        {
            var fileName = f.FinalPath.Split('/').LastOrDefault() ?? string.Empty;
            var dotIdx = fileName.LastIndexOf('.');
            var ext = dotIdx > 0 ? fileName[dotIdx..].ToLowerInvariant() : "(tanpa ext)";
            counts[ext] = counts.GetValueOrDefault(ext) + 1;
        }

        return counts
            .OrderByDescending(kv => kv.Value)
            .Take(limit)
            .Select(kv => new ExtensionCountTag(kv.Key, kv.Value))
            .ToList();
    }

    public static DirectoryTreeNode BuildDirectoryTree(IEnumerable<QueuedFileItem> files)
    {
        var root = new DirectoryTreeNode();
        foreach (var item in files)
        {
            var parts = item.FinalPath.Split('/', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 0) continue;

            var current = root;
            for (var i = 0; i < parts.Length - 1; i++)
            {
                var folder = parts[i];
                if (!current.Folders.TryGetValue(folder, out var next))
                {
                    next = new DirectoryTreeNode { Name = folder };
                    current.Folders[folder] = next;
                }
                current = next;
            }

            current.Files.Add(new DirectoryFileLeaf(item.Id, parts[^1], item.Size, item.Status));
        }
        return root;
    }

    public static IReadOnlyList<DirectoryTreeRow> FlattenDirectoryTree(DirectoryTreeNode root, int depth = 0)
    {
        var rows = new List<DirectoryTreeRow>();
        foreach (var folder in root.Folders.Values.OrderBy(f => f.Name, StringComparer.OrdinalIgnoreCase))
        {
            rows.Add(new DirectoryTreeRow(depth, true, $"{folder.Name}/", "DIR", QueueFileStatus.Ready));
            rows.AddRange(FlattenDirectoryTree(folder, depth + 1));
        }
        foreach (var leaf in root.Files.OrderBy(f => f.Name, StringComparer.OrdinalIgnoreCase))
        {
            rows.Add(new DirectoryTreeRow(depth, false, leaf.Name, FormatBytes(leaf.Size), leaf.Status, leaf.Id));
        }
        return rows;
    }

    public static string FormatCommitTimestamp(DateTimeOffset? date = null) =>
        (date ?? DateTimeOffset.Now).ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture);
}
