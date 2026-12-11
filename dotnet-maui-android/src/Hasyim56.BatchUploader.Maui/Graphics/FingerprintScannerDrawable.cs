using Hasyim56.BatchUploader.Maui.Core.Models;
using Microsoft.Maui.Graphics;

namespace Hasyim56.BatchUploader.Maui.Graphics;

/// <summary>
/// Direct .NET MAUI Graphics port of FingerprintScannerSvg.tsx using exact anatomical
/// streamline integration (central whorl singularity + bilateral deltas + Poisson spacing)
/// and oscillating optical laser scan beam + glow halo across all 4 themes &amp; 5 scanner states.
/// </summary>
public sealed class FingerprintScannerDrawable : IDrawable
{
    private const float RefWidth = 360f;
    private const float RefHeight = 480f;
    private const float Cx = 180f;
    private const float CoreY = 204f;
    private const float CellSize = 4.0f;
    private const float TopY = 44f;
    private const float BottomY = 436f;

    private static readonly Lazy<List<PathF>> CachedRidges = new(BuildBiometricRidgePaths);
    private static readonly Lazy<PathF> AnatomicalClipPath = new(BuildClipPath);

    public AppThemeId ThemeId { get; set; } = AppThemeId.Dark;
    public BiometricScannerVisualState VisualState { get; set; } = BiometricScannerVisualState.Idle;
    public float ScanProgress01 { get; set; } = 0.25f;
    public bool ReducedMotion { get; set; }

    public void Draw(ICanvas canvas, RectF dirtyRect)
    {
        if (dirtyRect.Width <= 0 || dirtyRect.Height <= 0) return;

        var (baseStroke, baseAlpha, activeStroke, coreStroke) = ResolvePalette();
        var scale = Math.Min(dirtyRect.Width / RefWidth, dirtyRect.Height / RefHeight);
        var ox = (dirtyRect.Width - RefWidth * scale) * 0.5f;
        var oy = (dirtyRect.Height - RefHeight * scale) * 0.5f;

        canvas.SaveState();
        canvas.Translate(ox, oy);
        canvas.Scale(scale, scale);

        // Clip to anatomical finger outline
        canvas.ClipPath(AnatomicalClipPath.Value);

        // Base dim ridge lines
        canvas.StrokeColor = baseStroke.WithAlpha(baseAlpha);
        canvas.StrokeSize = 2.15f;
        canvas.StrokeLineCap = LineCap.Round;
        canvas.StrokeLineJoin = LineJoin.Round;
        foreach (var ridge in CachedRidges.Value)
        {
            canvas.DrawPath(ridge);
        }

        if (VisualState == BiometricScannerVisualState.Success)
        {
            // Full illumination on unlock
            canvas.StrokeColor = activeStroke;
            canvas.StrokeSize = 2.6f;
            foreach (var ridge in CachedRidges.Value)
            {
                canvas.DrawPath(ridge);
            }
            canvas.RestoreState();
            return;
        }

        if (VisualState != BiometricScannerVisualState.Scanning)
        {
            // Calm, proportional fingerprint glyph without noisy scan overlays at rest
            canvas.StrokeColor = activeStroke.WithAlpha(VisualState == BiometricScannerVisualState.Error ? 0.85f : 0.72f);
            canvas.StrokeSize = 2.25f;
            foreach (var ridge in CachedRidges.Value)
            {
                canvas.DrawPath(ridge);
            }
            canvas.RestoreState();
            return;
        }

        // Compute oscillating optical scan Y
        var p = ReducedMotion ? 0.46f : ScanProgress01 - MathF.Floor(ScanProgress01);
        var movingDown = p < 0.5f;
        var half = movingDown ? p * 2f : (p - 0.5f) * 2f;
        var eased = -(MathF.Cos(MathF.PI * half) - 1f) * 0.5f;
        var scanY = movingDown
            ? TopY + eased * (BottomY - TopY)
            : BottomY - eased * (BottomY - TopY);

        // Active illuminated ridges near scan beam
        canvas.SaveState();
        var bandTop = movingDown ? scanY - 78f : scanY - 34f;
        var bandHeight = 112f;
        canvas.ClipRectangle(0, bandTop, RefWidth, bandHeight);
        canvas.StrokeColor = activeStroke;
        canvas.StrokeSize = 2.55f;
        foreach (var ridge in CachedRidges.Value)
        {
            canvas.DrawPath(ridge);
        }
        canvas.RestoreState();

        // Laser beam trail gradient
        var trailRect = movingDown
            ? new RectF(32f, scanY - 36f, 296f, 36f)
            : new RectF(32f, scanY, 296f, 36f);
        var trailGrad = new LinearGradientPaint
        {
            StartPoint = new Point(0, movingDown ? 0 : 1),
            EndPoint = new Point(0, movingDown ? 1 : 0),
            GradientStops =
            [
                new PaintGradientStop(0f, activeStroke.WithAlpha(0f)),
                new PaintGradientStop(0.75f, activeStroke.WithAlpha(0.14f)),
                new PaintGradientStop(1f, activeStroke.WithAlpha(0.32f))
            ]
        };
        canvas.SetFillPaint(trailGrad, trailRect);
        canvas.FillRectangle(trailRect);

        // Glowing optical scan line + bright white core
        canvas.StrokeColor = activeStroke.WithAlpha(0.85f);
        canvas.StrokeSize = 3.2f;
        canvas.DrawLine(28f, scanY, 332f, scanY);

        canvas.StrokeColor = coreStroke.WithAlpha(0.96f);
        canvas.StrokeSize = 1.1f;
        canvas.DrawLine(44f, scanY, 316f, scanY);

        canvas.RestoreState();
    }

    private (Color BaseStroke, float BaseAlpha, Color ActiveStroke, Color CoreStroke) ResolvePalette()
    {
        var isLight = ThemeId == AppThemeId.Light;
        var isNocturne = ThemeId == AppThemeId.Nocturne;
        var isCrimson = ThemeId == AppThemeId.CrimsonOneUi;
        var isNoir = ThemeId == AppThemeId.Noir;

        return VisualState switch
        {
            BiometricScannerVisualState.Success => (
                Color.FromArgb(isLight ? "#15803D" : "#244D36"),
                isLight ? 0.35f : 0.72f,
                Color.FromArgb(isLight ? "#15803D" : isNocturne ? "#68B884" : isCrimson || isNoir ? "#4ADE80" : "#3DDC84"),
                Color.FromArgb("#EAFFF3")),

            BiometricScannerVisualState.Error => (
                Color.FromArgb(isLight ? "#DC2626" : "#5E1A16"),
                isLight ? 0.36f : 0.75f,
                Color.FromArgb(isLight ? "#DC2626" : isNocturne ? "#E06C75" : isCrimson ? "#F43F5E" : "#FF4D3D"),
                Color.FromArgb("#FFECEA")),

            BiometricScannerVisualState.Cancelled => (
                Color.FromArgb(isLight ? "#8A8A84" : isNocturne ? "#3F4B43" : "#3A3A37"),
                0.48f,
                Color.FromArgb(isLight ? "#595955" : isNocturne ? "#879188" : "#9A9A96"),
                Color.FromArgb("#E8ECE7")),

            _ when isNocturne => (
                Color.FromArgb("#2F4938"),
                0.65f,
                Color.FromArgb("#91A895"),
                Color.FromArgb("#E8ECE7")),

            _ when isCrimson => (
                Color.FromArgb("#4C1018"),
                0.72f,
                Color.FromArgb("#BE1830"),
                Color.FromArgb("#F9D5DA")),

            _ when isNoir => (
                Color.FromArgb("#383842"),
                0.70f,
                Color.FromArgb("#E4E4E7"),
                Color.FromArgb("#FFFFFF")),

            _ => (
                Color.FromArgb(isLight ? "#8A6B24" : "#4A3508"),
                isLight ? 0.36f : 0.68f,
                Color.FromArgb(isLight ? "#D98A00" : "#FFB000"),
                Color.FromArgb(isLight ? "#FFFFFF" : "#FFF3CC"))
        };
    }

    private static PathF BuildClipPath()
    {
        var clip = new PathF();
        clip.MoveTo(180f, 42f);
        clip.CurveTo(254f, 42f, 312f, 114f, 314f, 228f);
        clip.CurveTo(316f, 336f, 268f, 434f, 180f, 436f);
        clip.CurveTo(92f, 434f, 44f, 336f, 46f, 228f);
        clip.CurveTo(48f, 114f, 106f, 42f, 180f, 42f);
        clip.Close();
        return clip;
    }

    private static List<PathF> BuildBiometricRidgePaths()
    {
        var cols = (int)MathF.Ceiling(RefWidth / CellSize);
        var rows = (int)MathF.Ceiling(RefHeight / CellSize);
        var grid = new List<(float X, float Y, int Id)>[cols * rows];
        for (var i = 0; i < grid.Length; i++) grid[i] = [];

        bool IsInsideFinger(float x, float y)
        {
            var nx = (x - 180f) / 131f;
            var ny = (y - 239f) / 192f;
            var wf = ny < 0 ? 1f - 0.08f * -ny : 1f - 0.03f * ny;
            return (nx / wf) * (nx / wf) + ny * ny <= 1.0f;
        }

        float GetOrientationAngle(float x, float y)
        {
            var u = x - Cx;
            var v = (y - CoreY) / 1.36f;
            var coreAngle = MathF.Atan2(v, u) + MathF.PI * 0.5f;
            const float ldU = -76f, ldV = 68f, rdU = 76f, rdV = 68f;
            var aL = -0.5f * MathF.Atan2(v - ldV, u - ldU);
            var aR = -0.5f * MathF.Atan2(v - rdV, u - rdU);
            var dL = MathF.Sqrt((u - ldU) * (u - ldU) + (v - ldV) * (v - ldV));
            var dR = MathF.Sqrt((u - rdU) * (u - rdU) + (v - rdV) * (v - rdV));
            var wL = MathF.Exp(-(dL * dL) / 2600f) * 0.42f;
            var wR = MathF.Exp(-(dR * dR) / 2600f) * 0.42f;

            var cos2 = MathF.Cos(2f * coreAngle) * (1f - wL - wR) + MathF.Cos(2f * aL) * wL + MathF.Cos(2f * aR) * wR;
            var sin2 = MathF.Sin(2f * coreAngle) * (1f - wL - wR) + MathF.Sin(2f * aL) * wL + MathF.Sin(2f * aR) * wR;

            var basalBlend = Math.Clamp((y - 295f) / 125f, 0f, 1f);
            var smoothBasal = basalBlend * basalBlend * (3f - 2f * basalBlend);
            var basalSlope = -0.24f * MathF.Sin(((x - Cx) / 135f) * MathF.PI);
            var basalAngle = MathF.Atan(basalSlope);

            cos2 = cos2 * (1f - smoothBasal * 0.88f) + MathF.Cos(2f * basalAngle) * (smoothBasal * 0.88f);
            sin2 = sin2 * (1f - smoothBasal * 0.88f) + MathF.Sin(2f * basalAngle) * (smoothBasal * 0.88f);
            var micro = 0.045f * MathF.Sin(x * 0.031f + y * 0.014f) * MathF.Cos(y * 0.026f);
            return 0.5f * MathF.Atan2(sin2, cos2) + micro;
        }

        bool IsTooClose(float x, float y, float minDist, int ignoreId)
        {
            var gx = (int)MathF.Floor(x / CellSize);
            var gy = (int)MathF.Floor(y / CellSize);
            var range = (int)MathF.Ceiling(minDist / CellSize);
            var minSq = minDist * minDist;

            for (var ix = Math.Max(0, gx - range); ix <= Math.Min(cols - 1, gx + range); ix++)
            {
                for (var iy = Math.Max(0, gy - range); iy <= Math.Min(rows - 1, gy + range); iy++)
                {
                    var bucket = grid[iy * cols + ix];
                    for (var k = 0; k < bucket.Count; k++)
                    {
                        var pt = bucket[k];
                        if (pt.Id == ignoreId) continue;
                        var dx = pt.X - x;
                        var dy = pt.Y - y;
                        if (dx * dx + dy * dy < minSq) return true;
                    }
                }
            }
            return false;
        }

        void Register(float x, float y, int id)
        {
            var gx = (int)MathF.Floor(x / CellSize);
            var gy = (int)MathF.Floor(y / CellSize);
            if (gx >= 0 && gx < cols && gy >= 0 && gy < rows)
            {
                grid[gy * cols + gx].Add((x, y, id));
            }
        }

        PathF? TraceRidge(float seedX, float seedY, int curveId, float spacing)
        {
            if (!IsInsideFinger(seedX, seedY) || IsTooClose(seedX, seedY, spacing * 0.92f, curveId))
                return null;

            const float step = 2.4f;
            const int maxSteps = 220;

            List<PointF> Walk(int dir)
            {
                var pts = new List<PointF>();
                var x = seedX;
                var y = seedY;
                var prevAngle = GetOrientationAngle(x, y) + (dir < 0 ? MathF.PI : 0f);
                for (var i = 0; i < maxSteps; i++)
                {
                    var a1 = GetOrientationAngle(x, y);
                    if (MathF.Cos(a1 - prevAngle) < 0f) a1 += MathF.PI;
                    var mx = x + MathF.Cos(a1) * (step * 0.5f);
                    var my = y + MathF.Sin(a1) * (step * 0.5f);
                    var a2 = GetOrientationAngle(mx, my);
                    if (MathF.Cos(a2 - a1) < 0f) a2 += MathF.PI;

                    var nx = x + MathF.Cos(a2) * step;
                    var ny = y + MathF.Sin(a2) * step;
                    if (!IsInsideFinger(nx, ny)) break;
                    if (IsTooClose(nx, ny, spacing * 0.78f, curveId)) break;
                    if (i > 24 && MathF.Sqrt((nx - seedX) * (nx - seedX) + (ny - seedY) * (ny - seedY)) < step * 1.4f)
                    {
                        pts.Add(new PointF(seedX, seedY));
                        break;
                    }
                    pts.Add(new PointF(nx, ny));
                    x = nx;
                    y = ny;
                    prevAngle = a2;
                }
                return pts;
            }

            var fwd = Walk(1);
            var bwd = Walk(-1);
            bwd.Reverse();
            var full = new List<PointF>(bwd.Count + 1 + fwd.Count);
            full.AddRange(bwd);
            full.Add(new PointF(seedX, seedY));
            full.AddRange(fwd);

            if (full.Count < 7) return null;
            foreach (var p in full) Register(p.X, p.Y, curveId);

            var path = new PathF();
            path.MoveTo(full[0].X, full[0].Y);
            if (full.Count == 2)
            {
                path.LineTo(full[1].X, full[1].Y);
                return path;
            }
            for (var i = 1; i < full.Count - 1; i++)
            {
                var xc = (full[i].X + full[i + 1].X) * 0.5f;
                var yc = (full[i].Y + full[i + 1].Y) * 0.5f;
                path.QuadTo(full[i].X, full[i].Y, xc, yc);
            }
            path.LineTo(full[^1].X, full[^1].Y);
            return path;
        }

        const float spacing = 6.6f;
        var result = new List<PathF>();
        var curveId = 1;

        for (float r = 4.5f; r <= 145f; r += spacing * 0.96f)
        {
            if (TraceRidge(Cx, CoreY - r * 1.32f, curveId++, spacing) is { } p1) result.Add(p1);
            if (TraceRidge(Cx, CoreY + r * 1.32f, curveId++, spacing) is { } p2) result.Add(p2);
            if (TraceRidge(Cx - r * 0.96f, CoreY, curveId++, spacing) is { } p3) result.Add(p3);
            if (TraceRidge(Cx + r * 0.96f, CoreY, curveId++, spacing) is { } p4) result.Add(p4);
        }

        for (float y = 52f; y <= 430f; y += spacing * 0.85f)
        {
            for (float dx = 0f; dx <= 130f; dx += spacing * 0.85f)
            {
                if (TraceRidge(Cx - dx, y, curveId++, spacing) is { } p1) result.Add(p1);
                if (dx > 0.01f && TraceRidge(Cx + dx, y, curveId++, spacing) is { } p2) result.Add(p2);
            }
        }

        return result;
    }
}
