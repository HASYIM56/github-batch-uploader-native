import { APP_CONFIG, isFileAdvisoryLarge, isFileOverHardLimit } from './gitPath';
import { computeRetryDelayMs } from './taskManager';
import type { QueuedFileItem, RateLimitInfo, RepoOption } from './types';

export const GIT_TREES_MAX_ENTRIES = 100_000;
export const GIT_TREES_MAX_RESPONSE_BYTES = 7 * 1024 * 1024;
export const GIT_TREE_CREATE_CHUNK_ENTRIES = 2_500;
export const GIT_TREE_CREATE_CHUNK_MAX_BYTES = 3_500_000;

export interface GitHubRequestOptions extends RequestInit {
  signal?: AbortSignal;
  maxResponseBytes?: number;
}

export interface GitHubResponseMeta {
  rateLimit: RateLimitInfo;
  supportsETag: boolean;
}

export interface GitTreeEntry {
  path: string;
  mode: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
  size?: number;
  url?: string;
}

export interface GitTreeFetchResult {
  sha: string;
  tree: GitTreeEntry[];
  truncated: boolean;
  usedSubtreeFallback: boolean;
  entryCount: number;
}

export interface GitTreeCreateItem {
  path: string;
  mode: '100644';
  type: 'blob';
  sha: string;
}

export interface VerifyRepoResult {
  owner: string;
  repo: string;
  branch: string;
  branchExists: boolean;
  isPrivate: boolean;
  branches: string[];
  rateLimit: RateLimitInfo;
}

export interface BatchProgressMeta {
  uploadedBytes?: number;
  totalBytes?: number;
  speedBytesPerSec?: number;
  etaSeconds?: number;
  remoteVerified?: boolean;
}

export interface BatchUploadCallbacks {
  onProgress: (percent: number, phase: string, meta?: BatchProgressMeta) => void;
  onFileUpdate: (fileId: string, patch: Partial<QueuedFileItem>) => void;
  onLog: (message: string, type: 'info' | 'success' | 'warn' | 'error') => void;
  onRateLimit: (info: RateLimitInfo) => void;
  shouldPause?: () => boolean;
}

export class UploadPausedError extends Error {
  constructor(message = 'Upload dijeda oleh pengguna atau batasan perangkat.') {
    super(message);
    this.name = 'UploadPausedError';
  }
}

export class UploadCancelledError extends Error {
  constructor(message = 'Upload dibatalkan oleh pengguna.') {
    super(message);
    this.name = 'UploadCancelledError';
  }
}

export class GitHubHttpError extends Error {
  status: number;
  isTransient: boolean;
  retryAfterMs?: number;
  requestId?: string;

  constructor(params: {
    status: number;
    message: string;
    isTransient: boolean;
    retryAfterMs?: number;
    requestId?: string;
  }) {
    super(params.message);
    this.name = 'GitHubHttpError';
    this.status = params.status;
    this.isTransient = params.isTransient;
    this.retryAfterMs = params.retryAfterMs;
    this.requestId = params.requestId;
  }
}

export function sanitizeApiMessage(raw: string): string {
  return raw
    .replace(/gh[pousr]_[A-Za-z0-9_]{8,}/g, '[REDACTED]')
    .replace(/github_pat_[A-Za-z0-9_]{12,}/g, '[REDACTED]')
    .replace(/(Bearer|Basic|token)\s+[A-Za-z0-9._+/=-]{8,}/gi, '[REDACTED]')
    .slice(0, 600);
}

export function parseRateLimitHeaders(headers: Headers): RateLimitInfo {
  const remainingRaw = headers.get('X-RateLimit-Remaining');
  const limitRaw = headers.get('X-RateLimit-Limit');
  const resetRaw = headers.get('X-RateLimit-Reset');

  return {
    remaining: remainingRaw !== null ? parseInt(remainingRaw, 10) : null,
    limit: limitRaw !== null ? parseInt(limitRaw, 10) : null,
    resetEpoch: resetRaw !== null ? parseInt(resetRaw, 10) : null,
  };
}

/**
 * Streams a browser File in 3 MiB slices (exact multiple of 3 bytes so each slice
 * encodes cleanly without intermediate '=' Base64 padding) to keep peak JS heap low
 * even for 30 MB - 99 MB files.
 */
export async function fileToBase64(file: File): Promise<string> {
  // 3 MiB = 3,145,728 bytes (divisible by 3)
  const sliceBytes = 3 * 1024 * 1024;
  const subChunkBytes = 0x8000;
  const encodedParts: string[] = [];

  for (let offset = 0; offset < file.size; offset += sliceBytes) {
    const end = Math.min(file.size, offset + sliceBytes);
    const slice = file.slice(offset, end);
    const buffer = await slice.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += subChunkBytes) {
      const sub = bytes.subarray(i, i + subChunkBytes);
      binary += String.fromCharCode.apply(null, Array.from(sub));
    }
    encodedParts.push(btoa(binary));
    // Yield micro-turn so UI/abort responsiveness stays smooth on large files
    if (end < file.size) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  return encodedParts.join('');
}

export function parseRetryAfterHeaderMs(
  headers: Headers,
  rateLimit: RateLimitInfo,
  nowMs = Date.now()
): number | undefined {
  const retryAfterRaw = headers.get('Retry-After');
  if (retryAfterRaw) {
    const trimmed = retryAfterRaw.trim();
    if (/^\d+$/.test(trimmed)) {
      const sec = parseInt(trimmed, 10);
      if (Number.isFinite(sec) && sec >= 0) {
        return Math.min(sec * 1000, 5 * 60 * 1000);
      }
    } else {
      const parsedEpochMs = Date.parse(trimmed);
      if (Number.isFinite(parsedEpochMs)) {
        const diffMs = Math.max(1000, parsedEpochMs - nowMs);
        return Math.min(diffMs, 5 * 60 * 1000);
      }
    }
  }
  if (rateLimit.remaining === 0 && rateLimit.resetEpoch) {
    const waitMs = rateLimit.resetEpoch * 1000 - nowMs + 1000;
    if (waitMs > 0) {
      return Math.min(waitMs, 5 * 60 * 1000);
    }
  }
  return undefined;
}

export function parseLinkNextUrl(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const parts = linkHeader.split(',');
  for (const part of parts) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (match) return match[1];
  }
  return null;
}

async function githubRequestWithHeaders<T = unknown>(
  token: string,
  endpoint: string,
  options: GitHubRequestOptions = {},
  onRateLimit?: (info: RateLimitInfo) => void
): Promise<{ data: T; headers: Headers }> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error('Personal Access Token (PAT) belum diisi.');
  }

  const url = endpoint.startsWith('http')
    ? endpoint
    : `${APP_CONFIG.GITHUB_API_BASE}${endpoint}`;

  const { maxResponseBytes, ...fetchOptions } = options;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${cleanToken}`,
    'X-GitHub-Api-Version': '2022-11-28',
    ...(fetchOptions.headers as Record<string, string> | undefined),
  };

  const response = await fetch(url, { ...fetchOptions, headers });
  const rateLimit = parseRateLimitHeaders(response.headers);
  const requestId = response.headers.get('X-GitHub-Request-Id') || undefined;
  const retryAfterMs = parseRetryAfterHeaderMs(response.headers, rateLimit);

  if (rateLimit.remaining !== null && rateLimit.limit !== null) {
    onRateLimit?.(rateLimit);
    if (rateLimit.remaining === 0 && rateLimit.resetEpoch && response.status === 403) {
      const resetDate = new Date(
        rateLimit.resetEpoch * 1000
      ).toLocaleTimeString();
      throw new GitHubHttpError({
        status: 403,
        message: `GitHub API Rate Limit habis! Coba lagi setelah pukul ${resetDate}.`,
        isTransient: true,
        retryAfterMs,
        requestId,
      });
    }
  }

  if (maxResponseBytes && response.ok) {
    const contentLengthRaw = response.headers.get('Content-Length');
    const contentLength = contentLengthRaw ? parseInt(contentLengthRaw, 10) : NaN;
    if (Number.isFinite(contentLength) && contentLength > maxResponseBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new GitHubHttpError({
        status: 413,
        message: `Ukuran response Git Trees (${Math.round(contentLength / (1024 * 1024))} MiB) melebihi batas aman 7 MiB.`,
        isTransient: false,
        requestId,
      });
    }
  }

  let data: unknown = {};
  if (maxResponseBytes && response.ok) {
    const rawText = await response.text().catch(() => '');
    const byteLength = new TextEncoder().encode(rawText).byteLength;
    if (byteLength > maxResponseBytes) {
      throw new GitHubHttpError({
        status: 413,
        message: `Ukuran response Git Trees (${(byteLength / (1024 * 1024)).toFixed(1)} MiB) melebihi batas 7 MiB.`,
        isTransient: false,
        requestId,
      });
    }
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = {};
    }
  } else {
    data = await response.json().catch(() => ({}));
  }

  if (!response.ok) {
    const rawMsg =
      (data as { message?: string }).message || `HTTP Error ${response.status}`;
    const apiMsg = sanitizeApiMessage(rawMsg);
    const reqSuffix = requestId ? ` [Req: ${requestId}]` : '';

    if (response.status === 401) {
      throw new GitHubHttpError({
        status: 401,
        message: `Token tidak valid atau sudah kedaluwarsa (401 Unauthorized).${reqSuffix}`,
        isTransient: false,
        requestId,
      });
    }
    if (response.status === 403) {
      const lowerMsg = apiMsg.toLowerCase();
      const isRate =
        Boolean(retryAfterMs) ||
        lowerMsg.includes('rate limit') ||
        lowerMsg.includes('secondary rate limit') ||
        lowerMsg.includes('retry later') ||
        lowerMsg.includes('abuse') ||
        lowerMsg.includes('too many requests');
      throw new GitHubHttpError({
        status: 403,
        message: isRate
          ? `GitHub API Rate Limit tercapai (403): ${apiMsg}${reqSuffix}`
          : `Akses ditolak (403): Pastikan token memiliki izin yang sesuai. (${apiMsg})${reqSuffix}`,
        isTransient: isRate,
        retryAfterMs: isRate ? retryAfterMs || 30000 : undefined,
        requestId,
      });
    }
    if (response.status === 404) {
      throw new GitHubHttpError({
        status: 404,
        message: `Repository atau Branch tidak ditemukan (404).${reqSuffix}`,
        isTransient: false,
        requestId,
      });
    }
    if (response.status === 409) {
      throw new GitHubHttpError({
        status: 409,
        message: `Konflik branch/ref (409): ${apiMsg}${reqSuffix}`,
        isTransient: false,
        requestId,
      });
    }
    if (response.status === 422 || response.status === 413) {
      throw new GitHubHttpError({
        status: response.status,
        message: `Validasi/batas ukuran GitHub (${response.status}): ${apiMsg}${reqSuffix}`,
        isTransient: false,
        requestId,
      });
    }
    if (
      response.status === 408 ||
      response.status === 429 ||
      response.status === 500 ||
      response.status === 502 ||
      response.status === 503 ||
      response.status === 504
    ) {
      throw new GitHubHttpError({
        status: response.status,
        message: `Gangguan sementara server GitHub (${response.status}): ${apiMsg}${reqSuffix}`,
        isTransient: true,
        retryAfterMs,
        requestId,
      });
    }
    throw new GitHubHttpError({
      status: response.status,
      message: `GitHub API Error (${response.status}): ${apiMsg}${reqSuffix}`,
      isTransient: false,
      requestId,
    });
  }

  return { data: data as T, headers: response.headers };
}

export async function githubRequest<T = unknown>(
  token: string,
  endpoint: string,
  options: GitHubRequestOptions = {},
  onRateLimit?: (info: RateLimitInfo) => void
): Promise<T> {
  const { data } = await githubRequestWithHeaders<T>(
    token,
    endpoint,
    options,
    onRateLimit
  );
  return data;
}

export async function fetchUserRepositories(
  token: string,
  onRateLimit?: (info: RateLimitInfo) => void
): Promise<RepoOption[]> {
  const all: RepoOption[] = [];
  let nextUrl: string | null = '/user/repos?per_page=100&sort=updated';
  let page = 0;

  while (nextUrl && page < 20) {
    const { data, headers } = await githubRequestWithHeaders<
      Array<{
        full_name: string;
        default_branch?: string;
        private: boolean;
      }>
    >(token, nextUrl, {}, onRateLimit);
    if (Array.isArray(data)) {
      for (const r of data) {
        all.push({
          fullName: r.full_name,
          defaultBranch: r.default_branch || 'main',
          isPrivate: Boolean(r.private),
        });
      }
    }
    nextUrl = parseLinkNextUrl(headers.get('link'));
    page += 1;
  }

  return all;
}

export async function verifyRepositoryConnection(
  token: string,
  owner: string,
  repo: string,
  branch: string,
  onRateLimit?: (info: RateLimitInfo) => void
): Promise<VerifyRepoResult> {
  let latestRateLimit: RateLimitInfo = {
    remaining: null,
    limit: null,
    resetEpoch: null,
  };
  const captureRate = (info: RateLimitInfo) => {
    latestRateLimit = info;
    onRateLimit?.(info);
  };

  const repoData = await githubRequest<{
    private: boolean;
    permissions?: { push?: boolean };
  }>(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    {},
    captureRate
  );

  if (repoData.permissions && repoData.permissions.push === false) {
    throw new Error(
      'Token tidak memiliki izin tulis (push/write) ke repository ini.'
    );
  }

  const branches: string[] = [];
  try {
    let nextBranchUrl: string | null =
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`;
    let branchPage = 0;
    while (nextBranchUrl && branchPage < 10) {
      const { data: branchList, headers } = await githubRequestWithHeaders<
        Array<{ name: string }>
      >(token, nextBranchUrl, {}, captureRate);
      if (Array.isArray(branchList)) {
        for (const b of branchList) {
          if (!branches.includes(b.name)) {
            branches.push(b.name);
          }
        }
      }
      nextBranchUrl = parseLinkNextUrl(headers.get('link'));
      branchPage += 1;
    }
  } catch {
    // Keep collected branches (or empty) if branches endpoint fails
  }

  let branchExists = true;
  try {
    await githubRequest(
      token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`,
      {},
      captureRate
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('404') || msg.includes('Git Repository is empty')) {
      branchExists = false;
    } else {
      throw err;
    }
  }

  return {
    owner,
    repo,
    branch,
    branchExists,
    isPrivate: Boolean(repoData.private),
    branches,
    rateLimit: latestRateLimit,
  };
}

export async function createGitHubRepository(
  token: string,
  ownerInputVal: string,
  repoName: string,
  isPrivate: boolean,
  onRateLimit?: (info: RateLimitInfo) => void
): Promise<{
  owner: string;
  repo: string;
  fullName: string;
  defaultBranch: string;
  isPrivate: boolean;
}> {
  const userData = await githubRequest<{ login: string }>(
    token,
    '/user',
    {},
    onRateLimit
  );
  const isOrg =
    Boolean(ownerInputVal) &&
    ownerInputVal.toLowerCase() !== userData.login.toLowerCase();

  const endpoint = isOrg
    ? `/orgs/${encodeURIComponent(ownerInputVal)}/repos`
    : '/user/repos';

  const created = await githubRequest<{
    owner: { login: string };
    name: string;
    full_name: string;
    default_branch?: string;
    private: boolean;
  }>(
    token,
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: repoName,
        private: isPrivate,
        auto_init: true,
      }),
    },
    onRateLimit
  );

  return {
    owner: created.owner.login,
    repo: created.name,
    fullName: created.full_name,
    defaultBranch: created.default_branch || 'main',
    isPrivate: Boolean(created.private),
  };
}

async function withWebTransientRetry<T>(params: {
  maxRetries?: number;
  signal: AbortSignal;
  shouldPause?: () => boolean;
  onRetry?: (attempt: number, waitMs: number, message: string) => void;
  fn: () => Promise<T>;
}): Promise<T> {
  const maxRetries = params.maxRetries ?? 3;
  let attempt = 0;
  while (true) {
    if (params.signal.aborted) throw new UploadCancelledError();
    if (params.shouldPause?.()) throw new UploadPausedError();
    try {
      return await params.fn();
    } catch (err) {
      if (
        err instanceof UploadPausedError ||
        err instanceof UploadCancelledError ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        throw err instanceof DOMException ? new UploadCancelledError() : err;
      }

      const isTransientHttp = err instanceof GitHubHttpError && err.isTransient;
      const isNetworkErr =
        !(err instanceof GitHubHttpError) &&
        err instanceof TypeError;

      if ((!isTransientHttp && !isNetworkErr) || attempt >= maxRetries) {
        throw err;
      }

      const waitMs =
        (err instanceof GitHubHttpError ? err.retryAfterMs : undefined) ??
        computeRetryDelayMs(attempt, 1500, 30000, 0.25);
      attempt += 1;
      const msg = err instanceof Error ? err.message : 'Network error';
      params.onRetry?.(attempt, waitMs, msg);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

interface RawGitTreeApiResponse {
  sha?: string;
  tree?: GitTreeEntry[];
  truncated?: boolean;
}

/**
 * Fetches a Git Tree up to GitHub's official REST limits (100,000 entries / 7 MB).
 * When GitHub returns `truncated: true`, HTTP 422 (tree too large), or > 7 MiB payload,
 * automatically switches to progressive non-recursive subdirectory tree traversal
 * (`GET /repos/{owner}/{repo}/git/trees/{sha}`) with bounded concurrency and path deduplication.
 */
export async function fetchGitTreeWithFallback(params: {
  token: string;
  owner: string;
  repo: string;
  treeSha: string;
  maxEntries?: number;
  maxResponseBytes?: number;
  concurrency?: number;
  signal?: AbortSignal;
  onRateLimit?: (info: RateLimitInfo) => void;
  onProgress?: (loadedEntries: number, pendingDirs: number) => void;
}): Promise<GitTreeFetchResult> {
  const {
    token,
    owner,
    repo,
    treeSha,
    maxEntries = GIT_TREES_MAX_ENTRIES,
    maxResponseBytes = GIT_TREES_MAX_RESPONSE_BYTES,
    concurrency = 4,
    signal = new AbortController().signal,
    onRateLimit,
    onProgress,
  } = params;

  const repoBase = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const encodedRoot = encodeURIComponent(treeSha);

  let shouldUseSubtreeFallback = false;
  try {
    const recursiveRes = await withWebTransientRetry({
      signal,
      fn: () =>
        githubRequest<RawGitTreeApiResponse>(
          token,
          `${repoBase}/git/trees/${encodedRoot}?recursive=1`,
          { signal, maxResponseBytes },
          onRateLimit
        ),
    });

    const entries = Array.isArray(recursiveRes.tree) ? recursiveRes.tree : [];
    const dedupMap = new Map<string, GitTreeEntry>();
    for (const item of entries) {
      if (item?.path) {
        dedupMap.set(item.path, item);
      }
    }

    if (!recursiveRes.truncated) {
      const merged = Array.from(dedupMap.values());
      return {
        sha: recursiveRes.sha || treeSha,
        tree: merged,
        truncated: false,
        usedSubtreeFallback: false,
        entryCount: merged.length,
      };
    }

    shouldUseSubtreeFallback = true;
  } catch (err) {
    if (
      err instanceof UploadCancelledError ||
      (err instanceof DOMException && err.name === 'AbortError')
    ) {
      throw err instanceof DOMException ? new UploadCancelledError() : err;
    }
    const isTooLarge =
      err instanceof GitHubHttpError &&
      (err.status === 422 ||
        err.status === 413 ||
        err.message.toLowerCase().includes('too large'));
    if (!isTooLarge) {
      throw err;
    }
    shouldUseSubtreeFallback = true;
  }

  // Subdirectory BFS traversal when recursive=1 hit truncation / 7 MiB limit
  const byPath = new Map<string, GitTreeEntry>();
  const visitedTreeKeys = new Set<string>();
  const queue: Array<{ prefix: string; sha: string }> = [
    { prefix: '', sha: treeSha },
  ];
  let resolvedRootSha = treeSha;
  let hitMaxCap = false;

  const workerCount = Math.max(1, Math.min(8, concurrency));

  async function processQueueChunk(): Promise<void> {
    while (queue.length > 0 && !hitMaxCap) {
      if (signal.aborted) throw new UploadCancelledError();
      const batch = queue.splice(0, workerCount);
      await Promise.all(
        batch.map(async (node) => {
          const visitKey = `${node.prefix}::${node.sha}`;
          if (visitedTreeKeys.has(visitKey)) return;
          visitedTreeKeys.add(visitKey);

          const res = await withWebTransientRetry({
            signal,
            fn: () =>
              githubRequest<RawGitTreeApiResponse>(
                token,
                `${repoBase}/git/trees/${encodeURIComponent(node.sha)}`,
                { signal, maxResponseBytes },
                onRateLimit
              ),
          });

          if (!node.prefix && res.sha) {
            resolvedRootSha = res.sha;
          }

          const children = Array.isArray(res.tree) ? res.tree : [];
          for (const child of children) {
            if (!child?.path) continue;
            if (byPath.size >= maxEntries) {
              hitMaxCap = true;
              break;
            }
            const fullPath = node.prefix ? `${node.prefix}/${child.path}` : child.path;
            const entry: GitTreeEntry = {
              path: fullPath,
              mode: child.mode,
              type: child.type,
              sha: child.sha,
              size: child.size,
              url: child.url,
            };
            byPath.set(fullPath, entry);

            if (child.type === 'tree' && child.sha && byPath.size < maxEntries) {
              queue.push({ prefix: fullPath, sha: child.sha });
            }
          }
          onProgress?.(byPath.size, queue.length);
        })
      );
    }
  }

  await processQueueChunk();

  const merged = Array.from(byPath.values()).sort((a, b) =>
    a.path.localeCompare(b.path)
  );

  return {
    sha: resolvedRootSha,
    tree: merged,
    truncated: hitMaxCap,
    usedSubtreeFallback: shouldUseSubtreeFallback,
    entryCount: merged.length,
  };
}

/**
 * Deduplicates tree items by path (last entry wins) and partitions large batches into
 * chunks bounded by entry count and JSON byte budget so `POST /git/trees` calls can
 * safely chain via `base_tree` while still creating a single atomic commit.
 */
export function buildGitTreeChunks(
  items: GitTreeCreateItem[],
  maxEntriesPerChunk = GIT_TREE_CREATE_CHUNK_ENTRIES,
  maxBytesPerChunk = GIT_TREE_CREATE_CHUNK_MAX_BYTES
): GitTreeCreateItem[][] {
  const dedup = new Map<string, GitTreeCreateItem>();
  for (const item of items) {
    if (item?.path && item?.sha) {
      dedup.set(item.path, item);
    }
  }
  const uniqueItems = Array.from(dedup.values());
  if (uniqueItems.length === 0) return [];

  const chunks: GitTreeCreateItem[][] = [];
  let currentChunk: GitTreeCreateItem[] = [];
  let currentApproxBytes = 64;

  for (const item of uniqueItems) {
    // Approximate UTF-8 serialized JSON entry footprint + comma separator
    const entryBytes =
      item.path.length * 3 + item.sha.length + 64;
    const exceedsCount = currentChunk.length >= maxEntriesPerChunk;
    const exceedsBytes =
      currentChunk.length > 0 && currentApproxBytes + entryBytes > maxBytesPerChunk;

    if (exceedsCount || exceedsBytes) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentApproxBytes = 64;
    }

    currentChunk.push(item);
    currentApproxBytes += entryBytes;
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  return chunks;
}

export async function executeWebBatchGitTreesUpload(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  commitMessage: string;
  forcePush: boolean;
  concurrency: number;
  files: QueuedFileItem[];
  signal: AbortSignal;
  callbacks: BatchUploadCallbacks;
}): Promise<{ sha: string; url: string; uploadedCount: number; remoteVerified: boolean }> {
  const {
    token,
    owner,
    repo,
    branch,
    commitMessage,
    forcePush,
    concurrency,
    files,
    signal,
    callbacks,
  } = params;

  const repoBaseUrl = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  const checkControl = () => {
    if (signal.aborted) {
      throw new UploadCancelledError();
    }
    if (callbacks.shouldPause?.()) {
      throw new UploadPausedError();
    }
  };

  for (const f of files) {
    if (isFileOverHardLimit(f.size)) {
      throw new Error(
        `File '${f.finalPath}' mencapai batas keras GitHub 100 MiB (${Math.round(f.size / (1024 * 1024))} MiB). Gunakan Git LFS atau GitHub Releases.`
      );
    }
    if (isFileAdvisoryLarge(f.size)) {
      callbacks.onLog(
        `Peringatan: '${f.finalPath}' berukuran >50 MiB (${(f.size / (1024 * 1024)).toFixed(1)} MiB). Tetap diunggah di bawah batas keras 100 MiB.`,
        'warn'
      );
    }
  }

  const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
  let uploadedBytes = files.reduce(
    (acc, f) => acc + (f.blobSha ? f.size : 0),
    0
  );
  const startMs = Date.now();

  callbacks.onProgress(5, 'Mengambil referensi commit terakhir...', {
    uploadedBytes,
    totalBytes,
  });
  callbacks.onLog(
    `Memulai proses batch upload untuk ${files.length} file ke ${owner}/${repo}@${branch}...`,
    'info'
  );

  let parentCommitSha: string | null = null;
  let baseTreeSha: string | null = null;

  try {
    const refData = await withWebTransientRetry({
      signal,
      shouldPause: callbacks.shouldPause,
      fn: () =>
        githubRequest<{ object: { sha: string } }>(
          token,
          `${repoBaseUrl}/git/ref/heads/${encodeURIComponent(branch)}`,
          { signal },
          callbacks.onRateLimit
        ),
    });
    parentCommitSha = refData.object.sha;

    const commitData = await withWebTransientRetry({
      signal,
      shouldPause: callbacks.shouldPause,
      fn: () =>
        githubRequest<{ tree: { sha: string } }>(
          token,
          `${repoBaseUrl}/git/commits/${parentCommitSha}`,
          { signal },
          callbacks.onRateLimit
        ),
    });
    baseTreeSha = commitData.tree.sha;
    callbacks.onLog(
      `Base tree ditemukan (SHA: ${baseTreeSha.slice(0, 7)}).`,
      'info'
    );
  } catch (err) {
    if (
      err instanceof UploadCancelledError ||
      (err instanceof DOMException && err.name === 'AbortError')
    ) {
      throw new UploadCancelledError();
    }
    callbacks.onLog(
      `Branch '${branch}' belum memiliki commit. Membuat root tree baru...`,
      'warn'
    );
  }

  const treeItems: Array<{
    path: string;
    mode: '100644';
    type: 'blob';
    sha: string;
  }> = [];

  let completedCount = 0;
  const totalCount = files.length;
  let currentIndex = 0;

  const emitByteProgress = (phase: string) => {
    const elapsedSec = Math.max(0.5, (Date.now() - startMs) / 1000);
    const speedBytesPerSec = Math.round(uploadedBytes / elapsedSec);
    const remainingBytes = Math.max(0, totalBytes - uploadedBytes);
    const etaSeconds =
      speedBytesPerSec > 0 ? Math.round(remainingBytes / speedBytesPerSec) : undefined;
    const pct =
      totalBytes > 0
        ? Math.min(95, Math.max(5, 5 + Math.round((uploadedBytes / totalBytes) * 90)))
        : Math.min(95, 5 + Math.round((completedCount / Math.max(1, totalCount)) * 90));
    callbacks.onProgress(pct, phase, {
      uploadedBytes,
      totalBytes,
      speedBytesPerSec,
      etaSeconds,
      remoteVerified: false,
    });
  };

  async function blobWorker(): Promise<void> {
    while (currentIndex < totalCount) {
      checkControl();
      const idx = currentIndex++;
      const item = files[idx];

      // Reuse already uploaded blob SHA on resume!
      if (item.blobSha) {
        treeItems.push({
          path: item.finalPath,
          mode: '100644',
          type: 'blob',
          sha: item.blobSha,
        });
        completedCount++;
        emitByteProgress(`Melanjutkan blob (${completedCount}/${totalCount})...`);
        continue;
      }

      if (!item.file) {
        callbacks.onFileUpdate(item.id, {
          status: 'error',
          stage: 'FAILED',
          message: 'Handle file tidak tersedia',
        });
        throw new Error(`File handle untuk ${item.finalPath} tidak tersedia.`);
      }

      callbacks.onFileUpdate(item.id, {
        status: 'uploading',
        stage: 'UPLOADING',
        message: 'Mengunggah blob...',
        bytesUploaded: 0,
      });

      try {
        const base64Content = await fileToBase64(item.file);
        checkControl();
        const blobRes = await withWebTransientRetry({
          signal,
          shouldPause: callbacks.shouldPause,
          onRetry: (attempt, waitMs, msg) => {
            callbacks.onFileUpdate(item.id, {
              status: 'uploading',
              stage: 'RETRY_WAIT',
              message: `Retry ${attempt} (${Math.ceil(waitMs / 1000)}d)...`,
            });
            callbacks.onLog(
              `Retry blob ${item.finalPath} (#${attempt}): ${msg}`,
              'warn'
            );
          },
          fn: () =>
            githubRequest<{ sha: string }>(
              token,
              `${repoBaseUrl}/git/blobs`,
              {
                method: 'POST',
                signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  content: base64Content,
                  encoding: 'base64',
                }),
              },
              callbacks.onRateLimit
            ),
        });

        treeItems.push({
          path: item.finalPath,
          mode: '100644',
          type: 'blob',
          sha: blobRes.sha,
        });

        uploadedBytes += item.size;
        callbacks.onFileUpdate(item.id, {
          status: 'success',
          stage: 'UPLOADING',
          message: 'Blob siap',
          blobSha: blobRes.sha,
          bytesUploaded: item.size,
        });
      } catch (fileErr) {
        if (
          fileErr instanceof UploadPausedError ||
          fileErr instanceof UploadCancelledError ||
          (fileErr instanceof DOMException && fileErr.name === 'AbortError')
        ) {
          callbacks.onFileUpdate(item.id, {
            status: 'paused',
            stage: 'QUEUED',
            message: 'Dijeda',
          });
          throw fileErr instanceof DOMException
            ? new UploadCancelledError()
            : fileErr;
        }
        const msg =
          fileErr instanceof Error ? fileErr.message : 'Gagal mengunggah blob';
        callbacks.onFileUpdate(item.id, {
          status: 'error',
          stage: 'FAILED',
          message: 'Gagal blob',
        });
        callbacks.onLog(`Gagal mengunggah ${item.finalPath}: ${msg}`, 'error');
        throw fileErr;
      } finally {
        completedCount++;
        emitByteProgress(`Mengunggah file (${completedCount}/${totalCount})...`);
      }
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, totalCount));
  await Promise.all(Array.from({ length: workerCount }, () => blobWorker()));

  checkControl();

  // Check if remote branch HEAD changed while large blobs were uploading
  if (parentCommitSha && !forcePush) {
    try {
      const latestRef = await githubRequest<{ object: { sha: string } }>(
        token,
        `${repoBaseUrl}/git/ref/heads/${encodeURIComponent(branch)}`,
        { signal },
        callbacks.onRateLimit
      );
      if (latestRef.object.sha && latestRef.object.sha !== parentCommitSha) {
        throw new GitHubHttpError({
          status: 409,
          message: `Branch '${branch}' berubah di remote saat upload berlangsung (${parentCommitSha.slice(0, 7)} -> ${latestRef.object.sha.slice(0, 7)}). Aktifkan Force Push jika ingin menimpa.`,
          isTransient: false,
        });
      }
    } catch (err) {
      if (err instanceof GitHubHttpError && err.status === 409) {
        throw err;
      }
    }
  }

  const treeChunks = buildGitTreeChunks(treeItems);
  const totalUniqueItems = treeChunks.reduce((acc, c) => acc + c.length, 0);

  callbacks.onProgress(96, 'Membangun struktur Git Tree...', {
    uploadedBytes: totalBytes,
    totalBytes,
  });
  callbacks.onLog(
    treeChunks.length > 1
      ? `Membuat Git Tree bertahap untuk ${totalUniqueItems} objek unik (${treeChunks.length} chunk via base_tree)...`
      : `Membuat Git Tree dengan ${totalUniqueItems} objek file...`,
    'info'
  );

  let currentBaseTreeSha = baseTreeSha;
  let finalTreeSha = '';

  for (let chunkIdx = 0; chunkIdx < treeChunks.length; chunkIdx++) {
    checkControl();
    const chunk = treeChunks[chunkIdx];
    const treePayload: {
      tree: GitTreeCreateItem[];
      base_tree?: string;
    } = { tree: chunk };
    if (currentBaseTreeSha) {
      treePayload.base_tree = currentBaseTreeSha;
    }

    const treeRes = await withWebTransientRetry({
      signal,
      shouldPause: callbacks.shouldPause,
      fn: () =>
        githubRequest<{ sha: string }>(
          token,
          `${repoBaseUrl}/git/trees`,
          {
            method: 'POST',
            signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(treePayload),
          },
          callbacks.onRateLimit
        ),
    });

    currentBaseTreeSha = treeRes.sha;
    finalTreeSha = treeRes.sha;
  }

  checkControl();
  callbacks.onProgress(97, 'Membuat Git Commit...', {
    uploadedBytes: totalBytes,
    totalBytes,
  });
  callbacks.onLog(
    `Membuat commit baru (Tree SHA: ${finalTreeSha.slice(0, 7)})...`,
    'info'
  );

  const newCommitRes = await withWebTransientRetry({
    signal,
    shouldPause: callbacks.shouldPause,
    fn: () =>
      githubRequest<{ sha: string }>(
        token,
        `${repoBaseUrl}/git/commits`,
        {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: commitMessage,
            tree: finalTreeSha,
            parents: parentCommitSha ? [parentCommitSha] : [],
          }),
        },
        callbacks.onRateLimit
      ),
  });

  callbacks.onProgress(98, `Memperbarui referensi branch '${branch}'...`, {
    uploadedBytes: totalBytes,
    totalBytes,
  });

  if (parentCommitSha) {
    await withWebTransientRetry({
      signal,
      shouldPause: callbacks.shouldPause,
      fn: () =>
        githubRequest(
          token,
          `${repoBaseUrl}/git/refs/heads/${encodeURIComponent(branch)}`,
          {
            method: 'PATCH',
            signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sha: newCommitRes.sha,
              force: Boolean(forcePush),
            }),
          },
          callbacks.onRateLimit
        ),
    });
  } else {
    await withWebTransientRetry({
      signal,
      shouldPause: callbacks.shouldPause,
      fn: () =>
        githubRequest(
          token,
          `${repoBaseUrl}/git/refs`,
          {
            method: 'POST',
            signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ref: `refs/heads/${branch}`,
              sha: newCommitRes.sha,
            }),
          },
          callbacks.onRateLimit
        ),
    });
  }

  // Cap progress at 99% until remote commit & branch ref are verified
  callbacks.onProgress(99, 'Memverifikasi commit di GitHub...', {
    uploadedBytes: totalBytes,
    totalBytes,
    remoteVerified: false,
  });

  const [verifiedCommit, verifiedRef] = await withWebTransientRetry({
    signal,
    shouldPause: callbacks.shouldPause,
    fn: () =>
      Promise.all([
        githubRequest<{ sha: string }>(
          token,
          `${repoBaseUrl}/git/commits/${newCommitRes.sha}`,
          { signal },
          callbacks.onRateLimit
        ),
        githubRequest<{ object: { sha: string } }>(
          token,
          `${repoBaseUrl}/git/ref/heads/${encodeURIComponent(branch)}`,
          { signal },
          callbacks.onRateLimit
        ),
      ]),
  });

  const remoteVerified =
    verifiedCommit.sha === newCommitRes.sha &&
    verifiedRef.object?.sha === newCommitRes.sha;

  if (!remoteVerified) {
    throw new GitHubHttpError({
      status: 409,
      message: `Verifikasi remote tidak cocok: branch '${branch}' tidak menunjuk ke commit ${newCommitRes.sha.slice(0, 7)}.`,
      isTransient: false,
    });
  }

  for (const item of files) {
    callbacks.onFileUpdate(item.id, {
      status: 'success',
      stage: 'SUCCEEDED',
      message: 'Terverifikasi ✓',
      bytesUploaded: item.size,
    });
  }

  return {
    sha: newCommitRes.sha,
    url: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commit/${newCommitRes.sha}`,
    uploadedCount: files.length,
    remoteVerified,
  };
}
