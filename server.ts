import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { createApp } from './src/server/app.ts';

const BASE_DIR = process.cwd();
const PORT = Number(process.env.PORT) || 3000;
const DIST_DIR = path.resolve(BASE_DIR, 'frontend/dist');

const { app } = createApp({ dataDir: path.join(BASE_DIR, 'data') });

if (process.env.NODE_ENV === 'production' && fs.existsSync(DIST_DIR)) {
  const expressStatic = (await import('express')).default.static;
  app.use(expressStatic(DIST_DIR));
  app.use((_req: Request, res: Response) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
} else {
  const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
    createViteServer({
      root: path.resolve(BASE_DIR, 'frontend'),
      configFile: path.resolve(BASE_DIR, 'frontend/vite.config.ts'),
      server: {
        middlewareMode: true,
        allowedHosts: true,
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

app.listen(PORT, '0.0.0.0', () => {
  console.log(`LoRA Commons listening on http://0.0.0.0:${PORT}`);
});
