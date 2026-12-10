import express from 'express';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { authenticate, errorHandler, loadTenants } from './http.ts';
import { analyzeDb, assertRlsEnforced, openDb, pingDb } from './db.ts';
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
  await analyzeDb();
  await loadTenants();
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(requestLog);

  // Probes for the load balancer and the deploy: health never touches the database; ready checks it, and that the
  // tenant boundary still holds, and answers 503 with the reason when it doesn't.
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.get('/api/ready', async (_req, res) => {
    try {
      await pingDb();
      await assertRlsEnforced();
      res.json({ ok: true });
    } catch (e: any) {
      res.status(503).json({ ok: false, reason: String(e?.message ?? e) });
    }
  });

  app.use('/api', express.json({ limit: '4mb' }), authenticate);
  for (const r of [publicRoutes, deliveryRoutes, candidateRoutes, setupRoutes, testingRoutes, interviewRoutes, reportRoutes]) app.use('/api', r);
  app.use('/api', (_req, res) => res.status(404).json({ error: { code: 'not_found', message: 'No such endpoint' } }));
  app.use(errorHandler);

  // Production: serve the built apps (vite build → dist/web).
  const web = resolve('dist/web');
  if (existsSync(web)) {
    // Built assets carry a content hash in their names, so they can be cached for a year; the pages must not be.
    app.use('/assets', express.static(join(web, 'assets'), { immutable: true, maxAge: '365d', index: false }));
    app.use(express.static(web, { index: false, maxAge: '1h' }));
    app.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-cache'); next(); });
    app.get(/^\/campus(\/.*)?$/, (_req, res) => res.sendFile(join(web, 'campus/index.html')));
    app.get(/^\/console(\/.*)?$/, (_req, res) => res.sendFile(join(web, 'console/index.html')));
    app.get('/', (_req, res) => res.sendFile(join(web, 'index.html')));
  }
  return app;
}

const https = /^https:/.test(config.publicUrl);
/** Production browsers get a strict policy: our own scripts only, no framing, no plugins. */
function securityHeaders(req: express.Request, res: express.Response, next: express.NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  // The test screen asks for fullscreen; nothing needs the camera, microphone or location.
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), fullscreen=(self)');
  // The policy is for pages. API answers (JSON, and PDFs opened in a tab) don't need one, and Chrome's PDF viewer
  // obeys object-src, which is also why PDFs opened from a blob: URL (they inherit the page's policy) are allowed.
  if (config.production && !req.path.startsWith('/api/')) {
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self'",
      "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'self' blob:", "frame-src 'self' blob:",
    ].join('; '));
    if (https) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

/**
 * One line per API request with an id the client also gets (X-Request-Id), so a candidate's "something went wrong" can
 * be found in the log. The path is logged without its query string: event streams carry their token there.
 */
function requestLog(req: express.Request, res: express.Response, next: express.NextFunction) {
  const id = (typeof req.headers['x-request-id'] === 'string' && /^[\w-]{8,64}$/.test(req.headers['x-request-id']) ? req.headers['x-request-id'] : randomUUID());
  (req as any).id = id;
  res.setHeader('X-Request-Id', id);
  if (!req.path.startsWith('/api/') || req.path === '/api/health' || process.env.VITEST) return next();
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const line = { t: new Date().toISOString(), id, method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms), ip: req.ip, tenant: req.p?.tenantId, user: req.p?.userId };
    if (config.production) console.log(JSON.stringify(line));
    else if (res.statusCode >= 400 || ms > 500) console.log(`${req.method} ${req.path} ${res.statusCode} ${Math.round(ms)}ms`);
  });
  next();
}
