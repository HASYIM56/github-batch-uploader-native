using Hasyim56.BatchUploader.Maui.Core.Models;
using Microsoft.Maui.Graphics;

namespace Hasyim56.BatchUploader.Maui.Graphics;

/// <summary>
/// Atmospheric backdrop drawable:
/// - EX8 Dark/Light: subtle architectural blueprint dot/grid lines
/// - Crimson One UI: signature dual radial glow orbs (#A31327 crimson + top highlight)
/// - Noir Architectural: pure obsidian dot-matrix field + soft white top sheen
/// </summary>
public sealed class AmbientGlowDrawable : IDrawable
{
    public AppThemeId ThemeId { get; set; } = AppThemeId.Nocturne;
    public bool GlowEnabled { get; set; } = true;
    public int GlowIntensity { get; set; } = 100;

    public void Draw(ICanvas canvas, RectF dirtyRect)
    {
        if (dirtyRect.Width <= 0 || dirtyRect.Height <= 0) return;

        if (!GlowEnabled || GlowIntensity <= 0) return;
        var intensity = Math.Clamp(GlowIntensity / 100f, 0f, 1.5f);

        if (ThemeId == AppThemeId.Nocturne)
        {
            var topRightForestGlow = new RadialGradientPaint
            {
                Center = new Point(0.78, 0.05),
                Radius = 0.65,
                GradientStops =
                [
                    new PaintGradientStop(0f, Color.FromArgb("#3E5642").WithAlpha(0.14f * intensity)),
                    new PaintGradientStop(0.55f, Color.FromArgb("#243A2A").WithAlpha(0.05f * intensity)),
                    new PaintGradientStop(1f, Colors.Transparent)
                ]
            };
            canvas.SetFillPaint(topRightForestGlow, dirtyRect);
            canvas.FillRectangle(dirtyRect);

            var bottomLeftMossGlow = new RadialGradientPaint
            {
                Center = new Point(0.08, 0.75),
                Radius = 0.60,
                GradientStops =
                [
                    new PaintGradientStop(0f, Color.FromArgb("#243A2A").WithAlpha(0.11f * intensity)),
                    new PaintGradientStop(1f, Colors.Transparent)
                ]
            };
            canvas.SetFillPaint(bottomLeftMossGlow, dirtyRect);
            canvas.FillRectangle(dirtyRect);
        }
        else if (ThemeId == AppThemeId.CrimsonOneUi)
        {
            var topGlow = new RadialGradientPaint
            {
                Center = new Point(0.15, 0.05),
                Radius = 0.75,
                GradientStops =
                [
                    new PaintGradientStop(0f, Color.FromArgb("#A31327").WithAlpha(0.28f * intensity)),
                    new PaintGradientStop(0.55f, Color.FromArgb("#6B1624").WithAlpha(0.10f * intensity)),
                    new PaintGradientStop(1f, Colors.Transparent)
                ]
            };
            canvas.SetFillPaint(topGlow, dirtyRect);
            canvas.FillRectangle(dirtyRect);

            var bottomGlow = new RadialGradientPaint
            {
                Center = new Point(0.88, 0.85),
                Radius = 0.70,
                GradientStops =
                [
                    new PaintGradientStop(0f, Color.FromArgb("#520A14").WithAlpha(0.32f * intensity)),
                    new PaintGradientStop(1f, Colors.Transparent)
                ]
            };
            canvas.SetFillPaint(bottomGlow, dirtyRect);
            canvas.FillRectangle(dirtyRect);
        }
        else if (ThemeId == AppThemeId.Noir)
        {
            var topSheen = new RadialGradientPaint
            {
                Center = new Point(0.5, 0.0),
                Radius = 0.85,
                GradientStops =
                [
                    new PaintGradientStop(0f, Colors.White.WithAlpha(0.06f * intensity)),
                    new PaintGradientStop(1f, Colors.Transparent)
                ]
            };
            canvas.SetFillPaint(topSheen, dirtyRect);
            canvas.FillRectangle(dirtyRect);

            // Subtle architectural dot matrix
            canvas.FillColor = Color.FromArgb("#2A2A32").WithAlpha(0.55f);
            for (float x = 16; x < dirtyRect.Width; x += 28)
            {
                for (float y = 16; y < dirtyRect.Height; y += 28)
                {
                    canvas.FillCircle(x, y, 1.1f);
                }
            }
        }
    }
}
