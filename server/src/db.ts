import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { telemetry } from './otel.ts';
import type { PgClientLike } from './telemetry.ts';

/**
 * Postgres with the platform's tenancy model: every tenant table has RLS keyed on app.tenant_id, and every request runs
 * inside withTenant() as the non-superuser role lumen_app.
 *
 * Two engines behind one interface. With DATABASE_URL set, a real PostgreSQL server through a connection pool: what
 * production runs, because it survives a process crash, takes backups and serves more than one CPU. Without it,
 * PGlite in-process, for development and the test suite.
 */
export interface Tx {
  tenantId: string;
  q<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = any>(sql: string, params?: unknown[]): Promise<T | undefined>;
}

interface Conn {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** Several statements, no parameters (migrations). */
  exec(sql: string): Promise<void>;
}
interface Engine {
  kind: 'pglite' | 'postgres';
  transaction<T>(fn: (c: Conn) => Promise<T>): Promise<T>;
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  close(): Promise<void>;
  /** Postgres only: runs `fn` unless another process holds the lock `key`; returns whether it ran. */
  exclusive?(key: string, fn: () => Promise<unknown>): Promise<boolean>;
  /** Postgres only: cross-process messages (LISTEN/NOTIFY) on one channel. */
  notify?(channel: string, payload: string): Promise<void>;
  listen?(channel: string, onMessage: (payload: string) => void): void;
  /** PGlite only: a gzipped tarball of the data directory, for backups. */
  dump?(): Promise<Blob>;
}

let engine: Engine | undefined;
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

/** A query that runs longer than this inside a request is cancelled, so one bad report can't hold a connection forever. */
const STATEMENT_TIMEOUT = process.env.DB_STATEMENT_TIMEOUT ?? '20s';

function pgliteEngine(dataDir?: string): Engine {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const db = dataDir ? new PGlite(dataDir) : new PGlite();
  // Every statement timed, and a child span of the request that ran it (telemetry.ts); nothing when telemetry is off.
  telemetry.instrumentPgClient(db as unknown as PgClientLike);
  const conn = (tx: { query: PGlite['query']; exec: PGlite['exec'] }): Conn => {
    telemetry.instrumentPgClient(tx as unknown as PgClientLike);
    return {
      query: (sql, params) => tx.query(sql, params) as any,
      exec: async (sql) => { await tx.exec(sql); },
    };
  };
  return {
    kind: 'pglite',
    transaction: (fn) => db.transaction((tx) => fn(conn(tx))),
    query: (sql, params) => db.query(sql, params) as any,
    close: () => db.close(),
    dump: () => db.dumpDataDir('gzip') as Promise<Blob>,
  };
}

function postgresEngine(url: string): Engine {
  // Match PGlite's types, so rows look the same on both engines: bigint counts as numbers, numeric as strings, dates at UTC midnight.
  pg.types.setTypeParser(20, (v) => Number(v)); // int8
  pg.types.setTypeParser(1082, (v) => new Date(`${v}T00:00:00Z`)); // date, as UTC midnight like PGlite
  const pool = new pg.Pool({
    connectionString: url,
    // Per process: with WEB_CONCURRENCY processes the server opens up to that many times this, plus one listener each.
    max: Number(process.env.DB_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: 'campus-recruitment',
  });
  // An idle client that loses its connection must not take the process down with it.
  pool.on('error', (e) => console.error('[db] idle client error', e.message));
  // Every statement timed and traced, and the pool's connections in use, idle and waiting (telemetry.ts).
  if (telemetry.metrics || telemetry.traces) {
    pool.on('connect', (client) => telemetry.instrumentPgClient(client));
    telemetry.observePool(pool);
  }
  // The pg driver writes every JS array as a Postgres array literal; PGlite asks the server for each parameter's type
  // and writes JSON for a json or jsonb parameter. To behave the same, a statement that binds an array or object
  // learns its parameter types once (PREPARE, then pg_prepared_statements), and JSON-encodes the json ones.
  const paramTypes = new Map<string, string[]>();
  let prepared = 0;
  const structured = (v: unknown) => Array.isArray(v) || (v !== null && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v));
  async function bind(c: pg.PoolClient, sql: string, params: unknown[]) {
    if (!params.some(structured)) return params;
    let types = paramTypes.get(sql);
    if (!types) {
      const name = `campus_types_${++prepared}`;
      await c.query(`PREPARE ${name} AS ${sql}`);
      const row = (await c.query(`SELECT parameter_types::text[] AS t FROM pg_prepared_statements WHERE name = $1`, [name])).rows[0];
      await c.query(`DEALLOCATE ${name}`);
      types = (row?.t ?? []) as string[];
      paramTypes.set(sql, types);
    }
    return params.map((v, i) => (structured(v) && /^jsonb?$/.test(types![i] ?? '') ? JSON.stringify(v) : v));
  }
  const conn = (c: pg.PoolClient): Conn => ({
    query: async (sql, params) => c.query(sql, params?.length ? ((await bind(c, sql, params)) as any[]) : undefined) as any,
    exec: async (sql) => { await c.query(sql); },
  });
  return {
    kind: 'postgres',
    async transaction(fn) {
      const c = await pool.connect();
      try {
        // One round trip for both: at a thousand requests a second, each extra one is a thousand more.
        await c.query(`BEGIN; SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT.replace(/'/g, '')}'`);
        const out = await fn(conn(c));
        await c.query('COMMIT');
        return out;
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    },
    query: (sql, params) => pool.query(sql, params as any[]) as any,
    async exclusive(key, fn) {
      // A session lock on its own connection, held for the whole job however many transactions the job runs.
      const c = await pool.connect();
      try {
        const got = (await c.query('SELECT pg_try_advisory_lock(727275, hashtext($1)) AS ok', [key])).rows[0]?.ok;
        if (!got) return false;
        try {
          await fn();
        } finally {
          await c.query('SELECT pg_advisory_unlock(727275, hashtext($1))', [key]);
        }
        return true;
      } finally {
        c.release();
      }
    },
    async notify(channel, payload) {
      await pool.query('SELECT pg_notify($1, $2)', [channel, payload]);
    },
    listen(channel, onMessage) {
      // A dedicated connection: a pooled one would be handed to other queries and miss notifications.
      let client: pg.Client | null = null;
      let stopped = false;
      const connect = async (delay = 0) => {
        if (stopped) return;
        if (delay) await new Promise((r) => setTimeout(r, delay).unref());
        const c = new pg.Client({ connectionString: url, application_name: 'campus-recruitment-listen' });
        c.on('notification', (m) => { if (m.channel === channel && m.payload) onMessage(m.payload); });
        c.on('error', (e) => {
          console.error('[db] listener lost its connection:', e.message);
          c.end().catch(() => {});
          if (client === c) { client = null; void connect(Math.min(30_000, (delay || 500) * 2)); }
        });
        try {
          await c.connect();
          await c.query(`LISTEN ${pg.escapeIdentifier(channel)}`);
          client = c;
        } catch (e: any) {
          console.error('[db] listener could not connect:', e.message);
          c.end().catch(() => {});
          void connect(Math.min(30_000, (delay || 500) * 2));
        }
      };
      void connect();
      listeners.push(async () => { stopped = true; await client?.end().catch(() => {}); });
    },
    close: async () => {
      for (const stop of listeners.splice(0)) await stop();
      await pool.end();
    },
  };
}
const listeners: (() => Promise<void>)[] = [];

export const dbKind = () => engine?.kind;

export async function openDb(dataDir?: string, url = process.env.DATABASE_URL): Promise<void> {
  engine = url ? postgresEngine(url) : pgliteEngine(dataDir);
  await engine.transaction(async (c) => {
    // One server migrates at a time: a second instance starting alongside waits here, then finds nothing to do.
    if (engine!.kind === 'postgres') await c.query('SELECT pg_advisory_xact_lock(727274)');
    await c.exec(`DO $$ BEGIN CREATE ROLE lumen_app NOLOGIN NOBYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now());`);
    if (engine!.kind === 'postgres') {
      // withTenant() switches to lumen_app with SET LOCAL ROLE, which needs membership of it.
      const member = (await c.query<{ ok: boolean }>(`SELECT pg_has_role(current_user, 'lumen_app', 'MEMBER') AS ok`)).rows[0]?.ok;
      if (!member) await c.exec('GRANT lumen_app TO CURRENT_USER');
    }
    const done = new Set((await c.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const dir = join(import.meta.dirname, '../migrations');
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await c.exec(readFileSync(join(dir, f), 'utf8'));
      await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
    }
    await c.exec(RLS_SQL);
  });
  await assertRlsEnforced();
}

/**
 * Refuses to start if any tenant table is missing its policy, or if lumen_app could bypass row level security:
 * either would let one organisation read another's data.
 */
export async function assertRlsEnforced(): Promise<void> {
  const missing = (await engine!.query<{ t: string }>(`
    SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id')
      AND (NOT c.relrowsecurity OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid))`)).rows;
  if (missing.length) throw new Error(`RLS missing on: ${missing.map((m) => m.t).join(', ')}`);
  const role = (await engine!.query<{ rolsuper: boolean; rolbypassrls: boolean }>(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'lumen_app'`)).rows[0];
  if (!role || role.rolsuper || role.rolbypassrls) throw new Error('Refusing to start: the role lumen_app bypasses row level security');
}

/** Cheap liveness of the database for /api/ready. */
/**
 * Refreshes the planner's statistics. Hosted Postgres has autovacuum for this; the embedded database has none, and with
 * no statistics a test-day start took 0.2 s instead of 2 ms (every join planned as one row).
 */
export async function analyzeDb(opts: { postgresToo?: boolean } = {}): Promise<boolean> {
  if (!engine || (engine.kind !== 'pglite' && !opts.postgresToo)) return false;
  await engine.query('ANALYZE');
  return true;
}

/**
 * Runs a job in only one process at a time across every server on the database (Postgres); a process that finds the
 * job running elsewhere skips this round. The embedded database has a single process, so it just runs.
 */
export async function exclusive(key: string, fn: () => Promise<unknown>): Promise<boolean> {
  if (!engine) throw new Error('Database not open');
  if (!engine.exclusive) { await fn(); return true; }
  return engine.exclusive(key, fn);
}

/** Cross-process messages, for the live monitor; undefined on the embedded database (one process, nothing to cross). */
export const notifyDb = (channel: string, payload: string) => engine?.notify?.(channel, payload);
export const listenDb = (channel: string, onMessage: (payload: string) => void) => engine?.listen?.(channel, onMessage);
export const crossProcess = () => !!engine?.notify;

export async function pingDb(): Promise<void> {
  if (!engine) throw new Error('Database not open');
  await engine.query('SELECT 1');
}

export async function dumpDb(): Promise<Blob | undefined> {
  return engine?.dump?.();
}

export async function closeDb() {
  await engine?.close();
  engine = undefined;
}

function wrap(c: Conn, tenantId: string): Tx {
  return {
    tenantId,
    q: async (sql, params) => (await c.query(sql, params)).rows,
    one: async (sql, params) => (await c.query(sql, params)).rows[0],
  };
}

/** One transaction, as lumen_app, scoped to the tenant by RLS. */
export function withTenant<T>(tenantId: string, fn: (t: Tx) => Promise<T>): Promise<T> {
  if (!engine) throw new Error('Database not open');
  return engine.transaction(async (c) => {
    // set_config('role', …, true) is SET LOCAL ROLE: both in one round trip.
    await c.query(`SELECT set_config('app.tenant_id', $1, true), set_config('role', 'lumen_app', true)`, [tenantId]);
    return fn(wrap(c, tenantId));
  });
}

/** Owner access for start-up, tenant lookup, jobs across tenants and seeding. Never for request data. */
export function asSystem<T>(fn: (t: Tx) => Promise<T>): Promise<T> {
  if (!engine) throw new Error('Database not open');
  return engine.transaction((c) => fn(wrap(c, '')));
}
