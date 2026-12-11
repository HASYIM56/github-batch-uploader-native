using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Hasyim56.BatchUploader.Maui.Core.Models;

namespace Hasyim56.BatchUploader.Maui.Core.Services;

public static partial class ExplorerSyntaxAndMarkdownHelper
{
    public const int MaxHighlightLines = 2500;

    public static readonly IReadOnlyDictionary<string, string> LanguageColors = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        ["JavaScript"] = "#f1e05a",
        ["TypeScript"] = "#3178c6",
        ["Python"] = "#3572A5",
        ["HTML"] = "#e34c26",
        ["CSS"] = "#563d7c",
        ["SCSS"] = "#c6538c",
        ["Java"] = "#b07219",
        ["C#"] = "#178600",
        ["C++"] = "#f34b7d",
        ["C"] = "#555555",
        ["Go"] = "#00ADD8",
        ["Rust"] = "#dea584",
        ["PHP"] = "#4F5D95",
        ["Ruby"] = "#701516",
        ["Swift"] = "#F05138",
        ["Kotlin"] = "#A97BFF",
        ["Dart"] = "#00B4AB",
        ["Shell"] = "#89e051",
        ["Vue"] = "#41b883",
        ["Svelte"] = "#ff3e00",
        ["SQL"] = "#e38c00",
        ["Jupyter"] = "#DA5B0B",
        ["Other"] = "#64748b"
    };

    private static readonly HashSet<string> Keywords = new(StringComparer.Ordinal)
    {
        "const", "let", "var", "function", "return", "if", "else", "for", "while",
        "switch", "case", "break", "continue", "import", "export", "from", "default",
        "class", "extends", "new", "try", "catch", "finally", "throw", "async", "await",
        "true", "false", "null", "undefined", "def", "elif", "pass", "lambda", "with",
        "as", "in", "not", "and", "or", "public", "private", "static", "void", "int",
        "string", "boolean", "interface", "type", "enum", "struct", "impl", "fn", "pub",
        "fun", "val", "package", "override", "suspend", "object", "sealed", "data",
        "namespace", "using", "record", "readonly", "Task", "async"
    };

    private static readonly HashSet<string> SlashCommentExts = new(StringComparer.OrdinalIgnoreCase)
    {
        "js", "ts", "jsx", "tsx", "java", "kt", "kts", "c", "cpp", "cs", "go", "rs", "css", "scss", "php", "swift", "xaml"
    };

    private static readonly HashSet<string> HashCommentExts = new(StringComparer.OrdinalIgnoreCase)
    {
        "py", "sh", "bash", "yml", "yaml", "rb", "toml"
    };

    private static readonly HashSet<string> TagExts = new(StringComparer.OrdinalIgnoreCase)
    {
        "html", "htm", "xml", "svg", "vue", "xaml", "csproj"
    };

    private static readonly HashSet<string> ImageExts = new(StringComparer.OrdinalIgnoreCase)
    {
        "png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp"
    };

    private static readonly HashSet<string> MarkdownExts = new(StringComparer.OrdinalIgnoreCase)
    {
        "md", "markdown", "mdx"
    };

    public static string GetLanguageColor(string? lang)
    {
        if (string.IsNullOrWhiteSpace(lang)) return LanguageColors["Other"];
        return LanguageColors.TryGetValue(lang.Trim(), out var hex) ? hex : LanguageColors["Other"];
    }

    public static string GetFileExtension(string? filename)
    {
        if (string.IsNullOrWhiteSpace(filename)) return string.Empty;
        var idx = filename.LastIndexOf('.');
        return idx >= 0 && idx < filename.Length - 1 ? filename[(idx + 1)..].ToLowerInvariant() : string.Empty;
    }

    public static bool IsImageFile(string? filename) => ImageExts.Contains(GetFileExtension(filename));

    public static bool IsMarkdownFile(string? filename) => MarkdownExts.Contains(GetFileExtension(filename));

    public static string FormatExplorerBytes(long bytes)
    {
        if (bytes <= 0) return "0 B";
        string[] units = ["B", "KB", "MB", "GB"];
        var i = Math.Min(units.Length - 1, (int)Math.Floor(Math.Log(bytes) / Math.Log(1024)));
        var val = bytes / Math.Pow(1024, i);
        var formatted = (val >= 10 || i == 0) ? val.ToString("0", CultureInfo.InvariantCulture) : val.ToString("0.0", CultureInfo.InvariantCulture);
        return $"{formatted} {units[i]}";
    }

    public static string FormatExplorerNumber(long num) =>
        num.ToString("N0", CultureInfo.GetCultureInfo("id-ID"));

    public static string TimeAgo(string? isoDate, DateTimeOffset? nowUtc = null)
    {
        if (string.IsNullOrWhiteSpace(isoDate) || !DateTimeOffset.TryParse(isoDate, out var dt))
        {
            return "-";
        }
        var diffSec = (long)Math.Floor(((nowUtc ?? DateTimeOffset.UtcNow) - dt.ToUniversalTime()).TotalSeconds);
        if (diffSec < 60) return "baru saja";
        var mins = diffSec / 60;
        if (mins < 60) return $"{mins} menit lalu";
        var hours = mins / 60;
        if (hours < 24) return $"{hours} jam lalu";
        var days = hours / 24;
        if (days < 30) return $"{days} hari lalu";
        var months = days / 30;
        if (months < 12) return $"{months} bulan lalu";
        return $"{months / 12} tahun lalu";
    }

    public static string DecodeBase64Utf8(string? base64Content)
    {
        if (string.IsNullOrWhiteSpace(base64Content)) return string.Empty;
        var cleaned = base64Content.Replace("\n", "").Replace("\r", "").Replace(" ", "");
        var bytes = Convert.FromBase64String(cleaned);
        return Encoding.UTF8.GetString(bytes);
    }

    public static IReadOnlyList<SyntaxToken> TokenizeCodeLine(string? rawLine, string ext)
    {
        if (string.IsNullOrEmpty(rawLine)) return [new SyntaxToken(SyntaxTokenKind.Plain, " ")];

        if (SlashCommentExts.Contains(ext))
        {
            var slashIdx = rawLine.IndexOf("//", StringComparison.Ordinal);
            if (slashIdx >= 0 && !rawLine[..slashIdx].Contains("http:", StringComparison.OrdinalIgnoreCase))
            {
                var list = new List<SyntaxToken>(TokenizeSegment(rawLine[..slashIdx], ext))
                {
                    new(SyntaxTokenKind.Comment, rawLine[slashIdx..])
                };
                return list;
            }
        }

        if (HashCommentExts.Contains(ext))
        {
            var hashIdx = rawLine.IndexOf('#');
            if (hashIdx >= 0)
            {
                var list = new List<SyntaxToken>(TokenizeSegment(rawLine[..hashIdx], ext))
                {
                    new(SyntaxTokenKind.Comment, rawLine[hashIdx..])
                };
                return list;
            }
        }

        var tokens = TokenizeSegment(rawLine, ext);
        return tokens.Count > 0 ? tokens : [new SyntaxToken(SyntaxTokenKind.Plain, " ")];
    }

    private static List<SyntaxToken> TokenizeSegment(string segment, string ext)
    {
        var tokens = new List<SyntaxToken>();
        if (string.IsNullOrEmpty(segment)) return tokens;

        var isTagLang = TagExts.Contains(ext);
        var regex = isTagLang ? TagCodeRegex() : StandardCodeRegex();

        var lastIndex = 0;
        foreach (Match match in regex.Matches(segment))
        {
            if (match.Index > lastIndex)
            {
                tokens.Add(new SyntaxToken(SyntaxTokenKind.Plain, segment[lastIndex..match.Index]));
            }

            var val = match.Value;
            if (val.StartsWith('"') || val.StartsWith('\'') || val.StartsWith('`'))
            {
                tokens.Add(new SyntaxToken(SyntaxTokenKind.String, val));
            }
            else if (isTagLang && val.StartsWith('<'))
            {
                var prefix = val.StartsWith("</", StringComparison.Ordinal) ? "</" : "<";
                tokens.Add(new SyntaxToken(SyntaxTokenKind.Plain, prefix));
                tokens.Add(new SyntaxToken(SyntaxTokenKind.Tag, val[prefix.Length..]));
            }
            else if (char.IsDigit(val[0]))
            {
                tokens.Add(new SyntaxToken(SyntaxTokenKind.Number, val));
            }
            else if (!isTagLang && Keywords.Contains(val))
            {
                tokens.Add(new SyntaxToken(SyntaxTokenKind.Keyword, val));
            }
            else
            {
                tokens.Add(new SyntaxToken(SyntaxTokenKind.Plain, val));
            }

            lastIndex = match.Index + match.Length;
        }

        if (lastIndex < segment.Length)
        {
            tokens.Add(new SyntaxToken(SyntaxTokenKind.Plain, segment[lastIndex..]));
        }

        return tokens;
    }

    public static IReadOnlyList<MarkdownInlinePart> ParseInlineMarkdown(string text)
    {
        var parts = new List<MarkdownInlinePart>();
        var lastIndex = 0;
        foreach (Match match in InlineMarkdownRegex().Matches(text))
        {
            if (match.Index > lastIndex)
            {
                parts.Add(new MarkdownInlinePart(MarkdownInlineKind.Text, text[lastIndex..match.Index]));
            }
            var token = match.Value;
            if (token.StartsWith('`') && token.EndsWith('`') && token.Length >= 2)
            {
                parts.Add(new MarkdownInlinePart(MarkdownInlineKind.Code, token[1..^1]));
            }
            else if (token.StartsWith("**", StringComparison.Ordinal) && token.EndsWith("**", StringComparison.Ordinal) && token.Length >= 4)
            {
                parts.Add(new MarkdownInlinePart(MarkdownInlineKind.Bold, token[2..^2]));
            }
            else if (token.StartsWith('*') && token.EndsWith('*') && token.Length >= 2)
            {
                parts.Add(new MarkdownInlinePart(MarkdownInlineKind.Italic, token[1..^1]));
            }
            else if (token.StartsWith('['))
            {
                var linkMatch = MarkdownLinkRegex().Match(token);
                if (linkMatch.Success)
                {
                    parts.Add(new MarkdownInlinePart(MarkdownInlineKind.Link, linkMatch.Groups[1].Value, linkMatch.Groups[2].Value));
                }
                else
                {
                    parts.Add(new MarkdownInlinePart(MarkdownInlineKind.Text, token));
                }
            }
            lastIndex = match.Index + match.Length;
        }

        if (lastIndex < text.Length)
        {
            parts.Add(new MarkdownInlinePart(MarkdownInlineKind.Text, text[lastIndex..]));
        }

        return parts.Count > 0 ? parts : [new MarkdownInlinePart(MarkdownInlineKind.Text, text)];
    }

    public static IReadOnlyList<MarkdownBlock> ParseMarkdownBlocks(string? mdText)
    {
        if (string.IsNullOrWhiteSpace(mdText)) return Array.Empty<MarkdownBlock>();

        var blocks = new List<MarkdownBlock>();
        var inCode = false;
        var codeLines = new List<string>();
        var listItems = new List<IReadOnlyList<MarkdownInlinePart>>();

        void FlushList()
        {
            if (listItems.Count > 0)
            {
                blocks.Add(new MarkdownBlock(MarkdownBlockKind.BulletList, ListItems: listItems.ToList()));
                listItems.Clear();
            }
        }

        foreach (var rawLine in mdText.Split('\n'))
        {
            var trimmed = rawLine.TrimEnd('\r').Trim();
            if (trimmed.StartsWith("```", StringComparison.Ordinal))
            {
                FlushList();
                if (!inCode)
                {
                    inCode = true;
                    codeLines.Clear();
                }
                else
                {
                    inCode = false;
                    blocks.Add(new MarkdownBlock(MarkdownBlockKind.CodeBlock, CodeContent: string.Join('\n', codeLines)));
                    codeLines.Clear();
                }
                continue;
            }

            if (inCode)
            {
                codeLines.Add(rawLine.TrimEnd('\r'));
                continue;
            }

            if (string.IsNullOrWhiteSpace(trimmed))
            {
                FlushList();
                continue;
            }

            if (trimmed.StartsWith("### ", StringComparison.Ordinal))
            {
                FlushList();
                blocks.Add(new MarkdownBlock(MarkdownBlockKind.H3, Parts: ParseInlineMarkdown(trimmed[4..])));
            }
            else if (trimmed.StartsWith("## ", StringComparison.Ordinal))
            {
                FlushList();
                blocks.Add(new MarkdownBlock(MarkdownBlockKind.H2, Parts: ParseInlineMarkdown(trimmed[3..])));
            }
            else if (trimmed.StartsWith("# ", StringComparison.Ordinal))
            {
                FlushList();
                blocks.Add(new MarkdownBlock(MarkdownBlockKind.H1, Parts: ParseInlineMarkdown(trimmed[2..])));
            }
            else if (trimmed.StartsWith("- ", StringComparison.Ordinal) || trimmed.StartsWith("* ", StringComparison.Ordinal))
            {
                listItems.Add(ParseInlineMarkdown(trimmed[2..]));
            }
            else
            {
                FlushList();
                blocks.Add(new MarkdownBlock(MarkdownBlockKind.Paragraph, Parts: ParseInlineMarkdown(trimmed)));
            }
        }

        FlushList();
        if (inCode && codeLines.Count > 0)
        {
            blocks.Add(new MarkdownBlock(MarkdownBlockKind.CodeBlock, CodeContent: string.Join('\n', codeLines)));
        }

        return blocks;
    }

    [GeneratedRegex("""("(?:\\.|[^"])*"|'(?:\\.|[^'])*'|`[^`]*`|<\/?[a-zA-Z0-9-]+|\b\d+(?:\.\d+)?\b)""")]
    private static partial Regex TagCodeRegex();

    [GeneratedRegex("""("(?:\\.|[^"])*"|'(?:\\.|[^'])*'|`[^`]*`|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_][a-zA-Z0-9_]*\b)""")]
    private static partial Regex StandardCodeRegex();

    [GeneratedRegex("""(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)]+\))""")]
    private static partial Regex InlineMarkdownRegex();

    [GeneratedRegex("""^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$""")]
    private static partial Regex MarkdownLinkRegex();
}
