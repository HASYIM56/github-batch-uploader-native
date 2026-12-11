using System.Globalization;
using Hasyim56.BatchUploader.Maui.Core.Models;

namespace Hasyim56.BatchUploader.Maui.Converters;

public sealed class BoolToInverseBoolConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is bool b ? !b : true;

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is bool b ? !b : false;
}

public sealed class StringNotEmptyToBoolConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is string s && !string.IsNullOrWhiteSpace(s);

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class ObjectNotNullToBoolConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is not null;

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class IntGreaterThanZeroConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is int i ? i > 0 : value is long l && l > 0;

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class StringEqualsConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        string.Equals(value?.ToString(), parameter?.ToString(), StringComparison.OrdinalIgnoreCase);

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class BytesToReadableSizeConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        if (value is not long bytes)
        {
            return "0 B";
        }

        string[] units = ["B", "KB", "MB", "GB"];
        double size = Math.Max(0, bytes);
        var idx = 0;
        while (size >= 1024 && idx < units.Length - 1)
        {
            size /= 1024;
            idx++;
        }

        return $"{size:0.##} {units[idx]}";
    }

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class PercentToProgressConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is int pct ? Math.Clamp(pct / 100.0, 0.0, 1.0) : 0.0;

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class StatusToBrushConverter : IValueConverter
{
    private static Color ResolveResourceColor(string key, string fallbackHex)
    {
        var res = Application.Current?.Resources;
        if (res is not null && res.TryGetValue(key, out var val) && val is Color c) return c;
        return Color.FromArgb(fallbackHex);
    }

    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        var raw = value?.ToString()?.ToLowerInvariant() ?? string.Empty;
        var isLight = Application.Current?.UserAppTheme == AppTheme.Light;

        return raw switch
        {
            "completed" or "success" or "valid" or "ready" or "unlocked" =>
                ResolveResourceColor("AppOkColor", isLight ? "#15803D" : "#68B884"),
            "failed" or "error" or "requireslfsover100mib" or "invalidpath" =>
                ResolveResourceColor("AppErrColor", isLight ? "#DC2626" : "#E06C75"),
            "running" or "uploading" or "advisorylarge" or "warn" =>
                ResolveResourceColor("AppWarnColor", "#D4B475"),
            "cancelled" or "paused" =>
                ResolveResourceColor("AppMutedColor", isLight ? "#595955" : "#879188"),
            _ => ResolveResourceColor("AppAccentColor", "#91A895")
        };
    }

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class ActivityLevelToColorConverter : IValueConverter
{
    private static Color ResolveResourceColor(string key, string fallbackHex)
    {
        var res = Application.Current?.Resources;
        if (res is not null && res.TryGetValue(key, out var val) && val is Color c) return c;
        return Color.FromArgb(fallbackHex);
    }

    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        var isLight = Application.Current?.UserAppTheme == AppTheme.Light;
        return value is ActivityLogLevel level
            ? level switch
            {
                ActivityLogLevel.Success => ResolveResourceColor("AppOkColor", isLight ? "#15803D" : "#68B884"),
                ActivityLogLevel.Warn => ResolveResourceColor("AppWarnColor", "#D4B475"),
                ActivityLogLevel.Error => ResolveResourceColor("AppErrColor", isLight ? "#DC2626" : "#E06C75"),
                _ => ResolveResourceColor("AppAccentColor", isLight ? "#1D4ED8" : "#91A895")
            }
            : ResolveResourceColor("AppMutedColor", "#879188");
    }

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class BoolToActiveAccentConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        var active = value is bool b && b;
        var res = Application.Current?.Resources;
        if (active && res is not null && res.TryGetValue("AppAccentColor", out var ac) && ac is Color accent)
        {
            return accent;
        }
        if (res is not null && res.TryGetValue("AppSurfaceElevatedColor", out var sc) && sc is Color surf)
        {
            return surf;
        }
        return active ? Color.FromArgb("#91A895") : Color.FromArgb("#141A16");
    }

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class BoolToActiveTextColorConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        var active = value is bool b && b;
        var res = Application.Current?.Resources;
        if (active && res is not null && res.TryGetValue("AppOnAccentColor", out var oc) && oc is Color onAccent)
        {
            return onAccent;
        }
        if (res is not null && res.TryGetValue("AppTextColor", out var tc) && tc is Color text)
        {
            return text;
        }
        return active ? Colors.Black : Colors.White;
    }

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class HexStringToColorConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        var raw = value?.ToString()?.Trim();
        if (string.IsNullOrEmpty(raw)) return Colors.Gray;
        if (!raw.StartsWith('#')) raw = "#" + raw;
        try
        {
            return Color.FromArgb(raw);
        }
        catch
        {
            return Colors.Gray;
        }
    }

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class DepthToMarginConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is int depth ? new Thickness(depth * 16, 2, 0, 2) : new Thickness(0);

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class HexStringToBrushConverter : IValueConverter
{
    private static readonly HexStringToColorConverter ColorConverter = new();

    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        var color = ColorConverter.Convert(value, typeof(Color), parameter, culture) as Color ?? Colors.Gray;
        return new SolidColorBrush(color);
    }

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class ActivityLevelToBrushConverter : IValueConverter
{
    private static readonly ActivityLevelToColorConverter ColorConverter = new();

    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        var color = ColorConverter.Convert(value, typeof(Color), parameter, culture) as Color ?? Color.FromArgb("#879188");
        return new SolidColorBrush(color);
    }

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class BoolToConnectionBrushConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        var connected = value is bool b && b;
        var res = Application.Current?.Resources;
        var key = connected ? "AppOkColor" : "AppErrColor";
        if (res is not null && res.TryGetValue(key, out var val) && val is Color c)
        {
            return new SolidColorBrush(c);
        }
        var isLight = Application.Current?.UserAppTheme == AppTheme.Light;
        var hex = connected
            ? (isLight ? "#15803D" : "#68B884")
            : (isLight ? "#DC2626" : "#E06C75");
        return new SolidColorBrush(Color.FromArgb(hex));
    }

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class DoubleToCornerRadiusConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value switch
        {
            double d => new CornerRadius(d),
            int i => new CornerRadius(i),
            float f => new CornerRadius(f),
            _ => new CornerRadius(0)
        };

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

