/**
 * Test-day load test, through the real entry point (server/src/index.ts) on a fresh database: a lab of candidates sign
 * in and start, autosave answers and send guard events while they work, then submit; meanwhile proctors keep the live
 * monitor open, as on the day. Load and server run in separate processes so they don't share one event loop.
 *
 *   npm run loadtest                                        200 candidates for 60 s on the embedded database
 *   CANDIDATES=1000 WEB_CONCURRENCY=4 DATABASE_URL=postgres://… npm run loadtest
 *                                                           a thousand at once on Postgres, four server processes
 *
 * DATABASE_URL must point at an empty database. Candidates arrive over RAMP_S seconds (default 20; 0 = every one
 * presses Start in the same instant). It fails (exit 1) on any server error, when a proctor's monitor misses the live
 * events, or when a step's p95 is over its budget (P95_MS, default 800 ms; sign-in, start and submit get twice that).
 * THINK_MS (default 8000) is how long a simulated candidate spends per question, several times faster than a real one.
 */
import { fork, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const N = Number(process.env.CANDIDATES ?? 200);
const SECONDS = Number(process.env.SECONDS ?? 60);
const THINK_MS = Number(process.env.THINK_MS ?? 8000);
const P95_MS = Number(process.env.P95_MS ?? 800);
const RAMP_S = Number(process.env.RAMP_S ?? 20);
const PROCTORS = Number(process.env.PROCTORS ?? 3);

type Seeded = { code: string; sessionId: string; candidates: { candidateId: string; dob: string }[]; proctor: { email: string; password: string } };

/** Child 1: the demo data and N candidates in today's session, then exit so the server can open the database. */
async function seed() {
  const { openDb, analyzeDb, closeDb, asSystem } = await import('../src/db.ts');
  const { config } = await import('../src/config.ts');
  const { seedDemo, addLoadCandidates, DEMO } = await import('../seed/seed.ts');
  await openDb(config.dbDir);
  const demo = await seedDemo();
  if (!demo) throw new Error('The database already has data: point DATABASE_URL at an empty one.');
  const extra = await addLoadCandidates(demo.tenantId, Math.max(0, N - demo.candidates.length));
  const live = await asSystem((t) => t.one(`SELECT id FROM campus_sessions WHERE status <> 'closed' AND window_end > now() ORDER BY window_start LIMIT 1`));
  // A real server's statistics are long up to date by test day; don't measure a database that has none.
  await analyzeDb({ postgresToo: true });
  await closeDb();
  process.send!({ code: demo.liveSessionCode, sessionId: live.id, candidates: [...demo.candidates, ...extra].slice(0, N), proctor: { email: 'proctor@scored.test', password: DEMO.password } } satisfies Seeded);
}

const freePort = () => new Promise<number>((res) => { const s = createServer().listen(0, () => { const p = (s.address() as any).port; s.close(() => res(p)); }); });

async function main() {
  const dataDir = mkdtempSync(join(tmpdir(), 'campus-load-'));
  const env = { ...process.env, DATA_DIR: dataDir, VITEST: '' };
  console.log(`Seeding ${N} candidates into one session (data in ${dataDir})…`);
  const seeder: ChildProcess = fork(fileURLToPath(import.meta.url), ['--seed'], { execArgv: ['--import', 'tsx'], env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const seeded = await new Promise<Seeded>((res, rej) => { seeder.once('message', (m) => res(m as Seeded)); seeder.once('exit', (c) => rej(new Error(`seeding failed (${c})`))); });
  await new Promise((r) => seeder.once('exit', r));

  const port = await freePort();
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], { env: { ...env, PORT: String(port), DEMO_SEED: 'off', SHUTDOWN_DELAY_MS: '0' }, stdio: ['ignore', 'ignore', 'inherit'] });
  const base = `http://127.0.0.1:${port}/api`;
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/ready`).then((r) => r.ok, () => false)) break;
    if (i > 120) throw new Error('server did not become ready');
    await sleep(500);
  }
  console.log(`Server ready on port ${port} (${process.env.WEB_CONCURRENCY ?? 1} process${process.env.WEB_CONCURRENCY && process.env.WEB_CONCURRENCY !== '1' ? 'es' : ''}, ${process.env.DATABASE_URL ? 'Postgres' : 'embedded database'})`);
  let failed = true;
  try {
    failed = await run(base, seeded);
  } finally {
    server.kill('SIGTERM');
    await new Promise((r) => server.once('exit', r));
    rmSync(dataDir, { recursive: true, force: true });
  }
  process.exit(failed ? 1 : 0);
}

const timings = new Map<string, number[]>();
/** The server's own time (Server-Timing), without the load generator's queueing or the network. */
const serverTimings = new Map<string, number[]>();
const errors = new Map<string, number>();
const samples: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(step: string, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const t0 = performance.now();
  let status = 0;
  let json: any = null;
  try {
    const res = await fetch(url, { method, headers: { 'content-type': 'application/json', 'accept-encoding': 'gzip', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    status = res.status;
    const app = /app;dur=([\d.]+)/.exec(res.headers.get('server-timing') ?? '')?.[1];
    if (app) (serverTimings.get(step) ?? serverTimings.set(step, []).get(step)!).push(Number(app));
    const text = await res.text();
    json = text ? JSON.parse(text) : null;
  } catch (e: any) {
    json = { error: { code: 'network', message: String(e?.cause?.code ?? e?.cause?.message ?? e?.message ?? e) } };
  }
  (timings.get(step) ?? timings.set(step, []).get(step)!).push(performance.now() - t0);
  if (status < 200 || status >= 300) {
    errors.set(step, (errors.get(step) ?? 0) + 1);
    if (samples.length < 8) samples.push(`${step} ${status}: ${JSON.stringify(json?.error ?? json).slice(0, 200)}`);
  }
  return { status, json };
}

async function candidate(base: string, s: Seeded, c: { candidateId: string; dob: string }, until: number) {
  await sleep(Math.random() * RAMP_S * 1000);
  const signIn = await call('sign-in', 'POST', `${base}/campus/test/sign-in`, { tenantSlug: 'scored', candidateId: c.candidateId, dateOfBirth: c.dob, sessionCode: s.code });
  if (signIn.status !== 200) return;
  const auth = { authorization: `Bearer ${signIn.json.accessToken}` };
  const start = await call('start', 'POST', `${base}/campus/attempts/start`, { deviceId: `load-${c.candidateId}` }, auth);
  if (start.status !== 200) return;
  const { attemptId, clientId, questions } = start.json;
  const headers = { ...auth, 'x-client-id': clientId };
  let seq = 0;
  let q = 0;
  // Stagger: real candidates don't all answer on the same tick. (Guard events here are not violations: a violation
  // would use up the candidate's warnings and the server would submit the test.)
  await sleep(Math.random() * THINK_MS);
  while (Date.now() < until) {
    const item = questions[q++ % questions.length];
    const response = item.type === 'numeric' ? { value: String(Math.round(Math.random() * 100)) } : { selected: [item.options[Math.floor(Math.random() * item.options.length)].label] };
    await call('save', 'PUT', `${base}/campus/attempts/${attemptId}/answers`, { answers: [{ seq: ++seq, questionId: item.id, response, markedForReview: false, timeSpentMs: THINK_MS }] }, headers);
    if (Math.random() < 0.1) await call('events', 'POST', `${base}/campus/attempts/${attemptId}/events`, { events: [{ kind: 'online', at: Date.now() }] }, headers);
    await sleep(THINK_MS * (0.5 + Math.random()));
  }
  await call('submit', 'POST', `${base}/campus/attempts/${attemptId}/submit`, { reason: 'manual' }, headers);
}

/** A proctor with the live monitor open: the event stream, and the monitor reloaded as the console does. */
async function proctor(base: string, s: Seeded, until: number, heard: number[], i: number) {
  const login = await call('staff-login', 'POST', `${base}/auth/login`, { email: s.proctor.email, password: s.proctor.password });
  if (login.status !== 200) return;
  const token = login.json.accessToken;
  const ctrl = new AbortController();
  const stream = fetch(`${base}/events?token=${encodeURIComponent(token)}`, { signal: ctrl.signal }).then(async (res) => {
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      heard[i] += (dec.decode(value).match(/event: campus\.session\.changed/g) ?? []).length;
    }
  }).catch(() => {});
  while (Date.now() < until) {
    await call('monitor', 'GET', `${base}/campus/sessions/${s.sessionId}/monitor`, undefined, { authorization: `Bearer ${token}` });
    await sleep(2000);
  }
  await sleep(3000);
  ctrl.abort();
  await stream;
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0;
};

async function run(base: string, s: Seeded) {
  const until = Date.now() + SECONDS * 1000;
  const t0 = Date.now();
  console.log(`${s.candidates.length} candidates sign in and start ${RAMP_S ? `over ${RAMP_S} s` : 'in the same instant'} and work until ${SECONDS} s; ${PROCTORS} proctors watch the monitor…`);
  const heard = Array(PROCTORS).fill(0);
  await Promise.all([...s.candidates.map((c) => candidate(base, s, c, until)), ...heard.map((_, i) => proctor(base, s, until, heard, i))]);
  const wall = (Date.now() - t0) / 1000;

  const rows = [...timings].map(([step, xs]) => ({
    step, requests: xs.length, errors: errors.get(step) ?? 0,
    p50: Math.round(pct(xs, 50)), p95: Math.round(pct(xs, 95)), p99: Math.round(pct(xs, 99)), max: Math.round(Math.max(...xs)),
    'server p95': Math.round(pct(serverTimings.get(step) ?? [], 95)),
    budget: ['start', 'submit', 'sign-in', 'monitor', 'staff-login'].includes(step) ? 2 * P95_MS : P95_MS,
  }));
  const total = rows.reduce((n, r) => n + r.requests, 0);
  console.log(`\n${total} requests in ${wall.toFixed(0)} s (${(total / wall).toFixed(1)}/s)\n`);
  console.table(rows.map(({ budget, ...r }) => ({ ...r, 'p95 budget': budget })));
  console.log(`Live events heard by each proctor's monitor: ${heard.join(', ')} (sent at most once a second per session)`);
  for (const x of samples) console.log(`  ${x}`);
  const over = rows.filter((r) => r.p95 > r.budget);
  const errs = rows.reduce((n, r) => n + r.errors, 0);
  const deaf = heard.some((n) => n < 5);
  if (errs) console.log(`\nFAIL: ${errs} requests failed.`);
  if (over.length) console.log(`\nFAIL: p95 over budget for ${over.map((r) => r.step).join(', ')}.`);
  if (deaf) console.log('\nFAIL: a proctor heard fewer than 5 live events.');
  if (!errs && !over.length && !deaf) console.log('\nPASS');
  return errs > 0 || over.length > 0 || deaf;
}

if (process.argv.includes('--seed')) await seed();
else await main();
