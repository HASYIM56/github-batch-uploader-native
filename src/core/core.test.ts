import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  sanitizeGitPath,
  formatBytes,
  getCustomIgnorePatterns,
  matchesCustomIgnore,
  recalculateFinalPaths,
  computeQueueStats,
  extractTopExtensions,
  buildDirectoryTree,
  isFileAdvisoryLarge,
  isFileOverHardLimit,
  formatSpeedBps,
  formatEtaSeconds,
} from './gitPath';
import {
  DEFAULT_SYNC_POLICY,
  getEffectiveConcurrency,
  canScheduleWithConstraints,
  computeRetryDelayMs,
  transitionTaskStatus,
  recoverInterruptedTasks,
} from './taskManager';
import {
  buildGitTreeChunks,
  fetchGitTreeWithFallback,
  parseRetryAfterHeaderMs,
  sanitizeApiMessage,
} from './githubApi';
import type { BackgroundTask, QueuedFileItem } from './types';
import {
  decodeBase64Utf8,
  formatExplorerBytes,
  maskTokenPreview,
  parseMarkdownBlocks,
  tokenizeCodeLine,
} from './explorerUtils';
import { buildDirectoryIndexFromTree } from './githubExplorerApi';

test('sanitizeGitPath strips traversal segments and normalizes slashes', () => {
  assert.equal(sanitizeGitPath('/src//components/../app/index.ts/'), 'src/components/app/index.ts');
  assert.equal(sanitizeGitPath('..\\assets\\logo.png'), 'assets/logo.png');
  assert.equal(sanitizeGitPath('././readme.md'), 'readme.md');
});

test('formatBytes formats zero and human units accurately', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1024), '1 KB');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(1048576), '1 MB');
});

test('matchesCustomIgnore detects wildcard extensions and folder segments', () => {
  const patterns = getCustomIgnorePatterns(true, 'node_modules, .env, *.log');
  assert.equal(matchesCustomIgnore('project/node_modules/pkg/index.js', 'index.js', patterns), true);
  assert.equal(matchesCustomIgnore('project/.env', '.env', patterns), true);
  assert.equal(matchesCustomIgnore('project/logs/debug.log', 'debug.log', patterns), true);
  assert.equal(matchesCustomIgnore('project/src/App.tsx', 'App.tsx', patterns), false);
  assert.deepEqual(getCustomIgnorePatterns(false, 'node_modules'), []);
});

test('recalculateFinalPaths handles keepRootFolder toggle and basePath deduplication', () => {
  const files: QueuedFileItem[] = [
    {
      id: '1',
      name: 'App.tsx',
      rawPath: 'my-app/src/App.tsx',
      hasRootFolder: true,
      finalPath: '',
      size: 100,
      status: 'ready',
      message: 'Siap diunggah',
    },
    {
      id: '2',
      name: 'README.md',
      rawPath: 'README.md',
      hasRootFolder: false,
      finalPath: '',
      size: 50,
      status: 'ready',
      message: 'Siap diunggah',
    },
  ];

  const withRoot = recalculateFinalPaths(files, 'packages/web', true);
  assert.equal(withRoot[0].finalPath, 'packages/web/my-app/src/App.tsx');
  assert.equal(withRoot[1].finalPath, 'packages/web/README.md');

  const withoutRoot = recalculateFinalPaths(files, 'packages/web', false);
  assert.equal(withoutRoot[0].finalPath, 'packages/web/src/App.tsx');
  assert.equal(withoutRoot[1].finalPath, 'packages/web/README.md');
});

test('computeQueueStats, extractTopExtensions, and buildDirectoryTree aggregate accurately', () => {
  const files: QueuedFileItem[] = [
    {
      id: '1',
      name: 'a.ts',
      rawPath: 'src/core/a.ts',
      hasRootFolder: true,
      finalPath: 'src/core/a.ts',
      size: 200,
      status: 'success',
      message: 'Terunggah ✓',
    },
    {
      id: '2',
      name: 'b.ts',
      rawPath: 'src/b.ts',
      hasRootFolder: true,
      finalPath: 'src/b.ts',
      size: 300,
      status: 'error',
      message: 'Gagal',
    },
  ];

  const stats = computeQueueStats(files);
  assert.equal(stats.totalFiles, 2);
  assert.equal(stats.totalFolders, 2); // src, src/core
  assert.equal(stats.totalSize, 500);
  assert.equal(stats.successCount, 1);
  assert.equal(stats.failedCount, 1);

  const exts = extractTopExtensions(files);
  assert.deepEqual(exts, [{ ext: '.ts', count: 2 }]);

  const tree = buildDirectoryTree(files);
  assert.equal(tree.folders['src'].files.length, 1);
  assert.equal(tree.folders['src'].folders['core'].files[0].name, 'a.ts');
});

test('taskManager throttles concurrency on low battery and checks constraints', () => {
  assert.equal(
    getEffectiveConcurrency(6, DEFAULT_SYNC_POLICY, { levelPercent: 80, isCharging: false }),
    6
  );
  assert.equal(
    getEffectiveConcurrency(6, DEFAULT_SYNC_POLICY, { levelPercent: 30, isCharging: false }),
    2
  );
  assert.equal(
    getEffectiveConcurrency(6, DEFAULT_SYNC_POLICY, { levelPercent: 15, isCharging: false }),
    1
  );
  assert.equal(
    getEffectiveConcurrency(6, DEFAULT_SYNC_POLICY, { levelPercent: 15, isCharging: true }),
    6
  );

  const wifiConstraint = canScheduleWithConstraints(
    { ...DEFAULT_SYNC_POLICY, wifiOnly: true },
    { connected: true, connectionType: 'cellular' },
    { levelPercent: 90, isCharging: false }
  );
  assert.equal(wifiConstraint.allowed, false);

  const offlineConstraint = canScheduleWithConstraints(
    DEFAULT_SYNC_POLICY,
    { connected: false, connectionType: 'none' },
    { levelPercent: 90, isCharging: false }
  );
  assert.equal(offlineConstraint.allowed, false);
});

test('taskManager state transitions, retry backoff, and interrupted task recovery', () => {
  const baseTask: BackgroundTask = {
    id: 'task-1',
    owner: 'hasyim56',
    repo: 'demo',
    branch: 'main',
    commitMessage: 'feat: sync',
    basePath: '',
    keepRootFolder: true,
    forcePush: false,
    isDryRun: false,
    status: 'pending',
    totalFiles: 5,
    completedFiles: 0,
    failedFiles: 0,
    totalBytes: 1024,
    uploadedBytes: 0,
    progressPercent: 0,
    currentPhase: 'Antrean',
    createdAt: 1000,
    updatedAt: 1000,
    retryCount: 0,
  };

  const running = transitionTaskStatus(baseTask, 'start', 1100);
  assert.equal(running.status, 'running');

  const recovered = recoverInterruptedTasks([running], 2000);
  assert.equal(recovered[0].status, 'paused');
  assert.equal(recovered[0].wasRecoveredFromInterruption, true);

  const failed = transitionTaskStatus(running, 'fail', 2100, {
    errorMessage: 'Network lost',
  });
  assert.equal(failed.status, 'failed');

  const retried = transitionTaskStatus(failed, 'retry', 2200);
  assert.equal(retried.status, 'pending');
  assert.equal(retried.retryCount, 1);

  assert.equal(computeRetryDelayMs(0), 1500);
  assert.equal(computeRetryDelayMs(1), 3000);
  assert.equal(computeRetryDelayMs(10), 30000);
  assert.equal(computeRetryDelayMs(1, 2000, 30000, 0.25, 0), 3000);
  assert.equal(computeRetryDelayMs(1, 2000, 30000, 0.25, 1), 5000);
  assert.equal(DEFAULT_SYNC_POLICY.transportMode, 'streaming_rest');
});

test('large file matrix enforces <100 MiB hard limit, >50 MiB advisory, and formats speed/ETA', () => {
  const MiB = 1024 * 1024;
  for (const mb of [1, 25, 30, 50, 99]) {
    assert.equal(isFileOverHardLimit(mb * MiB), false);
  }
  assert.equal(isFileOverHardLimit(100 * MiB), true);
  assert.equal(isFileAdvisoryLarge(50 * MiB), false);
  assert.equal(isFileAdvisoryLarge(51 * MiB), true);
  assert.equal(isFileAdvisoryLarge(99 * MiB), true);
  assert.equal(isFileAdvisoryLarge(100 * MiB), false);

  const matrixQueue: QueuedFileItem[] = [
    { id: 'f1', name: '1.bin', rawPath: '1.bin', hasRootFolder: false, finalPath: '1.bin', size: 30 * MiB, status: 'ready', message: 'ok' },
    { id: 'f2', name: '2.bin', rawPath: '2.bin', hasRootFolder: false, finalPath: '2.bin', size: 99 * MiB, status: 'ready', message: 'ok' },
    { id: 'f3', name: '3.bin', rawPath: '3.bin', hasRootFolder: false, finalPath: '3.bin', size: 100 * MiB, status: 'error', message: 'limit' },
  ];
  assert.equal(computeQueueStats(matrixQueue).validFilesCount, 2);

  assert.equal(formatSpeedBps(2 * MiB), '2 MB/s');
  assert.equal(formatEtaSeconds(75), '~1m 15d');
  assert.equal(sanitizeApiMessage('Bearer ghp_1234567890abcdef token'), 'Bearer [REDACTED] token');
  assert.equal(sanitizeApiMessage('Authorization Bearer arbitrarySecret999 ok'), 'Authorization [REDACTED] ok');
});

test('explorerUtils decodes UTF-8 base64, masks tokens, tokenizes code, and parses markdown safely', () => {
  const encoded = Buffer.from('Halo Dunia 🚀', 'utf-8').toString('base64');
  assert.equal(decodeBase64Utf8(encoded), 'Halo Dunia 🚀');
  assert.equal(formatExplorerBytes(2048), '2.0 KB');
  assert.equal(formatExplorerBytes(10240), '10 KB');
  assert.equal(maskTokenPreview('ghp_1234567890abcd'), 'ghp_••••••••••••abcd');

  const tokens = tokenizeCodeLine('const x = 42; // note', 'ts');
  assert.equal(tokens.some((t) => t.kind === 'kw' && t.text === 'const'), true);
  assert.equal(tokens.some((t) => t.kind === 'num' && t.text === '42'), true);
  assert.equal(tokens.some((t) => t.kind === 'com' && t.text.includes('// note')), true);

  const blocks = parseMarkdownBlocks('# Judul\n\n- item **satu** [link](https://github.com)\n\n```\ncode()\n```');
  assert.equal(blocks[0].type, 'h1');
  assert.equal(blocks[1].type, 'ul');
  assert.equal(blocks[2].type, 'code');
});

test('parseRetryAfterHeaderMs supports numeric seconds, HTTP-date, and reset epoch', () => {
  const now = Date.UTC(2026, 11, 5, 10, 0, 0);
  const hSec = new Headers({ 'Retry-After': '15' });
  assert.equal(parseRetryAfterHeaderMs(hSec, { remaining: 5, limit: 5000, resetEpoch: null }, now), 15000);

  const hDate = new Headers({ 'Retry-After': 'Sat, 05 Dec 2026 10:00:45 GMT' });
  assert.equal(parseRetryAfterHeaderMs(hDate, { remaining: 5, limit: 5000, resetEpoch: null }, now), 45000);

  const hReset = new Headers();
  const resetEpoch = Math.floor(now / 1000) + 20;
  assert.equal(parseRetryAfterHeaderMs(hReset, { remaining: 0, limit: 5000, resetEpoch }, now), 21000);
});

test('buildGitTreeChunks deduplicates by path and partitions oversized tree payloads', () => {
  const items = [
    { path: 'a.txt', mode: '100644' as const, type: 'blob' as const, sha: 'sha-old' },
    { path: 'a.txt', mode: '100644' as const, type: 'blob' as const, sha: 'sha-new' },
    { path: 'b.txt', mode: '100644' as const, type: 'blob' as const, sha: 'sha-b' },
    { path: 'c.txt', mode: '100644' as const, type: 'blob' as const, sha: 'sha-c' },
  ];

  const chunks = buildGitTreeChunks(items, 2, 10000);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].length, 2);
  assert.equal(chunks[0][0].sha, 'sha-new');
  assert.equal(chunks[1].length, 1);
  assert.equal(chunks[1][0].path, 'c.txt');

  // Byte limit partitioning
  const byteChunks = buildGitTreeChunks(items, 100, 200);
  assert.equal(byteChunks.length, 3);
});

test('fetchGitTreeWithFallback expands truncated and >7MB trees via subdirectory BFS without duplicates', async () => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/git/trees/root-sha?recursive=1')) {
      return new Response(
        JSON.stringify({
          sha: 'root-sha',
          truncated: true,
          tree: [{ path: 'README.md', mode: '100644', type: 'blob', sha: 'b-readme', size: 12 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/git/trees/root-sha')) {
      return new Response(
        JSON.stringify({
          sha: 'root-sha',
          truncated: false,
          tree: [
            { path: 'README.md', mode: '100644', type: 'blob', sha: 'b-readme', size: 12 },
            { path: 'src', mode: '040000', type: 'tree', sha: 'tree-src' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/git/trees/tree-src')) {
      return new Response(
        JSON.stringify({
          sha: 'tree-src',
          truncated: false,
          tree: [{ path: 'App.tsx', mode: '100644', type: 'blob', sha: 'b-app', size: 400 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ message: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const result = await fetchGitTreeWithFallback({
      token: 'ghp_testtoken123456',
      owner: 'hasyim56',
      repo: 'demo',
      treeSha: 'root-sha',
    });

    assert.equal(result.usedSubtreeFallback, true);
    assert.equal(result.truncated, false);
    assert.equal(result.entryCount, 3);
    assert.deepEqual(
      result.tree.map((e) => e.path),
      ['README.md', 'src', 'src/App.tsx']
    );
    assert.equal(calls.length, 3);

    const dirIndex = buildDirectoryIndexFromTree(result.tree);
    assert.deepEqual(
      dirIndex.get('')?.map((x) => `${x.type}:${x.name}`),
      ['dir:src', 'file:README.md']
    );
    assert.deepEqual(
      dirIndex.get('src')?.map((x) => `${x.type}:${x.name}`),
      ['file:App.tsx']
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('offline fonts manifest, local assets, @font-face CSS, and index.html have zero external CDN dependencies', () => {
  const rootDir = process.cwd();
  const manifestPath = path.join(rootDir, 'public/fonts/font-manifest.json');
  assert.equal(fs.existsSync(manifestPath), true);

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
    offlineReady: boolean;
    families: Array<{
      family: string;
      variants: Array<{ ttf: string; res: string }>;
      woff2Subsets: Array<{ file: string }>;
    }>;
  };
  assert.equal(manifest.offlineReady, true);
  assert.equal(manifest.families.length, 3);

  const fontsCss = fs.readFileSync(path.join(rootDir, 'src/styles/fonts.css'), 'utf-8');
  assert.equal(fontsCss.includes('fonts.googleapis.com'), false);
  assert.equal(fontsCss.includes('fonts.gstatic.com'), false);

  for (const fam of manifest.families) {
    assert.equal(fontsCss.includes(`font-family: "${fam.family}"`), true);
    for (const v of fam.variants) {
      const publicTtf = path.join(rootDir, 'public/fonts', v.ttf);
      const androidAssetTtf = path.join(rootDir, 'android/app/src/main/assets/fonts', v.ttf);
      const androidResTtf = path.join(rootDir, 'android/app/src/main/res/font', `${v.res}.ttf`);
      assert.equal(fs.existsSync(publicTtf), true, `Missing ${publicTtf}`);
      assert.equal(fs.existsSync(androidAssetTtf), true, `Missing ${androidAssetTtf}`);
      assert.equal(fs.existsSync(androidResTtf), true, `Missing ${androidResTtf}`);
    }
    for (const w of fam.woff2Subsets) {
      const woff2Path = path.join(rootDir, 'public/fonts', w.file);
      assert.equal(fs.existsSync(woff2Path), true, `Missing ${woff2Path}`);
      assert.equal(fontsCss.includes(`/fonts/${w.file}`), true, `CSS missing /fonts/${w.file}`);
    }
  }

  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
  assert.equal(indexHtml.includes('fonts.googleapis.com'), false);
  assert.equal(indexHtml.includes('fonts.gstatic.com'), false);
  assert.equal(indexHtml.includes('rel="preload"'), true);

  const androidIndexHtml = path.join(rootDir, 'android/app/src/main/assets/public/index.html');
  assert.equal(fs.existsSync(androidIndexHtml), true);
  const androidHtml = fs.readFileSync(androidIndexHtml, 'utf-8');
  assert.equal(androidHtml.includes('fonts.googleapis.com'), false);
  assert.equal(androidHtml.includes('fonts.gstatic.com'), false);
});

test('splash screen branding assets, Light/Dark palettes, and native resources are configured identically', () => {
  const rootDir = process.cwd();
  const webLogoPath = path.join(rootDir, 'public/assets/brand/H56.jpg');
  const androidLogoPath = path.join(rootDir, 'android/app/src/main/res/drawable-nodpi/h56_logo.jpg');
  const sourceLogoPath = path.join(rootDir, 'android/H56.jpg');

  assert.equal(fs.existsSync(webLogoPath), true, 'Missing public/assets/brand/H56.jpg');
  assert.equal(fs.existsSync(androidLogoPath), true, 'Missing drawable-nodpi/h56_logo.jpg');
  assert.equal(
    Buffer.compare(fs.readFileSync(webLogoPath), fs.readFileSync(sourceLogoPath)),
    0,
    'Web H56.jpg must match original android/H56.jpg byte-for-byte'
  );
  assert.equal(
    Buffer.compare(fs.readFileSync(androidLogoPath), fs.readFileSync(sourceLogoPath)),
    0,
    'Android drawable h56_logo.jpg must match original android/H56.jpg byte-for-byte'
  );

  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
  assert.equal(indexHtml.includes('id="gbu-boot-splash"'), true);
  assert.equal(indexHtml.includes('Github Batch Uploader'), true);
  assert.equal(indexHtml.includes('build by @hasyim56_modder'), true);
  assert.equal(indexHtml.includes('/assets/brand/H56.jpg'), true);
  assert.equal(indexHtml.includes('prefers-color-scheme: light'), true);

  const splashCss = fs.readFileSync(path.join(rootDir, 'src/styles/splash.css'), 'utf-8');
  assert.equal(splashCss.includes(':root[data-theme="light"] .gbu-splash-overlay'), true);
  assert.equal(splashCss.includes(':root[data-theme="dark"] .gbu-splash-overlay'), true);

  const nativeSplashLayout = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/res/layout/view_native_splash.xml'),
    'utf-8'
  );
  assert.equal(nativeSplashLayout.includes('@drawable/h56_logo'), true);
  assert.equal(nativeSplashLayout.includes('@font/pixelify_sans'), true);
  assert.equal(nativeSplashLayout.includes('@font/space_mono'), true);

  const dayColors = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/res/values/colors.xml'),
    'utf-8'
  );
  const nightColors = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/res/values-night/colors.xml'),
    'utf-8'
  );
  assert.equal(dayColors.includes('<color name="splash_bg">#F4F4F2</color>'), true);
  assert.equal(nightColors.includes('<color name="splash_bg">#000000</color>'), true);

  const androidStrings = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/res/values/strings.xml'),
    'utf-8'
  );
  assert.equal(androidStrings.includes('Github Batch Uploader'), true);
  assert.equal(androidStrings.includes('build by @hasyim56_modder'), true);
});




