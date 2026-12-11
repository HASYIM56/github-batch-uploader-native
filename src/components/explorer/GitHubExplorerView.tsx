import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Code2,
  Github,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeft,
  RefreshCw,
  Search,
  User,
} from 'lucide-react';
import {
  buildDirectoryIndexFromTree,
  explorerApi,
  type DirectoryIndexMap,
  type ExplorerBranch,
  type ExplorerCommit,
  type ExplorerContentItem,
  type ExplorerIssue,
  type ExplorerMetaCallbacks,
  type ExplorerPull,
  type ExplorerRepo,
  type ExplorerUser,
} from '../../core/githubExplorerApi';
import {
  copyToClipboard,
  decodeBase64Utf8,
  EXPLORER_CONFIG,
  getLanguageColor,
  isImageFile,
  isMarkdownFile,
} from '../../core/explorerUtils';
import type { RateLimitInfo } from '../../core/types';
import { ExplorerDashboard } from './ExplorerDashboard';
import { ExplorerLoginView } from './ExplorerLoginView';
import { ExplorerModals, type ExplorerModalState } from './ExplorerModals';
import { ExplorerProfile } from './ExplorerProfile';
import {
  ExplorerRepoDetail,
  type ExplorerActiveFile,
  type ExplorerTab,
} from './ExplorerRepoDetail';
import {
  ExplorerRepos,
  type ExplorerRepoFilters,
} from './ExplorerRepos';

type ExplorerRoute = 'dashboard' | 'repos' | 'explorer' | 'profile';

const ROUTE_TITLES: Record<ExplorerRoute, string> = {
  dashboard: 'Dashboard Overview',
  repos: 'Daftar Repository',
  explorer: 'Repository Explorer',
  profile: 'Profil & Keamanan API',
};

interface GitHubExplorerViewProps {
  uploaderPat: string;
  rateLimit: RateLimitInfo;
  isNativeAndroid: boolean;
  onRateLimitUpdate: (info: RateLimitInfo) => void;
  onShowToast: (
    message: string,
    type?: 'info' | 'success' | 'error' | 'warning'
  ) => void;
  onUseRepoInUploader?: (params: {
    owner: string;
    repo: string;
    branch: string;
    isPrivate: boolean;
    token: string;
  }) => void;
}

export function GitHubExplorerView({
  uploaderPat,
  rateLimit,
  isNativeAndroid,
  onRateLimitUpdate,
  onShowToast,
  onUseRepoInUploader,
}: GitHubExplorerViewProps) {
  // Authentication & Session
  const [token, setToken] = useState('');
  const [authenticated, setAuthenticated] = useState(false);
  const [user, setUser] = useState<ExplorerUser | null>(null);
  const [scopes, setScopes] = useState<string[]>([]);
  const [hasExplicitlyLoggedOut, setHasExplicitlyLoggedOut] = useState(false);

  // Shell navigation
  const [currentRoute, setCurrentRoute] = useState<ExplorerRoute>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Repositories list
  const [repos, setRepos] = useState<ExplorerRepo[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposLoadProgress, setReposLoadProgress] = useState('');
  const [reposError, setReposError] = useState<string | null>(null);
  const [filters, setFilters] = useState<ExplorerRepoFilters>({
    query: '',
    visibility: 'all',
    language: 'all',
    sort: 'updated',
    viewMode: 'grid',
    page: 1,
    pageSize: EXPLORER_CONFIG.PAGE_SIZE_DEFAULT,
  });

  // Repository Detail & Code Browser
  const [selectedRepo, setSelectedRepo] = useState<ExplorerRepo | null>(null);
  const [explorerTab, setExplorerTab] = useState<ExplorerTab>('code');
  const [branches, setBranches] = useState<ExplorerBranch[]>([]);
  const [activeBranch, setActiveBranch] = useState('');
  const [currentPath, setCurrentPath] = useState('');
  const [contents, setContents] = useState<ExplorerContentItem[]>([]);
  const [contentsLoading, setContentsLoading] = useState(false);
  const [contentsError, setContentsError] = useState<string | null>(null);

  const [activeFile, setActiveFile] = useState<ExplorerActiveFile | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileMarkdownMode, setFileMarkdownMode] = useState<'preview' | 'raw'>(
    'preview'
  );
  const [treeStats, setTreeStats] = useState<{
    entryCount: number;
    truncated: boolean;
    usedSubtreeFallback: boolean;
  } | null>(null);
  const [isStarred, setIsStarred] = useState(false);
  const [isTogglingStar, setIsTogglingStar] = useState(false);

  const dirIndexCacheRef = useRef<
    Map<
      string,
      {
        dirIndex: DirectoryIndexMap;
        truncated: boolean;
        entryCount: number;
        usedSubtreeFallback: boolean;
      }
    >
  >(new Map());

  // Commits, Issues, Pulls
  const [commits, setCommits] = useState<ExplorerCommit[]>([]);
  const [commitsPage, setCommitsPage] = useState(1);
  const [commitsLoading, setCommitsLoading] = useState(false);
  const [commitsHasMore, setCommitsHasMore] = useState(false);

  const [issues, setIssues] = useState<ExplorerIssue[]>([]);
  const [issuesState, setIssuesState] = useState<'open' | 'closed' | 'all'>(
    'open'
  );
  const [issuesPage, setIssuesPage] = useState(1);
  const [issuesLoading, setIssuesLoading] = useState(false);
  const [issuesHasMore, setIssuesHasMore] = useState(false);

  const [pulls, setPulls] = useState<ExplorerPull[]>([]);
  const [pullsState, setPullsState] = useState<'open' | 'closed' | 'all'>(
    'open'
  );
  const [pullsPage, setPullsPage] = useState(1);
  const [pullsLoading, setPullsLoading] = useState(false);
  const [pullsHasMore, setPullsHasMore] = useState(false);

  // Modals
  const [modal, setModal] = useState<ExplorerModalState>({ type: 'none' });

  const autoConnectAttemptedRef = useRef(false);

  const metaCallbacks: ExplorerMetaCallbacks = useMemo(
    () => ({
      onRateLimit: onRateLimitUpdate,
      onScopes: setScopes,
    }),
    [onRateLimitUpdate]
  );

  const loadAllRepos = useCallback(
    async (activeToken: string) => {
      if (!activeToken.trim()) return;
      setReposLoading(true);
      setReposError(null);
      setReposLoadProgress('Menghubungi GitHub API...');
      try {
        const list = await explorerApi.fetchAllRepositories(
          activeToken,
          (msg) => setReposLoadProgress(msg),
          metaCallbacks
        );
        setRepos(list);
        setReposLoading(false);
        setReposLoadProgress('');
        onShowToast(
          `Data Diperbarui: ${list.length} repository berhasil dimuat.`,
          'success'
        );
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Gagal memuat repository.';
        setReposLoading(false);
        setReposError(msg);
        onShowToast(`Gagal memuat repository: ${msg}`, 'error');
      }
    },
    [metaCallbacks, onShowToast]
  );

  const handleLogin = useCallback(
    async (rawToken: string) => {
      const clean = rawToken.trim();
      const userData = await explorerApi.validateAndGetUser(
        clean,
        metaCallbacks
      );
      setToken(clean);
      setUser(userData);
      setAuthenticated(true);
      setHasExplicitlyLoggedOut(false);
      setCurrentRoute('dashboard');
      onShowToast(
        `Autentikasi Berhasil — Selamat datang, ${userData.name || userData.login}`,
        'success'
      );
      await loadAllRepos(clean);
    },
    [loadAllRepos, metaCallbacks, onShowToast]
  );

  // Seamless auto-hydration if user already entered a PAT in Workspace Upload
  useEffect(() => {
    if (
      authenticated ||
      hasExplicitlyLoggedOut ||
      autoConnectAttemptedRef.current
    ) {
      return;
    }
    const cleanUploaderPat = uploaderPat.trim();
    if (!cleanUploaderPat) return;
    autoConnectAttemptedRef.current = true;
    handleLogin(cleanUploaderPat).catch(() => {
      // If uploader token is invalid/incomplete, let user authenticate on Login view
    });
  }, [authenticated, handleLogin, hasExplicitlyLoggedOut, uploaderPat]);

  const handleLogout = () => {
    setToken('');
    setAuthenticated(false);
    setUser(null);
    setScopes([]);
    setRepos([]);
    setSelectedRepo(null);
    setActiveFile(null);
    setTreeStats(null);
    dirIndexCacheRef.current.clear();
    setCommits([]);
    setIssues([]);
    setPulls([]);
    setCurrentRoute('dashboard');
    setHasExplicitlyLoggedOut(true);
    onShowToast('Sesi Explorer diakhiri dan token dihapus.', 'info');
  };

  const openFile = useCallback(
    async (
      path: string,
      repoOverride?: ExplorerRepo,
      branchOverride?: string
    ) => {
      const targetRepo = repoOverride || selectedRepo;
      const targetBranch = branchOverride || activeBranch;
      if (!targetRepo || !token) return;
      const [owner, name] = targetRepo.full_name.split('/');

      setFileLoading(true);
      try {
        const fileRes = await explorerApi.fetchContents(
          token,
          owner,
          name,
          path,
          targetBranch,
          metaCallbacks
        );
        const file = Array.isArray(fileRes) ? fileRes[0] : fileRes;
        const isImg = isImageFile(file.name);
        const isMd = isMarkdownFile(file.name);
        let decoded = '';

        if (!isImg) {
          if (file.content) {
            decoded = decodeBase64Utf8(file.content);
          } else if (file.download_url) {
            const res = await fetch(file.download_url);
            decoded = await res.text();
          }
        }

        setFileLoading(false);
        setFileMarkdownMode('preview');
        setActiveFile({
          name: file.name,
          path: file.path,
          size: file.size || decoded.length,
          content: decoded,
          isImage: isImg,
          isMarkdown: isMd,
          downloadUrl: file.download_url || '',
          htmlUrl: file.html_url || '',
        });
      } catch (err) {
        setFileLoading(false);
        const msg =
          err instanceof Error ? err.message : 'Gagal membuka file.';
        onShowToast(`Gagal Membuka File: ${msg}`, 'error');
      }
    },
    [activeBranch, metaCallbacks, onShowToast, selectedRepo, token]
  );

  const loadDirectory = useCallback(
    async (
      path: string,
      refOverride?: string,
      autoOpenReadme = false,
      repoOverride?: ExplorerRepo,
      branchCommitShaOverride?: string
    ) => {
      const targetRepo = repoOverride || selectedRepo;
      if (!targetRepo || !token) return;
      const [owner, name] = targetRepo.full_name.split('/');
      const ref = refOverride || activeBranch;
      const cleanDir = path.replace(/^\/+|\/+$/g, '');
      const cacheKey = `${targetRepo.full_name}@${ref}`;

      setCurrentPath(cleanDir);
      setContentsLoading(true);
      setContentsError(null);
      try {
        let cached = dirIndexCacheRef.current.get(cacheKey);
        if (!cached && ref) {
          try {
            const treeSha = branchCommitShaOverride || ref;
            const treeRes = await explorerApi.fetchRepoTree(
              token,
              owner,
              name,
              treeSha,
              metaCallbacks
            );
            const dirIndex = buildDirectoryIndexFromTree(treeRes.tree);
            cached = {
              dirIndex,
              truncated: treeRes.truncated,
              entryCount: treeRes.entryCount,
              usedSubtreeFallback: treeRes.usedSubtreeFallback,
            };
            dirIndexCacheRef.current.set(cacheKey, cached);
          } catch {
            // Fall back smoothly to /contents API if tree fetch is unsupported (e.g. empty repo)
          }
        }

        let list: ExplorerContentItem[] | undefined;
        if (cached && (!cached.truncated || cached.dirIndex.has(cleanDir))) {
          setTreeStats({
            entryCount: cached.entryCount,
            truncated: cached.truncated,
            usedSubtreeFallback: cached.usedSubtreeFallback,
          });
          list = cached.dirIndex.get(cleanDir);
          if (!list && cleanDir === '') {
            list = [];
          }
        } else {
          setTreeStats(
            cached
              ? {
                  entryCount: cached.entryCount,
                  truncated: cached.truncated,
                  usedSubtreeFallback: cached.usedSubtreeFallback,
                }
              : null
          );
        }

        if (!list) {
          const data = await explorerApi.fetchContents(
            token,
            owner,
            name,
            cleanDir,
            ref,
            metaCallbacks
          );
          list = Array.isArray(data) ? [...data] : [data];
          list.sort((a, b) => {
            if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
            return a.name.localeCompare(b.name);
          });
        }

        setContents(list);
        setContentsLoading(false);

        if (autoOpenReadme) {
          const readme = list.find(
            (f) => f.type === 'file' && /^readme\.md$/i.test(f.name)
          );
          if (readme) {
            await openFile(readme.path, targetRepo, ref);
          }
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Gagal memuat direktori.';
        setContents([]);
        setContentsLoading(false);
        setContentsError(msg);
      }
    },
    [activeBranch, metaCallbacks, openFile, selectedRepo, token]
  );

  const openRepo = useCallback(
    async (fullName: string, repoListOverride?: ExplorerRepo[]) => {
      const sourceList = repoListOverride || repos;
      const repo = sourceList.find((r) => r.full_name === fullName);
      if (!repo || !token) return;

      setMobileDrawerOpen(false);
      setCurrentRoute('explorer');
      setSelectedRepo(repo);
      setExplorerTab('code');
      setBranches([]);
      setActiveBranch(repo.default_branch || 'main');
      setCurrentPath('');
      setContents([]);
      setContentsLoading(true);
      setContentsError(null);
      setActiveFile(null);
      setTreeStats(null);
      setCommits([]);
      setCommitsPage(1);
      setIssues([]);
      setIssuesPage(1);
      setPulls([]);
      setPullsPage(1);
      setIsStarred(false);

      const [owner, name] = repo.full_name.split('/');
      try {
        const [branchList, starred] = await Promise.all([
          explorerApi.fetchBranches(token, owner, name, metaCallbacks),
          explorerApi.isStarred(token, owner, name, metaCallbacks),
        ]);
        const defaultBranch = branchList.some(
          (b) => b.name === repo.default_branch
        )
          ? repo.default_branch
          : branchList[0]?.name || repo.default_branch || 'main';
        const matchedBranchObj = branchList.find((b) => b.name === defaultBranch);
        setBranches(branchList);
        setActiveBranch(defaultBranch);
        setIsStarred(starred);
        await loadDirectory('', defaultBranch, true, repo, matchedBranchObj?.commit?.sha);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Gagal membuka repository.';
        setContentsLoading(false);
        setContentsError(msg);
      }
    },
    [loadDirectory, metaCallbacks, repos, token]
  );

  const loadCommits = useCallback(
    async (page = 1, reset = false, branchOverride?: string) => {
      if (!selectedRepo || !token) return;
      const [owner, name] = selectedRepo.full_name.split('/');
      const sha = branchOverride ?? activeBranch;
      setCommitsLoading(true);
      try {
        const { items, hasMore } = await explorerApi.fetchCommits(
          token,
          owner,
          name,
          sha,
          page,
          metaCallbacks
        );
        setCommits((prev) => (reset ? items : [...prev, ...items]));
        setCommitsPage(page);
        setCommitsHasMore(hasMore);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Gagal memuat commits.';
        onShowToast(`Gagal Memuat Commits: ${msg}`, 'error');
      } finally {
        setCommitsLoading(false);
      }
    },
    [activeBranch, metaCallbacks, onShowToast, selectedRepo, token]
  );

  const loadIssues = useCallback(
    async (
      stateFilter: 'open' | 'closed' | 'all' = 'open',
      page = 1,
      reset = false
    ) => {
      if (!selectedRepo || !token) return;
      const [owner, name] = selectedRepo.full_name.split('/');
      setIssuesLoading(true);
      setIssuesState(stateFilter);
      try {
        const { items, hasMore } = await explorerApi.fetchIssues(
          token,
          owner,
          name,
          stateFilter,
          page,
          metaCallbacks
        );
        setIssues((prev) => (reset ? items : [...prev, ...items]));
        setIssuesPage(page);
        setIssuesHasMore(hasMore);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Gagal memuat issues.';
        onShowToast(`Gagal Memuat Issues: ${msg}`, 'error');
      } finally {
        setIssuesLoading(false);
      }
    },
    [metaCallbacks, onShowToast, selectedRepo, token]
  );

  const loadPulls = useCallback(
    async (
      stateFilter: 'open' | 'closed' | 'all' = 'open',
      page = 1,
      reset = false
    ) => {
      if (!selectedRepo || !token) return;
      const [owner, name] = selectedRepo.full_name.split('/');
      setPullsLoading(true);
      setPullsState(stateFilter);
      try {
        const { items, hasMore } = await explorerApi.fetchPulls(
          token,
          owner,
          name,
          stateFilter,
          page,
          metaCallbacks
        );
        setPulls((prev) => (reset ? items : [...prev, ...items]));
        setPullsPage(page);
        setPullsHasMore(hasMore);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Gagal memuat pull requests.';
        onShowToast(`Gagal Memuat Pull Requests: ${msg}`, 'error');
      } finally {
        setPullsLoading(false);
      }
    },
    [metaCallbacks, onShowToast, selectedRepo, token]
  );

  const handleSwitchExplorerTab = async (tab: ExplorerTab) => {
    setExplorerTab(tab);
    if (tab === 'commits' && commits.length === 0) {
      await loadCommits(1, true);
    }
    if (tab === 'issues' && issues.length === 0) {
      await loadIssues(issuesState, 1, true);
    }
    if (tab === 'pulls' && pulls.length === 0) {
      await loadPulls(pullsState, 1, true);
    }
  };

  const handleSwitchBranch = async (branchName: string) => {
    setActiveBranch(branchName);
    setActiveFile(null);
    setTreeStats(null);
    setCommits([]);
    setCommitsPage(1);
    const branchSha = branches.find((b) => b.name === branchName)?.commit?.sha;
    if (explorerTab === 'code') {
      await loadDirectory('', branchName, true, undefined, branchSha);
    } else if (explorerTab === 'commits') {
      await loadCommits(1, true, branchName);
    }
  };

  const handleToggleStar = async () => {
    if (!selectedRepo || !token || isTogglingStar) return;
    const [owner, name] = selectedRepo.full_name.split('/');
    const targetStar = !isStarred;
    setIsTogglingStar(true);
    try {
      await explorerApi.setStarred(
        token,
        owner,
        name,
        targetStar,
        metaCallbacks
      );
      setIsStarred(targetStar);
      const delta = targetStar ? 1 : -1;
      setSelectedRepo((prev) =>
        prev
          ? {
              ...prev,
              stargazers_count: Math.max(0, prev.stargazers_count + delta),
            }
          : prev
      );
      setRepos((prev) =>
        prev.map((r) =>
          r.id === selectedRepo.id
            ? {
                ...r,
                stargazers_count: Math.max(0, r.stargazers_count + delta),
              }
            : r
        )
      );
      onShowToast(
        targetStar
          ? `Memberikan star ke ${selectedRepo.name}`
          : `Star dihapus dari ${selectedRepo.name}`,
        'success'
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal mengubah status star.';
      onShowToast(msg, 'error');
    } finally {
      setIsTogglingStar(false);
    }
  };

  if (!authenticated) {
    return (
      <ExplorerLoginView
        uploaderPat={uploaderPat}
        isNativeAndroid={isNativeAndroid}
        onLogin={handleLogin}
      />
    );
  }

  const pinnedRepos = repos.slice(0, 5);
  const limit = rateLimit.limit ?? 5000;
  const remaining = rateLimit.remaining ?? limit;
  const ratePct = limit > 0 ? remaining / limit : 1;
  const rateDotClass =
    ratePct < 0.15 ? 'danger' : ratePct < 0.4 ? 'warn' : '';

  return (
    <div className="ghx-app-shell">
      {mobileDrawerOpen && (
        <div
          className="ghx-sidebar-backdrop"
          onClick={() => setMobileDrawerOpen(false)}
        />
      )}

      <aside
        className={`ghx-sidebar ${sidebarCollapsed ? 'collapsed' : ''} ${mobileDrawerOpen ? 'mobile-open' : ''}`}
      >
        <div className="ghx-sidebar-header">
          <div className="ghx-brand">
            <div className="ghx-brand-logo" aria-hidden="true">
              <Github size={20} />
            </div>
            <div className="ghx-brand-text">
              <span className="ghx-brand-title">GitHub Explorer</span>
              <span className="ghx-brand-subtitle">Repository &amp; Branch Manager</span>
            </div>
          </div>
          <button
            type="button"
            className="btn-ui btn-ghost ghx-desktop-collapse-btn"
            onClick={() => setSidebarCollapsed((c) => !c)}
            title="Ciutkan Sidebar"
            aria-label="Ciutkan Sidebar"
          >
            <PanelLeft size={18} />
          </button>
        </div>

        <nav className="ghx-sidebar-nav" aria-label="Navigasi Explorer">
          <button
            type="button"
            className={`ghx-nav-item ${currentRoute === 'dashboard' ? 'active' : ''}`}
            aria-current={currentRoute === 'dashboard' ? 'page' : undefined}
            onClick={() => {
              setMobileDrawerOpen(false);
              setCurrentRoute('dashboard');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <LayoutDashboard size={18} />
            <span className="ghx-nav-label">Dashboard</span>
          </button>

          <button
            type="button"
            className={`ghx-nav-item ${currentRoute === 'repos' ? 'active' : ''}`}
            aria-current={currentRoute === 'repos' ? 'page' : undefined}
            onClick={() => {
              setMobileDrawerOpen(false);
              setCurrentRoute('repos');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <BookOpen size={18} />
            <span className="ghx-nav-label">Repositories</span>
            <span className="ghx-nav-badge ghx-nav-label">{repos.length}</span>
          </button>

          <button
            type="button"
            className={`ghx-nav-item ${currentRoute === 'explorer' ? 'active' : ''}`}
            aria-current={currentRoute === 'explorer' ? 'page' : undefined}
            onClick={() => {
              setMobileDrawerOpen(false);
              setCurrentRoute('explorer');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <Code2 size={18} />
            <span className="ghx-nav-label">Explorer</span>
          </button>

          <button
            type="button"
            className={`ghx-nav-item ${currentRoute === 'profile' ? 'active' : ''}`}
            aria-current={currentRoute === 'profile' ? 'page' : undefined}
            onClick={() => {
              setMobileDrawerOpen(false);
              setCurrentRoute('profile');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <User size={18} />
            <span className="ghx-nav-label">Profil &amp; API</span>
          </button>

          {pinnedRepos.length > 0 && (
            <>
              <div className="ghx-sidebar-section-title">Akses Cepat</div>
              <div className="ghx-sidebar-pinned-list">
                {pinnedRepos.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className={`ghx-pinned-repo-btn ${selectedRepo?.id === r.id && currentRoute === 'explorer' ? 'active' : ''}`}
                    title={r.full_name}
                    onClick={() => openRepo(r.full_name)}
                  >
                    <span
                      className="ghx-lang-dot"
                      style={{ backgroundColor: getLanguageColor(r.language) }}
                    />
                    <span className="ghx-truncate">{r.name}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </nav>

        <div className="ghx-sidebar-footer">
          <div className="ghx-sidebar-user">
            <img
              src={user?.avatar_url || ''}
              alt={user?.login || ''}
              referrerPolicy="no-referrer"
              className="ghx-sidebar-avatar"
            />
            <div className="ghx-sidebar-user-meta">
              <div className="ghx-sidebar-user-name ghx-truncate">
                {user?.name || user?.login || ''}
              </div>
              <div className="ghx-sidebar-user-login ghx-truncate">
                @{user?.login || ''}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn-ui btn-ghost"
            onClick={handleLogout}
            title="Keluar"
            aria-label="Keluar"
          >
            <LogOut size={17} />
          </button>
        </div>
      </aside>

      <div className="ghx-main-wrapper">
        <header className="ghx-topbar">
          <div className="ghx-topbar-left">
            <button
              type="button"
              className="ghx-icon-btn ghx-mobile-menu-btn"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Buka menu Explorer"
            >
              <Menu size={18} />
            </button>
            <div className="ghx-topbar-title-group">
              <h2 className="ghx-topbar-page-title ghx-truncate">
                {currentRoute === 'explorer' && selectedRepo
                  ? selectedRepo.name
                  : ROUTE_TITLES[currentRoute]}
              </h2>
            </div>
          </div>

          <div className="ghx-topbar-right">
            <div className="ghx-topbar-search">
              <Search size={15} />
              <input
                type="text"
                value={filters.query}
                onChange={(e) => {
                  const query = e.target.value;
                  setCurrentRoute('repos');
                  setFilters((prev) => ({ ...prev, query, page: 1 }));
                }}
                placeholder="Cari cepat repository..."
                aria-label="Cari cepat repository"
              />
            </div>

            <div className="ghx-rate-pill" title="Sisa Kuota GitHub API">
              <span className={`ghx-rate-dot ${rateDotClass}`} />
              <span className="ghx-rate-label">API:</span>
              <strong className="ghx-tabular">{remaining}</strong>
            </div>

            <button
              type="button"
              className="ghx-icon-btn"
              onClick={() => loadAllRepos(token)}
              title="Refresh Data"
              aria-label="Refresh Data"
            >
              <RefreshCw
                size={17}
                className={reposLoading ? 'ghx-spin' : ''}
              />
            </button>
          </div>
        </header>

        <main className="ghx-main-content">
          {currentRoute === 'dashboard' && (
            <ExplorerDashboard
              user={user}
              repos={repos}
              reposLoading={reposLoading}
              reposLoadProgress={reposLoadProgress}
              reposError={reposError}
              onRefresh={() => loadAllRepos(token)}
              onNavigateRepos={() => setCurrentRoute('repos')}
              onOpenCreateRepo={() => setModal({ type: 'createRepo' })}
              onOpenRepo={(fullName) => openRepo(fullName)}
            />
          )}

          {currentRoute === 'repos' && (
            <ExplorerRepos
              repos={repos}
              reposLoading={reposLoading}
              reposLoadProgress={reposLoadProgress}
              reposError={reposError}
              filters={filters}
              onUpdateFilters={(patch) =>
                setFilters((prev) => ({ ...prev, ...patch }))
              }
              onRefresh={() => loadAllRepos(token)}
              onOpenCreateRepo={() => setModal({ type: 'createRepo' })}
              onOpenRepo={(fullName) => openRepo(fullName)}
            />
          )}

          {currentRoute === 'explorer' && (
            <ExplorerRepoDetail
              selectedRepo={selectedRepo}
              explorerTab={explorerTab}
              branches={branches}
              activeBranch={activeBranch}
              currentPath={currentPath}
              contents={contents}
              contentsLoading={contentsLoading}
              contentsError={contentsError}
              activeFile={activeFile}
              fileLoading={fileLoading}
              fileMarkdownMode={fileMarkdownMode}
              treeStats={treeStats}
              isStarred={isStarred}
              isTogglingStar={isTogglingStar}
              commits={commits}
              commitsLoading={commitsLoading}
              commitsHasMore={commitsHasMore}
              issues={issues}
              issuesState={issuesState}
              issuesLoading={issuesLoading}
              issuesHasMore={issuesHasMore}
              pulls={pulls}
              pullsState={pullsState}
              pullsLoading={pullsLoading}
              pullsHasMore={pullsHasMore}
              onNavigateRepos={() => setCurrentRoute('repos')}
              onCopyClone={async () => {
                const ok = await copyToClipboard(selectedRepo?.clone_url);
                onShowToast(
                  ok
                    ? `URL Clone disalin: ${selectedRepo?.clone_url}`
                    : 'Gagal menyalin URL Clone.',
                  ok ? 'success' : 'error'
                );
              }}
              onToggleStar={handleToggleStar}
              onOpenEditRepo={() =>
                selectedRepo &&
                setModal({ type: 'editRepo', repo: selectedRepo })
              }
              onUseInUploader={
                onUseRepoInUploader
                  ? (repoItem, branchName) => {
                      const [owner, repoName] = repoItem.full_name.split('/');
                      onUseRepoInUploader({
                        owner: owner || '',
                        repo: repoName || '',
                        branch: branchName || repoItem.default_branch || 'main',
                        isPrivate: repoItem.private,
                        token,
                      });
                    }
                  : undefined
              }
              onSwitchTab={handleSwitchExplorerTab}
              onSwitchBranch={handleSwitchBranch}
              onNavigatePath={(path) => loadDirectory(path, undefined, false)}
              onOpenFile={(path) => openFile(path)}
              onToggleMarkdownMode={() =>
                setFileMarkdownMode((m) => (m === 'preview' ? 'raw' : 'preview'))
              }
              onCopyCode={async () => {
                const ok = await copyToClipboard(activeFile?.content || '');
                onShowToast(
                  ok
                    ? `Kode disalin: ${activeFile?.name}`
                    : 'Gagal menyalin kode.',
                  ok ? 'success' : 'error'
                );
              }}
              onCopySha={async (sha) => {
                const ok = await copyToClipboard(sha);
                onShowToast(
                  ok
                    ? `Commit SHA disalin: ${sha.slice(0, 12)}`
                    : 'Gagal menyalin SHA.',
                  ok ? 'success' : 'error'
                );
              }}
              onLoadMoreCommits={() => loadCommits(commitsPage + 1, false)}
              onFilterIssues={(st) => loadIssues(st, 1, true)}
              onOpenCreateIssue={() =>
                selectedRepo &&
                setModal({ type: 'createIssue', repo: selectedRepo })
              }
              onLoadMoreIssues={() =>
                loadIssues(issuesState, issuesPage + 1, false)
              }
              onOpenIssueDetail={(issue) =>
                setModal({ type: 'issueDetail', issue })
              }
              onFilterPulls={(st) => loadPulls(st, 1, true)}
              onLoadMorePulls={() =>
                loadPulls(pullsState, pullsPage + 1, false)
              }
              onOpenPullDetail={(pull) =>
                setModal({ type: 'pullDetail', pull })
              }
            />
          )}

          {currentRoute === 'profile' && (
            <ExplorerProfile
              user={user}
              token={token}
              scopes={scopes}
              rateLimit={rateLimit}
              onLogout={handleLogout}
            />
          )}
        </main>
      </div>

      <ExplorerModals
        modal={modal}
        onClose={() => setModal({ type: 'none' })}
        onCreateRepo={async (payload) => {
          try {
            const created = await explorerApi.createRepository(
              token,
              payload,
              metaCallbacks
            );
            const nextRepos = [created, ...repos];
            setRepos(nextRepos);
            setModal({ type: 'none' });
            onShowToast(`Repository Dibuat: ${created.full_name}`, 'success');
            await openRepo(created.full_name, nextRepos);
          } catch (err) {
            const msg =
              err instanceof Error ? err.message : 'Gagal membuat repository.';
            onShowToast(`Gagal Membuat Repository: ${msg}`, 'error');
            throw err;
          }
        }}
        onEditRepo={async (repoItem, payload) => {
          const [owner, name] = repoItem.full_name.split('/');
          try {
            const updated = await explorerApi.updateRepository(
              token,
              owner,
              name,
              payload,
              metaCallbacks
            );
            setRepos((prev) =>
              prev.map((r) => (r.id === updated.id ? updated : r))
            );
            setSelectedRepo(updated);
            setModal({ type: 'none' });
            onShowToast(`Repository Diperbarui: ${updated.full_name}`, 'success');
          } catch (err) {
            const msg =
              err instanceof Error
                ? err.message
                : 'Gagal memperbarui repository.';
            onShowToast(`Gagal Memperbarui: ${msg}`, 'error');
            throw err;
          }
        }}
        onCreateIssue={async (repoItem, payload) => {
          const [owner, name] = repoItem.full_name.split('/');
          try {
            const created = await explorerApi.createIssue(
              token,
              owner,
              name,
              payload,
              metaCallbacks
            );
            setModal({ type: 'none' });
            onShowToast(
              `Issue Dibuat: #${created.number} ${created.title}`,
              'success'
            );
            await loadIssues('open', 1, true);
          } catch (err) {
            const msg =
              err instanceof Error ? err.message : 'Gagal membuat issue.';
            onShowToast(`Gagal Membuat Issue: ${msg}`, 'error');
            throw err;
          }
        }}
      />
    </div>
  );
}
