using Hasyim56.BatchUploader.Maui.Core.Models;
using Microsoft.Maui.Graphics;

namespace Hasyim56.BatchUploader.Maui.Graphics;

/// <summary>
/// GitHub Explorer geometric stacked-hexagon prism badge + EX8 Bauhaus 2x3 glyph drawable.
/// </summary>
public sealed class ExplorerPrismDrawable : IDrawable
{
    public AppThemeId ThemeId { get; set; } = AppThemeId.Dark;
    public bool IsBauhausGlyph { get; set; }

    public void Draw(ICanvas canvas, RectF dirtyRect)
    {
        if (dirtyRect.Width <= 0 || dirtyRect.Height <= 0) return;

        var def = AppThemesRegistry.Get(ThemeId);
        var textColor = Color.FromArgb(def.Palette.Text);
        var accentColor = Color.FromArgb(def.Palette.Accent);

        if (IsBauhausGlyph)
        {
            var scale = Math.Min(dirtyRect.Width / 160f, dirtyRect.Height / 80f);
            canvas.SaveState();
            canvas.Scale(scale, scale);
            canvas.FillColor = textColor;
            canvas.FillCircle(20, 20, 18);
            canvas.FillRectangle(62, 2, 36, 36);
            canvas.FillColor = accentColor;
            canvas.FillCircle(140, 20, 18);
            canvas.FillColor = textColor;
            canvas.FillRectangle(2, 42, 36, 36);
            canvas.FillColor = accentColor;
            canvas.FillCircle(80, 60, 18);
            canvas.FillColor = textColor;
            canvas.FillRectangle(122, 42, 36, 36);
            canvas.RestoreState();
            return;
        }

        // Isometric hexagonal prism emblem for Explorer Login & TopBar
        var s = Math.Min(dirtyRect.Width, dirtyRect.Height);
        canvas.SaveState();
        canvas.Translate((dirtyRect.Width - s) * 0.5f, (dirtyRect.Height - s) * 0.5f);
        canvas.Scale(s / 48f, s / 48f);

        var hex = new PathF();
        hex.MoveTo(24, 4);
        hex.LineTo(42, 14);
        hex.LineTo(42, 34);
        hex.LineTo(24, 44);
        hex.LineTo(6, 34);
        hex.LineTo(6, 14);
        hex.Close();

        canvas.FillColor = accentColor.WithAlpha(0.18f);
        canvas.FillPath(hex);
        canvas.StrokeColor = accentColor;
        canvas.StrokeSize = 2.4f;
        canvas.DrawPath(hex);

        canvas.StrokeColor = textColor;
        canvas.StrokeSize = 1.8f;
        canvas.DrawLine(6, 14, 24, 24);
        canvas.DrawLine(24, 24, 42, 14);
        canvas.DrawLine(24, 24, 24, 44);
        canvas.RestoreState();
    }
}
