import { PGlite } from '@electric-sql/pglite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Postgres (PGlite, in-process) with the platform's tenancy model: every tenant table has RLS keyed on
 * app.tenant_id, and every request runs inside withTenant() as the non-superuser role lumen_app.
 */
export interface Tx {
  tenantId: string;
  q<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = any>(sql: string, params?: unknown[]): Promise<T | undefined>;
}

let db: PGlite | undefined;
const APPEND_ONLY = ['campus_stage_history', 'campus_attempt_events', 'audit_log'];

const RLS_SQL = `
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT c.table_name FROM information_schema.columns c
           JOIN information_schema.tables tb ON tb.table_name = c.table_name AND tb.table_schema = c.table_schema
           WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND tb.table_type = 'BASE TABLE' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN tenant_id SET DEFAULT nullif(current_setting(''app.tenant_id'', true), '''')::uuid', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO lumen_app', t);
  END LOOP;
END $$;
GRANT SELECT ON tenants TO lumen_app;
${APPEND_ONLY.map((t) => `REVOKE UPDATE, DELETE ON ${t} FROM lumen_app;`).join('\n')}
`;

function wrap(tx: { query: PGlite['query'] }, tenantId: string): Tx {
  return {
    tenantId,
    q: async (sql, params) => (await tx.query<any>(sql, params)).rows,
    one: async (sql, params) => (await tx.query<any>(sql, params)).rows[0],
  };
}

export async function openDb(dataDir?: string): Promise<void> {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  db = dataDir ? new PGlite(dataDir) : new PGlite();
  await db.waitReady;
  await db.exec(`DO $$ BEGIN CREATE ROLE lumen_app NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now());`);
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const dir = join(import.meta.dirname, '../migrations');
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = readFileSync(join(dir, f), 'utf8');
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
    });
  }
  await db.exec(RLS_SQL);
  await assertRlsEnforced();
}

/** Refuses to start if any tenant table is missing its policy. */
export async function assertRlsEnforced(): Promise<void> {
  const missing = (await db!.query<{ t: string }>(`
    SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id')
      AND (NOT c.relrowsecurity OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid))`)).rows;
  if (missing.length) throw new Error(`RLS missing on: ${missing.map((m) => m.t).join(', ')}`);
}

export async function closeDb() {
  await db?.close();
  db = undefined;
}

/** One transaction, as lumen_app, scoped to the tenant by RLS. */
export function withTenant<T>(tenantId: string, fn: (t: Tx) => Promise<T>): Promise<T> {
  if (!db) throw new Error('Database not open');
  return db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    await tx.query('SET LOCAL ROLE lumen_app');
    return fn(wrap(tx, tenantId));
  });
}

/** Superuser access for start-up, tenant lookup, jobs across tenants and seeding. Never for request data. */
export function asSystem<T>(fn: (t: Tx) => Promise<T>): Promise<T> {
  if (!db) throw new Error('Database not open');
  return db.transaction((tx) => fn(wrap(tx, '')));
}
