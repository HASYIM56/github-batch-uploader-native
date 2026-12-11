using System.Security.Cryptography;
using System.Text;
using Octokit;

namespace Hasyim56.BatchUploader.OctokitProvider;

public sealed class GitHubUploadQueue
{
    public const long RegularGitBlobHardLimitBytes = 100L * 1024L * 1024L;
    public const long Utf8FastTextLimitBytes = 1024L * 1024L;
    private const int StreamReadChunkBytes = 48 * 1024;

    public string NormalizeRepositoryPath(string rawPath)
    {
        var segments = rawPath
            .Replace('\\', '/')
            .Split('/', StringSplitOptions.RemoveEmptyEntries)
            .Where(s => s is not "." and not "..");
        return string.Join('/', segments);
    }

    public LfsAdvisoryReport EvaluateBatch(IEnumerable<QueuedLocalFile> files)
    {
        var list = files.ToList();
        var candidates = new List<LfsCandidate>();
        long totalBytes = 0;
        int eligible = 0;

        foreach (var item in list)
        {
            var safeSize = Math.Max(0L, item.SizeBytes);
            totalBytes += safeSize;
            if (safeSize >= RegularGitBlobHardLimitBytes)
            {
                var norm = NormalizeRepositoryPath(item.RepositoryPath);
                var ext = Path.GetExtension(norm);
                candidates.Add(new LfsCandidate(
                    RepositoryPath: norm,
                    SizeBytes: safeSize,
                    RecommendedTrackPattern: string.IsNullOrEmpty(ext) ? norm : $"*{ext}"
                ));
            }
            else
            {
                eligible++;
            }
        }

        return new LfsAdvisoryReport(
            TotalFiles: list.Count,
            EligibleRegularGitFiles: eligible,
            RequiresLfsCount: candidates.Count,
            TotalBatchBytes: totalBytes,
            WithinRegularGitBlobLimits: candidates.Count == 0,
            Candidates: candidates
        );
    }

    /// <summary>
    /// Reads a local file in bounded chunks and returns an Octokit NewBlob payload
    /// (`EncodingType.Utf8` for small clean UTF-8 text files, `EncodingType.Base64` otherwise).
    /// Note: GitHub's Create Git Blob endpoint and Octokit.NET's NewBlob take string Content + EncodingType
    /// (UTF-8 or Base64), not a direct raw binary HTTP multipart stream.
    /// </summary>
    public async Task<(NewBlob Blob, string Sha256Hex)> ReadAsNewBlobAsync(
        QueuedLocalFile item,
        CancellationToken ct = default)
    {
        if (item.SizeBytes >= RegularGitBlobHardLimitBytes)
        {
            throw new InvalidOperationException(
                $"File '{item.RepositoryPath}' ({item.SizeBytes} bytes) reaches GitHub's 100 MiB regular Git limit and requires Git LFS.");
        }

        if (string.IsNullOrWhiteSpace(item.LocalFilePath) || !File.Exists(item.LocalFilePath))
        {
            throw new FileNotFoundException(
                $"Local staged file missing or cleared from cache for '{item.RepositoryPath}'.",
                item.LocalFilePath);
        }

        await using var fs = new FileStream(
            item.LocalFilePath,
            System.IO.FileMode.Open,
            FileAccess.Read,
            FileShare.Read,
            bufferSize: StreamReadChunkBytes,
            useAsync: true);

        if (fs.Length >= RegularGitBlobHardLimitBytes)
        {
            throw new InvalidOperationException(
                $"File '{item.RepositoryPath}' ({fs.Length} bytes) reaches GitHub's 100 MiB regular Git limit and requires Git LFS.");
        }

        using var sha256 = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        using var ms = new MemoryStream((int)Math.Min(Math.Max(fs.Length, 0), int.MaxValue));
        var buffer = new byte[StreamReadChunkBytes];
        int bytesRead;
        while ((bytesRead = await fs.ReadAsync(buffer, ct).ConfigureAwait(false)) > 0)
        {
            sha256.AppendData(buffer, 0, bytesRead);
            ms.Write(buffer, 0, bytesRead);
        }

        var rawBytes = ms.ToArray();
        var shaHex = Convert.ToHexString(sha256.GetHashAndReset()).ToLowerInvariant();

        if (rawBytes.Length <= Utf8FastTextLimitBytes && !rawBytes.Contains((byte)0) && IsTextLike(item.RepositoryPath, item.MimeType))
        {
            try
            {
                var utf8Text = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true)
                    .GetString(rawBytes);
                return (new NewBlob { Content = utf8Text, Encoding = EncodingType.Utf8 }, shaHex);
            }
            catch (DecoderFallbackException)
            {
                // Fall back to Base64 encoding for non-UTF8 payloads
            }
        }

        var base64 = Convert.ToBase64String(rawBytes);
        return (new NewBlob { Content = base64, Encoding = EncodingType.Base64 }, shaHex);
    }

    private static bool IsTextLike(string path, string mimeType)
    {
        if (mimeType.StartsWith("text/", StringComparison.OrdinalIgnoreCase) ||
            mimeType.Contains("json", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }
        var ext = Path.GetExtension(path).ToLowerInvariant();
        return ext is ".txt" or ".md" or ".json" or ".cs" or ".csproj" or ".kt" or ".ts" or ".tsx" or ".js" or ".yml" or ".yaml" or ".xml";
    }
}
