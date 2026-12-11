using Hasyim56.BatchUploader.Maui.Core.Models;
using Microsoft.Maui.Graphics;

namespace Hasyim56.BatchUploader.Maui.Graphics;

/// <summary>
/// High-fidelity .NET MAUI Graphics port of Ex8Showcase.tsx Hero Art (4 floating isometric cubes,
/// 8-facet diamond gem, 26 deterministic dot-field stars, and subtle About 2x3 Bauhaus glyph).
/// </summary>
public sealed class HeroGeometricDrawable : IDrawable
{
    private static readonly (float X, float Y, float Size, float Phase)[] Cubes =
    [
        (110f, 230f, 62f, 0.0f),
        (200f, 160f, 48f, 1.4f),
        (230f, 320f, 58f, 2.8f),
        (380f, 290f, 50f, 4.2f)
    ];

    private static readonly (float X, float Y, float Z, float Alpha)[] Stars = BuildStars();

    public AppThemeId ThemeId { get; set; } = AppThemeId.Dark;
    public float AnimationTime { get; set; }
    public bool ReducedMotion { get; set; }

    public void Draw(ICanvas canvas, RectF dirtyRect)
    {
        if (dirtyRect.Width <= 0 || dirtyRect.Height <= 0) return;

        var def = AppThemesRegistry.Get(ThemeId);
        var strokeColor = Color.FromArgb(def.Palette.Text);
        var accentColor = Color.FromArgb(def.Palette.Accent);
        var surfaceColor = Color.FromArgb(def.Palette.SurfaceElevated);

        canvas.SaveState();
        var sx = dirtyRect.Width / 520f;
        var sy = dirtyRect.Height / 430f;
        var scale = Math.Min(sx, sy);
        var offsetX = (dirtyRect.Width - 520f * scale) * 0.5f;
        var offsetY = (dirtyRect.Height - 430f * scale) * 0.5f;
        canvas.Translate(offsetX, offsetY);
        canvas.Scale(scale, scale);

        // 1. Deterministic dot-field stars
        foreach (var star in Stars)
        {
            canvas.FillColor = strokeColor.WithAlpha(star.Alpha * 0.65f);
            canvas.FillRectangle(star.X, star.Y, star.Z, star.Z);
        }

        // 2. 4 Floating Isometric Cubes
        foreach (var cube in Cubes)
        {
            var floatY = ReducedMotion ? 0f : MathF.Sin(AnimationTime * 1.4f + cube.Phase) * 8f;
            DrawIsometricCube(canvas, cube.X, cube.Y + floatY, cube.Size, surfaceColor, strokeColor);
        }

        // 3. 8-Faceted Accent Gem
        var gemFloatY = ReducedMotion ? 0f : MathF.Sin(AnimationTime * 1.2f + 1.0f) * 10f;
        DrawGem(canvas, 400f, 130f + gemFloatY, 100f, accentColor, strokeColor);

        canvas.RestoreState();
    }

    private static void DrawIsometricCube(ICanvas canvas, float x, float y, float s, Color fill, Color stroke)
    {
        var w = 0.87f * s;
        var h = s * 0.5f;

        var outer = new PathF();
        outer.MoveTo(x, y - s);
        outer.LineTo(x + w, y - h);
        outer.LineTo(x + w, y + h);
        outer.LineTo(x, y + s);
        outer.LineTo(x - w, y + h);
        outer.LineTo(x - w, y - h);
        outer.Close();

        canvas.FillColor = fill.WithAlpha(0.85f);
        canvas.FillPath(outer);
        canvas.StrokeColor = stroke;
        canvas.StrokeSize = 2.4f;
        canvas.StrokeLineJoin = LineJoin.Round;
        canvas.DrawPath(outer);

        canvas.DrawLine(x - w, y - h, x, y);
        canvas.DrawLine(x, y, x + w, y - h);
        canvas.DrawLine(x, y, x, y + s);
    }

    private static void DrawGem(ICanvas canvas, float cx, float cy, float r, Color accent, Color stroke)
    {
        var outer = new PointF[8];
        var inner = new PointF[8];
        for (var k = 0; k < 8; k++)
        {
            var a = k * (MathF.PI / 4f) + 0.3f;
            var b = a + MathF.PI / 8f;
            outer[k] = new PointF(cx + MathF.Cos(a) * r, cy + MathF.Sin(a) * r * 0.92f);
            inner[k] = new PointF(cx + MathF.Cos(b) * r * 0.52f, cy + MathF.Sin(b) * r * 0.48f);
        }

        var poly = new PathF();
        poly.MoveTo(outer[0].X, outer[0].Y);
        for (var k = 1; k < 8; k++) poly.LineTo(outer[k].X, outer[k].Y);
        poly.Close();

        canvas.FillColor = accent.WithAlpha(0.24f);
        canvas.FillPath(poly);
        canvas.StrokeColor = accent;
        canvas.StrokeSize = 2.8f;
        canvas.DrawPath(poly);

        canvas.StrokeColor = stroke.WithAlpha(0.75f);
        canvas.StrokeSize = 1.6f;
        for (var k = 0; k < 8; k++)
        {
            var next = outer[(k + 1) % 8];
            canvas.DrawLine(outer[k].X, outer[k].Y, inner[k].X, inner[k].Y);
            canvas.DrawLine(inner[k].X, inner[k].Y, next.X, next.Y);
            canvas.DrawLine(inner[k].X, inner[k].Y, cx, cy);
        }
    }

    private static (float X, float Y, float Z, float Alpha)[] BuildStars()
    {
        long seed = 7;
        float NextRnd()
        {
            seed = (seed * 16807) % 2147483647;
            return seed / 2147483647f;
        }
        var arr = new (float, float, float, float)[26];
        for (var i = 0; i < arr.Length; i++)
        {
            var z = 3f + NextRnd() * 5f;
            var x = MathF.Round(60f + NextRnd() * 420f);
            var y = MathF.Round(40f + NextRnd() * 350f);
            var op = 0.4f + NextRnd() * 0.6f;
            arr[i] = (x, y, z, op);
        }
        return arr;
    }
}
