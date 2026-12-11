import { useMemo, useRef } from 'react';
import type { NavSection, RepoVisibility } from '../core/types';

interface Ex8HeroShowcaseProps {
  targetRepoLabel: string;
  visibility: RepoVisibility;
  branch: string;
  connLabel: string;
  validFilesCount: number;
  isNativeAndroid: boolean;
  onScrollToDropzone: () => void;
  onOpenExplorer: () => void;
}

function buildCubePaths(x: number, y: number, s: number) {
  const w = 0.87 * s;
  const h = s / 2;
  const p = (a: number, b: number) => `${(x + a).toFixed(1)},${(y + b).toFixed(1)}`;
  return {
    outer: `M${p(0, -s)}L${p(w, -h)}L${p(w, h)}L${p(0, s)}L${p(-w, h)}L${p(-w, -h)}Z`,
    inner: `M${p(-w, -h)}L${p(0, 0)}L${p(w, -h)}M${p(0, 0)}L${p(0, s)}`,
  };
}

function buildGemData(cx: number, cy: number, r: number) {
  const outer: Array<[string, string]> = [];
  const inner: Array<[string, string]> = [];
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4 + 0.3;
    const b = a + Math.PI / 8;
    outer.push([
      (cx + Math.cos(a) * r).toFixed(1),
      (cy + Math.sin(a) * r * 0.92).toFixed(1),
    ]);
    inner.push([
      (cx + Math.cos(b) * r * 0.52).toFixed(1),
      (cy + Math.sin(b) * r * 0.48).toFixed(1),
    ]);
  }
  let facets = '';
  outer.forEach((pt, k) => {
    const next = outer[(k + 1) % 8];
    facets += `M${pt[0]},${pt[1]}L${inner[k][0]},${inner[k][1]}L${next[0]},${next[1]}M${inner[k][0]},${inner[k][1]}L${cx},${cy}`;
  });
  return {
    points: outer.map(([px, py]) => `${px},${py}`).join(' '),
    facets,
  };
}

const CUBES = [
  { ...buildCubePaths(110, 230, 62), delay: '-2s' },
  { ...buildCubePaths(200, 160, 48), delay: '-3.4s' },
  { ...buildCubePaths(230, 320, 58), delay: '-0.6s' },
  { ...buildCubePaths(380, 290, 50), delay: '-4.2s' },
];

const GEM = buildGemData(400, 130, 100);

const MARQUEE_TEXT =
  'GIT TREES API · SINGLE ATOMIC COMMIT · ANDROID SAF STREAMING · ROOM DB CHECKPOINT · OFFLINE READY · ';

export function Ex8HeroShowcase({
  targetRepoLabel,
  visibility,
  branch,
  connLabel,
  validFilesCount,
  isNativeAndroid,
  onScrollToDropzone,
  onOpenExplorer,
}: Ex8HeroShowcaseProps) {
  const hartRef = useRef<HTMLDivElement | null>(null);

  const dots = useMemo(() => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    return Array.from({ length: 26 }, (_, idx) => {
      const z = 3 + rnd() * 5;
      const x = Math.round(60 + rnd() * 420);
      const y = Math.round(40 + rnd() * 350);
      const opacity = Number((0.4 + rnd() * 0.6).toFixed(2));
      return { id: idx, x, y, z: Number(z.toFixed(1)), opacity };
    });
  }, []);

  return (
    <>
      <section
        className="hero wrap"
        aria-label="Ringkasan Workspace"
        onPointerMove={(e) => {
          const el = hartRef.current;
          if (!el) return;
          if (
            typeof window !== 'undefined' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ) {
            return;
          }
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return;
          const px = ((e.clientX - r.left) / r.width - 0.5).toFixed(2);
          const py = ((e.clientY - r.top) / r.height - 0.5).toFixed(2);
          el.style.setProperty('--px', px);
          el.style.setProperty('--py', py);
        }}
      >
        <div>
          <h1>
            <span>Batch</span>
            <span className="in">
              <mark>GitHub</mark>
            </span>
            <span>Uploader</span>
          </h1>
          <p className="lead">
            Unggah banyak folder bercabang ke GitHub dalam satu commit atomik
            dengan struktur direktori 100% utuh dan eksekusi latar belakang.
          </p>

          <div className="hero-actions">
            <button
              type="button"
              className="btn solid"
              onClick={onScrollToDropzone}
            >
              <span>Mulai Pilih Folder</span>
              <span aria-hidden="true">↗</span>
            </button>
            <button type="button" className="btn" onClick={onOpenExplorer}>
              <span>GitHub Explorer</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>

          <dl className="spec">
            <div>
              <dt>Repository</dt>
              <dd>{targetRepoLabel}</dd>
            </div>
            <div>
              <dt>Branch / Mode</dt>
              <dd>
                {branch || 'main'} ·{' '}
                {visibility === 'private' ? 'PRIVATE' : 'PUBLIC'}
              </dd>
            </div>
            <div>
              <dt>Engine</dt>
              <dd>
                {isNativeAndroid
                  ? 'Kotlin ForegroundService + WorkManager + Room DB + SAF'
                  : 'Web Git Trees API + Streaming Blobs + IndexedDB'}
              </dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                {connLabel} · {validFilesCount} file valid siap diantrekan
              </dd>
            </div>
          </dl>
        </div>

        <div className="hart" ref={hartRef} aria-hidden="true">
          <svg viewBox="0 0 520 430">
            <defs>
              <linearGradient id="ex8-gg" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="currentColor" stopOpacity="0.55" />
                <stop offset="0.5" stopColor="currentColor" stopOpacity="0.1" />
                <stop offset="1" stopColor="currentColor" stopOpacity="0.4" />
              </linearGradient>
            </defs>
            {dots.map((dot) => (
              <rect
                key={dot.id}
                x={dot.x}
                y={dot.y}
                width={dot.z}
                height={dot.z}
                opacity={dot.opacity}
              />
            ))}
            {CUBES.map((cube, idx) => (
              <g
                key={idx}
                className="fl"
                style={{ '--d': cube.delay } as React.CSSProperties}
              >
                <path d={cube.outer} />
                <path d={cube.inner} />
              </g>
            ))}
            <g
              className="gm fl"
              style={{ '--d': '-1s' } as React.CSSProperties}
            >
              <polygon points={GEM.points} />
              <path d={GEM.facets} />
            </g>
          </svg>
        </div>
      </section>

      <div className="marq" aria-hidden="true">
        <div className="trk">
          <span>{MARQUEE_TEXT.repeat(3)}</span>
          <span>{MARQUEE_TEXT.repeat(3)}</span>
        </div>
      </div>
    </>
  );
}

interface Ex8AboutAndFooterProps {
  showAbout: boolean;
  onSelectNav: (nav: NavSection) => void;
  onToggleTheme: () => void;
  onOpenThemeSelector?: () => void;
}

export function Ex8AboutAndFooter({
  showAbout,
  onSelectNav,
  onToggleTheme,
  onOpenThemeSelector,
}: Ex8AboutAndFooterProps) {
  return (
    <>
      {showAbout && (
        <section
          className="sec about wrap"
          id="about-stack"
          aria-labelledby="about-stack-title"
        >
          <svg className="glyph" viewBox="0 0 160 80" aria-hidden="true">
            <g className="g">
              <circle cx="20" cy="20" r="18" fill="currentColor" />
            </g>
            <g className="g">
              <rect x="62" y="2" width="36" height="36" fill="currentColor" />
            </g>
            <g className="g">
              <circle cx="140" cy="20" r="18" fill="currentColor" />
            </g>
            <g className="g">
              <rect x="2" y="42" width="36" height="36" fill="currentColor" />
            </g>
            <g className="g">
              <circle cx="80" cy="60" r="18" fill="currentColor" />
            </g>
            <g className="g">
              <rect x="122" y="42" width="36" height="36" fill="currentColor" />
            </g>
          </svg>
          <div>
            <h2 id="about-stack-title">Arsitektur &amp; Reliabilitas</h2>
            <p>
              Dirancang untuk mengunggah ribuan file dan hierarki folder dalam
              satu commit Git Trees yang rapi, lengkap dengan checkpoint blob
              SHA serta enkripsi token di Android Keystore.
            </p>
            <details className="guide-box">
              <summary>Baca detail stack &amp; jaminan upload</summary>
              <ol>
                <li>
                  Streaming OkHttp O(1) RAM dengan disk staging untuk file besar
                  30–99 MB di Android SAF.
                </li>
                <li>
                  Checkpoint blob SHA tersimpan di Room DB / IndexedDB agar
                  pause, resume, dan auto-retry aman tanpa upload ulang blob
                  sukses.
                </li>
                <li>
                  Integrasi GitHub Explorer penuh untuk inspeksi repo, branch,
                  commit, issue, dan pull request.
                </li>
              </ol>
            </details>
          </div>
        </section>
      )}

      <footer className="wrap foot">
        <nav aria-label="Navigasi Footer">
          <button
            type="button"
            className="foot-btn"
            onClick={() => onSelectNav('workspace')}
          >
            Workspace Upload
          </button>
          <button
            type="button"
            className="foot-btn"
            onClick={() => onSelectNav('explorer')}
          >
            GitHub Explorer
          </button>
          <button
            type="button"
            className="foot-btn"
            onClick={() => onSelectNav('history')}
          >
            Riwayat Commit
          </button>
          <button
            type="button"
            className="foot-btn"
            onClick={() => onSelectNav('settings')}
          >
            Opsi Lanjutan
          </button>
        </nav>

        <small>
          © 2026 H56 · GitHub Batch Uploader Pro · Built by{' '}
          <a
            href="https://instagram.com/hasyim56_modder"
            target="_blank"
            rel="noopener noreferrer"
          >
            @hasyim56_modder
          </a>
        </small>

        <nav aria-label="Utilitas">
          <button
            type="button"
            className="foot-btn"
            onClick={() => onOpenThemeSelector?.()}
            style={onOpenThemeSelector ? undefined : { display: 'none' }}
          >
            Tema Tampilan
          </button>
          <button type="button" className="foot-btn" onClick={onToggleTheme}>
            Ganti Tema
          </button>
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            Kembali ke atas ↑
          </a>
        </nav>
      </footer>
    </>
  );
}
