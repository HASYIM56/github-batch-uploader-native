import { execFile, spawn } from 'child_process';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { createServer as createViteServer } from 'vite';
import { recoverInterruptedTasks, transitionTaskStatus } from './src/core/taskManager';
import type { BackgroundTask } from './src/core/types';

const execFileAsync = promisify(execFile);
const DOTNET_CLI_CSPROJ = path.resolve(
  process.cwd(),
  'dotnet-octokit-provider',
  'OctokitBatchUploader.Cli',
  'OctokitBatchUploader.Cli.csproj'
);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), '.data');
const TASKS_FILE = path.resolve(DATA_DIR, 'tasks-state.json');

interface PersistedServerState {
  tasks: BackgroundTask[];
  updatedAt: number;
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readTasksFromDisk(): BackgroundTask[] {
  try {
    ensureDataDir();
    if (!fs.existsSync(TASKS_FILE)) {
      return [];
    }
    const raw = fs.readFileSync(TASKS_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as PersistedServerState;
    if (!Array.isArray(parsed.tasks)) {
      return [];
    }
    return parsed.tasks;
  } catch {
    return [];
  }
}

function writeTasksToDisk(tasks: BackgroundTask[]): void {
  ensureDataDir();
  const payload: PersistedServerState = {
    tasks: tasks.slice(-50),
    updatedAt: Date.now(),
  };
  const tmpFile = path.resolve(DATA_DIR, 'tasks-state.tmp.json');
  fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf-8');
  fs.renameSync(tmpFile, TASKS_FILE);
}

// Recover any stale running tasks from an unexpected server restart
let taskStore: BackgroundTask[] = recoverInterruptedTasks(readTasksFromDisk());
writeTasksToDisk(taskStore);

async function bootstrapServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Lightweight health & capability endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      mode: process.env.NODE_ENV === 'production' ? 'production' : 'development',
      taskCount: taskStore.length,
      timestamp: Date.now(),
    });
  });

  // List persisted background upload tasks
  app.get('/api/tasks', (_req, res) => {
    res.json({ tasks: taskStore });
  });

  // Upsert or enqueue a task checkpoint (never accepts or stores PAT tokens)
  app.post('/api/tasks', (req, res) => {
    const body = req.body as Partial<BackgroundTask> | undefined;
    if (!body || typeof body.id !== 'string' || !body.id.trim()) {
      res.status(400).json({ error: 'Task id is required.' });
      return;
    }

    const sanitized: BackgroundTask = {
      id: body.id.trim().slice(0, 80),
      owner: String(body.owner || '').slice(0, 100),
      repo: String(body.repo || '').slice(0, 120),
      branch: String(body.branch || 'main').slice(0, 120),
      commitMessage: String(body.commitMessage || '').slice(0, 300),
      basePath: String(body.basePath || '').slice(0, 200),
      keepRootFolder: Boolean(body.keepRootFolder),
      forcePush: Boolean(body.forcePush),
      isDryRun: Boolean(body.isDryRun),
      status: body.status || 'pending',
      totalFiles: Number(body.totalFiles || 0),
      completedFiles: Number(body.completedFiles || 0),
      failedFiles: Number(body.failedFiles || 0),
      totalBytes: Number(body.totalBytes || 0),
      uploadedBytes: Number(body.uploadedBytes || 0),
      progressPercent: Math.max(0, Math.min(100, Number(body.progressPercent || 0))),
      currentPhase: String(body.currentPhase || 'Menunggu antrean').slice(0, 200),
      createdAt: Number(body.createdAt || Date.now()),
      updatedAt: Date.now(),
      commitSha: body.commitSha ? String(body.commitSha).slice(0, 64) : undefined,
      commitUrl: body.commitUrl ? String(body.commitUrl).slice(0, 300) : undefined,
      errorMessage: body.errorMessage ? String(body.errorMessage).slice(0, 300) : undefined,
      retryCount: Number(body.retryCount || 0),
      wasRecoveredFromInterruption: Boolean(body.wasRecoveredFromInterruption),
      filePaths: Array.isArray(body.filePaths)
        ? body.filePaths.slice(0, 500).map((p) => String(p).slice(0, 300))
        : undefined,
    };

    const idx = taskStore.findIndex((t) => t.id === sanitized.id);
    if (idx >= 0) {
      taskStore[idx] = sanitized;
    } else {
      taskStore.push(sanitized);
    }

    writeTasksToDisk(taskStore);
    res.json({ task: sanitized });
  });

  // Transition task state safely via server-side state machine
  app.post('/api/tasks/:id/transition', (req, res) => {
    const { id } = req.params;
    const { action, patch } = req.body as {
      action?: 'start' | 'pause' | 'resume' | 'complete' | 'fail' | 'cancel' | 'retry';
      patch?: Partial<BackgroundTask>;
    };

    const idx = taskStore.findIndex((t) => t.id === id);
    if (idx < 0) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (!action) {
      res.status(400).json({ error: 'Action is required.' });
      return;
    }

    taskStore[idx] = transitionTaskStatus(taskStore[idx], action, Date.now(), patch || {});
    writeTasksToDisk(taskStore);
    res.json({ task: taskStore[idx] });
  });

  // Remove a task or clear finished tasks
  app.delete('/api/tasks/:id', (req, res) => {
    const { id } = req.params;
    taskStore = taskStore.filter((t) => t.id !== id);
    writeTasksToDisk(taskStore);
    res.json({ tasks: taskStore });
  });

  app.post('/api/tasks/clear-finished', (_req, res) => {
    taskStore = taskStore.filter(
      (t) => t.status === 'pending' || t.status === 'running' || t.status === 'paused'
    );
    writeTasksToDisk(taskStore);
    res.json({ tasks: taskStore });
  });

  // Optional C# Octokit.NET CLI host bridge (active only when .NET 8 SDK/runtime is installed on host)
  app.get('/api/octokit-dotnet/status', async (_req, res) => {
    const projectPresent = fs.existsSync(DOTNET_CLI_CSPROJ);
    if (!projectPresent) {
      res.json({ available: false, projectPresent: false, dotnetVersion: null });
      return;
    }
    try {
      const { stdout } = await execFileAsync('dotnet', ['--version'], { timeout: 3000 });
      res.json({
        available: true,
        projectPresent: true,
        dotnetVersion: stdout.trim(),
        provider: 'GitHub Batch Upload (Octokit.NET)',
      });
    } catch {
      res.json({ available: false, projectPresent: true, dotnetVersion: null });
    }
  });

  app.post('/api/octokit-dotnet/evaluate', async (req, res) => {
    if (!fs.existsSync(DOTNET_CLI_CSPROJ)) {
      res.status(404).json({ available: false, error: 'OctokitBatchUploader.Cli project not found.' });
      return;
    }
    const rawFiles = Array.isArray(req.body?.files) ? req.body.files : [];
    const safeFiles = rawFiles.slice(0, 1000).map((f: Record<string, unknown>, idx: number) => ({
      Id: String(f?.id ?? `f-${idx}`).slice(0, 80),
      LocalFilePath: '',
      RepositoryPath: String(f?.finalPath ?? f?.repositoryPath ?? '').slice(0, 300),
      SizeBytes: Math.max(0, Number(f?.size ?? f?.sizeBytes ?? 0) || 0),
      MimeType: String(f?.mimeType ?? 'application/octet-stream').slice(0, 120),
    }));

    try {
      const child = spawn(
        'dotnet',
        ['run', '--project', DOTNET_CLI_CSPROJ, '--', 'evaluate'],
        { stdio: ['pipe', 'pipe', 'pipe'] }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', () => {
        if (!res.headersSent) {
          res.json({ available: false, reason: 'dotnet runtime not available on host' });
        }
      });
      child.on('close', (code) => {
        if (res.headersSent) return;
        if (code !== 0) {
          res.status(500).json({ available: true, error: stderr.trim() || `dotnet exited with ${code}` });
          return;
        }
        try {
          res.json({ available: true, report: JSON.parse(stdout) });
        } catch {
          res.status(500).json({ available: true, error: 'Invalid JSON from C# OctokitBatchUploader.Cli' });
        }
      });
      child.stdin.write(JSON.stringify({ files: safeFiles }));
      child.stdin.end();
    } catch {
      res.json({ available: false, reason: 'dotnet runtime not available on host' });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (
            filePath.includes(`${path.sep}fonts${path.sep}`) ||
            filePath.includes(`${path.sep}assets${path.sep}`)
          ) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GitHub Batch Uploader server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrapServer();
