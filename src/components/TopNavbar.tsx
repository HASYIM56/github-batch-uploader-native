import { useEffect, useRef, useState } from 'react';
import { getThemeDefinition } from '../core/themes';
import type {
  AppThemeId,
  NavSection,
  RateLimitInfo,
  RepoVisibility,
} from '../core/types';

interface TopNavbarProps {
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  historyCount: number;
  visibility: RepoVisibility;
  rateLimit: RateLimitInfo;
  connState: 'idle' | 'connected' | 'error';
  connLabel: string;
  theme: AppThemeId;
  onToggleTheme: () => void;
  onOpenThemeSelector: () => void;
}

export function TopNavbar({
  activeNav,
  onSelectNav,
  historyCount,
  visibility,
  rateLimit,
  connState,
  connLabel,
  theme,
  onToggleTheme,
  onOpenThemeSelector,
}: TopNavbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const overlayRef = useRef<HTMLElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const activeThemeDef = getThemeDefinition(theme);

  const rateText =
    rateLimit.remaining !== null && rateLimit.limit !== null
      ? `${rateLimit.remaining}/${rateLimit.limit}`
      : '--/--';

  useEffect(() => {
    const el = overlayRef.current;
    if (el) {
      el.inert = !menuOpen;
    }
    document.body.classList.toggle('lock', menuOpen);
    return () => {
      document.body.classList.remove('lock');
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const firstItem = overlayRef.current?.querySelector<HTMLElement>(
      'button.overlay-link, a.overlay-link'
    );
    firstItem?.focus();

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        menuBtnRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [menuOpen]);

  const navigateFromOverlay = (nav: NavSection) => {
    setMenuOpen(false);
    onSelectNav(nav);
  };

  return (
    <>
      <a className="skip" href="#main-content">
        Lewati ke konten
      </a>

      <header className="top">
        <div className="wrap bar">
          <div className="brand-lockup">
            <a
              className="logo"
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                onSelectNav('workspace');
              }}
              aria-label="Batch Uploader beranda"
            >
              <span className="logo-icon" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 16V4" />
                  <polyline points="7 9 12 4 17 9" />
                  <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
                </svg>
              </span>
              <span className="logo-wordmark">
                Batch<span className="logo-accent">Uploader</span>
              </span>
            </a>
          </div>

          <nav className="top-nav-tabs" aria-label="Navigasi Utama">
            <button
              type="button"
              className={`tab ${activeNav === 'workspace' ? 'active' : ''}`}
              aria-selected={activeNav === 'workspace'}
              aria-current={activeNav === 'workspace' ? 'page' : undefined}
              onClick={() => onSelectNav('workspace')}
            >
              Workspace
            </button>
            <button
              type="button"
              className={`tab ${activeNav === 'explorer' ? 'active' : ''}`}
              aria-selected={activeNav === 'explorer'}
              aria-current={activeNav === 'explorer' ? 'page' : undefined}
              onClick={() => onSelectNav('explorer')}
            >
              Explorer
            </button>
            <button
              type="button"
              className={`tab ${activeNav === 'history' ? 'active' : ''}`}
              aria-selected={activeNav === 'history'}
              aria-current={activeNav === 'history' ? 'page' : undefined}
              onClick={() => onSelectNav('history')}
            >
              <span>Riwayat</span>
              <span className="tab-count-tag">{historyCount}</span>
            </button>
            <button
              type="button"
              className={`tab ${activeNav === 'settings' ? 'active' : ''}`}
              aria-selected={activeNav === 'settings'}
              aria-current={activeNav === 'settings' ? 'page' : undefined}
              onClick={() => onSelectNav('settings')}
            >
              Opsi
            </button>
          </nav>

          <div className="tools">
            <button
              className="btn sm theme-trigger-btn"
              id="theme"
              type="button"
              aria-label={`Buka pemilih tema (Aktif: ${activeThemeDef.name})`}
              title={`Tema aktif: ${activeThemeDef.name}. Klik untuk preview & ganti tema.`}
              onClick={onOpenThemeSelector}
            >
              <span
                className="theme-trigger-swatch"
                style={{ background: activeThemeDef.preview.accent }}
                aria-hidden="true"
              />
              <span>Tema · {activeThemeDef.shortLabel}</span>
            </button>

            <span className="chip hide-xs" title="Mode Visibilitas Target">
              Mode <b>{visibility === 'private' ? 'PRIV' : 'PUB'}</b>
            </span>

            <span
              className="chip hide-xs"
              title="Sisa kuota GitHub REST API"
            >
              API <b>{rateText}</b>
            </span>

            <span
              className={`chip ${
                connState === 'connected'
                  ? 'ok'
                  : connState === 'error'
                    ? 'err'
                    : ''
              }`}
              title={connLabel}
            >
              Repo{' '}
              <b>
                {connState === 'connected'
                  ? 'OK'
                  : connState === 'error'
                    ? 'ERR'
                    : 'IDLE'}
              </b>
            </span>

            <button
              ref={menuBtnRef}
              className="menu"
              id="menuBtn"
              type="button"
              aria-expanded={menuOpen}
              aria-controls="ex8-overlay-menu"
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <span>{menuOpen ? 'Tutup' : 'Menu'}</span>
              <i aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <nav
        ref={overlayRef}
        className={`overlay ${menuOpen ? 'open' : ''}`}
        id="ex8-overlay-menu"
        aria-label="Menu Navigasi"
      >
        <ul>
          <li>
            <button
              type="button"
              className={`overlay-link ${activeNav === 'workspace' ? 'active' : ''}`}
              aria-current={activeNav === 'workspace' ? 'page' : undefined}
              onClick={() => navigateFromOverlay('workspace')}
            >
              <span>Workspace Upload</span>
              <span aria-hidden="true">01</span>
            </button>
          </li>
          <li>
            <button
              type="button"
              className={`overlay-link ${activeNav === 'explorer' ? 'active' : ''}`}
              aria-current={activeNav === 'explorer' ? 'page' : undefined}
              onClick={() => navigateFromOverlay('explorer')}
            >
              <span>GitHub Explorer</span>
              <span aria-hidden="true">02</span>
            </button>
          </li>
          <li>
            <button
              type="button"
              className={`overlay-link ${activeNav === 'history' ? 'active' : ''}`}
              aria-current={activeNav === 'history' ? 'page' : undefined}
              onClick={() => navigateFromOverlay('history')}
            >
              <span>Riwayat Commit ({historyCount})</span>
              <span aria-hidden="true">03</span>
            </button>
          </li>
          <li>
            <button
              type="button"
              className={`overlay-link ${activeNav === 'settings' ? 'active' : ''}`}
              aria-current={activeNav === 'settings' ? 'page' : undefined}
              onClick={() => navigateFromOverlay('settings')}
            >
              <span>Opsi Lanjutan</span>
              <span aria-hidden="true">04</span>
            </button>
          </li>
          <li>
            <button
              type="button"
              className="overlay-link"
              onClick={() => {
                setMenuOpen(false);
                onOpenThemeSelector();
              }}
            >
              <span>Tema Tampilan ({activeThemeDef.shortLabel})</span>
              <span aria-hidden="true">◈</span>
            </button>
          </li>
          <li>
            <button
              type="button"
              className="overlay-link"
              onClick={() => {
                onToggleTheme();
                setMenuOpen(false);
              }}
            >
              <span>Ganti Tema Cepat</span>
              <span aria-hidden="true">◐</span>
            </button>
          </li>
        </ul>
      </nav>
    </>
  );
}
