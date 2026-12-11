import type { DirectoryTreeNode, QueuedFileItem } from './types';

export const APP_CONFIG = {
  GITHUB_API_BASE: 'https://api.github.com',
  WARNING_FILE_SIZE_BYTES: 50 * 1024 * 1024,
  MAX_FILE_SIZE_BYTES: 100 * 1024 * 1024,
  DEFAULT_CONCURRENT_BLOBS: 4,
  IGNORED_NAMES: new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']),
  IGNORED_DIRS: new Set(['.git']),
};

export function isFileOverHardLimit(sizeBytes: number): boolean {
  return sizeBytes >= APP_CONFIG.MAX_FILE_SIZE_BYTES;
}

export function isFileAdvisoryLarge(sizeBytes: number): boolean {
  return (
    sizeBytes > APP_CONFIG.WARNING_FILE_SIZE_BYTES &&
    sizeBytes < APP_CONFIG.MAX_FILE_SIZE_BYTES
  );
}

export function sanitizeGitPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/+/g, '/')
    .split('/')
    .filter((seg) => seg !== '' && seg !== '.' && seg !== '..')
    .join('/');
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(
    sizes.length - 1,
    Math.floor(Math.log(bytes) / Math.log(k))
  );
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

export function formatSpeedBps(bps?: number): string {
  if (!bps || bps <= 0) return '';
  return `${formatBytes(bps)}/s`;
}

export function formatEtaSeconds(seconds?: number | null): string {
  if (seconds === undefined || seconds === null || seconds <= 0) return '';
  if (seconds < 60) return `~${Math.round(seconds)}d`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return `~${mins}m ${rem}d`;
}

export function getCustomIgnorePatterns(
  enabled: boolean,
  rawInput: string
): string[] {
  if (!enabled) return [];
  return rawInput
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function matchesCustomIgnore(
  pathStr: string,
  nameStr: string,
  patterns: string[]
): boolean {
  if (patterns.length === 0) return false;
  const segments = pathStr.split('/');
  for (const pat of patterns) {
    if (pat.startsWith('*.')) {
      const ext = pat.slice(1).toLowerCase();
      if (nameStr.toLowerCase().endsWith(ext)) return true;
    } else if (nameStr === pat || segments.includes(pat)) {
      return true;
    }
  }
  return false;
}

export function recalculateFinalPaths(
  files: QueuedFileItem[],
  rawBasePath: string,
  keepRootFolder: boolean
): QueuedFileItem[] {
  const basePath = sanitizeGitPath(rawBasePath);
  const existingMap = new Map<string, QueuedFileItem>();

  for (const item of files) {
    let relative = item.rawPath;
    if (!keepRootFolder && item.hasRootFolder && relative.includes('/')) {
      relative = relative.split('/').slice(1).join('/');
    }
    const combined = sanitizeGitPath(
      basePath ? `${basePath}/${relative}` : relative
    );
    const finalPath = combined || item.name;
    existingMap.set(finalPath, {
      ...item,
      finalPath,
    });
  }

  return Array.from(existingMap.values());
}

export function computeQueueStats(files: QueuedFileItem[]): {
  totalFiles: number;
  totalFolders: number;
  totalSize: number;
  successCount: number;
  failedCount: number;
  validFilesCount: number;
} {
  const folderSet = new Set<string>();
  let totalSize = 0;
  let successCount = 0;
  let failedCount = 0;
  let validFilesCount = 0;

  for (const f of files) {
    totalSize += f.size;
    if (f.status === 'success') successCount++;
    if (f.status === 'error') failedCount++;
    if (f.size < APP_CONFIG.MAX_FILE_SIZE_BYTES) validFilesCount++;

    const parts = f.finalPath.split('/');
    if (parts.length > 1) {
      let acc = '';
      for (let i = 0; i < parts.length - 1; i++) {
        acc = acc ? `${acc}/${parts[i]}` : parts[i];
        folderSet.add(acc);
      }
    }
  }

  return {
    totalFiles: files.length,
    totalFolders: folderSet.size,
    totalSize,
    successCount,
    failedCount,
    validFilesCount,
  };
}

export function extractTopExtensions(
  files: QueuedFileItem[],
  limit = 5
): Array<{ ext: string; count: number }> {
  if (files.length === 0) return [];
  const counts: Record<string, number> = {};
  for (const f of files) {
    const base = f.finalPath.split('/').pop() || '';
    const dotIdx = base.lastIndexOf('.');
    const ext = dotIdx > 0 ? base.slice(dotIdx).toLowerCase() : '(tanpa ext)';
    counts[ext] = (counts[ext] || 0) + 1;
  }
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([ext, count]) => ({ ext, count }));
}

export function buildDirectoryTree(files: QueuedFileItem[]): DirectoryTreeNode {
  const root: DirectoryTreeNode = { name: '', folders: {}, files: [] };

  for (const item of files) {
    const parts = item.finalPath.split('/');
    let current = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const folderName = parts[i];
      if (!current.folders[folderName]) {
        current.folders[folderName] = {
          name: folderName,
          folders: {},
          files: [],
        };
      }
      current = current.folders[folderName];
    }
    current.files.push({
      id: item.id,
      name: parts[parts.length - 1],
      size: item.size,
      status: item.status,
    });
  }

  return root;
}

export function formatCommitTimestamp(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${h}:${min}`;
}
