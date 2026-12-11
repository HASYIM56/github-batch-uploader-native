import { EXPLORER_CONFIG } from './explorerUtils';
import {
  fetchGitTreeWithFallback,
  GIT_TREES_MAX_ENTRIES,
  GIT_TREES_MAX_RESPONSE_BYTES,
  parseLinkNextUrl,
  parseRetryAfterHeaderMs,
  type GitTreeEntry,
  type GitTreeFetchResult,
} from './githubApi';
import { computeRetryDelayMs } from './taskManager';
import type { RateLimitInfo } from './types';

export interface ExplorerUser {
  login: string;
  name: string | null;
  avatar_url: string;
  html_url: string;
  bio: string | null;
  company: string | null;
  location: string | null;
  blog: string | null;
  followers: number;
  following: number;
  public_repos: number;
  total_private_repos?: number;
  created_at: string;
}

export interface ExplorerRepo {
  id: number;
  name: string;
  full_name: string;
  owner: {
    login: string;
    avatar_url?: string;
  };
  private: boolean;
  fork: boolean;
  archived: boolean;
  description: string | null;
  language: string | null;
  topics?: string[];
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  size: number;
  default_branch: string;
  updated_at: string;
  html_url: string;
  clone_url: string;
  license?: { name: string } | null;
}

export interface ExplorerBranch {
  name: string;
  commit: { sha: string };
}

export interface ExplorerContentItem {
  name: string;
  path: string;
  type: 'dir' | 'file' | 'symlink' | 'submodule';
  size: number;
  content?: string;
  encoding?: string;
  download_url?: string | null;
  html_url?: string | null;
}

export interface ExplorerCommit {
  sha: string;
  html_url: string;
  commit: {
    message: string;
    author?: {
      name?: string;
      date?: string;
    };
  };
  author?: {
    login?: string;
    avatar_url?: string;
  } | null;
}

export interface ExplorerLabel {
  name: string;
  color: string;
}

export interface ExplorerIssue {
  id: number;
  number: number;
  title: string;
  state: 'open' | 'closed';
  body: string | null;
  comments: number;
  created_at: string;
  html_url: string;
  user?: { login: string; avatar_url?: string } | null;
  labels?: ExplorerLabel[];
  pull_request?: unknown;
}

export interface ExplorerPull {
  id: number;
  number: number;
  title: string;
  state: 'open' | 'closed';
  draft?: boolean;
  merged_at: string | null;
  body: string | null;
  updated_at: string;
  html_url: string;
  user?: { login: string; avatar_url?: string } | null;
  head?: { ref?: string };
  base?: { ref?: string };
}

export interface ExplorerMetaCallbacks {
  onRateLimit?: (info: RateLimitInfo) => void;
  onScopes?: (scopes: string[]) => void;
}

export type DirectoryIndexMap = Map<string, ExplorerContentItem[]>;

/**
 * Builds an O(1) directory-path -> sorted ExplorerContentItem[] index from a full Git Tree listing.
 * Preserves folders and files without duplication.
 */
export function buildDirectoryIndexFromTree(
  entries: GitTreeEntry[]
): DirectoryIndexMap {
  const dirMaps = new Map<string, Map<string, ExplorerContentItem>>();

  const ensureDir = (dirPath: string): Map<string, ExplorerContentItem> => {
    let map = dirMaps.get(dirPath);
    if (!map) {
      map = new Map<string, ExplorerContentItem>();
      dirMaps.set(dirPath, map);
    }
    return map;
  };

  ensureDir('');

  for (const entry of entries) {
    if (!entry?.path) continue;
    const cleanPath = entry.path.replace(/^\/+|\/+$/g, '');
    if (!cleanPath) continue;
    const parts = cleanPath.split('/');
    const name = parts[parts.length - 1];
    const parentPath = parts.slice(0, -1).join('/');

    // Ensure intermediate directories exist even if explicit tree entries weren't emitted
    for (let i = 1; i < parts.length; i += 1) {
      const ancestorParent = parts.slice(0, i - 1).join('/');
      const ancestorPath = parts.slice(0, i).join('/');
      const ancestorName = parts[i - 1];
      const ancestorMap = ensureDir(ancestorParent);
      if (!ancestorMap.has(ancestorPath)) {
        ancestorMap.set(ancestorPath, {
          name: ancestorName,
          path: ancestorPath,
          type: 'dir',
          size: 0,
        });
      }
      ensureDir(ancestorPath);
    }

    const parentMap = ensureDir(parentPath);
    const mappedType: ExplorerContentItem['type'] =
      entry.type === 'tree'
        ? 'dir'
        : entry.type === 'commit'
          ? 'submodule'
          : 'file';

    if (mappedType === 'dir') {
      ensureDir(cleanPath);
    }

    parentMap.set(cleanPath, {
      name,
      path: cleanPath,
      type: mappedType,
      size: entry.size ?? 0,
    });
  }

  const result: DirectoryIndexMap = new Map();
  for (const [dirPath, itemsMap] of dirMaps.entries()) {
    const list = Array.from(itemsMap.values()).sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    result.set(dirPath, list);
  }
  return result;
}

function parseNextLink(linkHeader: string | null): string | null {
  return parseLinkNextUrl(linkHeader);
}

function emitResponseMeta(headers: Headers, meta?: ExplorerMetaCallbacks): RateLimitInfo {
  const limitRaw = headers.get('x-ratelimit-limit');
  const remainingRaw = headers.get('x-ratelimit-remaining');
  const resetRaw = headers.get('x-ratelimit-reset');
  const scopesHeader = headers.get('x-oauth-scopes');

  const rateInfo: RateLimitInfo = {
    limit: limitRaw !== null && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : null,
    remaining: remainingRaw !== null && Number.isFinite(Number(remainingRaw)) ? Number(remainingRaw) : null,
    resetEpoch: resetRaw !== null && Number.isFinite(Number(resetRaw)) ? Number(resetRaw) : null,
  };

  if (rateInfo.limit !== null && rateInfo.remaining !== null) {
    meta?.onRateLimit?.(rateInfo);
  }

  if (typeof scopesHeader === 'string') {
    const scopes = scopesHeader
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    meta?.onScopes?.(scopes);
  }

  return rateInfo;
}

class ExplorerRetryableError extends Error {
  waitMs: number;
  constructor(message: string, waitMs: number) {
    super(message);
    this.waitMs = waitMs;
  }
}

async function explorerRequest<T>(
  token: string,
  endpoint: string,
  options: RequestInit = {},
  meta?: ExplorerMetaCallbacks
): Promise<{ data: T; headers: Headers; status: number }> {
  const cleanToken = token.trim();
  const url = endpoint.startsWith('http')
    ? endpoint
    : `${EXPLORER_CONFIG.API_BASE}${endpoint}`;

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': EXPLORER_CONFIG.API_VERSION,
    ...(options.headers as Record<string, string> | undefined),
  };
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }

  const maxRetries = 2;
  let attempt = 0;

  while (true) {
    try {
      let response: Response;
      try {
        response = await fetch(url, { ...options, headers });
      } catch {
        throw new ExplorerRetryableError(
          'Gagal terhubung ke GitHub API. Periksa koneksi internet Anda.',
          computeRetryDelayMs(attempt, 1000, 8000, 0.2)
        );
      }

      const rateInfo = emitResponseMeta(response.headers, meta);

      if (response.status === 204) {
        return { data: null as T, headers: response.headers, status: 204 };
      }

      const contentType = response.headers.get('content-type') || '';
      const data = contentType.includes('application/json')
        ? await response.json().catch(() => null)
        : await response.text().catch(() => '');

      if (!response.ok) {
        const apiMsg =
          data && typeof data === 'object' && 'message' in data
            ? String((data as { message?: string }).message || response.statusText)
            : response.statusText;
        const retryAfterMs = parseRetryAfterHeaderMs(response.headers, rateInfo);

        if (response.status === 401) {
          throw new Error(
            'Token tidak valid atau telah kedaluwarsa (401 Unauthorized).'
          );
        }
        if (response.status === 403) {
          const lower = apiMsg.toLowerCase();
          const isRate =
            rateInfo.remaining === 0 ||
            Boolean(retryAfterMs) ||
            lower.includes('rate limit') ||
            lower.includes('secondary rate limit') ||
            lower.includes('retry later') ||
            lower.includes('abuse');
          if (isRate && attempt < maxRetries) {
            throw new ExplorerRetryableError(
              'Batas permintaan GitHub API (Rate Limit) telah tercapai. Silakan tunggu beberapa saat.',
              retryAfterMs ?? computeRetryDelayMs(attempt, 2000, 15000, 0.25)
            );
          }
          if (isRate) {
            throw new Error(
              'Batas permintaan GitHub API (Rate Limit) telah tercapai. Silakan tunggu beberapa saat.'
            );
          }
          throw new Error(`Akses ditolak (403): ${apiMsg}`);
        }
        if (response.status === 404) {
          throw new Error(`Resource tidak ditemukan (404): ${apiMsg}`);
        }
        if (
          response.status === 408 ||
          response.status === 429 ||
          response.status === 500 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504
        ) {
          const msg = `Gangguan sementara GitHub API (${response.status}): ${apiMsg}`;
          if (attempt < maxRetries) {
            throw new ExplorerRetryableError(
              msg,
              retryAfterMs ?? computeRetryDelayMs(attempt, 1200, 12000, 0.25)
            );
          }
          throw new Error(msg);
        }
        throw new Error(`GitHub API Error (${response.status}): ${apiMsg}`);
      }

      return { data: data as T, headers: response.headers, status: response.status };
    } catch (err) {
      if (err instanceof ExplorerRetryableError && attempt < maxRetries && !options.signal?.aborted) {
        attempt += 1;
        await new Promise((r) => setTimeout(r, Math.min(err.waitMs, 15000)));
        continue;
      }
      if (err instanceof ExplorerRetryableError) {
        throw new Error(err.message);
      }
      throw err;
    }
  }
}

export const explorerApi = {
  async validateAndGetUser(
    token: string,
    meta?: ExplorerMetaCallbacks
  ): Promise<ExplorerUser> {
    const { data } = await explorerRequest<ExplorerUser>(token, '/user', {}, meta);
    return data;
  },

  async fetchAllRepositories(
    token: string,
    onProgress?: (msg: string) => void,
    meta?: ExplorerMetaCallbacks
  ): Promise<ExplorerRepo[]> {
    const allRepos: ExplorerRepo[] = [];
    let nextUrl: string | null =
      `/user/repos?per_page=${EXPLORER_CONFIG.REPOS_PER_FETCH}&page=1&sort=updated&affiliation=owner,collaborator,organization_member`;
    let page = 1;

    while (nextUrl) {
      onProgress?.(`Memuat halaman ${page} (${allRepos.length} repository)...`);
      const { data, headers } = await explorerRequest<ExplorerRepo[]>(
        token,
        nextUrl,
        {},
        meta
      );
      if (Array.isArray(data)) {
        allRepos.push(...data);
      }
      nextUrl = parseNextLink(headers.get('link'));
      page += 1;
      if (page > 50) break;
    }

    return allRepos;
  },

  async createRepository(
    token: string,
    payload: {
      name: string;
      description?: string;
      private: boolean;
      auto_init?: boolean;
    },
    meta?: ExplorerMetaCallbacks
  ): Promise<ExplorerRepo> {
    const { data } = await explorerRequest<ExplorerRepo>(
      token,
      '/user/repos',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      meta
    );
    return data;
  },

  async updateRepository(
    token: string,
    owner: string,
    repo: string,
    payload: { description?: string; private?: boolean },
    meta?: ExplorerMetaCallbacks
  ): Promise<ExplorerRepo> {
    const { data } = await explorerRequest<ExplorerRepo>(
      token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      meta
    );
    return data;
  },

  async fetchBranches(
    token: string,
    owner: string,
    repo: string,
    meta?: ExplorerMetaCallbacks
  ): Promise<ExplorerBranch[]> {
    const allBranches: ExplorerBranch[] = [];
    let nextUrl: string | null =
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100&page=1`;
    let page = 0;

    while (nextUrl && page < 15) {
      const { data, headers } = await explorerRequest<ExplorerBranch[]>(
        token,
        nextUrl,
        {},
        meta
      );
      if (Array.isArray(data)) {
        allBranches.push(...data);
      }
      nextUrl = parseNextLink(headers.get('link'));
      page += 1;
    }

    return allBranches;
  },

  async fetchRepoTree(
    token: string,
    owner: string,
    repo: string,
    treeShaOrBranch: string,
    meta?: ExplorerMetaCallbacks,
    signal?: AbortSignal
  ): Promise<GitTreeFetchResult> {
    return fetchGitTreeWithFallback({
      token,
      owner,
      repo,
      treeSha: treeShaOrBranch,
      maxEntries: GIT_TREES_MAX_ENTRIES,
      maxResponseBytes: GIT_TREES_MAX_RESPONSE_BYTES,
      signal,
      onRateLimit: meta?.onRateLimit,
    });
  },

  async fetchContents(
    token: string,
    owner: string,
    repo: string,
    path = '',
    ref = '',
    meta?: ExplorerMetaCallbacks
  ): Promise<ExplorerContentItem | ExplorerContentItem[]> {
    const cleanPath = path
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const query = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    const endpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${cleanPath}${query}`;
    const { data } = await explorerRequest<
      ExplorerContentItem | ExplorerContentItem[]
    >(token, endpoint, {}, meta);
    return data;
  },

  async fetchCommits(
    token: string,
    owner: string,
    repo: string,
    sha = '',
    page = 1,
    meta?: ExplorerMetaCallbacks
  ): Promise<{ items: ExplorerCommit[]; hasMore: boolean }> {
    const shaParam = sha ? `&sha=${encodeURIComponent(sha)}` : '';
    const { data, headers } = await explorerRequest<ExplorerCommit[]>(
      token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?per_page=30&page=${page}${shaParam}`,
      {},
      meta
    );
    return {
      items: Array.isArray(data) ? data : [],
      hasMore: Boolean(parseNextLink(headers.get('link'))),
    };
  },

  async fetchIssues(
    token: string,
    owner: string,
    repo: string,
    state: 'open' | 'closed' | 'all' = 'open',
    page = 1,
    meta?: ExplorerMetaCallbacks
  ): Promise<{ items: ExplorerIssue[]; hasMore: boolean }> {
    const { data, headers } = await explorerRequest<ExplorerIssue[]>(
      token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=${encodeURIComponent(state)}&per_page=30&page=${page}`,
      {},
      meta
    );
    const pureIssues = Array.isArray(data)
      ? data.filter((item) => !item.pull_request)
      : [];
    return {
      items: pureIssues,
      hasMore: Boolean(parseNextLink(headers.get('link'))),
    };
  },

  async createIssue(
    token: string,
    owner: string,
    repo: string,
    payload: { title: string; body?: string },
    meta?: ExplorerMetaCallbacks
  ): Promise<ExplorerIssue> {
    const { data } = await explorerRequest<ExplorerIssue>(
      token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      meta
    );
    return data;
  },

  async fetchPulls(
    token: string,
    owner: string,
    repo: string,
    state: 'open' | 'closed' | 'all' = 'open',
    page = 1,
    meta?: ExplorerMetaCallbacks
  ): Promise<{ items: ExplorerPull[]; hasMore: boolean }> {
    const { data, headers } = await explorerRequest<ExplorerPull[]>(
      token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=${encodeURIComponent(state)}&per_page=30&page=${page}`,
      {},
      meta
    );
    return {
      items: Array.isArray(data) ? data : [],
      hasMore: Boolean(parseNextLink(headers.get('link'))),
    };
  },

  async isStarred(
    token: string,
    owner: string,
    repo: string,
    meta?: ExplorerMetaCallbacks
  ): Promise<boolean> {
    try {
      const { status } = await explorerRequest<null>(
        token,
        `/user/starred/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        {},
        meta
      );
      return status === 204;
    } catch {
      return false;
    }
  },

  async setStarred(
    token: string,
    owner: string,
    repo: string,
    star: boolean,
    meta?: ExplorerMetaCallbacks
  ): Promise<boolean> {
    await explorerRequest<null>(
      token,
      `/user/starred/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      { method: star ? 'PUT' : 'DELETE' },
      meta
    );
    return star;
  },
};
