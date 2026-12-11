import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_UPLOAD_METHOD_ID,
  OCTOKIT_NET_UPLOAD_METHOD_ID,
  UploadMethodResolver,
} from './UploadMethodResolver';
import {
  GitHubUploadQueue,
  OCTOKIT_REGULAR_GIT_BLOB_MAX_BYTES,
} from './GitHubUploadQueue';
import {
  GitHubCommitService,
  OctokitCommitCancelledError,
  partitionTreeEntries,
} from './GitHubCommitService';
import { GitHubUploadStateStore } from './GitHubUploadStateStore';
import { GitHubBatchUploadProvider } from './GitHubBatchUploadProvider';
import { GitHubBackgroundWorker } from './GitHubBackgroundWorker';
import type { QueuedFileItem } from '../core/types';
import type { OctokitBatchTask } from './IGitHubUploadProvider';

function makeQueuedFile(
  id: string,
  path: string,
  size: number,
  content?: Uint8Array | string
): QueuedFileItem {
  const blobPart =
    content === undefined
      ? new Uint8Array(Math.min(size, 64))
      : typeof content === 'string'
        ? new TextEncoder().encode(content)
        : new Uint8Array(content);
  const file = new File([blobPart], path.split('/').pop() || 'file.bin', {
    type: typeof content === 'string' ? 'text/plain' : 'application/octet-stream',
  });
  return {
    id,
    file,
    name: file.name,
    rawPath: path,
    hasRootFolder: path.includes('/'),
    finalPath: path,
    size,
    status: 'ready',
    message: 'Siap',
  };
}

test('UploadMethodResolver preserves legacy default and registers Octokit.NET method alongside it', () => {
  const resolver = new UploadMethodResolver();
  const provider = new GitHubBatchUploadProvider();
  resolver.registerProvider(provider);

  const list = resolver.listDescriptors();
  assert.equal(list.length, 2);
  assert.equal(list[0].id, DEFAULT_UPLOAD_METHOD_ID);
  assert.equal(list[0].isDefault, true);
  assert.equal(list[1].id, OCTOKIT_NET_UPLOAD_METHOD_ID);
  assert.equal(list[1].displayName, 'GitHub Batch Upload (Octokit.NET)');
  assert.equal(list[1].capabilities.supportsDirectStreamingBlobApi, false);

  assert.equal(resolver.normalizeMethodId(undefined), DEFAULT_UPLOAD_METHOD_ID);
  assert.equal(
    resolver.normalizeMethodId('github_batch_octokit_net'),
    OCTOKIT_NET_UPLOAD_METHOD_ID
  );
  assert.equal(resolver.getProvider(DEFAULT_UPLOAD_METHOD_ID), undefined);
  assert.equal(resolver.getProvider(OCTOKIT_NET_UPLOAD_METHOD_ID), provider);
});

test('GitHubUploadQueue supports 100 MB+ multi-file batch and flags >= 100 MiB individual files for Git LFS', () => {
  const queue = new GitHubUploadQueue();
  const files: QueuedFileItem[] = [
    makeQueuedFile('1', 'app/chunk-a.bin', 60 * 1024 * 1024),
    makeQueuedFile('2', 'app/chunk-b.bin', 55 * 1024 * 1024),
    makeQueuedFile('3', 'videos/large.mp4', OCTOKIT_REGULAR_GIT_BLOB_MAX_BYTES),
  ];

  const { eligible, oversizedForLfs, report } = queue.prepareQueueRecords(files);
  assert.equal(report.totalFiles, 3);
  assert.equal(report.eligibleRegularGitFiles, 2);
  assert.equal(report.requiresLfsCount, 1);
  assert.ok(report.totalBatchBytes > 100 * 1024 * 1024);
  assert.equal(report.withinRegularGitBlobLimits, false);
  assert.equal(eligible.length, 2);
  assert.equal(oversizedForLfs.length, 1);
  assert.equal(report.lfsCandidates[0].recommendedPattern, '*.mp4');
});

test('GitHubUploadQueue chooses utf-8 for clean text files and base64 for binary payloads', async () => {
  const queue = new GitHubUploadQueue();
  const textRecord = queue.prepareQueueRecords([
    makeQueuedFile('t1', 'docs/readme.md', 21, '# Hello Octokit Queue'),
  ]).eligible[0];
  const binRecord = queue.prepareQueueRecords([
    makeQueuedFile(
      'b1',
      'assets/icon.bin',
      4,
      new Uint8Array([0x00, 0x01, 0xfe, 0xff])
    ),
  ]).eligible[0];

  const textPayload = await queue.readBlobPayloadChunked(textRecord);
  assert.equal(textPayload.encoding, 'utf-8');
  assert.equal(textPayload.content, '# Hello Octokit Queue');

  const binPayload = await queue.readBlobPayloadChunked(binRecord);
  assert.equal(binPayload.encoding, 'base64');
  assert.equal(
    binPayload.content,
    Buffer.from([0x00, 0x01, 0xfe, 0xff]).toString('base64')
  );
});

test('partitionTreeEntries splits huge directory trees safely across requests', () => {
  const entries = Array.from({ length: 4_500 }, (_, i) => ({
    path: `src/module-${i}/file-${i}.ts`,
    mode: '100644' as const,
    type: 'blob' as const,
    sha: 'a'.repeat(40),
  }));
  const chunks = partitionTreeEntries(entries);
  assert.ok(chunks.length >= 3);
  assert.equal(
    chunks.reduce((sum, c) => sum + c.length, 0),
    4_500
  );
});

test('GitHubCommitService executes end-to-end Git Database API flow, detects conflicts, retries transient 503, and redacts secrets', async () => {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  let blobAttempts = 0;
  let remoteHead = 'parent-sha-111';

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });

    if (url.endsWith('/repos/octocat/demo')) {
      return new Response(
        JSON.stringify({
          private: false,
          default_branch: 'main',
          permissions: { push: true },
        }),
        { status: 200 }
      );
    }
    if (url.endsWith('/git/ref/heads/main') && method === 'GET') {
      return new Response(
        JSON.stringify({ object: { sha: remoteHead } }),
        { status: 200 }
      );
    }
    if (url.endsWith('/git/commits/parent-sha-111')) {
      return new Response(
        JSON.stringify({ tree: { sha: 'base-tree-000' } }),
        { status: 200 }
      );
    }
    if (url.endsWith('/git/blobs') && method === 'POST') {
      blobAttempts++;
      if (blobAttempts === 1) {
        return new Response(
          JSON.stringify({
            message: 'Temporary error for ghp_secretToken1234567890',
          }),
          { status: 503, headers: { 'Retry-After': '0' } }
        );
      }
      return new Response(JSON.stringify({ sha: 'blob-sha-aaa' }), {
        status: 201,
      });
    }
    if (url.endsWith('/git/trees') && method === 'POST') {
      return new Response(JSON.stringify({ sha: 'new-tree-sha-bbb' }), {
        status: 201,
      });
    }
    if (url.endsWith('/git/commits') && method === 'POST') {
      return new Response(
        JSON.stringify({
          sha: 'new-commit-sha-ccc',
          html_url: 'https://github.com/octocat/demo/commit/new-commit-sha-ccc',
        }),
        { status: 201 }
      );
    }
    if (url.endsWith('/git/refs/heads/main') && method === 'PATCH') {
      remoteHead = 'new-commit-sha-ccc';
      return new Response(JSON.stringify({ object: { sha: remoteHead } }), {
        status: 200,
      });
    }
    return new Response(JSON.stringify({ message: 'Not Found' }), {
      status: 404,
    });
  }) as typeof fetch;

  try {
    const queue = new GitHubUploadQueue();
    const service = new GitHubCommitService(queue);
    const stateStore = new GitHubUploadStateStore();
    const worker = new GitHubBackgroundWorker(queue, service, stateStore);

    const completedPromise = new Promise<OctokitBatchTask>((resolve, reject) => {
      void worker
        .startNewTask(
          {
            token: 'ghp_dummyTokenForMockedTestOnly',
            owner: 'octocat',
            repo: 'demo',
            branch: 'main',
            commitMessage: 'feat: batch octokit upload',
            forcePush: false,
            isDryRun: false,
            policy: {
              wifiOnly: false,
              batterySaver: false,
              autoRetryOnReconnect: true,
              maxRetries: 3,
              concurrency: 1,
              useForegroundService: false,
            },
            files: [
              makeQueuedFile('f1', 'src/hello.txt', 13, 'Hello Octokit'),
            ],
          },
          {
            onTaskUpdated: (t) => {
              if (t.status === 'completed') resolve(t);
              if (t.status === 'failed' || t.status === 'paused') {
                reject(new Error(t.errorMessage || t.currentPhase));
              }
            },
            onFileUpdated: () => {},
            onLog: (msg) => {
              assert.equal(msg.includes('ghp_secretToken'), false);
              assert.equal(msg.includes('ghp_dummyTokenForMockedTestOnly'), false);
            },
          }
        )
        .catch(reject);
    });

    const finished = await completedPromise;
    assert.equal(finished.status, 'completed');
    assert.equal(finished.commitSha, 'new-commit-sha-ccc');
    assert.equal(finished.remoteVerified, true);
    assert.equal(blobAttempts, 2);
    assert.ok(calls.some((c) => c.url.endsWith('/git/trees')));
    assert.ok(calls.some((c) => c.url.endsWith('/git/commits') && c.method === 'POST'));
    assert.ok(calls.some((c) => c.url.endsWith('/git/refs/heads/main') && c.method === 'PATCH'));

    // Also verify branch conflict detection triggers cleanly
    remoteHead = 'different-remote-head-999';
    const conflict = await service.checkBranchConflict(
      'ghp_dummyTokenForMockedTestOnly',
      'octocat',
      'demo',
      'main',
      'parent-sha-111',
      false
    );
    assert.equal(conflict.hasConflict, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GitHubCommitService rejects abort cleanly and GitHubUploadStateStore recovers interrupted tasks as paused', async () => {
  const ac = new AbortController();
  ac.abort();
  const service = new GitHubCommitService();
  await assert.rejects(
    () =>
      service.withExponentialBackoff(
        'aborted-step',
        3,
        ac.signal,
        undefined,
        undefined,
        async () => 'never'
      ),
    OctokitCommitCancelledError
  );

  const store = new GitHubUploadStateStore();
  const interrupted: OctokitBatchTask = {
    id: 'octokit-recover-1',
    methodId: OCTOKIT_NET_UPLOAD_METHOD_ID,
    owner: 'octocat',
    repo: 'demo',
    branch: 'main',
    commitMessage: 'chore: recover',
    forcePush: false,
    isDryRun: false,
    status: 'running',
    totalFiles: 2,
    completedFiles: 1,
    failedFiles: 0,
    totalBytes: 100,
    uploadedBytes: 50,
    progressPercent: 50,
    currentPhase: 'Uploading',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    retryCount: 0,
  };
  await store.saveTask(interrupted);
  const recovered = store.recoverInterruptedTasks(await store.loadAllTasks());
  const match = recovered.find((t) => t.id === 'octokit-recover-1');
  assert.ok(match);
  assert.equal(match.status, 'paused');
  assert.equal(match.wasRecoveredFromInterruption, true);
});
