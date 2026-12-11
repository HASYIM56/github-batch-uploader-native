import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  FolderGit2,
  GitBranch,
  Globe,
  KeyRound,
  LayoutGrid,
  ListFilter,
  Lock,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { RepoOption, RepoVisibility } from '../core/types';

export interface QuickRepoPickerProps {
  repoOptions: RepoOption[];
  isLoadingRepos: boolean;
  hasPat: boolean;
  selectedOwner: string;
  selectedRepo: string;
  selectedBranch: string;
  selectedVisibility: RepoVisibility;
  connState?: 'idle' | 'connected' | 'error';
  onLoadRepos: () => void;
  onSelectQuickRepo: (fullName: string) => void;
}

type VisibilityFilter = 'all' | 'public' | 'private';
type PickerViewMode = 'cards' | 'dropdown';

export function QuickRepoPicker({
  repoOptions,
  isLoadingRepos,
  hasPat,
  selectedOwner,
  selectedRepo,
  selectedBranch,
  selectedVisibility,
  connState = 'idle',
  onLoadRepos,
  onSelectQuickRepo,
}: QuickRepoPickerProps) {
  const [query, setQuery] = useState('');
  const [visFilter, setVisFilter] = useState<VisibilityFilter>('all');
  const [pickerMode, setPickerMode] = useState<PickerViewMode>('cards');

  const counts = useMemo(() => {
    let pub = 0;
    let priv = 0;
    for (const item of repoOptions) {
      if (item.isPrivate) priv += 1;
      else pub += 1;
    }
    return {
      total: repoOptions.length,
      pub,
      priv,
    };
  }, [repoOptions]);

  const normalizedOwner = selectedOwner.trim().toLowerCase();
  const normalizedRepo = selectedRepo.trim().toLowerCase();
  const activeFullName =
    normalizedOwner && normalizedRepo ? `${normalizedOwner}/${normalizedRepo}` : '';

  const matchedSelectedOption = useMemo(() => {
    if (!activeFullName) return undefined;
    return repoOptions.find((r) => r.fullName.toLowerCase() === activeFullName);
  }, [repoOptions, activeFullName]);

  const filteredRepos = useMemo(() => {
    const q = query.trim().toLowerCase();
    return repoOptions.filter((item) => {
      if (visFilter === 'public' && item.isPrivate) return false;
      if (visFilter === 'private' && !item.isPrivate) return false;
      if (!q) return true;
      return (
        item.fullName.toLowerCase().includes(q) ||
        item.defaultBranch.toLowerCase().includes(q)
      );
    });
  }, [repoOptions, query, visFilter]);

  const statusMeta = useMemo(() => {
    if (connState === 'connected') {
      return { tone: 'ok' as const, label: 'Terhubung' };
    }
    if (connState === 'error') {
      return { tone: 'err' as const, label: 'Perlu Cek' };
    }
    return { tone: 'idle' as const, label: 'Belum Diverifikasi' };
  }, [connState]);

  const hasTarget = Boolean(selectedOwner.trim() && selectedRepo.trim());

  return (
    <section
      className="qrp-panel"
      aria-label="Pilih Repositori Cepat"
      data-testid="quick-repo-picker"
    >
      <div className="qrp-header">
        <div className="qrp-title-group">
          <span className="qrp-title-icon" aria-hidden="true">
            <FolderGit2 size={16} strokeWidth={2.2} />
          </span>
          <div className="qrp-title-stack">
            <span className="qrp-title">Pilih Repositori Cepat</span>
            <span className="qrp-subtitle">
              {counts.total > 0 ? (
                <>
                  <span className="qrp-num">{counts.total}</span> repo ·{' '}
                  <span className="qrp-num">{counts.pub}</span> publik ·{' '}
                  <span className="qrp-num">{counts.priv}</span> privat
                </>
              ) : isLoadingRepos ? (
                'Mengambil daftar repositori dari akun GitHub...'
              ) : (
                'Pilih target repo sekali klik tanpa mengetik manual'
              )}
            </span>
          </div>
        </div>

        <div className="qrp-header-actions">
          {repoOptions.length > 0 && (
            <div
              className="qrp-mode-switch"
              role="group"
              aria-label="Mode tampilan daftar repositori"
            >
              <button
                type="button"
                className={`qrp-mode-btn ${pickerMode === 'cards' ? 'is-active' : ''}`}
                onClick={() => setPickerMode('cards')}
                aria-pressed={pickerMode === 'cards'}
                title="Tampilkan sebagai kartu visual"
              >
                <LayoutGrid size={13} aria-hidden="true" />
                <span>Kartu</span>
              </button>
              <button
                type="button"
                className={`qrp-mode-btn ${pickerMode === 'dropdown' ? 'is-active' : ''}`}
                onClick={() => setPickerMode('dropdown')}
                aria-pressed={pickerMode === 'dropdown'}
                title="Tampilkan sebagai daftar dropdown"
              >
                <ListFilter size={13} aria-hidden="true" />
                <span>Dropdown</span>
              </button>
            </div>
          )}

          <button
            type="button"
            className="qrp-refresh-btn"
            onClick={onLoadRepos}
            disabled={isLoadingRepos}
            title={
              repoOptions.length > 0
                ? 'Segarkan daftar repositori akun'
                : 'Muat daftar repositori akun'
            }
            aria-label={
              repoOptions.length > 0
                ? 'Segarkan daftar repositori'
                : 'Muat daftar repositori'
            }
          >
            <RefreshCw
              size={14}
              className={isLoadingRepos ? 'qrp-spin' : undefined}
              aria-hidden="true"
            />
            <span>{isLoadingRepos ? 'Memuat' : repoOptions.length > 0 ? 'Segarkan' : 'Muat'}</span>
          </button>
        </div>
      </div>

      {hasTarget && (
        <div className={`qrp-active-strip is-${statusMeta.tone}`}>
          <div className="qrp-active-left">
            <span className="qrp-active-vis" aria-hidden="true">
              {selectedVisibility === 'private' ? (
                <Lock size={14} />
              ) : (
                <Globe size={14} />
              )}
            </span>
            <div className="qrp-active-info">
              <span className="qrp-active-caption">Target Aktif</span>
              <span className="qrp-active-name">
                <span className="qrp-active-owner">{selectedOwner.trim()}/</span>
                <strong>{selectedRepo.trim()}</strong>
              </span>
            </div>
          </div>

          <div className="qrp-active-meta">
            <span className="qrp-branch-chip" title="Target branch aktif">
              <GitBranch size={12} aria-hidden="true" />
              <span>{selectedBranch.trim() || 'main'}</span>
            </span>
            <span className={`qrp-status-tag is-${statusMeta.tone}`}>
              {connState === 'connected' ? (
                <Check size={12} aria-hidden="true" />
              ) : connState === 'error' ? (
                <AlertCircle size={12} aria-hidden="true" />
              ) : null}
              <span>{statusMeta.label}</span>
            </span>
          </div>
        </div>
      )}

      {isLoadingRepos && repoOptions.length === 0 && (
        <div className="qrp-skeleton-list" aria-busy="true" aria-label="Memuat daftar repositori">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="qrp-skeleton-card">
              <div className="qrp-skeleton-icon" />
              <div className="qrp-skeleton-lines">
                <div className="qrp-skeleton-line is-short" />
                <div className="qrp-skeleton-line is-long" />
              </div>
            </div>
          ))}
        </div>
      )}

      {!isLoadingRepos && repoOptions.length === 0 && (
        <div className="qrp-empty-state">
          <div className="qrp-empty-icon" aria-hidden="true">
            {hasPat ? <FolderGit2 size={20} /> : <KeyRound size={20} />}
          </div>
          <div className="qrp-empty-body">
            <p className="qrp-empty-title">
              {hasPat
                ? 'Daftar repositori belum dimuat'
                : 'Masukkan Personal Access Token (PAT)'}
            </p>
            <p className="qrp-empty-desc">
              {hasPat
                ? 'Muat daftar repositori akun Anda untuk memilih owner, branch default, dan mode Public/Private otomatis.'
                : 'Isi token PAT pada kolom di atas, lalu muat daftar repositori untuk pemilihan cepat dalam satu ketukan.'}
            </p>
            {hasPat && (
              <div className="qrp-empty-cta">
                <button
                  type="button"
                  className="btn-ui btn-sm btn-accent"
                  onClick={onLoadRepos}
                >
                  Muat Daftar Repositori
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {repoOptions.length > 0 && (
        <>
          <div className="qrp-controls">
            <div className="qrp-search-box">
              <Search size={14} className="qrp-search-icon" aria-hidden="true" />
              <input
                type="text"
                className="qrp-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari repositori atau owner..."
                aria-label="Cari repositori cepat"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
              {query && (
                <button
                  type="button"
                  className="qrp-search-clear"
                  onClick={() => setQuery('')}
                  aria-label="Hapus pencarian repositori"
                  title="Hapus kata kunci"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div
              className="qrp-filter-tabs"
              role="tablist"
              aria-label="Filter visibilitas repositori"
            >
              <button
                type="button"
                role="tab"
                aria-selected={visFilter === 'all'}
                className={`qrp-filter-tab ${visFilter === 'all' ? 'is-active' : ''}`}
                onClick={() => setVisFilter('all')}
              >
                <span>Semua</span>
                <span className="qrp-tab-count">{counts.total}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={visFilter === 'public'}
                className={`qrp-filter-tab ${visFilter === 'public' ? 'is-active' : ''}`}
                onClick={() => setVisFilter('public')}
              >
                <Globe size={12} aria-hidden="true" />
                <span>Public</span>
                <span className="qrp-tab-count">{counts.pub}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={visFilter === 'private'}
                className={`qrp-filter-tab ${visFilter === 'private' ? 'is-active' : ''}`}
                onClick={() => setVisFilter('private')}
              >
                <Lock size={12} aria-hidden="true" />
                <span>Private</span>
                <span className="qrp-tab-count">{counts.priv}</span>
              </button>
            </div>
          </div>

          {pickerMode === 'cards' && (
            <>
              {filteredRepos.length === 0 ? (
                <div className="qrp-filtered-empty">
                  <p>
                    Tidak ada repositori yang cocok dengan{' '}
                    {query.trim() ? <strong>&ldquo;{query.trim()}&rdquo;</strong> : 'filter ini'}.
                  </p>
                  <button
                    type="button"
                    className="btn-ui btn-sm"
                    onClick={() => {
                      setQuery('');
                      setVisFilter('all');
                    }}
                  >
                    Reset Filter
                  </button>
                </div>
              ) : (
                <div
                  className="qrp-repo-grid"
                  role="listbox"
                  aria-label="Daftar repositori cepat"
                >
                  {filteredRepos.map((item) => {
                    const [ownerPart, ...repoParts] = item.fullName.split('/');
                    const repoName = repoParts.join('/') || item.fullName;
                    const isSelected = item.fullName.toLowerCase() === activeFullName;

                    return (
                      <button
                        key={item.fullName}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`qrp-repo-card ${isSelected ? 'is-selected' : ''}`}
                        onClick={() => onSelectQuickRepo(item.fullName)}
                        title={`Pilih ${item.fullName} (branch: ${item.defaultBranch})`}
                      >
                        <div className="qrp-repo-card-top">
                          <span
                            className={`qrp-repo-vis-icon ${
                              item.isPrivate ? 'is-private' : 'is-public'
                            }`}
                            aria-hidden="true"
                          >
                            {item.isPrivate ? <Lock size={14} /> : <Globe size={14} />}
                          </span>

                          <div className="qrp-repo-identity">
                            <span className="qrp-repo-owner">{ownerPart}/</span>
                            <span className="qrp-repo-name">{repoName}</span>
                          </div>

                          <span className="qrp-repo-select-ind" aria-hidden="true">
                            {isSelected ? (
                              <span className="qrp-selected-badge">
                                <Check size={12} strokeWidth={2.8} />
                                <span>Aktif</span>
                              </span>
                            ) : (
                              <ChevronRight size={15} className="qrp-chevron" />
                            )}
                          </span>
                        </div>

                        <div className="qrp-repo-card-meta">
                          <span className="qrp-meta-branch">
                            <GitBranch size={11} aria-hidden="true" />
                            <span>{item.defaultBranch || 'main'}</span>
                          </span>
                          <span className="qrp-meta-sep" aria-hidden="true">
                            ·
                          </span>
                          <span className="qrp-meta-vis">
                            {item.isPrivate ? 'Private' : 'Public'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          <div
            className={
              pickerMode === 'dropdown' ? 'qrp-dropdown-wrap' : 'qrp-sr-select-wrap'
            }
          >
            <label htmlFor="repoSelectDropdown" className="qrp-dropdown-label">
              Pilih Cepat Repository Anda ({filteredRepos.length} tersedia)
            </label>
            <select
              id="repoSelectDropdown"
              value={matchedSelectedOption ? matchedSelectedOption.fullName : ''}
              tabIndex={pickerMode === 'dropdown' ? 0 : -1}
              aria-hidden={pickerMode !== 'dropdown'}
              onChange={(e) => {
                if (e.target.value) onSelectQuickRepo(e.target.value);
              }}
            >
              <option value="">
                -- Pilih repository ({filteredRepos.length}) --
              </option>
              {filteredRepos.map((r) => (
                <option key={r.fullName} value={r.fullName}>
                  {r.isPrivate ? 'Private' : 'Public'} · {r.fullName} ({r.defaultBranch})
                </option>
              ))}
            </select>
          </div>
        </>
      )}
    </section>
  );
}
