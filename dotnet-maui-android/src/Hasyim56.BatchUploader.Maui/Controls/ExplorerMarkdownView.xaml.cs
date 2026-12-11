using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Controls;

/// <summary>
/// Pure .NET MAUI native renderer for ExplorerMarkdown (FormattedString Spans + code blocks)
/// and Syntax-Highlighted code lines using ExplorerSyntaxAndMarkdownHelper.
/// </summary>
public partial class ExplorerMarkdownView : ContentView
{
    public static readonly BindableProperty IsMarkdownProperty = BindableProperty.Create(
        nameof(IsMarkdown), typeof(bool), typeof(ExplorerMarkdownView), false, propertyChanged: OnContentChanged);

    public static readonly BindableProperty RawContentProperty = BindableProperty.Create(
        nameof(RawContent), typeof(string), typeof(ExplorerMarkdownView), string.Empty, propertyChanged: OnContentChanged);

    public static readonly BindableProperty FileNameProperty = BindableProperty.Create(
        nameof(FileName), typeof(string), typeof(ExplorerMarkdownView), string.Empty, propertyChanged: OnContentChanged);

    public bool IsMarkdown { get => (bool)GetValue(IsMarkdownProperty); set => SetValue(IsMarkdownProperty, value); }
    public string RawContent { get => (string)GetValue(RawContentProperty); set => SetValue(RawContentProperty, value); }
    public string FileName { get => (string)GetValue(FileNameProperty); set => SetValue(FileNameProperty, value); }

    public ExplorerMarkdownView()
    {
        InitializeComponent();
    }

    private static void OnContentChanged(BindableObject bindable, object oldValue, object newValue)
    {
        if (bindable is ExplorerMarkdownView view)
        {
            view.RebuildContent();
        }
    }

    private void RebuildContent()
    {
        RootStack.Children.Clear();
        if (string.IsNullOrEmpty(RawContent)) return;

        var textColor = ResolveColor("AppTextColor", Colors.White);
        var mutedColor = ResolveColor("AppMutedColor", Colors.Gray);
        var accentColor = ResolveColor("AppAccentColor", Color.FromArgb("#FFB000"));
        var elevatedColor = ResolveColor("AppSurfaceElevatedColor", Color.FromArgb("#161616"));
        var lineColor = ResolveColor("AppLineColor", Color.FromArgb("#333333"));

        if (IsMarkdown)
        {
            var blocks = ExplorerSyntaxAndMarkdownHelper.ParseMarkdownBlocks(RawContent);
            foreach (var block in blocks)
            {
                if (block.Kind == MarkdownBlockKind.CodeBlock)
                {
                    RootStack.Children.Add(new Border
                    {
                        BackgroundColor = elevatedColor,
                        Stroke = lineColor,
                        StrokeThickness = 1,
                        Padding = 10,
                        Content = new Label
                        {
                            Text = block.CodeContent ?? string.Empty,
                            FontFamily = "SpaceMonoRegular",
                            FontSize = 11,
                            TextColor = textColor
                        }
                    });
                }
                else if (block.Kind == MarkdownBlockKind.BulletList && block.ListItems is not null)
                {
                    var stack = new VerticalStackLayout { Spacing = 4 };
                    foreach (var item in block.ListItems)
                    {
                        var formatted = new FormattedString();
                        formatted.Spans.Add(new Span { Text = "•  ", TextColor = accentColor, FontAttributes = FontAttributes.Bold });
                        AppendInlineSpans(formatted, item, textColor, accentColor, elevatedColor);
                        stack.Children.Add(new Label { FormattedText = formatted, FontSize = 13 });
                    }
                    RootStack.Children.Add(stack);
                }
                else if (block.Parts is not null)
                {
                    var formatted = new FormattedString();
                    AppendInlineSpans(formatted, block.Parts, textColor, accentColor, elevatedColor);
                    var fontSize = block.Kind switch
                    {
                        MarkdownBlockKind.H1 => 20,
                        MarkdownBlockKind.H2 => 17,
                        MarkdownBlockKind.H3 => 15,
                        _ => 13
                    };
                    RootStack.Children.Add(new Label
                    {
                        FormattedText = formatted,
                        FontSize = fontSize,
                        FontAttributes = block.Kind is MarkdownBlockKind.H1 or MarkdownBlockKind.H2 or MarkdownBlockKind.H3
                            ? FontAttributes.Bold
                            : FontAttributes.None,
                        TextColor = textColor
                    });
                }
            }
            return;
        }

        // Syntax-highlighted line renderer (capped smoothly for responsive scroll)
        var ext = ExplorerSyntaxAndMarkdownHelper.GetFileExtension(FileName);
        var lines = RawContent.Split('\n').Take(450).ToArray();
        var codeFormatted = new FormattedString();
        for (var idx = 0; idx < lines.Length; idx++)
        {
            var lineText = lines[idx].TrimEnd('\r');
            codeFormatted.Spans.Add(new Span
            {
                Text = $"{idx + 1,4}  ",
                FontFamily = "SpaceMonoRegular",
                FontSize = 11,
                TextColor = mutedColor
            });
            foreach (var tok in ExplorerSyntaxAndMarkdownHelper.TokenizeCodeLine(lineText, ext))
            {
                codeFormatted.Spans.Add(new Span
                {
                    Text = tok.Text,
                    FontFamily = "SpaceMonoRegular",
                    FontSize = 11,
                    TextColor = tok.Kind switch
                    {
                        SyntaxTokenKind.Keyword => accentColor,
                        SyntaxTokenKind.String => Color.FromArgb("#3DDC84"),
                        SyntaxTokenKind.Number => Color.FromArgb("#60A5FA"),
                        SyntaxTokenKind.Comment => mutedColor,
                        SyntaxTokenKind.Tag => Color.FromArgb("#F472B6"),
                        _ => textColor
                    }
                });
            }
            if (idx < lines.Length - 1) codeFormatted.Spans.Add(new Span { Text = Environment.NewLine });
        }

        RootStack.Children.Add(new Label { FormattedText = codeFormatted, LineBreakMode = LineBreakMode.WordWrap });
    }

    private static void AppendInlineSpans(
        FormattedString target,
        IReadOnlyList<MarkdownInlinePart> parts,
        Color textColor,
        Color accentColor,
        Color codeBg)
    {
        foreach (var p in parts)
        {
            target.Spans.Add(p.Kind switch
            {
                MarkdownInlineKind.Bold => new Span { Text = p.Text, FontAttributes = FontAttributes.Bold, TextColor = textColor },
                MarkdownInlineKind.Italic => new Span { Text = p.Text, FontAttributes = FontAttributes.Italic, TextColor = textColor },
                MarkdownInlineKind.Code => new Span { Text = p.Text, FontFamily = "SpaceMonoRegular", BackgroundColor = codeBg, TextColor = accentColor },
                MarkdownInlineKind.Link => new Span { Text = p.Text, TextColor = accentColor, TextDecorations = TextDecorations.Underline },
                _ => new Span { Text = p.Text, TextColor = textColor }
            });
        }
    }

    private static Color ResolveColor(string key, Color fallback)
    {
        if (Application.Current?.Resources.TryGetValue(key, out var val) == true && val is Color c)
            return c;
        return fallback;
    }
}
