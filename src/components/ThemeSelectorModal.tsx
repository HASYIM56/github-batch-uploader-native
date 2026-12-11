import { useEffect, useState } from 'react';
import { Check, Eye, Palette, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  APP_THEMES,
  DEFAULT_THEME_VISUAL_OPTIONS,
  getThemeDefinition,
} from '../core/themes';
import type { AppThemeId, ThemeVisualOptions } from '../core/types';
import { ThemePreviewMini } from './ThemePreviewMini';

interface ThemeSelectorModalProps {
  open: boolean;
  committedTheme: AppThemeId;
  committedOptions: ThemeVisualOptions;
  onLivePreviewTheme: (theme: AppThemeId, options: ThemeVisualOptions) => void;
  onApplyTheme: (theme: AppThemeId, options: ThemeVisualOptions) => void;
  onCancel: () => void;
}

export function ThemeSelectorModal({
  open,
  committedTheme,
  committedOptions,
  onLivePreviewTheme,
  onApplyTheme,
  onCancel,
}: ThemeSelectorModalProps) {
  const [stagedTheme, setStagedTheme] = useState<AppThemeId>(committedTheme);
  const [stagedOptions, setStagedOptions] =
    useState<ThemeVisualOptions>(committedOptions);

  useEffect(() => {
    if (!open) return;
    setStagedTheme(committedTheme);
    setStagedOptions(committedOptions);
  }, [open, committedTheme, committedOptions]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onCancel]);

  if (!open) return null;

  const stagedDef = getThemeDefinition(stagedTheme);
  const hasThemeDiff = stagedTheme !== committedTheme;
  const hasOptionsDiff =
    stagedOptions.glow !== committedOptions.glow ||
    stagedOptions.glowIntensity !== committedOptions.glowIntensity ||
    stagedOptions.glass !== committedOptions.glass ||
    stagedOptions.reducedMotion !== committedOptions.reducedMotion;
  const hasChanges = hasThemeDiff || hasOptionsDiff;

  const handlePreviewSelect = (nextTheme: AppThemeId) => {
    setStagedTheme(nextTheme);
    onLivePreviewTheme(nextTheme, stagedOptions);
  };

  const handleOptionPatch = (patch: Partial<ThemeVisualOptions>) => {
    const next = { ...stagedOptions, ...patch };
    setStagedOptions(next);
    onLivePreviewTheme(stagedTheme, next);
  };

  const handleResetEffects = () => {
    setStagedOptions(DEFAULT_THEME_VISUAL_OPTIONS);
    onLivePreviewTheme(stagedTheme, DEFAULT_THEME_VISUAL_OPTIONS);
  };

  return (
    <div
      className="modal-backdrop ts-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="themeModalTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onCancel();
        }
      }}
    >
      <div className="modal-box ts-modal-box">
        <div className="modal-header ts-modal-header">
          <div className="ts-modal-title-group">
            <span className="ts-modal-icon" aria-hidden="true">
              <Palette size={18} />
            </span>
            <div>
              <h3 id="themeModalTitle">Pemilih Tema Tampilan</h3>
              <p className="ts-modal-subtitle">
                Klik kartu untuk pratinjau langsung seluruh layar sebelum
                menerapkan.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn sm"
            onClick={onCancel}
            aria-label="Tutup pemilih tema"
          >
            <X size={15} />
            <span>Tutup</span>
          </button>
        </div>

        <div className="modal-body ts-modal-body">
          <div className="ts-preview-banner">
            <div className="ts-preview-banner-left">
              <span className="ts-live-dot" aria-hidden="true" />
              <Eye size={14} />
              <span>
                Pratinjau Langsung: <strong>{stagedDef.name}</strong>
              </span>
            </div>
            <div className="ts-preview-banner-meta">
              <span>{stagedDef.displayFontLabel}</span>
              <span>·</span>
              <span>{stagedDef.bodyFontLabel}</span>
              <span>·</span>
              <span>{stagedDef.radiusLabel}</span>
            </div>
          </div>

          <div
            className="ts-grid ts-modal-grid"
            role="radiogroup"
            aria-label="Pilihan Sistem Desain Tema"
          >
            {APP_THEMES.map((item) => {
              const isStaged = item.id === stagedTheme;
              const isCommitted = item.id === committedTheme;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={isStaged}
                  className={`ts-theme-card ${isStaged ? 'is-selected' : ''}`}
                  onClick={() => handlePreviewSelect(item.id)}
                  onDoubleClick={() => onApplyTheme(item.id, stagedOptions)}
                >
                  <ThemePreviewMini themeDef={item} />

                  <div className="ts-theme-meta">
                    <div className="ts-theme-head">
                      <span className="ts-theme-name">{item.name}</span>
                      {isCommitted && (
                        <span className="ts-committed-tag">Aktif</span>
                      )}
                      {isStaged && (
                        <span className="ts-selected-check" aria-hidden="true">
                          <Check size={13} />
                        </span>
                      )}
                    </div>
                    <span className="ts-theme-tagline">{item.tagline}</span>
                    <p className="ts-theme-desc">{item.description}</p>
                    <div className="ts-theme-footer-meta">
                      <span className="ts-meta-pill">{item.category}</span>
                      <div className="ts-swatch-row" aria-hidden="true">
                        <span
                          className="ts-swatch-dot"
                          style={{ background: item.preview.bg }}
                        />
                        <span
                          className="ts-swatch-dot"
                          style={{ background: item.preview.surfaceElevated }}
                        />
                        <span
                          className="ts-swatch-dot"
                          style={{ background: item.preview.accent }}
                        />
                        <span
                          className="ts-swatch-dot"
                          style={{ background: item.preview.text }}
                        />
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {stagedDef.supportsVisualEffects && (
            <div className="ts-effects-panel">
              <div className="ts-effects-header">
                <div className="ts-effects-title-wrap">
                  <Sparkles size={15} />
                  <span>One UI &amp; Atmospheric Effects ({stagedDef.shortLabel})</span>
                </div>
                <button
                  type="button"
                  className="btn sm"
                  onClick={handleResetEffects}
                >
                  <RotateCcw size={13} />
                  <span>Reset</span>
                </button>
              </div>

              <div className="ts-effects-toggles-grid">
                <label className="switch-row" htmlFor="modalOptGlowCheck">
                  <div className="switch-label-group">
                    <span className="switch-title">Ambient Glow Orbs</span>
                    <span className="switch-desc">
                      Cahaya radial latar {stagedDef.shortLabel}
                    </span>
                  </div>
                  <span className="ui-switch">
                    <input
                      type="checkbox"
                      id="modalOptGlowCheck"
                      checked={stagedOptions.glow}
                      onChange={(e) =>
                        handleOptionPatch({ glow: e.target.checked })
                      }
                    />
                    <span className="ui-switch-slider" />
                  </span>
                </label>

                <label className="switch-row" htmlFor="modalOptGlassCheck">
                  <div className="switch-label-group">
                    <span className="switch-title">Efek Kedalaman Kartu</span>
                    <span className="switch-desc">
                      Kedalaman halus pada kartu (navigasi tetap solid)
                    </span>
                  </div>
                  <span className="ui-switch">
                    <input
                      type="checkbox"
                      id="modalOptGlassCheck"
                      checked={stagedOptions.glass}
                      onChange={(e) =>
                        handleOptionPatch({ glass: e.target.checked })
                      }
                    />
                    <span className="ui-switch-slider" />
                  </span>
                </label>

                <label className="switch-row" htmlFor="modalOptReducedCheck">
                  <div className="switch-label-group">
                    <span className="switch-title">Kurangi Animasi</span>
                    <span className="switch-desc">
                      Matikan animasi float/transisi
                    </span>
                  </div>
                  <span className="ui-switch">
                    <input
                      type="checkbox"
                      id="modalOptReducedCheck"
                      checked={stagedOptions.reducedMotion}
                      onChange={(e) =>
                        handleOptionPatch({ reducedMotion: e.target.checked })
                      }
                    />
                    <span className="ui-switch-slider" />
                  </span>
                </label>
              </div>

              {stagedOptions.glow && (
                <div className="form-group ts-slider-box">
                  <label htmlFor="modalOptGlowIntensity">
                    Intensitas Pendar Cahaya
                    <small>{stagedOptions.glowIntensity}%</small>
                  </label>
                  <div className="slider-row">
                    <span className="slider-caption">0%</span>
                    <input
                      type="range"
                      id="modalOptGlowIntensity"
                      min={0}
                      max={150}
                      step={5}
                      value={stagedOptions.glowIntensity}
                      onChange={(e) =>
                        handleOptionPatch({
                          glowIntensity: parseInt(e.target.value, 10),
                        })
                      }
                    />
                    <span className="slider-caption">150%</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer ts-modal-footer">
          <button type="button" className="btn" onClick={onCancel}>
            <span>{hasChanges ? 'Batalkan & Kembalikan' : 'Tutup'}</span>
          </button>
          <button
            type="button"
            className="btn solid"
            onClick={() => onApplyTheme(stagedTheme, stagedOptions)}
          >
            <Check size={15} />
            <span>Terapkan Tema ({stagedDef.shortLabel})</span>
          </button>
        </div>
      </div>
    </div>
  );
}
