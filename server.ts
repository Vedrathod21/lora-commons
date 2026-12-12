import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { createApp } from './src/server/app.ts';

const BASE_DIR = process.cwd();
const PORT = Number(process.env.PORT) || 3000;
const DIST_DIR = path.resolve(BASE_DIR, 'frontend/dist');
const IS_VERCEL = Boolean(process.env.VERCEL);

function resolveDataDir(): string {
  const customDir = process.env.LORA_COMMONS_DATA_DIR?.trim();
  if (customDir) {
    return path.resolve(customDir);
  }
  const bundledDir = path.join(BASE_DIR, 'data');
  if (!IS_VERCEL) {
    return bundledDir;
  }

  // Vercel serverless filesystem is read-only outside /tmp
  const tmpDataDir = path.join(os.tmpdir(), 'lora-commons-data');
  if (!fs.existsSync(tmpDataDir)) {
    fs.mkdirSync(tmpDataDir, { recursive: true });
    for (const sub of ['datasets', 'manifests', 'models']) {
      const srcSub = path.join(bundledDir, sub);
      const dstSub = path.join(tmpDataDir, sub);
      if (fs.existsSync(srcSub)) {
        try {
          fs.cpSync(srcSub, dstSub, { recursive: true });
        } catch {
          // Non-fatal if seed copy fails
        }
      }
    }
  }
  return tmpDataDir;
}

const { app } = createApp({ dataDir: resolveDataDir() });

if (process.env.NODE_ENV === 'production' || IS_VERCEL) {
  if (fs.existsSync(DIST_DIR)) {
    const expressStatic = (await import('express')).default.static;
    app.use(expressStatic(DIST_DIR));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }
} else {
  const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
    createViteServer({
      root: path.resolve(BASE_DIR, 'frontend'),
      configFile: path.resolve(BASE_DIR, 'frontend/vite.config.ts'),
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
      },
      appType: 'spa',
    })
  );
  app.use(async (req: Request, res: Response, next: NextFunction) => {
    try {
      const vite = await vitePromise;
      vite.middlewares(req, res, next);
    } catch (err) {
      next(err);
    }
  });
}

if (!IS_VERCEL) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LoRA Commons listening on http://0.0.0.0:${PORT}`);
  });
}

export default app;

