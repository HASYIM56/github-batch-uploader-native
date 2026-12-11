namespace Hasyim56.BatchUploader.Maui.Core.Models;

public enum ExplorerSubRoute
{
    Dashboard,
    Repos,
    Detail,
    Profile
}

public enum ExplorerDetailTab
{
    Code,
    Commits,
    Issues,
    Pulls
}

public enum ExplorerModalKind
{
    None,
    CreateRepo,
    EditRepo,
    CreateIssue,
    IssueDetail,
    PullDetail
}

public sealed record ExplorerUser(
    string Login,
    string? Name,
    string AvatarUrl,
    string HtmlUrl,
    string? Bio,
    string? Company,
    string? Location,
    string? Blog,
    int Followers,
    int Following,
    int PublicRepos,
    int? TotalPrivateRepos,
    string CreatedAt);

public sealed record ExplorerRepo(
    long Id,
    string Name,
    string FullName,
    string OwnerLogin,
    string? OwnerAvatarUrl,
    bool IsPrivate,
    bool IsFork,
    bool IsArchived,
    string? Description,
    string? Language,
    IReadOnlyList<string> Topics,
    int StargazersCount,
    int ForksCount,
    int OpenIssuesCount,
    long SizeKb,
    string DefaultBranch,
    string UpdatedAt,
    string HtmlUrl,
    string CloneUrl,
    string? LicenseName)
{
    public string VisibilityTag => IsPrivate ? "PRIVATE" : "PUBLIC";
}

public sealed record ExplorerBranch(string Name, string CommitSha);

public sealed record ExplorerContentItem(
    string Name,
    string Path,
    string Type, // dir | file | symlink | submodule
    long Size,
    string? Content = null,
    string? Encoding = null,
    string? DownloadUrl = null,
    string? HtmlUrl = null);

public sealed record ExplorerCommit(
    string Sha,
    string HtmlUrl,
    string Message,
    string AuthorName,
    string AuthorDate,
    string? AuthorLogin,
    string? AuthorAvatarUrl)
{
    public string ShortSha => Sha.Length > 7 ? Sha[..7] : Sha;
}

public sealed record ExplorerLabel(string Name, string Color);

public sealed record ExplorerIssue(
    long Id,
    int Number,
    string Title,
    string State,
    string? Body,
    int Comments,
    string CreatedAt,
    string HtmlUrl,
    string? AuthorLogin,
    string? AuthorAvatarUrl,
    IReadOnlyList<ExplorerLabel> Labels);

public sealed record ExplorerPull(
    long Id,
    int Number,
    string Title,
    string State,
    bool IsDraft,
    string? MergedAt,
    string? Body,
    string UpdatedAt,
    string HtmlUrl,
    string? AuthorLogin,
    string? AuthorAvatarUrl,
    string? HeadRef,
    string? BaseRef)
{
    public string BranchSummary => $"{HeadRef ?? "?"} -> {BaseRef ?? "?"}";
}

public sealed record GitTreeEntryModel(
    string Path,
    string Mode,
    string Type,
    string Sha,
    long? Size = null);

public sealed record GitTreeFetchResultModel(
    string Sha,
    IReadOnlyList<GitTreeEntryModel> Tree,
    bool Truncated,
    bool UsedSubtreeFallback,
    int EntryCount);

public sealed record LanguageStatItem(
    string Language,
    int Count,
    double Percent,
    string ColorHex);

public enum SyntaxTokenKind
{
    Plain,
    Keyword,
    String,
    Number,
    Comment,
    Tag
}

public sealed record SyntaxToken(SyntaxTokenKind Kind, string Text);

public sealed record SyntaxCodeLine(int LineNumber, IReadOnlyList<SyntaxToken> Tokens);

public enum MarkdownInlineKind
{
    Text,
    Code,
    Bold,
    Italic,
    Link
}

public sealed record MarkdownInlinePart(MarkdownInlineKind Kind, string Text, string? Href = null);

public enum MarkdownBlockKind
{
    H1,
    H2,
    H3,
    Paragraph,
    BulletList,
    CodeBlock
}

public sealed record MarkdownBlock(
    MarkdownBlockKind Kind,
    IReadOnlyList<MarkdownInlinePart>? Parts = null,
    IReadOnlyList<IReadOnlyList<MarkdownInlinePart>>? ListItems = null,
    string? CodeContent = null);
