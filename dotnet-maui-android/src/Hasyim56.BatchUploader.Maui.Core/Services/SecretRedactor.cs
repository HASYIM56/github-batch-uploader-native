using System.Text.RegularExpressions;

namespace Hasyim56.BatchUploader.Maui.Core.Services;

public static partial class SecretRedactor
{
    private static readonly Regex GitHubTokenRegex = GenerateGitHubTokenRegex();
    private static readonly Regex AuthHeaderRegex = GenerateAuthHeaderRegex();

    public static string Redact(string? input)
    {
        if (string.IsNullOrEmpty(input))
        {
            return string.Empty;
        }

        var scrubbed = GitHubTokenRegex.Replace(input, "[REDACTED_GITHUB_TOKEN]");
        scrubbed = AuthHeaderRegex.Replace(scrubbed, "$1[REDACTED_CREDENTIAL]");
        return scrubbed;
    }

    public static string MaskTokenPreview(string? token)
    {
        if (string.IsNullOrWhiteSpace(token))
        {
            return "Tidak tersimpan";
        }

        var trimmed = token.Trim();
        if (trimmed.Length <= 8)
        {
            return "****";
        }

        return $"{trimmed[..4]}••••{trimmed[^4..]}";
    }

    [GeneratedRegex(@"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{12,}\b", RegexOptions.Compiled)]
    private static partial Regex GenerateGitHubTokenRegex();

    [GeneratedRegex(@"((?:Bearer|token|Authorization)\s*[:=]?\s*)([A-Za-z0-9_\-\.]{10,})", RegexOptions.IgnoreCase | RegexOptions.Compiled)]
    private static partial Regex GenerateAuthHeaderRegex();
}
