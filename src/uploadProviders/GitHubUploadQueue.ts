import { APP_CONFIG, sanitizeGitPath } from '../core/gitPath';
import type { QueuedFileItem } from '../core/types';
import type {
  LfsAdvisoryReport,
  LfsCandidateFile,
  OctokitBatchFileRecord,
} from './IGitHubUploadProvider';

export const OCTOKIT_REGULAR_GIT_BLOB_MAX_BYTES = APP_CONFIG.MAX_FILE_SIZE_BYTES; // 100 MiB
export const OCTOKIT_UTF8_TEXT_THRESHOLD_BYTES = 1024 * 1024; // 1 MiB fast UTF-8 text eligible
export const OCTOKIT_STREAM_SLICE_BYTES = 384 * 1024; // multiple of 3 bytes (393,216) for exact Base64 slice stitching

export function buildLfsPatternForPath(finalPath: string): string {
  const fileName = finalPath.split('/').pop() || finalPath;
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < fileName.length - 1) {
    return `*${fileName.slice(dotIdx)}`;
  }
  return finalPath;
}

export class GitHubUploadQueue {
  evaluateBatch(files: QueuedFileItem[]): LfsAdvisoryReport {
    const lfsCandidates: LfsCandidateFile[] = [];
    let totalBatchBytes = 0;
    let eligibleRegularGitFiles = 0;

    for (const item of files) {
      totalBatchBytes += Math.max(0, item.size || 0);
      if (item.size >= OCTOKIT_REGULAR_GIT_BLOB_MAX_BYTES) {
        lfsCandidates.push({
          path: item.finalPath || item.rawPath || item.name,
          size: item.size,
          recommendedPattern: buildLfsPatternForPath(
            item.finalPath || item.name
          ),
        });
      } else {
        eligibleRegularGitFiles++;
      }
    }

    return {
      totalFiles: files.length,
      eligibleRegularGitFiles,
      requiresLfsCount: lfsCandidates.length,
      totalBatchBytes,
      withinRegularGitBlobLimits: lfsCandidates.length === 0,
      lfsCandidates,
    };
  }

  prepareQueueRecords(
    files: QueuedFileItem[],
    existingCheckpoints: Record<string, { blobSha?: string; checksumSha256?: string }> = {}
  ): {
    eligible: OctokitBatchFileRecord[];
    oversizedForLfs: OctokitBatchFileRecord[];
    report: LfsAdvisoryReport;
  } {
    const deduped = new Map<string, QueuedFileItem>();
    for (const f of files) {
      const normalized = sanitizeGitPath(f.finalPath || f.rawPath || f.name) || f.name;
      deduped.set(normalized, { ...f, finalPath: normalized });
    }

    const normalizedList = Array.from(deduped.values());
    const report = this.evaluateBatch(normalizedList);
    const eligible: OctokitBatchFileRecord[] = [];
    const oversizedForLfs: OctokitBatchFileRecord[] = [];

    for (const item of normalizedList) {
      const checkpoint = existingCheckpoints[item.finalPath];
      const existingSha = item.blobSha || checkpoint?.blobSha;
      const isOverLimit = item.size >= OCTOKIT_REGULAR_GIT_BLOB_MAX_BYTES;
      const record: OctokitBatchFileRecord = {
        id: item.id,
        name: item.name,
        finalPath: item.finalPath,
        size: Math.max(0, item.size || 0),
        mimeType: item.mimeType || item.file?.type || 'application/octet-stream',
        nativeUri: item.nativeUri,
        nativeSourceTreeUri: item.nativeSourceTreeUri,
        nativeHasPersistablePermission: item.nativeHasPersistablePermission,
        file: item.file,
        status: isOverLimit
          ? 'error'
          : existingSha
            ? 'success'
            : 'ready',
        blobSha: existingSha,
        checksumSha256: item.checksumSha256 || checkpoint?.checksumSha256,
        bytesUploaded: existingSha ? item.size : 0,
        retryCount: item.retryCount || 0,
        requiresGitLfs: isOverLimit,
        message: isOverLimit
          ? `Ukuran >= 100 MiB: wajib Git LFS (git lfs track "${buildLfsPatternForPath(item.finalPath)}")`
          : existingSha
            ? 'Blob checkpoint tersedia ✓'
            : 'Siap diantrekan',
      };

      if (isOverLimit) {
        oversizedForLfs.push(record);
      } else {
        eligible.push(record);
      }
    }

    return { eligible, oversizedForLfs, report };
  }

  /**
   * Streams a Web File in 384 KiB chunks (multiple of 3 bytes) to produce Base64
   * or UTF-8 string payloads compatible with GitHub Git Database Create Blob API,
   * while computing incremental progress callbacks without retaining duplicate copies.
   */
  async readBlobPayloadChunked(
    record: OctokitBatchFileRecord,
    signal?: AbortSignal,
    onReadChunk?: (bytesReadSoFar: number) => void
  ): Promise<{ content: string; encoding: 'utf-8' | 'base64'; sha256Hex?: string }> {
    if (!record.file) {
      throw new Error(
        `Handle file '${record.finalPath}' tidak tersedia di memori browser.`
      );
    }

    const file = record.file;
    if (file.size === 0) {
      onReadChunk?.(0);
      return { content: '', encoding: 'utf-8' };
    }

    // Try fast UTF-8 text encoding for small clean text files (avoids 33% Base64 expansion)
    if (
      file.size <= OCTOKIT_UTF8_TEXT_THRESHOLD_BYTES &&
      isLikelyTextMime(record.mimeType, record.name)
    ) {
      const buf = await file.arrayBuffer();
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const bytes = new Uint8Array(buf);
      if (!containsBinaryControlBytes(bytes)) {
        try {
          const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          onReadChunk?.(file.size);
          const sha256Hex = await computeSha256HexSafe(buf);
          return { content: decoded, encoding: 'utf-8', sha256Hex };
        } catch {
          // Fall back to chunked Base64 if invalid UTF-8 sequences exist
        }
      }
    }

    const base64Chunks: string[] = [];
    let offset = 0;
    while (offset < file.size) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const end = Math.min(file.size, offset + OCTOKIT_STREAM_SLICE_BYTES);
      const sliceBuf = await file.slice(offset, end).arrayBuffer();
      base64Chunks.push(uint8ToBase64(new Uint8Array(sliceBuf)));
      offset = end;
      onReadChunk?.(offset);
    }

    let sha256Hex: string | undefined;
    if (file.size <= 16 * 1024 * 1024) {
      try {
        sha256Hex = await computeSha256HexSafe(await file.arrayBuffer());
      } catch {
        // Optional integrity hash
      }
    }

    return {
      content: base64Chunks.join(''),
      encoding: 'base64',
      sha256Hex,
    };
  }
}

function isLikelyTextMime(mime: string, name: string): boolean {
  const lowerMime = (mime || '').toLowerCase();
  if (
    lowerMime.startsWith('text/') ||
    lowerMime.includes('json') ||
    lowerMime.includes('xml') ||
    lowerMime.includes('javascript') ||
    lowerMime.includes('typescript')
  ) {
    return true;
  }
  return /\.(txt|md|json|ts|tsx|js|jsx|kt|java|cs|csproj|sln|yml|yaml|xml|html|css|gradle|pro|sh|gitignore|env)$/i.test(
    name
  );
}

function containsBinaryControlBytes(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0) return true;
  }
  return false;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

async function computeSha256HexSafe(buf: ArrayBuffer): Promise<string | undefined> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return undefined;
  }
}

export const octokitUploadQueue = new GitHubUploadQueue();
