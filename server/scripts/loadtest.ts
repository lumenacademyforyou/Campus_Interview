/**
 * Test-day load test: a lab of candidates sign in and start at the same moment, then autosave answers and send guard
 * events while they work, then submit. Runs against a fresh server it starts itself, in a child process so the load and
 * the server don't share one event loop.
 *
 *   npm run loadtest                                 200 candidates for 60 s on the embedded database
 *   CANDIDATES=500 SECONDS=120 npm run loadtest
 *   DATABASE_URL=postgres://… npm run loadtest       against Postgres (the database must be empty)
 *
 * Candidates arrive over RAMP_S seconds (default 20; RAMP_S=0 has every one press Start in the same instant).
 * It fails (exit 1) on any server error, or when a step's p95 is over its budget (P95_MS, default 800 ms; start and
 * submit get twice that). The real screen saves 0.8 s after each answer and every 30 s regardless; THINK_MS (default
 * 8000) is how long a simulated candidate spends per question, which is several times faster than a real one.
 */
import { fork, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const N = Number(process.env.CANDIDATES ?? 200);
const SECONDS = Number(process.env.SECONDS ?? 60);
const THINK_MS = Number(process.env.THINK_MS ?? 8000);
const P95_MS = Number(process.env.P95_MS ?? 800);
const RAMP_S = Number(process.env.RAMP_S ?? 20);

type Ready = { port: number; code: string; candidates: { candidateId: string; dob: string }[] };

/** The child: a real server on a fresh database, the demo data, and N more candidates in today's session. */
async function serve() {
  const { createApp } = await import('../src/app.ts');
  const { loadTenants } = await import('../src/http.ts');
  const { startJobs } = await import('../src/jobs.ts');
  const { seedDemo, addLoadCandidates } = await import('../seed/seed.ts');
  const app = await createApp();
  const demo = await seedDemo();
  if (!demo) throw new Error('The database already has data: point DATABASE_URL at an empty one.');
  const extra = await addLoadCandidates(demo.tenantId, Math.max(0, N - demo.candidates.length));
  await loadTenants();
  // A real server's analyze job has run long before test day; don't measure a database with no statistics.
  await (await import('../src/db.ts')).analyzeDb({ postgresToo: true });
  startJobs();
  const server = app.listen(0, () => {
    const a = server.address();
    process.send!({ port: typeof a === 'object' && a ? a.port : 0, code: demo.liveSessionCode, candidates: [...demo.candidates, ...extra].slice(0, N) } satisfies Ready);
  });
  // As in index.ts: idle connections outlive the client's, so a reused one is never closed under it.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

async function main() {
  const dataDir = mkdtempSync(join(tmpdir(), 'campus-load-'));
  console.log(`Starting a server with ${N} candidates in one session (data in ${dataDir})…`);
  const child: ChildProcess = fork(fileURLToPath(import.meta.url), ['--serve'], {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, DATA_DIR: dataDir, VITEST: '', PORT: '0' },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const ready = await new Promise<Ready>((resolve, reject) => {
    child.once('message', (m) => resolve(m as Ready));
    child.once('exit', (c) => reject(new Error(`server exited (${c}) before it was ready`)));
  });
  const base = `http://127.0.0.1:${ready.port}/api`;
  let failed = false;
  try {
    failed = await run(base, ready);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
    rmSync(dataDir, { recursive: true, force: true });
  }
  process.exit(failed ? 1 : 0);
}

const timings = new Map<string, number[]>();
const errors = new Map<string, number>();
const samples: string[] = [];

async function call(step: string, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const t0 = performance.now();
  let status = 0;
  let json: any = null;
  try {
    const res = await fetch(url, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    status = res.status;
    const text = await res.text();
    json = text ? JSON.parse(text) : null;
  } catch (e: any) {
    json = { error: { code: 'network', message: String(e?.cause?.code ?? e?.cause?.message ?? e?.message ?? e) } };
  }
  const ms = performance.now() - t0;
  (timings.get(step) ?? timings.set(step, []).get(step)!).push(ms);
  if (status < 200 || status >= 300) {
    errors.set(step, (errors.get(step) ?? 0) + 1);
    if (samples.length < 8) samples.push(`${step} ${status}: ${JSON.stringify(json?.error ?? json).slice(0, 200)}`);
  }
  return { status, json };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function candidate(base: string, code: string, c: { candidateId: string; dob: string }, until: number) {
  await sleep(Math.random() * RAMP_S * 1000);
  const signIn = await call('sign-in', 'POST', `${base}/campus/test/sign-in`, { tenantSlug: 'scored', candidateId: c.candidateId, dateOfBirth: c.dob, sessionCode: code });
  if (signIn.status !== 200) return;
  const auth = { authorization: `Bearer ${signIn.json.accessToken}` };
  const start = await call('start', 'POST', `${base}/campus/attempts/start`, { deviceId: `load-${c.candidateId}` }, auth);
  if (start.status !== 200) return;
  const { attemptId, clientId, questions } = start.json;
  const headers = { ...auth, 'x-client-id': clientId };
  let seq = 0;
  let q = 0;
  // Stagger: real candidates don't all answer on the same tick. (Guard events here are not violations: a violation would
  // use up the candidate's warnings and the server would submit the test.)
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

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0;
};

async function run(base: string, ready: Ready) {
  const until = Date.now() + SECONDS * 1000;
  const t0 = Date.now();
  console.log(`${ready.candidates.length} candidates sign in and start ${RAMP_S ? `over ${RAMP_S} s` : 'in the same instant'}, then work until ${SECONDS} s…`);
  await Promise.all(ready.candidates.map((c) => candidate(base, ready.code, c, until)));
  const wall = (Date.now() - t0) / 1000;

  const rows = [...timings].map(([step, xs]) => ({
    step, requests: xs.length, errors: errors.get(step) ?? 0,
    p50: Math.round(pct(xs, 50)), p95: Math.round(pct(xs, 95)), p99: Math.round(pct(xs, 99)), max: Math.round(Math.max(...xs)),
    budget: ['start', 'submit', 'sign-in'].includes(step) ? 2 * P95_MS : P95_MS,
  }));
  const total = rows.reduce((n, r) => n + r.requests, 0);
  console.log(`\n${total} requests in ${wall.toFixed(0)} s (${(total / wall).toFixed(1)}/s)\n`);
  console.table(rows.map(({ budget, ...r }) => ({ ...r, 'p95 budget': budget })));
  for (const s of samples) console.log(`  ${s}`);
  const over = rows.filter((r) => r.p95 > r.budget);
  const errs = rows.reduce((n, r) => n + r.errors, 0);
  if (errs) console.log(`\nFAIL: ${errs} requests failed.`);
  if (over.length) console.log(`\nFAIL: p95 over budget for ${over.map((r) => r.step).join(', ')}.`);
  if (!errs && !over.length) console.log('\nPASS');
  return errs > 0 || over.length > 0;
}

if (process.argv.includes('--serve')) await serve();
else await main();
