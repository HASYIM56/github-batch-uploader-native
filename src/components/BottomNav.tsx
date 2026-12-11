import type { NavSection } from '../core/types';

interface BottomNavProps {
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
}

export function BottomNav({ activeNav, onSelectNav }: BottomNavProps) {
  return (
    <nav className="android-bottom-nav" aria-label="Navigasi Bawah Android">
      <button
        type="button"
        className={`android-nav-item ${activeNav === 'workspace' ? 'active' : ''}`}
        aria-current={activeNav === 'workspace' ? 'page' : undefined}
        onClick={() => onSelectNav('workspace')}
      >
        <span className="android-nav-indicator">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
        </span>
        <span>Upload</span>
      </button>

      <button
        type="button"
        className={`android-nav-item ${activeNav === 'explorer' ? 'active' : ''}`}
        aria-current={activeNav === 'explorer' ? 'page' : undefined}
        onClick={() => onSelectNav('explorer')}
      >
        <span className="android-nav-indicator">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="16 18 22 12 16 6" />
            <polyline points="8 6 2 12 8 18" />
          </svg>
        </span>
        <span>Explorer</span>
      </button>

      <button
        type="button"
        className={`android-nav-item ${activeNav === 'history' ? 'active' : ''}`}
        aria-current={activeNav === 'history' ? 'page' : undefined}
        onClick={() => onSelectNav('history')}
      >
        <span className="android-nav-indicator">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" />
          </svg>
        </span>
        <span>Riwayat</span>
      </button>

      <button
        type="button"
        className={`android-nav-item ${activeNav === 'settings' ? 'active' : ''}`}
        aria-current={activeNav === 'settings' ? 'page' : undefined}
        onClick={() => onSelectNav('settings')}
      >
        <span className="android-nav-indicator">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </span>
        <span>Opsi</span>
      </button>
    </nav>
  );
}
