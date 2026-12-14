import cluster from 'node:cluster';
import { config } from './config.ts';

/**
 * One process, or with WEB_CONCURRENCY a primary and that many workers sharing the port. The primary migrates and
 * seeds once, then forks; it restarts a worker that dies, and on SIGTERM drains them all. Each worker serves requests
 * and runs the jobs (each job runs in only one process at a time, see jobs.ts).
 */
if (config.workers > 1 && !process.env.DATABASE_URL) {
  console.error('WEB_CONCURRENCY above 1 needs DATABASE_URL: the embedded database lives in one process.');
  process.exit(1);
}
if (config.workers > 1 && cluster.isPrimary) await primary();
else await serve(cluster.isPrimary);

async function prepare() {
  const { asSystem, closeDb, dbKind, openDb } = await import('./db.ts');
  const { loadTenants } = await import('./http.ts');
  await openDb(config.dbDir);
  const empty = (await asSystem((t) => t.q('SELECT count(*)::int AS n FROM tenants')))[0].n === 0;
  if (empty && config.demoSeed) {
    // First start: create the demo organisation so the apps work straight away.
    const { seedDemo, printDemo } = await import('../seed/seed.ts');
    printDemo(await seedDemo());
    await loadTenants();
  }
  if (config.production) {
    const { transports } = await import('./notify.ts');
    // Registration and the portal sign in by SMS code: without a provider no candidate can get in.
    if (!transports.sms) console.warn('[warn] No SMS provider (MSG91_AUTH_KEY, MSG91_TEMPLATES): candidates cannot receive sign-in codes.');
    if (!transports.email) console.warn('[warn] No email provider (SMTP_URL): emails to candidates and TPOs will be skipped.');
    if (dbKind() === 'pglite') console.warn(`[warn] Embedded database; nightly backups go to ${config.backupDir}. Copy them off this machine.`);
  }
  return { closeDb };
}

async function primary() {
  const { closeDb } = await prepare();
  await closeDb();
  console.log(`Starting ${config.workers} server processes on port ${config.port}`);
  const crashes: number[] = [];
  let stopping = false;
  const fork = () => cluster.fork();
  cluster.on('exit', (w, code, signal) => {
    if (stopping) return;
    console.error(`[cluster] process ${w.process.pid} stopped (${signal ?? code}); starting another`);
    const now = Date.now();
    crashes.push(now);
    // A worker that dies straight after starting will die again: stop rather than spin.
    if (crashes.filter((t) => now - t < 60_000).length > 10) {
      console.error('[cluster] more than 10 crashes in a minute; giving up');
      process.exit(1);
    }
    setTimeout(fork, 1000);
  });
  for (let i = 0; i < config.workers; i++) fork();
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: stopping ${Object.keys(cluster.workers ?? {}).length} processes`);
    for (const w of Object.values(cluster.workers ?? {})) w?.process.kill('SIGTERM');
    const left = () => Object.keys(cluster.workers ?? {}).length;
    const check = setInterval(() => { if (!left()) { clearInterval(check); process.exit(0); } }, 200);
    setTimeout(() => process.exit(1), config.drainMs + 20_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

async function serve(alone: boolean) {
  if (alone) await prepare();
  const { createApp, startDraining } = await import('./app.ts');
  const { startJobs, stopJobs } = await import('./jobs.ts');
  const { closeDb, dbKind } = await import('./db.ts');
  const { telemetry } = await import('./otel.ts');
  const app = await createApp();
  if (config.jobs) startJobs();
  const server = app.listen(config.port, () => { if (alone) console.log(`Campus API on http://localhost:${config.port} (${dbKind()})`); });
  // Behind a load balancer: keep idle connections open longer than it does, so it never reuses one we just closed.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  let stopping = false;
  async function shutdown(signal: string, exitCode = 0) {
    if (stopping) return;
    stopping = true;
    if (alone) console.log(`${signal}: finishing requests and stopping`);
    // Say "not ready" and keep serving a moment, so the load balancer moves traffic away before connections close.
    startDraining();
    if (config.drainMs) await new Promise((r) => setTimeout(r, config.drainMs));
    // Event streams never end on their own; give the rest 10 s, then close what's left.
    const force = setTimeout(() => server.closeAllConnections(), 10_000).unref();
    server.closeIdleConnections();
    await new Promise((r) => server.close(r));
    clearTimeout(force);
    await stopJobs();
    // The embedded database must be closed to flush its last writes to disk.
    await closeDb();
    // The last minute of metrics, and the spans and log lines still buffered, are sent before the process goes.
    await telemetry.shutdown();
    process.exit(exitCode);
  }
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
  // After an uncaught exception the process is in an unknown state: log it and exit, to be restarted clean.
  process.on('uncaughtException', (e) => {
    console.error('[uncaughtException]', e);
    void shutdown('uncaughtException', 1);
    setTimeout(() => process.exit(1), 15_000).unref();
  });
}
