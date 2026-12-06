import { useEffect, useRef, useState } from 'react';
import type { NavSection, RateLimitInfo, RepoVisibility } from '../core/types';

interface TopNavbarProps {
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  historyCount: number;
  visibility: RepoVisibility;
  rateLimit: RateLimitInfo;
  connState: 'idle' | 'connected' | 'error';
  connLabel: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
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
}: TopNavbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const overlayRef = useRef<HTMLElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);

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
              aria-label="H56 GitHub Batch Uploader home"
            >
              GH<mark>H56</mark>
            </a>

            <div className="brand-meta-strip">
              <a
                className="author-pill"
                href="https://instagram.com/hasyim56_modder"
                target="_blank"
                rel="noopener noreferrer"
                title="Author Instagram @hasyim56_modder"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="2" y="2" width="20" height="20" rx="2" ry="2" />
                  <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                  <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
                </svg>
                <span>@hasyim56_modder</span>
              </a>
            </div>
          </div>

          <nav className="top-nav-tabs" aria-label="Navigasi Utama">
            <button
              type="button"
              className={`tab ${activeNav === 'workspace' ? 'active' : ''}`}
              aria-selected={activeNav === 'workspace'}
              onClick={() => onSelectNav('workspace')}
            >
              Workspace
            </button>
            <button
              type="button"
              className={`tab ${activeNav === 'explorer' ? 'active' : ''}`}
              aria-selected={activeNav === 'explorer'}
              onClick={() => onSelectNav('explorer')}
            >
              Explorer
            </button>
            <button
              type="button"
              className={`tab ${activeNav === 'history' ? 'active' : ''}`}
              aria-selected={activeNav === 'history'}
              onClick={() => onSelectNav('history')}
            >
              <span>Riwayat</span>
              <span className="tab-count-tag">{historyCount}</span>
            </button>
            <button
              type="button"
              className={`tab ${activeNav === 'settings' ? 'active' : ''}`}
              aria-selected={activeNav === 'settings'}
              onClick={() => onSelectNav('settings')}
            >
              Opsi
            </button>
          </nav>

          <div className="tools">
            <button
              className="btn sm"
              id="theme"
              type="button"
              aria-label={
                theme === 'dark'
                  ? 'Invert ke mode terang'
                  : 'Invert ke mode gelap'
              }
              onClick={onToggleTheme}
            >
              Invert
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
              <span>{menuOpen ? 'Close' : 'Menu'}</span>
              <i aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <nav
        ref={overlayRef}
        className={`overlay ${menuOpen ? 'open' : ''}`}
        id="ex8-overlay-menu"
        aria-label="Navigasi Layar Penuh"
      >
        <ul>
          <li>
            <button
              type="button"
              className="overlay-link"
              onClick={() => navigateFromOverlay('workspace')}
            >
              <span>Workspace Upload</span>
              <span aria-hidden="true">01</span>
            </button>
          </li>
          <li>
            <button
              type="button"
              className="overlay-link"
              onClick={() => navigateFromOverlay('explorer')}
            >
              <span>GitHub Explorer</span>
              <span aria-hidden="true">02</span>
            </button>
          </li>
          <li>
            <button
              type="button"
              className="overlay-link"
              onClick={() => navigateFromOverlay('history')}
            >
              <span>Riwayat Commit ({historyCount})</span>
              <span aria-hidden="true">03</span>
            </button>
          </li>
          <li>
            <button
              type="button"
              className="overlay-link"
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
                onToggleTheme();
                setMenuOpen(false);
              }}
            >
              <span>
                Invert Colors ({theme === 'dark' ? 'Light' : 'Dark'})
              </span>
              <span aria-hidden="true">◐</span>
            </button>
          </li>
          <li>
            <a
              className="overlay-link"
              href="https://instagram.com/hasyim56_modder"
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setMenuOpen(false)}
            >
              <span>@hasyim56_modder</span>
              <span aria-hidden="true">↗</span>
            </a>
          </li>
        </ul>
      </nav>
    </>
  );
}
