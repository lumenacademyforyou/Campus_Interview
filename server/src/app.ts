import express from 'express';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { authenticate, errorHandler, loadTenants } from './http.ts';
import { openDb } from './db.ts';
import { config } from './config.ts';
import { r as publicRoutes } from './routes/public.ts';
import { r as deliveryRoutes } from './routes/delivery.ts';
import { r as candidateRoutes } from './routes/candidate.ts';
import { r as setupRoutes } from './routes/admin-setup.ts';
import { r as testingRoutes } from './routes/admin-testing.ts';
import { r as interviewRoutes } from './routes/admin-interviews.ts';
import { r as reportRoutes } from './routes/reports.ts';

export async function createApp(dbDir = config.dbDir) {
  await openDb(dbDir);
  await loadTenants();
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use('/api', express.json({ limit: '4mb' }), authenticate);
  for (const r of [publicRoutes, deliveryRoutes, candidateRoutes, setupRoutes, testingRoutes, interviewRoutes, reportRoutes]) app.use('/api', r);
  app.use('/api', (_req, res) => res.status(404).json({ error: { code: 'not_found', message: 'No such endpoint' } }));
  app.use(errorHandler);

  // Production: serve the built apps (vite build → dist/web).
  const web = resolve('dist/web');
  if (existsSync(web)) {
    app.use(express.static(web, { index: false }));
    app.get(/^\/campus(\/.*)?$/, (_req, res) => res.sendFile(join(web, 'campus/index.html')));
    app.get(/^\/console(\/.*)?$/, (_req, res) => res.sendFile(join(web, 'console/index.html')));
    app.get('/', (_req, res) => res.sendFile(join(web, 'index.html')));
  }
  return app;
}
