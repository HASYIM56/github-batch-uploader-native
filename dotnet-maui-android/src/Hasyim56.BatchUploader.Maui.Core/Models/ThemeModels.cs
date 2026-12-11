namespace Hasyim56.BatchUploader.Maui.Core.Models;

public enum AppThemeId
{
    Nocturne,
    Dark,
    Light,
    CrimsonOneUi,
    Noir
}

public sealed record ThemeVisualOptions(
    bool Glow = true,
    int GlowIntensity = 100,
    bool Glass = true,
    bool ReducedMotion = false)
{
    public ThemeVisualOptions Sanitize() => this with
    {
        GlowIntensity = Math.Clamp(GlowIntensity, 0, 150)
    };
}

public sealed record ThemePreviewPalette(
    string Bg,
    string Surface,
    string SurfaceElevated,
    string Border,
    string SubtleLine,
    string Accent,
    string AccentText,
    string Text,
    string Muted,
    string Ok,
    string Err,
    string ShadowColor);

public sealed record ThemeDefinition(
    AppThemeId Id,
    string WireId,
    string Name,
    string ShortLabel,
    string Category,
    string Tagline,
    string Description,
    string DisplayFontFamily,
    string BodyFontFamily,
    string BodyBoldFontFamily,
    string MonoFontFamily,
    string DisplayFontLabel,
    string BodyFontLabel,
    string RadiusLabel,
    double CardCornerRadius,
    double ButtonCornerRadius,
    double InputCornerRadius,
    double BorderThickness,
    double ShadowOffsetX,
    double ShadowOffsetY,
    string StatusBarColor,
    bool IsLightBar,
    bool SupportsVisualEffects,
    ThemePreviewPalette Palette);

public static class AppThemesRegistry
{
    public static readonly IReadOnlyList<ThemeDefinition> All =
    [
        new ThemeDefinition(
            Id: AppThemeId.Nocturne,
            WireId: "nocturne",
            Name: "Nocturne Dark Luxury",
            ShortLabel: "Nocturne",
            Category: "Editorial Dark",
            Tagline: "Obsidian #050706 · Botanical Sage #91A895",
            Description: "Estetika dark luxury editorial dengan kanvas obsidian #050706, permukaan panel hijau hutan #0E1310, border hairline #253028, aksen sage #91A895, dan tipografi DM Serif Display + DM Sans.",
            DisplayFontFamily: "DMSerifDisplayRegular",
            BodyFontFamily: "DMSansRegular",
            BodyBoldFontFamily: "DMSansSemiBold",
            MonoFontFamily: "SpaceMonoRegular",
            DisplayFontLabel: "DM Serif Display",
            BodyFontLabel: "DM Sans",
            RadiusLabel: "22px Editorial",
            CardCornerRadius: 22,
            ButtonCornerRadius: 24,
            InputCornerRadius: 14,
            BorderThickness: 1,
            ShadowOffsetX: 0,
            ShadowOffsetY: 12,
            StatusBarColor: "#050706",
            IsLightBar: false,
            SupportsVisualEffects: true,
            Palette: new ThemePreviewPalette(
                Bg: "#050706",
                Surface: "#0E1310",
                SurfaceElevated: "#141A16",
                Border: "#253028",
                SubtleLine: "#18201B",
                Accent: "#91A895",
                AccentText: "#050706",
                Text: "#E8ECE7",
                Muted: "#879188",
                Ok: "#68B884",
                Err: "#E06C75",
                ShadowColor: "#000000")),

        new ThemeDefinition(
            Id: AppThemeId.Dark,
            WireId: "dark",
            Name: "EX8 Neo-Brutalist Dark",
            ShortLabel: "EX8 Dark",
            Category: "Dark",
            Tagline: "Hard Borders · Amber #FFB000",
            Description: "Referensi EX8 Studio dengan kontras tajam, border tegas 2px, shadow brutalist 6px amber, dan tipografi Pixelify Sans + Space Grotesk.",
            DisplayFontFamily: "PixelifySansBold",
            BodyFontFamily: "SpaceGroteskRegular",
            BodyBoldFontFamily: "SpaceGroteskBold",
            MonoFontFamily: "SpaceMonoRegular",
            DisplayFontLabel: "Pixelify Sans",
            BodyFontLabel: "Space Grotesk",
            RadiusLabel: "0px Sharp",
            CardCornerRadius: 0,
            ButtonCornerRadius: 0,
            InputCornerRadius: 0,
            BorderThickness: 2,
            ShadowOffsetX: 6,
            ShadowOffsetY: 6,
            StatusBarColor: "#000000",
            IsLightBar: false,
            SupportsVisualEffects: false,
            Palette: new ThemePreviewPalette(
                Bg: "#000000",
                Surface: "#0D0D0D",
                SurfaceElevated: "#161616",
                Border: "#F4F4F2",
                SubtleLine: "#2B2B29",
                Accent: "#FFB000",
                AccentText: "#000000",
                Text: "#F4F4F2",
                Muted: "#9A9A96",
                Ok: "#3DDC84",
                Err: "#FF4D3D",
                ShadowColor: "#FFB000")),

        new ThemeDefinition(
            Id: AppThemeId.Light,
            WireId: "light",
            Name: "EX8 Neo-Brutalist Light",
            ShortLabel: "EX8 Light",
            Category: "Light",
            Tagline: "Paper #F4F4F2 · Ink Black",
            Description: "Varian siang EX8 Studio dengan permukaan kertas #F4F4F2, tinta hitam solid, aksen amber #FFB000, dan blok grid presisi tinggi.",
            DisplayFontFamily: "PixelifySansBold",
            BodyFontFamily: "SpaceGroteskRegular",
            BodyBoldFontFamily: "SpaceGroteskBold",
            MonoFontFamily: "SpaceMonoRegular",
            DisplayFontLabel: "Pixelify Sans",
            BodyFontLabel: "Space Grotesk",
            RadiusLabel: "0px Sharp",
            CardCornerRadius: 0,
            ButtonCornerRadius: 0,
            InputCornerRadius: 0,
            BorderThickness: 2,
            ShadowOffsetX: 6,
            ShadowOffsetY: 6,
            StatusBarColor: "#F4F4F2",
            IsLightBar: true,
            SupportsVisualEffects: false,
            Palette: new ThemePreviewPalette(
                Bg: "#F4F4F2",
                Surface: "#FFFFFF",
                SurfaceElevated: "#EBEBE7",
                Border: "#000000",
                SubtleLine: "#C9C9C3",
                Accent: "#FFB000",
                AccentText: "#000000",
                Text: "#000000",
                Muted: "#595955",
                Ok: "#15803D",
                Err: "#DC2626",
                ShadowColor: "#000000")),

        new ThemeDefinition(
            Id: AppThemeId.CrimsonOneUi,
            WireId: "crimson-oneui",
            Name: "Crimson One UI",
            ShortLabel: "Crimson",
            Category: "Luxury Dark",
            Tagline: "Dark Red Luxury · Squircle 26px",
            Description: "Sistem desain One UI elegan bertema Dark Red Luxury: Void Black #080808, Maroon-Crimson #A31327, glassmorphism, glow orbs, dan Plus Jakarta Sans + Inter.",
            DisplayFontFamily: "PlusJakartaSansExtraBold",
            BodyFontFamily: "InterRegular",
            BodyBoldFontFamily: "InterSemiBold",
            MonoFontFamily: "SpaceMonoRegular",
            DisplayFontLabel: "Plus Jakarta Sans",
            BodyFontLabel: "Inter",
            RadiusLabel: "26px Squircle",
            CardCornerRadius: 24,
            ButtonCornerRadius: 16,
            InputCornerRadius: 14,
            BorderThickness: 1,
            ShadowOffsetX: 0,
            ShadowOffsetY: 8,
            StatusBarColor: "#080808",
            IsLightBar: false,
            SupportsVisualEffects: true,
            Palette: new ThemePreviewPalette(
                Bg: "#080808",
                Surface: "#121212",
                SurfaceElevated: "#18181B",
                Border: "#6B1624",
                SubtleLine: "#381218",
                Accent: "#A31327",
                AccentText: "#FFFFFF",
                Text: "#F5F5F7",
                Muted: "#A1A1AA",
                Ok: "#4ADE80",
                Err: "#F43F5E",
                ShadowColor: "#520A14")),

        new ThemeDefinition(
            Id: AppThemeId.Noir,
            WireId: "noir",
            Name: "Noir Architectural",
            ShortLabel: "Noir",
            Category: "Monochrome",
            Tagline: "Pure Void #050507 · Crisp White",
            Description: "Diadaptasi dari template GitHub Explorer: latar #050507 dengan dot-matrix halus, permukaan kaca obsidian, dan CTA putih kontras tinggi.",
            DisplayFontFamily: "InterBold",
            BodyFontFamily: "InterRegular",
            BodyBoldFontFamily: "InterSemiBold",
            MonoFontFamily: "SpaceMonoRegular",
            DisplayFontLabel: "Inter",
            BodyFontLabel: "Inter",
            RadiusLabel: "16px Soft",
            CardCornerRadius: 16,
            ButtonCornerRadius: 12,
            InputCornerRadius: 12,
            BorderThickness: 1,
            ShadowOffsetX: 0,
            ShadowOffsetY: 8,
            StatusBarColor: "#050507",
            IsLightBar: false,
            SupportsVisualEffects: true,
            Palette: new ThemePreviewPalette(
                Bg: "#050507",
                Surface: "#0D0D11",
                SurfaceElevated: "#16161B",
                Border: "#2A2A32",
                SubtleLine: "#202028",
                Accent: "#FFFFFF",
                AccentText: "#050507",
                Text: "#FAFAFA",
                Muted: "#9CA3AF",
                Ok: "#34D399",
                Err: "#FB7185",
                ShadowColor: "#000000"))
    ];

    public static ThemeDefinition Get(AppThemeId id) =>
        All.FirstOrDefault(t => t.Id == id) ?? All[0];

    public static AppThemeId Normalize(string? value, AppThemeId fallback = AppThemeId.Nocturne)
    {
        if (string.IsNullOrWhiteSpace(value)) return fallback;
        return value.Trim().ToLowerInvariant() switch
        {
            "nocturne" or "luxury" => AppThemeId.Nocturne,
            "dark" => AppThemeId.Dark,
            "light" => AppThemeId.Light,
            "crimson-oneui" or "crimson" or "crimsononeui" => AppThemeId.CrimsonOneUi,
            "noir" => AppThemeId.Noir,
            _ => fallback
        };
    }

    public static AppThemeId CycleNext(AppThemeId current)
    {
        var idx = -1;
        for (var i = 0; i < All.Count; i++)
        {
            if (All[i].Id == current)
            {
                idx = i;
                break;
            }
        }
        return All[(idx + 1) % All.Count].Id;
    }
}
