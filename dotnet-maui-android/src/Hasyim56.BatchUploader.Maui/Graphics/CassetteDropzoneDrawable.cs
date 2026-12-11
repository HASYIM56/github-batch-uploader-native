using Hasyim56.BatchUploader.Maui.Core.Models;
using Microsoft.Maui.Graphics;

namespace Hasyim56.BatchUploader.Maui.Graphics;

/// <summary>
/// High-fidelity port of WorkspaceDropzone cassette illustration on grid paper
/// with rotating left/right multi-spoke spools and "BATCH" stencil label.
/// </summary>
public sealed class CassetteDropzoneDrawable : IDrawable
{
    public AppThemeId ThemeId { get; set; } = AppThemeId.Dark;
    public float ReelAngleDegrees { get; set; }
    public bool IsUploading { get; set; }

    public void Draw(ICanvas canvas, RectF dirtyRect)
    {
        if (dirtyRect.Width <= 0 || dirtyRect.Height <= 0) return;

        var def = AppThemesRegistry.Get(ThemeId);
        var textColor = Color.FromArgb(def.Palette.Text);
        var mutedColor = Color.FromArgb(def.Palette.Muted);
        var lineColor = Color.FromArgb(def.Palette.SubtleLine);
        var accentColor = Color.FromArgb(def.Palette.Accent);
        var surfaceColor = Color.FromArgb(def.Palette.Surface);
        var elevatedColor = Color.FromArgb(def.Palette.SurfaceElevated);

        // 1. 24dp blueprint grid background
        canvas.StrokeColor = lineColor.WithAlpha(0.55f);
        canvas.StrokeSize = 1f;
        for (float gx = 0; gx <= dirtyRect.Width; gx += 24f)
            canvas.DrawLine(gx, 0, gx, dirtyRect.Height);
        for (float gy = 0; gy <= dirtyRect.Height; gy += 24f)
            canvas.DrawLine(0, gy, dirtyRect.Width, gy);

        // 2. Centered Cassette (200x120 coordinate space)
        canvas.SaveState();
        var scale = Math.Min(dirtyRect.Width / 220f, dirtyRect.Height / 136f);
        scale = Math.Clamp(scale, 0.55f, 1.3f);
        var ox = (dirtyRect.Width - 200f * scale) * 0.5f;
        var oy = (dirtyRect.Height - 120f * scale) * 0.5f;
        canvas.Translate(ox, oy);
        canvas.Scale(scale, scale);

        // Outer shell + neo-brutalist offset shadow
        canvas.FillColor = accentColor.WithAlpha(0.22f);
        canvas.FillRectangle(14, 14, 180, 100);

        canvas.FillColor = surfaceColor;
        canvas.FillRectangle(10, 10, 180, 100);
        canvas.StrokeColor = textColor;
        canvas.StrokeSize = 2.5f;
        canvas.DrawRectangle(10, 10, 180, 100);

        // Inner plate
        canvas.FillColor = elevatedColor;
        canvas.FillRectangle(24, 24, 152, 54);
        canvas.StrokeColor = lineColor;
        canvas.StrokeSize = 1.5f;
        canvas.DrawRectangle(24, 24, 152, 54);

        // Top accent stripe & "BATCH" stencil badge
        canvas.FillColor = accentColor;
        canvas.FillRectangle(24, 24, 152, 12);
        canvas.FontSize = 9;
        canvas.FontColor = Color.FromArgb(def.Palette.AccentText);
        canvas.DrawString("BATCH · GIT TREES", 24, 24, 152, 12, HorizontalAlignment.Center, VerticalAlignment.Center);

        // Dual spools + connecting tape window
        DrawReel(canvas, 58, 53, 14, ReelAngleDegrees, accentColor, textColor);
        DrawReel(canvas, 142, 53, 14, ReelAngleDegrees * 1.15f, accentColor, textColor);

        canvas.FillColor = Color.FromArgb(def.Palette.Bg);
        canvas.FillRectangle(78, 45, 44, 16);
        canvas.StrokeColor = mutedColor;
        canvas.StrokeSize = 1.2f;
        canvas.DrawRectangle(78, 45, 44, 16);

        // Bottom trapezoid cap & screw dots
        var trap = new PathF();
        trap.MoveTo(44, 110);
        trap.LineTo(54, 92);
        trap.LineTo(146, 92);
        trap.LineTo(156, 110);
        trap.Close();
        canvas.StrokeColor = textColor;
        canvas.StrokeSize = 2f;
        canvas.DrawPath(trap);

        canvas.FillColor = IsUploading ? Color.FromArgb(def.Palette.Ok) : mutedColor;
        canvas.FillCircle(66, 101, 2.5f);
        canvas.FillCircle(100, 101, 2.5f);
        canvas.FillCircle(134, 101, 2.5f);

        canvas.RestoreState();
    }

    private static void DrawReel(ICanvas canvas, float cx, float cy, float r, float angleDeg, Color accent, Color ink)
    {
        canvas.SaveState();
        canvas.Translate(cx, cy);
        canvas.Rotate(angleDeg);

        canvas.FillColor = accent.WithAlpha(0.18f);
        canvas.FillCircle(0, 0, r);
        canvas.StrokeColor = ink;
        canvas.StrokeSize = 2f;
        canvas.DrawCircle(0, 0, r);
        canvas.DrawCircle(0, 0, 4.5f);

        for (var i = 0; i < 6; i++)
        {
            var rad = i * (MathF.PI / 3f);
            canvas.DrawLine(
                MathF.Cos(rad) * 4.5f,
                MathF.Sin(rad) * 4.5f,
                MathF.Cos(rad) * (r - 2f),
                MathF.Sin(rad) * (r - 2f));
        }

        canvas.RestoreState();
    }
}
