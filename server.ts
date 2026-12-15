import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createNodeFallbackHandler } from './backend/node-fallback.ts';

function parsePortArg(): number | null {
  const idx = process.argv.indexOf('--port');
  if (idx !== -1 && process.argv[idx + 1]) {
    const parsed = Number(process.argv[idx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

const PORT = parsePortArg() || Number(process.env.PORT || 3000);
const IS_DEV = process.argv.includes('--dev');
const DJANGO_PORT = Number(process.env.DJANGO_PORT || 18000);
const ROOT = process.cwd();
const BACKEND_DIR = path.join(ROOT, 'backend');
const nodeFallbackHandler = createNodeFallbackHandler(BACKEND_DIR);

let djangoProc: ChildProcess | null = null;
let djangoReady = false;
let djangoUnavailable = false;
let djangoBootPromise: Promise<boolean> | null = null;
let shuttingDown = false;

function runCmd(cmd: string, args: string[], cwd = ROOT): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: 'inherit' });
    child.on('close', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
}

async function hasDjango(pyBin: string): Promise<boolean> {
  const code = await runCmd(pyBin, ['-c', 'import django']);
  return code === 0;
}

async function resolveOrBootstrapPython(): Promise<string | null> {
  const candidates = [
    path.join(ROOT, '.venv', 'bin', 'python'),
    '/tmp/hrw_django_venv/bin/python',
    'python3',
  ];

  for (const bin of candidates) {
    if ((bin === 'python3' || fs.existsSync(bin)) && (await hasDjango(bin))) {
      return bin;
    }
  }

  // Verify python3 exists before attempting venv bootstrap
  if ((await runCmd('python3', ['--version'])) !== 0) {
    console.warn('[django] python3 is unavailable in this runtime environment.');
    return null;
  }

  // Self-bootstrap Django into /tmp/hrw_django_venv if container cold-started without .venv
  const venvDir = '/tmp/hrw_django_venv';
  const venvPy = path.join(venvDir, 'bin', 'python');
  const venvPip = path.join(venvDir, 'bin', 'pip');
  console.log('[django] Bootstrapping Python virtualenv with Django...');
  await runCmd('python3', ['-m', 'venv', '--without-pip', venvDir]);
  if (!fs.existsSync(venvPy)) {
    console.warn('[django] Failed to create Python virtualenv.');
    return null;
  }
  try {
    const res = await fetch('https://bootstrap.pypa.io/get-pip.py');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const scriptText = await res.text();
    fs.writeFileSync('/tmp/get-pip.py', scriptText, 'utf8');
  } catch (err) {
    console.warn('[django] Failed to download get-pip.py:', err instanceof Error ? err.message : err);
    return null;
  }
  await runCmd(venvPy, ['/tmp/get-pip.py', '--quiet']);
  await runCmd(venvPip, ['install', '--quiet', 'django']);
  return (await hasDjango(venvPy)) ? venvPy : null;
}

function checkDjangoHealth(timeoutMs = 800): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const req = http.get(
      { hostname: '127.0.0.1', port: DJANGO_PORT, path: '/api/health/', timeout: timeoutMs },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForDjango(timeoutMs = 30000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (shuttingDown) return false;
    if (await checkDjangoHealth(1000)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function startDjangoInternal(): Promise<boolean> {
  const managePy = path.join(BACKEND_DIR, 'manage.py');
  if (!fs.existsSync(managePy)) {
    console.warn('[django] backend/manage.py not found');
    return false;
  }

  // Reuse an already-healthy Django process on the configured loopback port
  if (await checkDjangoHealth(600)) {
    djangoReady = true;
    console.log(`[django] Connected to existing backend on http://127.0.0.1:${DJANGO_PORT}`);
    return true;
  }

  const py = await resolveOrBootstrapPython();
  if (!py) {
    return false;
  }

  const initialMigration = path.join(BACKEND_DIR, 'cms', 'migrations', '0001_initial.py');
  if (!fs.existsSync(initialMigration)) {
    await runCmd(py, [managePy, 'makemigrations', 'cms', '--noinput'], BACKEND_DIR);
  }

  // Run migrations cleanly; /api/health/ runs ensure_seeded() idempotently on first probe
  await runCmd(py, [managePy, 'migrate', '--noinput', '--verbosity', '0'], BACKEND_DIR);

  const proc = spawn(
    py,
    [managePy, 'runserver', `127.0.0.1:${DJANGO_PORT}`, '--noreload'],
    {
      cwd: BACKEND_DIR,
      stdio: 'inherit',
    }
  );
  djangoProc = proc;

  proc.on('error', (err) => {
    console.error('[django] Process spawn error:', err.message);
    if (djangoProc === proc) {
      djangoProc = null;
      djangoReady = false;
      djangoBootPromise = null;
    }
  });

  proc.on('exit', (code) => {
    if (djangoProc === proc) {
      djangoProc = null;
      djangoReady = false;
      if (!shuttingDown) {
        djangoBootPromise = null;
        if (code !== null && code !== 0) {
          console.error(`[django] exited with code ${code}`);
        }
      }
    }
  });

  djangoReady = await waitForDjango(30000);
  if (djangoReady) {
    djangoUnavailable = false;
    console.log(`[django] Ready on http://127.0.0.1:${DJANGO_PORT}`);
  } else {
    djangoUnavailable = true;
    console.warn('[django] Backend unavailable in this runtime; activating built-in Node.js CMS fallback.');
  }
  return djangoReady;
}

function ensureDjangoReady(forceRecheck = false): Promise<boolean> {
  if (djangoReady && !forceRecheck) {
    return Promise.resolve(true);
  }
  if (djangoUnavailable && !forceRecheck) {
    return Promise.resolve(false);
  }
  if (!djangoBootPromise) {
    djangoBootPromise = startDjangoInternal()
      .then((ok) => {
        if (!ok) {
          djangoUnavailable = true;
          console.log('[server] Using built-in Node.js CMS backend (Django API compatible).');
        }
        return ok;
      })
      .catch((err) => {
        console.error('[django] Failed to start:', err);
        djangoReady = false;
        djangoUnavailable = true;
        return false;
      })
      .finally(() => {
        if (!djangoReady) {
          djangoBootPromise = null;
        }
      });
  }
  return djangoBootPromise;
}

function forwardToDjango(
  req: express.Request,
  res: express.Response,
  attempt: number
): void {
  if (req.destroyed || res.writableEnded) {
    return;
  }

  const proxyReq = http.request(
    {
      hostname: '127.0.0.1',
      port: DJANGO_PORT,
      path: req.originalUrl,
      method: req.method,
      headers: {
        ...req.headers,
        host: `127.0.0.1:${DJANGO_PORT}`,
      },
    },
    (proxyRes) => {
      if (!res.headersSent) {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      }
      proxyRes.pipe(res, { end: true });
    }
  );

  proxyReq.on('error', async (err: NodeJS.ErrnoException) => {
    const isTransientConnErr =
      err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET';
    const isBodylessMethod =
      req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';

    if (isTransientConnErr) {
      djangoReady = false;
      djangoBootPromise = null;
      if (attempt === 0 && isBodylessMethod && !res.headersSent && !req.destroyed) {
        const recovered = await ensureDjangoReady(true);
        if (recovered && !res.headersSent && !req.destroyed) {
          forwardToDjango(req, res, 1);
          return;
        }
      }
    }

    if (!res.headersSent) {
      console.error('[proxy] Django error:', err.message);
      res.status(503).json({ error: 'Django 后端正在初始化，请稍候重试。' });
    }
  });

  req.resume();
  req.pipe(proxyReq, { end: true });
}

async function proxyToDjango(req: express.Request, res: express.Response) {
  if (djangoUnavailable) {
    await nodeFallbackHandler(req, res);
    return;
  }

  if (!djangoReady) {
    // Pause body stream so POST/PUT/multipart payloads are preserved while Django finishes booting
    req.pause();
    const ready = await ensureDjangoReady();
    if (req.destroyed || res.writableEnded) {
      return;
    }
    if (!ready) {
      req.resume();
      await nodeFallbackHandler(req, res);
      return;
    }
  }

  forwardToDjango(req, res, 0);
}

async function bootstrap() {
  // Kick off Django startup immediately in parallel with Vite middleware initialization
  const djangoInit = ensureDjangoReady();

  const app = express();

  // Stream /api/* and /uploads/* directly to Django (supports multipart upload & video Range seeking)
  app.use('/api', proxyToDjango);
  app.use('/uploads', proxyToDjango);

  const distDir = path.join(ROOT, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const useViteDev = IS_DEV || !fs.existsSync(distIndex);

  if (useViteDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(ROOT, 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[server] Vue + Django gateway (${useViteDev ? 'dev' : 'prod'}) running at http://0.0.0.0:${PORT}`
    );
  });

  const shutdown = () => {
    shuttingDown = true;
    server.close();
    if (djangoProc && !djangoProc.killed) {
      djangoProc.kill('SIGTERM');
    }
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  void djangoInit;
}

bootstrap().catch((err) => {
  console.error('[server] Failed to start:', err);
  process.exit(1);
});
