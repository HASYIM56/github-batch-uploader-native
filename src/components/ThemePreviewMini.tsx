import type { ThemeDefinition } from '../core/themes';

interface ThemePreviewMiniProps {
  themeDef: ThemeDefinition;
}

export function ThemePreviewMini({ themeDef }: ThemePreviewMiniProps) {
  return (
    <div
      className={`ts-mini-frame ${themeDef.previewStyleClass}`}
      aria-hidden="true"
    >
      <div className="ts-mini-bar">
        <span className="ts-mini-logo">
          Batch<span className="ts-mini-mark">Pro</span>
        </span>
        <span className="ts-mini-chip">OK</span>
      </div>

      <div className="ts-mini-card">
        <div className="ts-mini-head-row">
          <span className="ts-mini-title">Batch Upload</span>
          <span className="ts-mini-switch">
            <span className="ts-mini-knob" />
          </span>
        </div>
        <div className="ts-mini-lines">
          <span className="ts-mini-line is-long" />
          <span className="ts-mini-line is-short" />
        </div>
        <div className="ts-mini-actions">
          <span className="ts-mini-btn-primary">Upload</span>
          <span className="ts-mini-btn-ghost">Explorer</span>
        </div>
      </div>

      <div className="ts-mini-dock">
        <span className="ts-mini-dock-dot is-active" />
        <span className="ts-mini-dock-dot" />
        <span className="ts-mini-dock-dot" />
      </div>
    </div>
  );
}
