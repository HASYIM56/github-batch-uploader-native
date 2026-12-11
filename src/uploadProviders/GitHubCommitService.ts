import { APP_CONFIG } from '../core/gitPath';
import {
  GitHubHttpError,
  parseRateLimitHeaders,
  sanitizeApiMessage,
  type GitTreeCreateItem,
} from '../core/githubApi';
import { computeRetryDelayMs } from '../core/taskManager';
import type { LogLevel, RateLimitInfo } from '../core/types';
import type { OctokitBatchFileRecord } from './IGitHubUploadProvider';
import { GitHubUploadQueue } from './GitHubUploadQueue';

const TREE_CHUNK_MAX_ENTRIES = 2_000;
const TREE_CHUNK_MAX_JSON_BYTES = 3_000_000;

export interface RepositoryPermissionReport {
  owner: string;
  repo: string;
  branch: string;
  defaultBranch: string;
  isPrivate: boolean;
  canPush: boolean;
  branchExists: boolean;
  headCommitSha: string | null;
  baseTreeSha: string | null;
}

export interface BranchConflictCheckResult {
  hasConflict: boolean;
  currentRemoteSha: string | null;
  reason?: string;
}

export class OctokitCommitCancelledError extends Error {
  constructor(message = 'Upload Octokit.NET dibatalkan oleh pengguna.') {
    super(message);
    this.name = 'OctokitCommitCancelledError';
  }
}

export class OctokitCommitPausedError extends Error {
  constructor(message = 'Upload Octokit.NET dijeda dengan checkpoint tersimpan.') {
    super(message);
    this.name = 'OctokitCommitPausedError';
  }
}

export class GitHubCommitService {
  private readonly queue: GitHubUploadQueue;

  constructor(queue = new GitHubUploadQueue()) {
    this.queue = queue;
  }

  private async requestJson<T>(
    endpoint: string,
    token: string,
    options: RequestInit & { signal?: AbortSignal } = {},
    onRateLimit?: (info: RateLimitInfo) => void
  ): Promise<{ status: number; data: T }> {
    const cleanToken = token.trim();
    const url = endpoint.startsWith('http')
      ? endpoint
      : `${APP_CONFIG.GITHUB_API_BASE}${endpoint}`;

    const res = await fetch(url, {
      ...options,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(cleanToken ? { Authorization: `Bearer ${cleanToken}` } : {}),
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
    });

    if (onRateLimit) {
      onRateLimit(parseRateLimitHeaders(res.headers));
    }

    const requestId = res.headers.get('X-GitHub-Request-Id') || undefined;
    const retryAfterSec = res.headers.get('Retry-After');
    const retryAfterMs = retryAfterSec
      ? Number.parseInt(retryAfterSec, 10) * 1000
      : undefined;

    const rawText = await res.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { message: rawText };
      }
    }

    if (!res.ok) {
      const apiMsg =
        parsed &&
        typeof parsed === 'object' &&
        'message' in parsed &&
        typeof (parsed as { message?: unknown }).message === 'string'
          ? (parsed as { message: string }).message
          : `HTTP ${res.status}`;
      const lower = apiMsg.toLowerCase();
      const isSecondaryLimit =
        res.status === 403 &&
        (lower.includes('secondary rate limit') ||
          lower.includes('abuse detection') ||
          res.headers.get('X-RateLimit-Remaining') === '0');
      const isTransient =
        res.status === 408 ||
        res.status === 429 ||
        res.status >= 500 ||
        isSecondaryLimit;
      throw new GitHubHttpError({
        status: res.status,
        message: sanitizeApiMessage(apiMsg),
        isTransient,
        retryAfterMs: Number.isFinite(retryAfterMs) ? retryAfterMs : undefined,
        requestId,
      });
    }

    return { status: res.status, data: parsed as T };
  }

  async withExponentialBackoff<T>(
    label: string,
    maxAttempts: number,
    signal: AbortSignal | undefined,
    shouldPause: (() => boolean) | undefined,
    onRetryLog: ((msg: string, level: LogLevel) => void) | undefined,
    fn: () => Promise<T>
  ): Promise<T> {
    let attempt = 0;
    while (true) {
      if (signal?.aborted) {
        throw new OctokitCommitCancelledError();
      }
      if (shouldPause?.()) {
        throw new OctokitCommitPausedError();
      }
      try {
        return await fn();
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw new OctokitCommitCancelledError();
        }
        if (
          err instanceof OctokitCommitCancelledError ||
          err instanceof OctokitCommitPausedError
        ) {
          throw err;
        }
        const transient =
          err instanceof GitHubHttpError
            ? err.isTransient
            : err instanceof TypeError; // network disconnect / failed to fetch
        attempt++;
        if (!transient || attempt >= maxAttempts) {
          throw err;
        }
        const backoff =
          err instanceof GitHubHttpError && err.retryAfterMs
            ? Math.min(err.retryAfterMs, 60_000)
            : computeRetryDelayMs(attempt - 1);
        onRetryLog?.(
          `[Octokit.NET Retry ${attempt}/${maxAttempts}] ${label}: menunggu ${Math.round(backoff / 1000)}d (${sanitizeApiMessage(err instanceof Error ? err.message : String(err))})`,
          'warn'
        );
        await sleepWithAbort(backoff, signal, shouldPause);
      }
    }
  }

  async validateRepositoryAndPermissions(
    token: string,
    owner: string,
    repo: string,
    branch: string,
    signal?: AbortSignal,
    onRateLimit?: (info: RateLimitInfo) => void
  ): Promise<RepositoryPermissionReport> {
    const repoResp = await this.requestJson<{
      private?: boolean;
      default_branch?: string;
      permissions?: { push?: boolean; admin?: boolean; maintain?: boolean };
    }>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      token,
      { method: 'GET', signal },
      onRateLimit
    );

    const perms = repoResp.data.permissions;
    const canPush = perms
      ? Boolean(perms.push || perms.admin || perms.maintain)
      : true; // Fine-grained PAT responses may omit legacy `permissions` map
    if (!canPush) {
      throw new GitHubHttpError({
        status: 403,
        message: `Token tidak memiliki izin write/push ke repository ${owner}/${repo}.`,
        isTransient: false,
      });
    }

    let branchExists = false;
    let headCommitSha: string | null = null;
    let baseTreeSha: string | null = null;

    try {
      const refResp = await this.requestJson<{
        object?: { sha?: string };
      }>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`,
        token,
        { method: 'GET', signal },
        onRateLimit
      );
      if (refResp.data.object?.sha) {
        branchExists = true;
        headCommitSha = refResp.data.object.sha;
        const commitResp = await this.requestJson<{
          tree?: { sha?: string };
        }>(
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits/${headCommitSha}`,
          token,
          { method: 'GET', signal },
          onRateLimit
        );
        baseTreeSha = commitResp.data.tree?.sha ?? null;
      }
    } catch (err) {
      if (err instanceof GitHubHttpError && (err.status === 404 || err.status === 409)) {
        branchExists = false;
      } else {
        throw err;
      }
    }

    return {
      owner,
      repo,
      branch,
      defaultBranch: repoResp.data.default_branch || 'main',
      isPrivate: Boolean(repoResp.data.private),
      canPush,
      branchExists,
      headCommitSha,
      baseTreeSha,
    };
  }

  async checkBranchConflict(
    token: string,
    owner: string,
    repo: string,
    branch: string,
    expectedParentSha: string | null | undefined,
    forcePush: boolean,
    signal?: AbortSignal,
    onRateLimit?: (info: RateLimitInfo) => void
  ): Promise<BranchConflictCheckResult> {
    if (forcePush) {
      return { hasConflict: false, currentRemoteSha: expectedParentSha ?? null };
    }
    try {
      const refResp = await this.requestJson<{
        object?: { sha?: string };
      }>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`,
        token,
        { method: 'GET', signal },
        onRateLimit
      );
      const currentRemoteSha = refResp.data.object?.sha ?? null;
      if (!expectedParentSha && currentRemoteSha) {
        return {
          hasConflict: true,
          currentRemoteSha,
          reason: `Branch '${branch}' baru saja dibuat/diubah di remote (${currentRemoteSha.slice(0, 7)}). Muat ulang atau aktifkan Force Update.`,
        };
      }
      if (
        expectedParentSha &&
        currentRemoteSha &&
        expectedParentSha !== currentRemoteSha
      ) {
        return {
          hasConflict: true,
          currentRemoteSha,
          reason: `Konflik fast-forward pada branch '${branch}': HEAD awal ${expectedParentSha.slice(0, 7)}, remote terbaru ${currentRemoteSha.slice(0, 7)}.`,
        };
      }
      return { hasConflict: false, currentRemoteSha };
    } catch (err) {
      if (err instanceof GitHubHttpError && (err.status === 404 || err.status === 409)) {
        return { hasConflict: false, currentRemoteSha: null };
      }
      throw err;
    }
  }

  async createGitBlob(
    token: string,
    owner: string,
    repo: string,
    record: OctokitBatchFileRecord,
    signal?: AbortSignal,
    onReadProgress?: (bytesRead: number) => void,
    onRateLimit?: (info: RateLimitInfo) => void
  ): Promise<{ sha: string; encoding: 'utf-8' | 'base64'; checksumSha256?: string }> {
    const payload = await this.queue.readBlobPayloadChunked(
      record,
      signal,
      onReadProgress
    );

    const res = await this.requestJson<{ sha: string }>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs`,
      token,
      {
        method: 'POST',
        signal,
        body: JSON.stringify({
          content: payload.content,
          encoding: payload.encoding,
        }),
      },
      onRateLimit
    );

    return {
      sha: res.data.sha,
      encoding: payload.encoding,
      checksumSha256: payload.sha256Hex,
    };
  }

  async createChunkedTree(
    token: string,
    owner: string,
    repo: string,
    entries: GitTreeCreateItem[],
    initialBaseTreeSha: string | null,
    signal?: AbortSignal,
    onRateLimit?: (info: RateLimitInfo) => void,
    onLog?: (msg: string, level: LogLevel) => void
  ): Promise<string> {
    const chunks = partitionTreeEntries(entries);
    let currentBaseTree = initialBaseTreeSha;
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      if (chunks.length > 1) {
        onLog?.(
          `Menulis Git Tree bagian ${i + 1}/${chunks.length} (${chunk.length} entries)...`,
          'info'
        );
      }
      const res = await this.requestJson<{ sha: string }>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees`,
        token,
        {
          method: 'POST',
          signal,
          body: JSON.stringify({
            ...(currentBaseTree ? { base_tree: currentBaseTree } : {}),
            tree: chunk,
          }),
        },
        onRateLimit
      );
      currentBaseTree = res.data.sha;
    }
    if (!currentBaseTree) {
      throw new Error('Gagal memperoleh root tree SHA dari GitHub API.');
    }
    return currentBaseTree;
  }

  async createCommit(
    token: string,
    owner: string,
    repo: string,
    message: string,
    treeSha: string,
    parentSha: string | null,
    signal?: AbortSignal,
    onRateLimit?: (info: RateLimitInfo) => void
  ): Promise<{ sha: string; htmlUrl: string }> {
    const res = await this.requestJson<{ sha: string; html_url?: string }>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits`,
      token,
      {
        method: 'POST',
        signal,
        body: JSON.stringify({
          message,
          tree: treeSha,
          parents: parentSha ? [parentSha] : [],
        }),
      },
      onRateLimit
    );

    return {
      sha: res.data.sha,
      htmlUrl:
        res.data.html_url ||
        `https://github.com/${owner}/${repo}/commit/${res.data.sha}`,
    };
  }

  async updateOrCreateReference(
    token: string,
    owner: string,
    repo: string,
    branch: string,
    commitSha: string,
    branchExists: boolean,
    forcePush: boolean,
    signal?: AbortSignal,
    onRateLimit?: (info: RateLimitInfo) => void
  ): Promise<void> {
    if (branchExists) {
      await this.requestJson<unknown>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs/heads/${encodeURIComponent(branch)}`,
        token,
        {
          method: 'PATCH',
          signal,
          body: JSON.stringify({
            sha: commitSha,
            force: forcePush,
          }),
        },
        onRateLimit
      );
      return;
    }

    try {
      await this.requestJson<unknown>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
        token,
        {
          method: 'POST',
          signal,
          body: JSON.stringify({
            ref: `refs/heads/${branch}`,
            sha: commitSha,
          }),
        },
        onRateLimit
      );
    } catch (err) {
      // Repository had empty initial commit state where Contents API bootstrap may be required if refs POST fails with 422/409
      if (err instanceof GitHubHttpError && err.status === 422) {
        await this.requestJson<unknown>(
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs/heads/${encodeURIComponent(branch)}`,
          token,
          {
            method: 'PATCH',
            signal,
            body: JSON.stringify({
              sha: commitSha,
              force: true,
            }),
          },
          onRateLimit
        );
        return;
      }
      throw err;
    }
  }

  async verifyRemoteCommit(
    token: string,
    owner: string,
    repo: string,
    branch: string,
    expectedCommitSha: string,
    signal?: AbortSignal,
    onRateLimit?: (info: RateLimitInfo) => void
  ): Promise<boolean> {
    const refResp = await this.requestJson<{ object?: { sha?: string } }>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`,
      token,
      { method: 'GET', signal },
      onRateLimit
    );
    return refResp.data.object?.sha === expectedCommitSha;
  }
}

export function partitionTreeEntries(
  entries: GitTreeCreateItem[]
): GitTreeCreateItem[][] {
  const chunks: GitTreeCreateItem[][] = [];
  let current: GitTreeCreateItem[] = [];
  let currentJsonBytes = 64;

  for (const entry of entries) {
    const entryBytes = entry.path.length + entry.sha.length + 64;
    if (
      current.length > 0 &&
      (current.length >= TREE_CHUNK_MAX_ENTRIES ||
        currentJsonBytes + entryBytes > TREE_CHUNK_MAX_JSON_BYTES)
    ) {
      chunks.push(current);
      current = [];
      currentJsonBytes = 64;
    }
    current.push(entry);
    currentJsonBytes += entryBytes;
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

async function sleepWithAbort(
  ms: number,
  signal: AbortSignal | undefined,
  shouldPause: (() => boolean) | undefined
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (signal?.aborted) {
      throw new OctokitCommitCancelledError();
    }
    if (shouldPause?.()) {
      throw new OctokitCommitPausedError();
    }
    await new Promise((r) => setTimeout(r, Math.min(250, ms)));
  }
}

export const octokitCommitService = new GitHubCommitService();
