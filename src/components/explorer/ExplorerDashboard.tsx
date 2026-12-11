import {
  AlertCircle,
  BookOpen,
  FolderGit2,
  GitFork,
  Plus,
  RefreshCw,
  ShieldAlert,
  Star,
} from 'lucide-react';
import type { ExplorerRepo, ExplorerUser } from '../../core/githubExplorerApi';
import {
  formatExplorerNumber,
  getLanguageColor,
  timeAgo,
} from '../../core/explorerUtils';
import { WaveBlobBackdrop } from './WaveBlobBackdrop';

interface ExplorerDashboardProps {
  user: ExplorerUser | null;
  repos: ExplorerRepo[];
  reposLoading: boolean;
  reposLoadProgress: string;
  reposError: string | null;
  onRefresh: () => void;
  onNavigateRepos: () => void;
  onOpenCreateRepo: () => void;
  onOpenRepo: (fullName: string) => void;
}

export function ExplorerDashboard({
  user,
  repos,
  reposLoading,
  reposLoadProgress,
  reposError,
  onRefresh,
  onNavigateRepos,
  onOpenCreateRepo,
  onOpenRepo,
}: ExplorerDashboardProps) {
  if (reposError && repos.length === 0) {
    return (
      <div className="ghx-glass-card ghx-state-box">
        <div className="ghx-state-icon error">
          <ShieldAlert size={24} />
        </div>
        <div className="ghx-state-title">Gagal Memuat Dashboard</div>
        <p className="ghx-state-desc">{reposError}</p>
        <button
          type="button"
          className="btn-ui btn-accent btn-sm"
          onClick={onRefresh}
        >
          <RefreshCw size={15} /> Coba Lagi
        </button>
      </div>
    );
  }

  const totalRepos = repos.length;
  const publicCount = repos.filter((r) => !r.private).length;
  const privateCount = repos.filter((r) => r.private).length;
  const forkCount = repos.filter((r) => r.fork).length;
  const archivedCount = repos.filter((r) => r.archived).length;
  const totalStars = repos.reduce(
    (acc, r) => acc + (r.stargazers_count || 0),
    0
  );
  const totalForks = repos.reduce((acc, r) => acc + (r.forks_count || 0), 0);
  const totalOpenIssues = repos.reduce(
    (acc, r) => acc + (r.open_issues_count || 0),
    0
  );

  const langMap = new Map<string, number>();
  repos.forEach((r) => {
    const lang = r.language || 'Lainnya';
    langMap.set(lang, (langMap.get(lang) || 0) + 1);
  });
  const sortedLangs = Array.from(langMap.entries()).sort((a, b) => b[1] - a[1]);
  const topLangs = sortedLangs.slice(0, 6);
  const otherLangCount = sortedLangs
    .slice(6)
    .reduce((acc, [, count]) => acc + count, 0);
  if (otherLangCount > 0) {
    topLangs.push(['Other', otherLangCount]);
  }

  const recentRepos = [...repos]
    .sort(
      (a, b) =>
        new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
    )
    .slice(0, 6);

  return (
    <div className="ghx-fade-in">
      <div className="ghx-glass-card ghx-hero-banner ghx-wave-host">
        <WaveBlobBackdrop variant="hero" />
        <div className="ghx-section-header ghx-hero-inner">
          <div>
            <h2 className="ghx-section-title">
              Selamat datang, {user?.name || user?.login || 'Developer'}
            </h2>
            <p className="ghx-section-subtitle">
              {reposLoading
                ? reposLoadProgress || 'Memuat seluruh repository...'
                : `Ringkasan real-time dari ${formatExplorerNumber(totalRepos)} repository pada akun GitHub Anda.`}
            </p>
          </div>
          <div className="ghx-action-group">
            <button
              type="button"
              className="btn-ui btn-sm"
              onClick={onNavigateRepos}
            >
              <BookOpen size={15} /> Semua Repository
            </button>
            <button
              type="button"
              className="btn-ui btn-accent btn-sm"
              onClick={onOpenCreateRepo}
            >
              <Plus size={15} /> Buat Repository
            </button>
          </div>
        </div>
      </div>

      {reposLoading && totalRepos === 0 ? (
        <div className="ghx-repo-grid">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="ghx-glass-card ghx-skeleton-card">
              <div className="ghx-skeleton" style={{ height: 20, width: '60%' }} />
              <div className="ghx-skeleton" style={{ height: 14, width: '92%' }} />
              <div className="ghx-skeleton" style={{ height: 14, width: '75%' }} />
              <div
                className="ghx-skeleton"
                style={{ height: 12, width: '45%', marginTop: 8 }}
              />
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="ghx-kpi-grid">
            <div className="ghx-glass-card ghx-kpi-card">
              <div className="ghx-kpi-top">
                <span>Total Repository</span>
                <div className="ghx-kpi-icon">
                  <FolderGit2 size={17} />
                </div>
              </div>
              <div className="ghx-kpi-value">
                {formatExplorerNumber(totalRepos)}
              </div>
              <div className="ghx-kpi-meta">
                {formatExplorerNumber(publicCount)} Publik ·{' '}
                {formatExplorerNumber(privateCount)} Privat
              </div>
            </div>

            <div className="ghx-glass-card ghx-kpi-card">
              <div className="ghx-kpi-top">
                <span>Total Stars</span>
                <div className="ghx-kpi-icon ghx-kpi-warn">
                  <Star size={17} />
                </div>
              </div>
              <div className="ghx-kpi-value">
                {formatExplorerNumber(totalStars)}
              </div>
              <div className="ghx-kpi-meta">Akumulasi bintang repository</div>
            </div>

            <div className="ghx-glass-card ghx-kpi-card">
              <div className="ghx-kpi-top">
                <span>Total Forks</span>
                <div className="ghx-kpi-icon ghx-kpi-info">
                  <GitFork size={17} />
                </div>
              </div>
              <div className="ghx-kpi-value">
                {formatExplorerNumber(totalForks)}
              </div>
              <div className="ghx-kpi-meta">
                {formatExplorerNumber(forkCount)} repo hasil fork
              </div>
            </div>

            <div className="ghx-glass-card ghx-kpi-card">
              <div className="ghx-kpi-top">
                <span>Open Issues</span>
                <div className="ghx-kpi-icon ghx-kpi-success">
                  <AlertCircle size={17} />
                </div>
              </div>
              <div className="ghx-kpi-value">
                {formatExplorerNumber(totalOpenIssues)}
              </div>
              <div className="ghx-kpi-meta">
                {formatExplorerNumber(archivedCount)} repo diarsipkan
              </div>
            </div>
          </div>

          <div className="ghx-dashboard-split">
            <div className="ghx-glass-card ghx-panel-card">
              <div className="ghx-panel-title">
                <span>Distribusi Bahasa Pemrograman</span>
                <span className="ghx-section-subtitle">
                  {sortedLangs.length} bahasa
                </span>
              </div>
              {totalRepos === 0 ? (
                <p className="ghx-section-subtitle">Belum ada repository.</p>
              ) : (
                <>
                  <div className="ghx-lang-bar">
                    {topLangs.map(([lang, count]) => {
                      const pct = ((count / totalRepos) * 100).toFixed(1);
                      return (
                        <div
                          key={lang}
                          className="ghx-lang-segment"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: getLanguageColor(lang),
                          }}
                          title={`${lang}: ${count} (${pct}%)`}
                        />
                      );
                    })}
                  </div>
                  <div className="ghx-lang-legend">
                    {topLangs.map(([lang, count]) => {
                      const pct = ((count / totalRepos) * 100).toFixed(1);
                      return (
                        <div key={lang} className="ghx-lang-legend-item">
                          <div className="ghx-lang-legend-left">
                            <span
                              className="ghx-lang-dot"
                              style={{ backgroundColor: getLanguageColor(lang) }}
                            />
                            <span className="ghx-truncate">{lang}</span>
                          </div>
                          <span className="ghx-lang-count">
                            {count} ({pct}%)
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <div className="ghx-glass-card ghx-panel-card">
              <div className="ghx-panel-title">
                <span>Komposisi Visibilitas &amp; Status</span>
              </div>
              <div className="ghx-visibility-rows">
                {[
                  {
                    label: 'Publik',
                    count: publicCount,
                    color: 'var(--success-fg)',
                  },
                  {
                    label: 'Privat',
                    count: privateCount,
                    color: 'var(--warning-fg)',
                  },
                  {
                    label: 'Fork',
                    count: forkCount,
                    color: '#38bdf8',
                  },
                  {
                    label: 'Diarsipkan (Archived)',
                    count: archivedCount,
                    color: 'var(--danger-fg)',
                  },
                ].map((row) => {
                  const pct =
                    totalRepos > 0
                      ? Math.round((row.count / totalRepos) * 100)
                      : 0;
                  return (
                    <div key={row.label} className="ghx-vis-row">
                      <div className="ghx-vis-row-head">
                        <span>{row.label}</span>
                        <span className="ghx-vis-row-val">
                          {formatExplorerNumber(row.count)} ({pct}%)
                        </span>
                      </div>
                      <div className="ghx-vis-track">
                        <div
                          className="ghx-vis-fill"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: row.color,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="ghx-section-header" style={{ marginTop: 8 }}>
            <h3 className="ghx-subsection-title">Baru Saja Diperbarui</h3>
          </div>
          <div className="ghx-repo-grid">
            {recentRepos.map((repo) => (
              <button
                key={repo.id}
                type="button"
                className="ghx-glass-card ghx-interactive ghx-repo-card"
                onClick={() => onOpenRepo(repo.full_name)}
              >
                <div className="ghx-repo-card-top">
                  <div className="ghx-repo-card-head">
                    <div className="ghx-repo-name ghx-truncate">{repo.name}</div>
                    <span
                      className={`ghx-badge ${repo.private ? 'ghx-badge-private' : 'ghx-badge-public'}`}
                    >
                      {repo.private ? 'Private' : 'Public'}
                    </span>
                  </div>
                  <p className="ghx-repo-desc" style={{ marginTop: 6 }}>
                    {repo.description || 'Tidak ada deskripsi.'}
                  </p>
                </div>
                <div className="ghx-repo-meta">
                  {repo.language && (
                    <span className="ghx-repo-meta-item">
                      <span
                        className="ghx-lang-dot"
                        style={{
                          backgroundColor: getLanguageColor(repo.language),
                        }}
                      />
                      {repo.language}
                    </span>
                  )}
                  <span className="ghx-repo-meta-item">
                    <Star size={13} /> {formatExplorerNumber(repo.stargazers_count)}
                  </span>
                  <span
                    className="ghx-repo-meta-item"
                    style={{ marginLeft: 'auto' }}
                  >
                    {timeAgo(repo.updated_at)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
