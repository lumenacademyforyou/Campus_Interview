import { createApp } from './app.ts';
import { config } from './config.ts';
import { startJobs, stopJobs } from './jobs.ts';
import { asSystem, closeDb, dbKind } from './db.ts';
import { loadTenants } from './http.ts';
import { transports } from './notify.ts';

const app = await createApp();
const empty = (await asSystem((t) => t.q('SELECT count(*)::int AS n FROM tenants')))[0].n === 0;
if (empty && config.demoSeed) {
  // First start: create the demo organisation so the apps work straight away.
  const { seedDemo, printDemo } = await import('../seed/seed.ts');
  printDemo(await seedDemo());
  await loadTenants();
}
if (config.production) {
  // Registration and the portal sign in by SMS code: without a provider no candidate can get in.
  if (!transports.sms) console.warn('[warn] No SMS provider (MSG91_AUTH_KEY, MSG91_TEMPLATES): candidates cannot receive sign-in codes.');
  if (!transports.email) console.warn('[warn] No email provider (SMTP_URL): emails to candidates and TPOs will be skipped.');
  if (dbKind() === 'pglite') console.warn(`[warn] Embedded database; nightly backups go to ${config.backupDir}. Copy them off this machine.`);
}
if (config.jobs) startJobs();
const server = app.listen(config.port, () => console.log(`Campus API on http://localhost:${config.port} (${dbKind()})`));
// Behind a load balancer: keep idle connections open longer than it does, so it never reuses one we just closed.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: finishing requests and stopping`);
  // Event streams never end on their own; give the rest 10 s, then close what's left.
  const force = setTimeout(() => server.closeAllConnections(), 10_000).unref();
  await new Promise((r) => server.close(r));
  clearTimeout(force);
  await stopJobs();
  // The embedded database must be closed to flush its last writes to disk.
  await closeDb();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
