import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { availableParallelism } from 'node:os';

const dataDir = resolve(process.env.DATA_DIR ?? 'data');

// `--production` works on every shell; `NODE_ENV=production cmd` doesn't run under cmd.exe.
const production = process.env.NODE_ENV === 'production' || process.argv.includes('--production');

/** Settings a production server can't run safely without. Checked at start, so a bad deploy fails before it serves. */
function requireInProduction() {
  if (!production) return;
  const problems: string[] = [];
  // A secret generated into DATA_DIR changes whenever that folder does (a new container, a restore), and with it every
  // sign-in token and the test-day session codes. In production it is set once and kept.
  if (!process.env.APP_SECRET || process.env.APP_SECRET.length < 32) problems.push('APP_SECRET must be set to at least 32 random characters (openssl rand -hex 32)');
  if (!process.env.PUBLIC_URL) problems.push('PUBLIC_URL must be set to the address candidates use, e.g. https://campus.scored.co.in');
  else if (!/^https:\/\//.test(process.env.PUBLIC_URL) && !/localhost|127\.0\.0\.1/.test(process.env.PUBLIC_URL)) problems.push('PUBLIC_URL must start with https://');
  const workers = process.env.WEB_CONCURRENCY;
  if (workers && workers !== '1' && !process.env.DATABASE_URL) problems.push('WEB_CONCURRENCY above 1 needs DATABASE_URL: the embedded database lives in one process');
  if (problems.length) throw new Error(`Refusing to start in production:\n  - ${problems.join('\n  - ')}`);
}
requireInProduction();

function loadSecret(): string {
  if (process.env.APP_SECRET) return process.env.APP_SECRET;
  if (process.env.VITEST) return 'test-secret';
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'secret');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'));
  return readFileSync(file, 'utf8').trim();
}

const port = Number(process.env.PORT ?? 4000);

export const config = {
  port,
  dataDir,
  dbDir: process.env.VITEST ? undefined : join(dataDir, 'pg'),
  uploadsDir: join(dataDir, 'uploads'),
  secret: loadSecret(),
  production,
  /** Show OTPs in API responses and logs. Never in production. */
  devOtp: !production,
  publicUrl: process.env.PUBLIC_URL ?? (production ? `http://localhost:${port}` : 'http://localhost:3005'),
  defaultTenant: process.env.TENANT_SLUG ?? 'scored',
  jobs: !process.env.VITEST && process.env.JOBS !== 'off',
  /** Server processes on this machine. `auto` is one per CPU. More than one needs DATABASE_URL. */
  workers: process.env.WEB_CONCURRENCY === 'auto' ? availableParallelism() : Math.max(1, Number(process.env.WEB_CONCURRENCY ?? 1) || 1),
  /** On SIGTERM, keep serving this long while /api/ready says 503, so the load balancer stops sending traffic first. */
  drainMs: Number(process.env.SHUTDOWN_DELAY_MS ?? (production ? 5000 : 0)),
  /** The demo organisation (with its known staff password) is created on an empty database only when asked for in production. */
  demoSeed: process.env.DEMO_SEED ? process.env.DEMO_SEED !== 'off' : !production,
  /** PGlite only: a nightly copy of the data directory, keeping this many days. 0 turns it off. */
  backupDays: Number(process.env.BACKUP_DAYS ?? 14),
  backupDir: resolve(process.env.BACKUP_DIR ?? join(dataDir, 'backups')),
};
