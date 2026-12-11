import {
  GitFork,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
} from 'lucide-react';
import type { ExplorerRepo } from '../../core/githubExplorerApi';
import {
  formatExplorerBytes,
  formatExplorerNumber,
  getLanguageColor,
  timeAgo,
} from '../../core/explorerUtils';

export interface ExplorerRepoFilters {
  query: string;
  visibility: 'all' | 'public' | 'private' | 'fork' | 'archived';
  language: string;
  sort: 'updated' | 'stars' | 'forks' | 'name_asc' | 'name_desc' | 'size';
  viewMode: 'grid' | 'table';
  page: number;
  pageSize: number;
}

interface ExplorerReposProps {
  repos: ExplorerRepo[];
  reposLoading: boolean;
  reposLoadProgress: string;
  reposError: string | null;
  filters: ExplorerRepoFilters;
  onUpdateFilters: (patch: Partial<ExplorerRepoFilters>) => void;
  onRefresh: () => void;
  onOpenCreateRepo: () => void;
  onOpenRepo: (fullName: string) => void;
}

export function ExplorerRepos({
  repos,
  reposLoading,
  reposLoadProgress,
  reposError,
  filters,
  onUpdateFilters,
  onRefresh,
  onOpenCreateRepo,
  onOpenRepo,
}: ExplorerReposProps) {
  if (reposError && repos.length === 0) {
    return (
      <div className="ghx-glass-card ghx-state-box">
        <div className="ghx-state-icon error">
          <ShieldAlert size={24} />
        </div>
        <div className="ghx-state-title">Gagal Memuat Daftar Repository</div>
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

  const languages = Array.from(
    new Set(repos.map((r) => r.language).filter((l): l is string => Boolean(l)))
  ).sort();

  const q = filters.query.trim().toLowerCase();
  const filtered = repos
    .filter((r) => {
      if (q) {
        const hay = `${r.name} ${r.full_name} ${r.description || ''} ${(r.topics || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filters.visibility === 'public' && r.private) return false;
      if (filters.visibility === 'private' && !r.private) return false;
      if (filters.visibility === 'fork' && !r.fork) return false;
      if (filters.visibility === 'archived' && !r.archived) return false;
      if (
        filters.language !== 'all' &&
        (r.language || 'Unknown') !== filters.language
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      switch (filters.sort) {
        case 'name_asc':
          return a.name.localeCompare(b.name);
        case 'name_desc':
          return b.name.localeCompare(a.name);
        case 'stars':
          return (b.stargazers_count || 0) - (a.stargazers_count || 0);
        case 'forks':
          return (b.forks_count || 0) - (a.forks_count || 0);
        case 'size':
          return (b.size || 0) - (a.size || 0);
        case 'updated':
        default:
          return (
            new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
          );
      }
    });

  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / filters.pageSize));
  const currentPage = Math.min(filters.page, totalPages);
  const startIdx = (currentPage - 1) * filters.pageSize;
  const pageItems = filtered.slice(startIdx, startIdx + filters.pageSize);

  const pages: number[] = [];
  const startP = Math.max(1, currentPage - 2);
  const endP = Math.min(totalPages, currentPage + 2);
  for (let p = startP; p <= endP; p += 1) pages.push(p);

  return (
    <div className="ghx-fade-in">
      <div className="ghx-section-header">
        <div>
          <h2 className="ghx-section-title">
            Semua Repository ({formatExplorerNumber(repos.length)})
          </h2>
          <p className="ghx-section-subtitle">
            {reposLoading
              ? reposLoadProgress || 'Mengambil seluruh halaman dari GitHub API...'
              : `Menampilkan ${formatExplorerNumber(totalItems)} hasil sesuai filter aktif.`}
          </p>
        </div>
        <button
          type="button"
          className="btn-ui btn-accent btn-sm"
          onClick={onOpenCreateRepo}
        >
          <Plus size={15} /> Buat Repository Baru
        </button>
      </div>

      <div className="ghx-glass-card ghx-toolbar">
        <div className="ghx-toolbar-search">
          <Search size={16} />
          <input
            type="text"
            value={filters.query}
            onChange={(e) =>
              onUpdateFilters({ query: e.target.value, page: 1 })
            }
            placeholder="Cari nama, deskripsi, atau topic..."
          />
        </div>

        <div className="ghx-toolbar-controls">
          <select
            aria-label="Filter visibilitas"
            value={filters.visibility}
            onChange={(e) =>
              onUpdateFilters({
                visibility: e.target.value as ExplorerRepoFilters['visibility'],
                page: 1,
              })
            }
          >
            <option value="all">Semua Status</option>
            <option value="public">Publik</option>
            <option value="private">Privat</option>
            <option value="fork">Fork</option>
            <option value="archived">Archived</option>
          </select>

          <select
            aria-label="Filter bahasa pemrograman"
            value={filters.language}
            onChange={(e) =>
              onUpdateFilters({ language: e.target.value, page: 1 })
            }
          >
            <option value="all">Semua Bahasa</option>
            {languages.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>

          <select
            aria-label="Urutkan repository"
            value={filters.sort}
            onChange={(e) =>
              onUpdateFilters({
                sort: e.target.value as ExplorerRepoFilters['sort'],
                page: 1,
              })
            }
          >
            <option value="updated">Terbaru Diperbarui</option>
            <option value="stars">Stars Terbanyak</option>
            <option value="forks">Forks Terbanyak</option>
            <option value="name_asc">Nama (A - Z)</option>
            <option value="name_desc">Nama (Z - A)</option>
            <option value="size">Ukuran Terbesar</option>
          </select>

          <div className="ghx-view-toggle">
            <button
              type="button"
              className={`ghx-icon-btn ${filters.viewMode === 'grid' ? 'active' : ''}`}
              onClick={() => onUpdateFilters({ viewMode: 'grid' })}
              title="Tampilan Grid"
              aria-label="Tampilan Grid"
            >
              <LayoutGrid size={16} />
            </button>
            <button
              type="button"
              className={`ghx-icon-btn ${filters.viewMode === 'table' ? 'active' : ''}`}
              onClick={() => onUpdateFilters({ viewMode: 'table' })}
              title="Tampilan Tabel"
              aria-label="Tampilan Tabel"
            >
              <List size={16} />
            </button>
          </div>
        </div>
      </div>

      {reposLoading && repos.length === 0 && (
        <div className="ghx-repo-grid">
          {Array.from({ length: 6 }).map((_, idx) => (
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
      )}

      {!reposLoading && pageItems.length === 0 && (
        <div className="ghx-glass-card ghx-state-box">
          <div className="ghx-state-icon">
            <Search size={24} />
          </div>
          <div className="ghx-state-title">
            Tidak ada repository yang cocok
          </div>
          <p className="ghx-state-desc">
            Coba ubah kata kunci pencarian atau reset filter visibilitas dan
            bahasa.
          </p>
          <button
            type="button"
            className="btn-ui btn-sm"
            onClick={() =>
              onUpdateFilters({
                query: '',
                visibility: 'all',
                language: 'all',
                page: 1,
              })
            }
          >
            Reset Filter
          </button>
        </div>
      )}

      {pageItems.length > 0 && filters.viewMode === 'grid' && (
        <div className="ghx-repo-grid">
          {pageItems.map((repo) => {
            const topics = (repo.topics || []).slice(0, 3);
            return (
              <button
                key={repo.id}
                type="button"
                className="ghx-glass-card ghx-interactive ghx-repo-card"
                onClick={() => onOpenRepo(repo.full_name)}
              >
                <div className="ghx-repo-card-top">
                  <div className="ghx-repo-card-head">
                    <div style={{ minWidth: 0, textAlign: 'left' }}>
                      <div className="ghx-repo-name ghx-truncate">
                        {repo.name}
                      </div>
                      <div className="ghx-repo-owner">
                        {repo.owner?.login || ''}
                      </div>
                    </div>
                    <div className="ghx-badge-cluster">
                      <span
                        className={`ghx-badge ${repo.private ? 'ghx-badge-private' : 'ghx-badge-public'}`}
                      >
                        {repo.private ? 'Private' : 'Public'}
                      </span>
                      {repo.fork && (
                        <span className="ghx-badge ghx-badge-fork">Fork</span>
                      )}
                      {repo.archived && (
                        <span className="ghx-badge ghx-badge-archived">
                          Archived
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="ghx-repo-desc">
                    {repo.description || 'Tidak ada deskripsi repository.'}
                  </p>

                  {topics.length > 0 && (
                    <div className="ghx-repo-topics">
                      {topics.map((t) => (
                        <span key={t} className="ghx-topic-tag">
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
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
                    <Star size={13} />{' '}
                    {formatExplorerNumber(repo.stargazers_count)}
                  </span>
                  <span className="ghx-repo-meta-item">
                    <GitFork size={13} />{' '}
                    {formatExplorerNumber(repo.forks_count)}
                  </span>
                  <span
                    className="ghx-repo-meta-item"
                    style={{ marginLeft: 'auto' }}
                  >
                    {timeAgo(repo.updated_at)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {pageItems.length > 0 && filters.viewMode === 'table' && (
        <div className="ghx-glass-card ghx-table-wrap">
          <table className="ghx-data-table">
            <thead>
              <tr>
                <th>Repository</th>
                <th>Visibilitas</th>
                <th>Bahasa</th>
                <th>Stars</th>
                <th>Forks</th>
                <th>Ukuran</th>
                <th>Diperbarui</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((r) => (
                <tr
                  key={r.id}
                  tabIndex={0}
                  role="button"
                  onClick={() => onOpenRepo(r.full_name)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenRepo(r.full_name);
                    }
                  }}
                >
                  <td>
                    <div className="ghx-table-repo-name">{r.name}</div>
                    <div className="ghx-table-repo-desc ghx-truncate">
                      {r.description || '-'}
                    </div>
                  </td>
                  <td>
                    <span
                      className={`ghx-badge ${r.private ? 'ghx-badge-private' : 'ghx-badge-public'}`}
                    >
                      {r.private ? 'Private' : 'Public'}
                    </span>
                  </td>
                  <td>
                    {r.language ? (
                      <span className="ghx-table-lang">
                        <span
                          className="ghx-lang-dot"
                          style={{
                            backgroundColor: getLanguageColor(r.language),
                          }}
                        />
                        {r.language}
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td className="ghx-tabular">
                    {formatExplorerNumber(r.stargazers_count)}
                  </td>
                  <td className="ghx-tabular">
                    {formatExplorerNumber(r.forks_count)}
                  </td>
                  <td className="ghx-tabular">
                    {formatExplorerBytes((r.size || 0) * 1024)}
                  </td>
                  <td className="ghx-table-time">{timeAgo(r.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalItems > 0 && (
        <div className="ghx-pagination-bar">
          <div className="ghx-pagination-info">
            Menampilkan <strong>{startIdx + 1}-{startIdx + pageItems.length}</strong>{' '}
            dari <strong>{formatExplorerNumber(totalItems)}</strong> repository
            · per halaman:
            <select
              aria-label="Jumlah item per halaman"
              className="ghx-pagesize-select"
              value={filters.pageSize}
              onChange={(e) =>
                onUpdateFilters({
                  pageSize: Number(e.target.value),
                  page: 1,
                })
              }
            >
              <option value={12}>12</option>
              <option value={24}>24</option>
              <option value={48}>48</option>
            </select>
          </div>
          <div className="ghx-pagination-buttons">
            <button
              type="button"
              className="btn-ui btn-sm"
              disabled={currentPage <= 1}
              onClick={() => onUpdateFilters({ page: currentPage - 1 })}
            >
              Sebelumnya
            </button>
            {pages.map((p) => (
              <button
                key={p}
                type="button"
                className={`btn-ui btn-sm ${p === currentPage ? 'btn-accent' : ''}`}
                onClick={() => onUpdateFilters({ page: p })}
              >
                {p}
              </button>
            ))}
            <button
              type="button"
              className="btn-ui btn-sm"
              disabled={currentPage >= totalPages}
              onClick={() => onUpdateFilters({ page: currentPage + 1 })}
            >
              Berikutnya
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
