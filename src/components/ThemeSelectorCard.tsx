import { Check, Eye, RotateCcw, SlidersHorizontal, Sparkles } from 'lucide-react';
import {
  APP_THEMES,
  DEFAULT_THEME_VISUAL_OPTIONS,
  getThemeDefinition,
} from '../core/themes';
import type { AppThemeId, ThemeVisualOptions } from '../core/types';
import { ThemePreviewMini } from './ThemePreviewMini';

interface ThemeSelectorCardProps {
  activeTheme: AppThemeId;
  themeOptions: ThemeVisualOptions;
  onSelectTheme: (theme: AppThemeId) => void;
  onUpdateOptions: (patch: Partial<ThemeVisualOptions>) => void;
  onResetOptions: () => void;
  onOpenLivePreviewModal: () => void;
}

export function ThemeSelectorCard({
  activeTheme,
  themeOptions,
  onSelectTheme,
  onUpdateOptions,
  onResetOptions,
  onOpenLivePreviewModal,
}: ThemeSelectorCardProps) {
  const currentDef = getThemeDefinition(activeTheme);

  return (
    <section className="card" aria-labelledby="themeSelectorCardTitle">
      <div className="card-header">
        <div>
          <h2 className="card-title" id="themeSelectorCardTitle">
            Sistem Desain &amp; Pemilih Tema
          </h2>
          <p className="ts-card-subtitle">
            Ganti tema secara instan tanpa reload aplikasi. Tersimpan otomatis
            di Web &amp; Android Native.
          </p>
        </div>

        <button
          type="button"
          className="btn sm"
          onClick={onOpenLivePreviewModal}
        >
          <Eye size={14} />
          <span>Mode Preview Penuh</span>
        </button>
      </div>

      <div className="ts-active-summary">
        <div className="ts-active-badge-row">
          <span className="badge ok">Tema Aktif</span>
          <strong>{currentDef.name}</strong>
          <span className="ts-meta-pill">{currentDef.category}</span>
        </div>
        <div className="ts-active-specs">
          <span>Display: {currentDef.displayFontLabel}</span>
          <span>Body: {currentDef.bodyFontLabel}</span>
          <span>Radius: {currentDef.radiusLabel}</span>
        </div>
      </div>

      <div className="ts-grid" role="radiogroup" aria-label="Pilih Tema Aplikasi">
        {APP_THEMES.map((item) => {
          const isSelected = item.id === activeTheme;
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              className={`ts-theme-card ${isSelected ? 'is-selected' : ''}`}
              onClick={() => onSelectTheme(item.id)}
            >
              <ThemePreviewMini themeDef={item} />

              <div className="ts-theme-meta">
                <div className="ts-theme-head">
                  <span className="ts-theme-name">{item.name}</span>
                  {isSelected && (
                    <span className="ts-selected-check" aria-hidden="true">
                      <Check size={13} />
                    </span>
                  )}
                </div>
                <span className="ts-theme-tagline">{item.tagline}</span>
                <div className="ts-swatch-row" aria-hidden="true">
                  <span
                    className="ts-swatch-dot"
                    style={{ background: item.preview.bg }}
                    title="Background"
                  />
                  <span
                    className="ts-swatch-dot"
                    style={{ background: item.preview.surfaceElevated }}
                    title="Surface"
                  />
                  <span
                    className="ts-swatch-dot"
                    style={{ background: item.preview.accent }}
                    title="Accent"
                  />
                  <span
                    className="ts-swatch-dot"
                    style={{ background: item.preview.text }}
                    title="Text"
                  />
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {currentDef.supportsVisualEffects && (
        <div className="ts-effects-panel">
          <div className="ts-effects-header">
            <div className="ts-effects-title-wrap">
              <Sparkles size={15} />
              <span>Kustomisasi Visual {currentDef.shortLabel}</span>
            </div>
            <button
              type="button"
              className="btn sm"
              onClick={onResetOptions}
              disabled={
                themeOptions.glow === DEFAULT_THEME_VISUAL_OPTIONS.glow &&
                themeOptions.glowIntensity ===
                  DEFAULT_THEME_VISUAL_OPTIONS.glowIntensity &&
                themeOptions.glass === DEFAULT_THEME_VISUAL_OPTIONS.glass &&
                themeOptions.reducedMotion ===
                  DEFAULT_THEME_VISUAL_OPTIONS.reducedMotion
              }
            >
              <RotateCcw size={13} />
              <span>Reset</span>
            </button>
          </div>

          <label className="switch-row" htmlFor="optGlowCheck">
            <div className="switch-label-group">
              <span className="switch-title">Ambient Glow &amp; Depth Orbs</span>
              <span className="switch-desc">
                Aktifkan pendar cahaya latar lembut khas {currentDef.shortLabel}
              </span>
            </div>
            <span className="ui-switch">
              <input
                type="checkbox"
                id="optGlowCheck"
                checked={themeOptions.glow}
                onChange={(e) => onUpdateOptions({ glow: e.target.checked })}
              />
              <span className="ui-switch-slider" />
            </span>
          </label>

          {themeOptions.glow && (
            <div className="form-group ts-slider-box">
              <label htmlFor="optGlowIntensity">
                Intensitas Ambient Glow
                <small>{themeOptions.glowIntensity}%</small>
              </label>
              <div className="slider-row">
                <span className="slider-caption">0%</span>
                <input
                  type="range"
                  id="optGlowIntensity"
                  min={0}
                  max={150}
                  step={5}
                  value={themeOptions.glowIntensity}
                  onChange={(e) =>
                    onUpdateOptions({
                      glowIntensity: parseInt(e.target.value, 10),
                    })
                  }
                />
                <span className="slider-caption">150%</span>
              </div>
            </div>
          )}

          <label className="switch-row" htmlFor="optGlassCheck">
            <div className="switch-label-group">
              <span className="switch-title">Efek Kedalaman Kartu &amp; Dialog</span>
              <span className="switch-desc">
                Kedalaman halus pada kartu dan dialog (header &amp; dock tetap solid)
              </span>
            </div>
            <span className="ui-switch">
              <input
                type="checkbox"
                id="optGlassCheck"
                checked={themeOptions.glass}
                onChange={(e) => onUpdateOptions({ glass: e.target.checked })}
              />
              <span className="ui-switch-slider" />
            </span>
          </label>

          <label className="switch-row" htmlFor="optReducedMotionCheck">
            <div className="switch-label-group">
              <span className="switch-title">Kurangi Animasi (Reduced Motion)</span>
              <span className="switch-desc">
                Nonaktifkan transisi berlebih untuk kenyamanan dan hemat baterai
              </span>
            </div>
            <span className="ui-switch">
              <input
                type="checkbox"
                id="optReducedMotionCheck"
                checked={themeOptions.reducedMotion}
                onChange={(e) =>
                  onUpdateOptions({ reducedMotion: e.target.checked })
                }
              />
              <span className="ui-switch-slider" />
            </span>
          </label>
        </div>
      )}

      {!currentDef.supportsVisualEffects && (
        <div className="ts-hint-bar">
          <SlidersHorizontal size={14} />
          <span>
            Tip: Pilih <strong>Crimson One UI</strong> atau{' '}
            <strong>Noir Architectural</strong> untuk mengakses kontrol Ambient
            Glow &amp; Efek Kedalaman.
          </span>
        </div>
      )}
    </section>
  );
}
