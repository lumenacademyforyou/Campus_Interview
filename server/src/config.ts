import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

const dataDir = resolve(process.env.DATA_DIR ?? 'data');

function loadSecret(): string {
  if (process.env.APP_SECRET) return process.env.APP_SECRET;
  if (process.env.VITEST) return 'test-secret';
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'secret');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'));
  return readFileSync(file, 'utf8').trim();
}

// `--production` works on every shell; `NODE_ENV=production cmd` doesn't run under cmd.exe.
const production = process.env.NODE_ENV === 'production' || process.argv.includes('--production');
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
  jobs: !process.env.VITEST,
};
