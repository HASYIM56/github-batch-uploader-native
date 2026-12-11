import type { AppThemeId, ThemeVisualOptions } from './types';

export const THEME_STORAGE_KEY = 'ex8-theme';
export const THEME_OPTIONS_STORAGE_KEY = 'ex8-theme-options';

export const DEFAULT_THEME_VISUAL_OPTIONS: ThemeVisualOptions = {
  glow: true,
  glowIntensity: 100,
  glass: true,
  reducedMotion: false,
};

export interface ThemePreviewPalette {
  bg: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  accent: string;
  accentText: string;
  text: string;
  muted: string;
  ok: string;
  err: string;
}

export interface ThemeDefinition {
  id: AppThemeId;
  name: string;
  shortLabel: string;
  category: 'Dark' | 'Light' | 'Luxury Dark' | 'Monochrome';
  tagline: string;
  description: string;
  displayFontLabel: string;
  bodyFontLabel: string;
  radiusLabel: string;
  statusBarColor: string;
  isLightBar: boolean;
  supportsVisualEffects: boolean;
  preview: ThemePreviewPalette;
  previewStyleClass: string;
}

export const APP_THEMES: readonly ThemeDefinition[] = [
  {
    id: 'dark',
    name: 'EX8 Neo-Brutalist Dark',
    shortLabel: 'EX8 Dark',
    category: 'Dark',
    tagline: 'Hard Borders · Amber #FFB000',
    description:
      'Kontras tinggi berlatar hitam pekat, garis batas tegas 2px, aksen amber #FFB000, serta tipografi monospace dan display yang mudah dipindai.',
    displayFontLabel: 'Pixelify Sans',
    bodyFontLabel: 'Space Grotesk',
    radiusLabel: '0px Sharp',
    statusBarColor: '#000000',
    isLightBar: false,
    supportsVisualEffects: false,
    preview: {
      bg: '#000000',
      surface: '#0d0d0d',
      surfaceElevated: '#161616',
      border: '#f4f4f2',
      accent: '#ffb000',
      accentText: '#000000',
      text: '#f4f4f2',
      muted: '#9a9a96',
      ok: '#3ddc84',
      err: '#ff4d3d',
    },
    previewStyleClass: 'theme-preview-ex8-dark',
  },
  {
    id: 'light',
    name: 'EX8 Neo-Brutalist Light',
    shortLabel: 'EX8 Light',
    category: 'Light',
    tagline: 'Paper #F4F4F2 · Ink Black',
    description:
      'Mode terang berpermukaan kertas #F4F4F2 dengan tinta hitam solid, aksen amber #FFB000, dan blok grid kontras tinggi untuk penggunaan siang hari.',
    displayFontLabel: 'Pixelify Sans',
    bodyFontLabel: 'Space Grotesk',
    radiusLabel: '0px Sharp',
    statusBarColor: '#f4f4f2',
    isLightBar: true,
    supportsVisualEffects: false,
    preview: {
      bg: '#f4f4f2',
      surface: '#ffffff',
      surfaceElevated: '#ebebe7',
      border: '#000000',
      accent: '#ffb000',
      accentText: '#000000',
      text: '#000000',
      muted: '#595955',
      ok: '#15803d',
      err: '#dc2626',
    },
    previewStyleClass: 'theme-preview-ex8-light',
  },
  {
    id: 'crimson-oneui',
    name: 'Crimson One UI',
    shortLabel: 'Crimson',
    category: 'Luxury Dark',
    tagline: 'Crimson Accent · Rounded 26px',
    description:
      'Desain gelap ergonomis bergaya Android modern dengan aksen merah crimson #A31327, sudut membulat 26px, dan keterbacaan Plus Jakarta Sans + Inter.',
    displayFontLabel: 'Plus Jakarta Sans',
    bodyFontLabel: 'Inter',
    radiusLabel: '26px Squircle',
    statusBarColor: '#0e0e11',
    isLightBar: false,
    supportsVisualEffects: true,
    preview: {
      bg: '#080808',
      surface: '#121212',
      surfaceElevated: '#18181b',
      border: 'rgba(163, 19, 39, 0.42)',
      accent: '#a31327',
      accentText: '#ffffff',
      text: '#f5f5f7',
      muted: '#a1a1aa',
      ok: '#4ade80',
      err: '#f43f5e',
    },
    previewStyleClass: 'theme-preview-crimson',
  },
  {
    id: 'noir',
    name: 'Noir Architectural',
    shortLabel: 'Noir',
    category: 'Monochrome',
    tagline: 'Pure Void #050507 · Crisp White',
    description:
      'Tema monokrom arsitektural berlatar gelap #050507 dengan aksen putih kontras tinggi, permukaan bersih, dan tipografi Inter yang rapi.',
    displayFontLabel: 'Inter',
    bodyFontLabel: 'Inter',
    radiusLabel: '16px Soft',
    statusBarColor: '#09090d',
    isLightBar: false,
    supportsVisualEffects: true,
    preview: {
      bg: '#050507',
      surface: '#0d0d11',
      surfaceElevated: '#16161b',
      border: 'rgba(255, 255, 255, 0.14)',
      accent: '#ffffff',
      accentText: '#050507',
      text: '#fafafa',
      muted: '#9ca3af',
      ok: '#34d399',
      err: '#fb7185',
    },
    previewStyleClass: 'theme-preview-noir',
  },
  {
    id: 'nocturne',
    name: 'Nocturne Dark Luxury',
    shortLabel: 'Nocturne',
    category: 'Luxury Dark',
    tagline: 'Forest Dusk #050706 · Sage #91A895',
    description:
      'Palet gelap bernuansa hijau sage #91A895 dan emerald #3F624B, kartu membulat 22px yang tenang di mata, serta tipografi DM Serif Display + DM Sans.',
    displayFontLabel: 'DM Serif Display',
    bodyFontLabel: 'DM Sans',
    radiusLabel: '22px Luxury',
    statusBarColor: '#090d0b',
    isLightBar: false,
    supportsVisualEffects: true,
    preview: {
      bg: '#050706',
      surface: '#0e1310',
      surfaceElevated: '#121814',
      border: 'rgba(190, 207, 192, 0.18)',
      accent: '#91a895',
      accentText: '#f3f6f1',
      text: '#e8ece7',
      muted: '#879188',
      ok: '#7fc48f',
      err: '#e07a7a',
    },
    previewStyleClass: 'theme-preview-nocturne',
  },
];

export const VALID_THEME_IDS: readonly AppThemeId[] = APP_THEMES.map((t) => t.id);

export function normalizeThemeId(
  value: string | null | undefined,
  fallback: AppThemeId = 'dark'
): AppThemeId {
  const cleaned = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (
    cleaned === 'dark' ||
    cleaned === 'light' ||
    cleaned === 'crimson-oneui' ||
    cleaned === 'noir' ||
    cleaned === 'nocturne'
  ) {
    return cleaned;
  }
  return fallback;
}

export function isKnownThemeId(value: string | null | undefined): value is AppThemeId {
  return (
    value === 'dark' ||
    value === 'light' ||
    value === 'crimson-oneui' ||
    value === 'noir' ||
    value === 'nocturne'
  );
}

export function getThemeDefinition(id: AppThemeId): ThemeDefinition {
  return APP_THEMES.find((t) => t.id === id) || APP_THEMES[0];
}

export function getSystemPreferredTheme(): AppThemeId {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: light)').matches
  ) {
    return 'light';
  }
  return 'dark';
}

export function readStoredTheme(): AppThemeId {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isKnownThemeId(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage restriction
  }
  return getSystemPreferredTheme();
}

export function persistTheme(theme: AppThemeId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage restriction
  }
}

export function sanitizeThemeOptions(
  input: Partial<ThemeVisualOptions> | null | undefined
): ThemeVisualOptions {
  const glow = typeof input?.glow === 'boolean' ? input.glow : true;
  const glass = typeof input?.glass === 'boolean' ? input.glass : true;
  const reducedMotion =
    typeof input?.reducedMotion === 'boolean' ? input.reducedMotion : false;
  const rawIntensity =
    typeof input?.glowIntensity === 'number' && Number.isFinite(input.glowIntensity)
      ? input.glowIntensity
      : 100;
  const glowIntensity = Math.min(150, Math.max(0, Math.round(rawIntensity)));

  return { glow, glowIntensity, glass, reducedMotion };
}

export function readStoredThemeOptions(): ThemeVisualOptions {
  if (typeof window === 'undefined') return DEFAULT_THEME_VISUAL_OPTIONS;
  try {
    const raw = window.localStorage.getItem(THEME_OPTIONS_STORAGE_KEY);
    if (!raw) return DEFAULT_THEME_VISUAL_OPTIONS;
    const parsed = JSON.parse(raw) as Partial<ThemeVisualOptions>;
    return sanitizeThemeOptions(parsed);
  } catch {
    return DEFAULT_THEME_VISUAL_OPTIONS;
  }
}

export function persistThemeOptions(options: ThemeVisualOptions): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      THEME_OPTIONS_STORAGE_KEY,
      JSON.stringify(sanitizeThemeOptions(options))
    );
  } catch {
    // Ignore storage restriction
  }
}

export function applyThemeToDocument(
  theme: AppThemeId,
  options: ThemeVisualOptions = DEFAULT_THEME_VISUAL_OPTIONS
): void {
  if (typeof document === 'undefined') return;
  const def = getThemeDefinition(theme);
  const root = document.documentElement;
  root.dataset.theme = def.id;
  root.dataset.glow = options.glow ? 'true' : 'false';
  root.dataset.glass = options.glass ? 'true' : 'false';
  root.dataset.reducedMotion = options.reducedMotion ? 'true' : 'false';
  root.style.setProperty('--glow-intensity', String(options.glowIntensity / 100));

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', def.statusBarColor);
  }
}
