import { Fragment, useMemo } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Code2,
  Copy,
  Edit3,
  ExternalLink,
  FileCode2,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  GitFork,
  GitPullRequest,
  Plus,
  RefreshCw,
  ShieldAlert,
  Star,
  Upload,
  User,
} from 'lucide-react';
import type {
  ExplorerBranch,
  ExplorerCommit,
  ExplorerContentItem,
  ExplorerIssue,
  ExplorerPull,
  ExplorerRepo,
} from '../../core/githubExplorerApi';
import {
  EXPLORER_CONFIG,
  formatExplorerBytes,
  formatExplorerDate,
  formatExplorerNumber,
  getFileExtension,
  getLanguageColor,
  timeAgo,
  tokenizeCodeLine,
} from '../../core/explorerUtils';
import { ExplorerMarkdown } from './ExplorerMarkdown';
import { WaveBlobBackdrop } from './WaveBlobBackdrop';

export type ExplorerTab = 'code' | 'commits' | 'issues' | 'pulls';

export interface ExplorerActiveFile {
  name: string;
  path: string;
  size: number;
  content: string;
  isImage: boolean;
  isMarkdown: boolean;
  downloadUrl: string;
  htmlUrl: string;
}

interface ExplorerRepoDetailProps {
  selectedRepo: ExplorerRepo | null;
  explorerTab: ExplorerTab;
  branches: ExplorerBranch[];
  activeBranch: string;
  currentPath: string;
  contents: ExplorerContentItem[];
  contentsLoading: boolean;
  contentsError: string | null;
  activeFile: ExplorerActiveFile | null;
  fileLoading: boolean;
  fileMarkdownMode: 'preview' | 'raw';
  treeStats?: {
    entryCount: number;
    truncated: boolean;
    usedSubtreeFallback: boolean;
  } | null;
  isStarred: boolean;
  isTogglingStar: boolean;
  commits: ExplorerCommit[];
  commitsLoading: boolean;
  commitsHasMore: boolean;
  issues: ExplorerIssue[];
  issuesState: 'open' | 'closed' | 'all';
  issuesLoading: boolean;
  issuesHasMore: boolean;
  pulls: ExplorerPull[];
  pullsState: 'open' | 'closed' | 'all';
  pullsLoading: boolean;
  pullsHasMore: boolean;
  onNavigateRepos: () => void;
  onCopyClone: () => void;
  onToggleStar: () => void;
  onOpenEditRepo: () => void;
  onUseInUploader?: (repo: ExplorerRepo, branch: string) => void;
  onSwitchTab: (tab: ExplorerTab) => void;
  onSwitchBranch: (branch: string) => void;
  onNavigatePath: (path: string) => void;
  onOpenFile: (path: string) => void;
  onToggleMarkdownMode: () => void;
  onCopyCode: () => void;
  onCopySha: (sha: string) => void;
  onLoadMoreCommits: () => void;
  onFilterIssues: (state: 'open' | 'closed' | 'all') => void;
  onOpenCreateIssue: () => void;
  onLoadMoreIssues: () => void;
  onOpenIssueDetail: (issue: ExplorerIssue) => void;
  onFilterPulls: (state: 'open' | 'closed' | 'all') => void;
  onLoadMorePulls: () => void;
  onOpenPullDetail: (pull: ExplorerPull) => void;
}

function CodeTable({
  content,
  filename,
}: {
  content: string;
  filename: string;
}) {
  const lines = useMemo(() => content.split('\n'), [content]);
  const ext = useMemo(() => getFileExtension(filename), [filename]);
  const useHighlight = lines.length <= EXPLORER_CONFIG.MAX_HIGHLIGHT_LINES;

  return (
    <table className="ghx-code-table allow-text-select">
      <tbody>
        {lines.map((line, idx) => {
          const tokens = useHighlight ? tokenizeCodeLine(line, ext) : null;
          return (
            <tr key={idx}>
              <td className="ghx-code-line-num">{idx + 1}</td>
              <td className="ghx-code-line-text">
                {tokens ? (
                  tokens.map((tok, tIdx) =>
                    tok.kind === 'plain' ? (
                      <Fragment key={tIdx}>{tok.text}</Fragment>
                    ) : (
                      <span key={tIdx} className={`ghx-tok-${tok.kind}`}>
                        {tok.text}
                      </span>
                    )
                  )
                ) : (
                  line || ' '
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function ExplorerRepoDetail({
  selectedRepo,
  explorerTab,
  branches,
  activeBranch,
  currentPath,
  contents,
  contentsLoading,
  contentsError,
  activeFile,
  fileLoading,
  fileMarkdownMode,
  treeStats,
  isStarred,
  isTogglingStar,
  commits,
  commitsLoading,
  commitsHasMore,
  issues,
  issuesState,
  issuesLoading,
  issuesHasMore,
  pulls,
  pullsState,
  pullsLoading,
  pullsHasMore,
  onNavigateRepos,
  onCopyClone,
  onToggleStar,
  onOpenEditRepo,
  onUseInUploader,
  onSwitchTab,
  onSwitchBranch,
  onNavigatePath,
  onOpenFile,
  onToggleMarkdownMode,
  onCopyCode,
  onCopySha,
  onLoadMoreCommits,
  onFilterIssues,
  onOpenCreateIssue,
  onLoadMoreIssues,
  onOpenIssueDetail,
  onFilterPulls,
  onLoadMorePulls,
  onOpenPullDetail,
}: ExplorerRepoDetailProps) {
  if (!selectedRepo) {
    return (
      <div className="ghx-glass-card ghx-state-box">
        <div className="ghx-state-icon">
          <Code2 size={24} />
        </div>
        <div className="ghx-state-title">Belum Ada Repository Dipilih</div>
        <p className="ghx-state-desc">
          Pilih salah satu repository dari daftar untuk menjelajahi struktur
          file, source code, commit, issue, dan pull request.
        </p>
        <button
          type="button"
          className="btn-ui btn-accent btn-sm"
          onClick={onNavigateRepos}
        >
          Pilih Repository
        </button>
      </div>
    );
  }

  const segments = currentPath ? currentPath.split('/').filter(Boolean) : [];
  const parentPath = segments.slice(0, -1).join('/');
  const linesCount = activeFile?.content
    ? activeFile.content.split('\n').length
    : 0;

  return (
    <div className="ghx-fade-in">
      <div className="ghx-glass-card ghx-repo-hero ghx-wave-host">
        <WaveBlobBackdrop variant="hero" />
        <div className="ghx-repo-hero-inner">
          <div className="ghx-repo-hero-top">
            <div>
              <div className="ghx-back-row">
                <button
                  type="button"
                  className="btn-ui btn-ghost btn-sm ghx-back-btn"
                  onClick={onNavigateRepos}
                >
                  <ArrowLeft size={15} /> Kembali ke Daftar
                </button>
              </div>
              <div className="ghx-repo-hero-title">
                <h2>{selectedRepo.full_name}</h2>
                <span
                  className={`ghx-badge ${selectedRepo.private ? 'ghx-badge-private' : 'ghx-badge-public'}`}
                >
                  {selectedRepo.private ? 'Private' : 'Public'}
                </span>
                {selectedRepo.fork && (
                  <span className="ghx-badge ghx-badge-fork">Fork</span>
                )}
                {selectedRepo.archived && (
                  <span className="ghx-badge ghx-badge-archived">
                    Archived
                  </span>
                )}
              </div>
              <p className="ghx-section-subtitle ghx-repo-hero-desc">
                {selectedRepo.description || 'Tidak ada deskripsi.'}
              </p>
            </div>

            <div className="ghx-repo-hero-actions">
              <button
                type="button"
                className={`btn-ui btn-sm ${isStarred ? 'ghx-btn-starred' : ''}`}
                disabled={isTogglingStar}
                onClick={onToggleStar}
                title={isStarred ? 'Hapus Star' : 'Beri Star'}
              >
                <Star
                  size={14}
                  fill={isStarred ? 'currentColor' : 'none'}
                />
                {isStarred ? 'Starred' : 'Star'}
              </button>
              <button
                type="button"
                className="btn-ui btn-sm"
                onClick={onCopyClone}
                title="Salin URL Clone HTTPS"
              >
                <Copy size={14} /> Clone HTTPS
              </button>
              <button
                type="button"
                className="btn-ui btn-sm"
                onClick={onOpenEditRepo}
              >
                <Edit3 size={14} /> Kelola Repo
              </button>
              {onUseInUploader && (
                <button
                  type="button"
                  className="btn-ui btn-sm"
                  onClick={() => onUseInUploader(selectedRepo, activeBranch)}
                  title="Gunakan repository ini sebagai target Batch Uploader"
                >
                  <Upload size={14} /> Upload ke Repo
                </button>
              )}
              <a
                href={selectedRepo.html_url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-ui btn-accent btn-sm"
              >
                <ExternalLink size={14} /> Buka di GitHub
              </a>
            </div>
          </div>

          {selectedRepo.topics && selectedRepo.topics.length > 0 && (
            <div className="ghx-repo-topics">
              {selectedRepo.topics.map((t) => (
                <span key={t} className="ghx-topic-tag">
                  {t}
                </span>
              ))}
            </div>
          )}

          <div className="ghx-repo-stats-strip">
            {selectedRepo.language && (
              <span className="ghx-repo-meta-item">
                <span
                  className="ghx-lang-dot"
                  style={{
                    backgroundColor: getLanguageColor(selectedRepo.language),
                  }}
                />
                {selectedRepo.language}
              </span>
            )}
            <span className="ghx-repo-meta-item">
              <Star size={14} />{' '}
              <strong>
                {formatExplorerNumber(selectedRepo.stargazers_count)}
              </strong>{' '}
              Stars
            </span>
            <span className="ghx-repo-meta-item">
              <GitFork size={14} />{' '}
              <strong>{formatExplorerNumber(selectedRepo.forks_count)}</strong>{' '}
              Forks
            </span>
            <span className="ghx-repo-meta-item">
              <AlertCircle size={14} />{' '}
              <strong>
                {formatExplorerNumber(selectedRepo.open_issues_count)}
              </strong>{' '}
              Open Issues
            </span>
            <span className="ghx-repo-meta-item">
              Ukuran:{' '}
              <strong>
                {formatExplorerBytes((selectedRepo.size || 0) * 1024)}
              </strong>
            </span>
            {selectedRepo.license?.name && (
              <span className="ghx-repo-meta-item">
                Lisensi: <strong>{selectedRepo.license.name}</strong>
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="ghx-explorer-tabs-bar">
        <div className="ghx-tab-pills" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={explorerTab === 'code'}
            className={`ghx-tab-pill ${explorerTab === 'code' ? 'active' : ''}`}
            onClick={() => onSwitchTab('code')}
          >
            <Code2 size={15} /> Code &amp; Files
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={explorerTab === 'commits'}
            className={`ghx-tab-pill ${explorerTab === 'commits' ? 'active' : ''}`}
            onClick={() => onSwitchTab('commits')}
          >
            <GitCommitHorizontal size={15} /> Commits
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={explorerTab === 'issues'}
            className={`ghx-tab-pill ${explorerTab === 'issues' ? 'active' : ''}`}
            onClick={() => onSwitchTab('issues')}
          >
            <AlertCircle size={15} /> Issues
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={explorerTab === 'pulls'}
            className={`ghx-tab-pill ${explorerTab === 'pulls' ? 'active' : ''}`}
            onClick={() => onSwitchTab('pulls')}
          >
            <GitPullRequest size={15} /> Pull Requests
          </button>
        </div>

        {(explorerTab === 'code' || explorerTab === 'commits') && (
          <div className="ghx-branch-selector-wrap">
            <span className="ghx-branch-label">
              <GitBranch size={15} /> Branch:
            </span>
            <select
              aria-label="Pilih branch"
              value={activeBranch}
              onChange={(e) => onSwitchBranch(e.target.value)}
            >
              {branches.length === 0 ? (
                <option value={activeBranch || selectedRepo.default_branch}>
                  {activeBranch || selectedRepo.default_branch}
                </option>
              ) : (
                branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))
              )}
            </select>
          </div>
        )}
      </div>

      {explorerTab === 'code' && (
        <div className="ghx-explorer-split">
          <div className="ghx-glass-card ghx-file-tree-card">
            <div className="ghx-breadcrumbs-bar">
              <div className="ghx-breadcrumbs-trail">
                <button
                  type="button"
                  className="ghx-crumb-btn"
                  onClick={() => onNavigatePath('')}
                >
                  {selectedRepo.name}
                </button>
                {segments.map((seg, i) => {
                  const subPath = segments.slice(0, i + 1).join('/');
                  return (
                    <Fragment key={subPath}>
                      <span className="ghx-crumb-sep">/</span>
                      <button
                        type="button"
                        className="ghx-crumb-btn"
                        onClick={() => onNavigatePath(subPath)}
                      >
                        {seg}
                      </button>
                    </Fragment>
                  );
                })}
              </div>
              {treeStats && treeStats.entryCount > 0 && (
                <span
                  className="ghx-badge ghx-badge-neutral ghx-tree-count-badge"
                  title={
                    treeStats.usedSubtreeFallback
                      ? 'Dimuat bertahap per subdirektori karena ukuran tree besar'
                      : 'Indeks Git Trees API aktif'
                  }
                >
                  {formatExplorerNumber(treeStats.entryCount)} item
                  {treeStats.usedSubtreeFallback ? ' · subtree' : ''}
                  {treeStats.truncated ? ' (100k+)' : ''}
                </span>
              )}
            </div>

            <div className="ghx-file-list">
              {contentsLoading ? (
                <div className="ghx-inline-status">
                  <RefreshCw size={16} className="ghx-spin" /> Memuat isi
                  direktori...
                </div>
              ) : contentsError ? (
                <div style={{ padding: 16 }}>
                  <div className="ghx-state-box" style={{ padding: '24px 12px' }}>
                    <div className="ghx-state-icon error">
                      <ShieldAlert size={20} />
                    </div>
                    <div className="ghx-state-title">Gagal Memuat Direktori</div>
                    <p className="ghx-state-desc">{contentsError}</p>
                  </div>
                </div>
              ) : contents.length === 0 ? (
                <div className="ghx-inline-status">
                  Direktori kosong atau repository belum memiliki commit.
                </div>
              ) : (
                <>
                  {segments.length > 0 && (
                    <button
                      type="button"
                      className="ghx-file-row"
                      onClick={() => onNavigatePath(parentPath)}
                    >
                      <span className="ghx-file-row-left">
                        <ArrowLeft size={15} />
                        <span>.. (Kembali)</span>
                      </span>
                    </button>
                  )}
                  {contents.map((item) => {
                    const isDir = item.type === 'dir';
                    const isActive = activeFile?.path === item.path;
                    return (
                      <button
                        key={item.path}
                        type="button"
                        className={`ghx-file-row ${isActive ? 'active' : ''}`}
                        onClick={() =>
                          isDir
                            ? onNavigatePath(item.path)
                            : onOpenFile(item.path)
                        }
                      >
                        <span className="ghx-file-row-left">
                          {isDir ? (
                            <Folder size={16} className="ghx-icon-folder" />
                          ) : (
                            <FileCode2 size={16} />
                          )}
                          <span className="ghx-truncate">{item.name}</span>
                        </span>
                        <span className="ghx-file-size">
                          {isDir ? '' : formatExplorerBytes(item.size)}
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </div>

          <div className="ghx-glass-card ghx-code-viewer-card">
            {fileLoading ? (
              <div className="ghx-inline-status" style={{ padding: 48 }}>
                <RefreshCw size={18} className="ghx-spin" /> Memuat isi file...
              </div>
            ) : !activeFile ? (
              <div className="ghx-state-box">
                <div className="ghx-state-icon">
                  <FileCode2 size={24} />
                </div>
                <div className="ghx-state-title">
                  Pilih File untuk Pratinjau
                </div>
                <p className="ghx-state-desc">
                  Klik salah satu file pada panel kiri untuk melihat source
                  code atau pratinjau konten.
                </p>
              </div>
            ) : (
              <>
                <div className="ghx-code-viewer-header">
                  <div className="ghx-code-file-info">
                    <FileCode2 size={16} />
                    <strong className="ghx-truncate">{activeFile.path}</strong>
                    <span className="ghx-badge ghx-badge-neutral">
                      {formatExplorerBytes(activeFile.size)}
                    </span>
                    {!activeFile.isImage && (
                      <span className="ghx-badge ghx-badge-neutral">
                        {formatExplorerNumber(linesCount)} baris
                      </span>
                    )}
                  </div>

                  <div className="ghx-code-viewer-actions">
                    {activeFile.isMarkdown && (
                      <button
                        type="button"
                        className="btn-ui btn-sm"
                        onClick={onToggleMarkdownMode}
                      >
                        {fileMarkdownMode === 'preview'
                          ? 'Lihat Raw'
                          : 'Pratinjau Markdown'}
                      </button>
                    )}
                    {!activeFile.isImage && (
                      <button
                        type="button"
                        className="btn-ui btn-sm"
                        onClick={onCopyCode}
                      >
                        <Copy size={14} /> Salin Kode
                      </button>
                    )}
                    {activeFile.htmlUrl && (
                      <a
                        href={activeFile.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-ui btn-ghost btn-sm"
                        title="Lihat di GitHub"
                      >
                        <ExternalLink size={14} />
                      </a>
                    )}
                  </div>
                </div>

                <div className="ghx-code-scroll">
                  {activeFile.isImage ? (
                    <div className="ghx-image-preview-wrap">
                      <img
                        src={activeFile.downloadUrl}
                        alt={activeFile.name}
                        referrerPolicy="no-referrer"
                      />
                    </div>
                  ) : activeFile.isMarkdown &&
                    fileMarkdownMode === 'preview' ? (
                    <ExplorerMarkdown content={activeFile.content} />
                  ) : (
                    <CodeTable
                      content={activeFile.content || ''}
                      filename={activeFile.name}
                    />
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {explorerTab === 'commits' && (
        <div className="ghx-glass-card">
          {commitsLoading && commits.length === 0 ? (
            <div className="ghx-state-box">Memuat riwayat commit...</div>
          ) : commits.length === 0 ? (
            <div className="ghx-state-box">
              <div className="ghx-state-icon">
                <GitCommitHorizontal size={24} />
              </div>
              <div className="ghx-state-title">Belum Ada Commit</div>
              <p className="ghx-state-desc">
                Branch ini belum memiliki riwayat commit.
              </p>
            </div>
          ) : (
            <>
              <div className="ghx-timeline-list">
                {commits.map((c) => {
                  const headline = (c.commit?.message || '').split('\n')[0];
                  const shaShort = (c.sha || '').slice(0, 7);
                  const authorName =
                    c.commit?.author?.name || c.author?.login || 'Unknown';
                  const avatar = c.author?.avatar_url;
                  return (
                    <div key={c.sha} className="ghx-timeline-item">
                      <div className="ghx-timeline-main">
                        {avatar ? (
                          <img
                            src={avatar}
                            alt={authorName}
                            referrerPolicy="no-referrer"
                            className="ghx-timeline-avatar"
                          />
                        ) : (
                          <div className="ghx-timeline-avatar ghx-avatar-fallback">
                            <User size={15} />
                          </div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div className="ghx-timeline-title">{headline}</div>
                          <div className="ghx-timeline-meta">
                            <strong>{authorName}</strong>
                            <span>
                              · {timeAgo(c.commit?.author?.date)} (
                              {formatExplorerDate(c.commit?.author?.date)})
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="ghx-timeline-actions">
                        <button
                          type="button"
                          className="btn-ui btn-sm ghx-mono"
                          onClick={() => onCopySha(c.sha)}
                        >
                          {shaShort}
                        </button>
                        <a
                          href={c.html_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ghx-icon-btn"
                          title="Lihat commit di GitHub"
                        >
                          <ExternalLink size={14} />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
              {commitsHasMore && (
                <div className="ghx-load-more-bar">
                  <button
                    type="button"
                    className="btn-ui btn-sm"
                    disabled={commitsLoading}
                    onClick={onLoadMoreCommits}
                  >
                    {commitsLoading ? 'Memuat...' : 'Muat Commit Lainnya'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {explorerTab === 'issues' && (
        <div className="ghx-tab-stack">
          <div className="ghx-filter-header">
            <div className="ghx-tab-pills">
              {(['open', 'closed', 'all'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`ghx-tab-pill ${issuesState === st ? 'active' : ''}`}
                  onClick={() => onFilterIssues(st)}
                >
                  {st === 'open' ? 'Open' : st === 'closed' ? 'Closed' : 'Semua'}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn-ui btn-accent btn-sm"
              onClick={onOpenCreateIssue}
            >
              <Plus size={15} /> Buat Issue Baru
            </button>
          </div>

          {issuesLoading && issues.length === 0 ? (
            <div className="ghx-glass-card ghx-state-box">
              Memuat daftar issue...
            </div>
          ) : issues.length === 0 ? (
            <div className="ghx-glass-card ghx-state-box">
              <div className="ghx-state-icon">
                <AlertCircle size={24} />
              </div>
              <div className="ghx-state-title">Tidak Ada Issue</div>
              <p className="ghx-state-desc">
                Tidak ditemukan issue dengan status &ldquo;{issuesState}&rdquo;.
              </p>
            </div>
          ) : (
            <div className="ghx-glass-card">
              <div className="ghx-timeline-list">
                {issues.map((iss) => (
                  <div
                    key={iss.id}
                    role="button"
                    tabIndex={0}
                    className="ghx-timeline-item ghx-clickable"
                    onClick={() => onOpenIssueDetail(iss)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenIssueDetail(iss);
                      }
                    }}
                  >
                    <div className="ghx-timeline-main">
                      <div
                        style={{
                          color:
                            iss.state === 'open'
                              ? 'var(--success-fg)'
                              : 'var(--danger-fg)',
                          marginTop: 2,
                        }}
                      >
                        <AlertCircle size={18} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="ghx-timeline-title">
                          #{iss.number} {iss.title}
                        </div>
                        <div className="ghx-timeline-meta">
                          <span
                            className={`ghx-badge ${iss.state === 'open' ? 'ghx-badge-open' : 'ghx-badge-closed'}`}
                          >
                            {iss.state}
                          </span>
                          <span>
                            oleh <strong>{iss.user?.login || ''}</strong>
                          </span>
                          <span>· {timeAgo(iss.created_at)}</span>
                          <span>
                            · {formatExplorerNumber(iss.comments)} komentar
                          </span>
                          {(iss.labels || []).map((l) => (
                            <span
                              key={l.name}
                              className="ghx-badge"
                              style={{
                                backgroundColor: `#${l.color}22`,
                                color: `#${l.color}`,
                                borderColor: `#${l.color}44`,
                              }}
                            >
                              {l.name}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                    <a
                      href={iss.html_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ghx-icon-btn"
                      onClick={(e) => e.stopPropagation()}
                      title="Buka di GitHub"
                    >
                      <ExternalLink size={14} />
                    </a>
                  </div>
                ))}
              </div>
              {issuesHasMore && (
                <div className="ghx-load-more-bar">
                  <button
                    type="button"
                    className="btn-ui btn-sm"
                    disabled={issuesLoading}
                    onClick={onLoadMoreIssues}
                  >
                    {issuesLoading ? 'Memuat...' : 'Muat Issue Lainnya'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {explorerTab === 'pulls' && (
        <div className="ghx-tab-stack">
          <div className="ghx-filter-header">
            <div className="ghx-tab-pills">
              {(['open', 'closed', 'all'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`ghx-tab-pill ${pullsState === st ? 'active' : ''}`}
                  onClick={() => onFilterPulls(st)}
                >
                  {st === 'open'
                    ? 'Open'
                    : st === 'closed'
                      ? 'Closed / Merged'
                      : 'Semua'}
                </button>
              ))}
            </div>
          </div>

          {pullsLoading && pulls.length === 0 ? (
            <div className="ghx-glass-card ghx-state-box">
              Memuat pull requests...
            </div>
          ) : pulls.length === 0 ? (
            <div className="ghx-glass-card ghx-state-box">
              <div className="ghx-state-icon">
                <GitPullRequest size={24} />
              </div>
              <div className="ghx-state-title">Tidak Ada Pull Request</div>
              <p className="ghx-state-desc">
                Tidak ditemukan pull request dengan status &ldquo;{pullsState}
                &rdquo;.
              </p>
            </div>
          ) : (
            <div className="ghx-glass-card">
              <div className="ghx-timeline-list">
                {pulls.map((pr) => {
                  const isMerged = Boolean(pr.merged_at);
                  const badgeClass = isMerged
                    ? 'ghx-badge-merged'
                    : pr.state === 'open'
                      ? 'ghx-badge-open'
                      : 'ghx-badge-closed';
                  const stateLabel = isMerged ? 'Merged' : pr.state;
                  return (
                    <div
                      key={pr.id}
                      role="button"
                      tabIndex={0}
                      className="ghx-timeline-item ghx-clickable"
                      onClick={() => onOpenPullDetail(pr)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenPullDetail(pr);
                        }
                      }}
                    >
                      <div className="ghx-timeline-main">
                        <div
                          style={{
                            color: isMerged
                              ? 'var(--purple-fg)'
                              : pr.state === 'open'
                                ? 'var(--success-fg)'
                                : 'var(--danger-fg)',
                            marginTop: 2,
                          }}
                        >
                          <GitPullRequest size={18} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="ghx-timeline-title">
                            #{pr.number} {pr.title}
                          </div>
                          <div className="ghx-timeline-meta">
                            <span className={`ghx-badge ${badgeClass}`}>
                              {stateLabel}
                            </span>
                            {pr.draft && (
                              <span className="ghx-badge ghx-badge-neutral">
                                Draft
                              </span>
                            )}
                            <span
                              className="ghx-mono"
                              style={{ fontSize: '0.75rem' }}
                            >
                              {pr.head?.ref || ''} → {pr.base?.ref || ''}
                            </span>
                            <span>
                              oleh <strong>{pr.user?.login || ''}</strong>
                            </span>
                            <span>· {timeAgo(pr.updated_at)}</span>
                          </div>
                        </div>
                      </div>
                      <a
                        href={pr.html_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ghx-icon-btn"
                        onClick={(e) => e.stopPropagation()}
                        title="Buka di GitHub"
                      >
                        <ExternalLink size={14} />
                      </a>
                    </div>
                  );
                })}
              </div>
              {pullsHasMore && (
                <div className="ghx-load-more-bar">
                  <button
                    type="button"
                    className="btn-ui btn-sm"
                    disabled={pullsLoading}
                    onClick={onLoadMorePulls}
                  >
                    {pullsLoading ? 'Memuat...' : 'Muat PR Lainnya'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
