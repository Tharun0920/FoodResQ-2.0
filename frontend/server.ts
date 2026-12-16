import { spawn, type ChildProcess } from 'child_process';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config({ path: path.resolve(process.cwd(), "../.env") });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PY_HOST = process.env.PYTHON_BACKEND_HOST || '127.0.0.1';
const PY_PORT = Number(process.env.PYTHON_BACKEND_PORT || 8000);

let pyProcess: ChildProcess | null = null;
let shuttingDown = false;

function startPythonBackend(): void {
  if (shuttingDown) return;
  const projectRoot = path.resolve(__dirname, '..');
  const scriptPath = path.resolve(projectRoot, 'backend', 'main.py');
  pyProcess = spawn('python3', [scriptPath], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PYTHON_BACKEND_HOST: PY_HOST,
      PYTHON_BACKEND_PORT: String(PY_PORT),
      PYTHONUNBUFFERED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  pyProcess.stdout?.on('data', (chunk) => {
    process.stdout.write(`[python] ${chunk.toString()}`);
  });
  pyProcess.stderr?.on('data', (chunk) => {
    process.stderr.write(`${chunk.toString()}`);
  });
  pyProcess.on('exit', (code) => {
    pyProcess = null;
    if (!shuttingDown) {
      console.error(`[server] Python backend exited with code ${code}; restarting in 1s...`);
      setTimeout(startPythonBackend, 1000);
    }
  });
}

async function waitForPythonReady(timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const ok = await new Promise<boolean>((resolve) => {
        const req = http.get({ host: PY_HOST, port: PY_PORT, path: '/health', timeout: 1000 }, (res) => {
          res.resume();
          resolve(res.statusCode === 200);
        });
        req.on('error', () => resolve(false));
        req.on('timeout', () => {
          req.destroy();
          resolve(false);
        });
      });
      if (ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  console.warn('[server] Python backend health check timed out; continuing startup.');
}

function proxyToPython(req: Request, res: Response): void {
  const headers: Record<string, string | string[] | undefined> = { ...req.headers };
  headers.host = `${PY_HOST}:${PY_PORT}`;
  const fwdIp = req.ip || req.socket.remoteAddress || '127.0.0.1';
  headers['x-forwarded-for'] = headers['x-forwarded-for']
    ? `${headers['x-forwarded-for']}, ${fwdIp}`
    : fwdIp;
  headers['x-forwarded-proto'] = req.protocol || 'https';

  const proxyReq = http.request(
    {
      host: PY_HOST,
      port: PY_PORT,
      path: req.originalUrl,
      method: req.method,
      headers,
      timeout: 30000,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );

  proxyReq.on('error', () => {
    if (!res.headersSent) {
      res.status(503).json({ error: 'Python backend service is temporarily unavailable.' });
    }
  });

  proxyReq.on('timeout', () => {
    proxyReq.destroy();
    if (!res.headersSent) {
      res.status(504).json({ error: 'Python backend request timed out.' });
    }
  });

  req.pipe(proxyReq);
}

async function bootstrap(): Promise<void> {
  startPythonBackend();
  await waitForPythonReady();

  const app = express();
  app.set('trust proxy', 1);

  // Proxy all Python backend routes transparently (preserves streaming & exact body)
  app.use(['/api', '/health', '/ready', '/openapi.json'], proxyToPython);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const projectRoot = path.resolve(__dirname, '..');
  const keyPath = path.resolve(projectRoot, 'certs', 'localhost-key.pem');
  const certPath = path.resolve(projectRoot, 'certs', 'localhost.pem');
  const useHttps = !isProd && fs.existsSync(keyPath) && fs.existsSync(certPath);

  const server = useHttps
    ? https.createServer(
        {
          key: fs.readFileSync(keyPath),
          cert: fs.readFileSync(certPath),
        },
        app,
      )
    : http.createServer(app);

  server.listen(PORT, '0.0.0.0', () => {
    const proto = useHttps ? 'https' : 'http';
    console.log(`FoodResQ 2.0 Server running on ${proto}://localhost:${PORT} (Python API proxied on ${PY_HOST}:${PY_PORT})`);
  });

  const cleanup = () => {
    shuttingDown = true;
    server.close();
    if (pyProcess) {
      pyProcess.kill('SIGTERM');
    }
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
