import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../src/app.ts';
import { asSystem, closeDb, withTenant } from '../src/db.ts';
import { loadTenants } from '../src/http.ts';
import { seedDemo, DEMO } from '../seed/seed.ts';
import { autoSubmitOverdue } from '../src/jobs.ts';
import { generatePaper } from '../src/services/papers.ts';

let server: Server;
let base = '';
let demo: NonNullable<Awaited<ReturnType<typeof seedDemo>>>;

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, raw: text };
}
const staffToken = async (email: string) => (await call('POST', '/auth/login', { email, password: DEMO.password })).body.accessToken as string;
const testToken = async (i: number) => {
  const c = demo.candidates[i];
  const r = await call('POST', '/campus/test/sign-in', { tenantSlug: 'scored', candidateId: c.candidateId, dateOfBirth: c.dob, sessionCode: demo.liveSessionCode });
  expect(r.status).toBe(200);
  return r.body.accessToken as string;
};

beforeAll(async () => {
  const app = await createApp(undefined);
  demo = (await seedDemo())!;
  await loadTenants();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
}, 120_000);

afterAll(async () => {
  server?.close();
  await closeDb();
});

describe('tenancy and RLS (as lumen_app)', () => {
  it('a second tenant cannot see the first tenant’s rows', async () => {
    const other = await asSystem((t) => t.one(`INSERT INTO tenants (slug, name, features) VALUES ('other', 'Other', '{campus_recruitment}') RETURNING id`));
    const seen = await withTenant(other.id, (t) => t.q('SELECT count(*)::int AS n FROM campus_candidates'));
    expect(seen[0].n).toBe(0);
    const mine = await withTenant(demo.tenantId, (t) => t.q('SELECT count(*)::int AS n FROM campus_candidates'));
    expect(mine[0].n).toBeGreaterThan(0);
    await expect(withTenant(other.id, (t) => t.q(`INSERT INTO campus_departments (tenant_id, code, name) VALUES ($1, '99', 'x')`, [demo.tenantId]))).rejects.toThrow(/row-level security/);
  });
  it('stage history and attempt events are append-only for the app role', async () => {
    await expect(withTenant(demo.tenantId, (t) => t.q('DELETE FROM campus_stage_history'))).rejects.toThrow(/permission denied/);
    await expect(withTenant(demo.tenantId, (t) => t.q(`UPDATE campus_attempt_events SET kind = 'x'`))).rejects.toThrow(/permission denied/);
  });
});

describe('test-day sign-in', () => {
  it('rejects wrong details and locks after five wrong codes', async () => {
    const c = demo.candidates[3];
    for (let i = 0; i < 4; i++) expect((await call('POST', '/campus/test/sign-in', { tenantSlug: 'scored', candidateId: c.candidateId, dateOfBirth: c.dob, sessionCode: 'AAAAAA' })).status).toBe(401);
    const fifth = await call('POST', '/campus/test/sign-in', { tenantSlug: 'scored', candidateId: c.candidateId, dateOfBirth: c.dob, sessionCode: 'AAAAAA' });
    expect(fifth.status).toBe(423);
    expect(fifth.body.error.until).toBeTruthy();
    const right = await call('POST', '/campus/test/sign-in', { tenantSlug: 'scored', candidateId: c.candidateId, dateOfBirth: c.dob, sessionCode: demo.liveSessionCode });
    expect(right.body.error.code).toBe('locked');
  });
});

describe('delivery', () => {
  let token = '';
  let start: any;

  it('start never sends a key, solution or tag', async () => {
    token = await testToken(0);
    start = (await call('POST', '/campus/attempts/start', { deviceId: 'dev-1' }, token)).body;
    expect(start.questions).toHaveLength(70);
    const raw = JSON.stringify(start);
    for (const k of ['"correct"', '"solution"', '"explanation"', '"isCorrect"', '"tags"', 'campus_sample']) expect(raw).not.toContain(k);
    // warnings carries { used, max }; questions must never carry a numeric range.
    const qs = JSON.stringify(start.questions);
    for (const k of ['"min"', '"max"']) expect(qs).not.toContain(k);
    for (const q of start.questions) expect(Object.keys(q).sort()).toEqual(['id', 'marks', 'number', 'options', 'passage', 'sectionId', 'stem', 'type', 'unit']);
    expect(start.sections.map((s: any) => s.questionIds.length)).toEqual([30, 10, 10, 20]);
  });

  it('a passage stays together and options carry bank labels', async () => {
    const comm = start.questions.filter((q: any) => q.sectionId === 'communication');
    const idx = comm.map((q: any, i: number) => (q.passage ? i : -1)).filter((i: number) => i >= 0);
    expect(idx).toHaveLength(3);
    expect(idx[2] - idx[0]).toBe(2);
    for (const q of start.questions.filter((x: any) => x.type !== 'numeric')) expect(q.options.map((o: any) => o.label).sort()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('upserts by seq: a late retry cannot overwrite a newer answer', async () => {
    const q = start.questions.find((x: any) => x.type === 'single_correct');
    const put = (seq: number, label: string, client = start.clientId) =>
      call('PUT', `/campus/attempts/${start.attemptId}/answers`, { answers: [{ seq, questionId: q.id, response: { selected: [label] }, markedForReview: false, timeSpentMs: 1000 }] }, token, { 'X-Client-Id': client });
    expect((await put(5, 'B')).body.savedSeq).toBe(5);
    expect((await put(3, 'A')).status).toBe(200);
    const again = (await call('GET', `/campus/attempts/${start.attemptId}`, undefined, token)).body;
    expect(again.answers[q.id].response).toEqual({ selected: ['B'] });
  });

  it('a resume issues a new clientId; the old screen gets superseded_client and the proctor sees second_client', async () => {
    const resumed = (await call('POST', '/campus/attempts/start', { deviceId: 'dev-2' }, token)).body;
    expect(resumed.attemptId).toBe(start.attemptId);
    expect(resumed.clientId).not.toBe(start.clientId);
    const old = await call('PUT', `/campus/attempts/${start.attemptId}/answers`, { answers: [] }, token, { 'X-Client-Id': start.clientId });
    expect(old.status).toBe(409);
    expect(old.body.error.code).toBe('superseded_client');
    const kinds = await withTenant(demo.tenantId, (t) => t.q('SELECT kind FROM campus_attempt_events WHERE attempt_id = $1', [start.attemptId]));
    expect(kinds.map((k) => k.kind)).toEqual(expect.arrayContaining(['resumed', 'second_client']));
    start.clientId = resumed.clientId;
  });

  it('candidate A gets 404 on candidate B’s attempt', async () => {
    const other = await testToken(1);
    expect((await call('GET', `/campus/attempts/${start.attemptId}`, undefined, other)).status).toBe(404);
  });

  it('dedupes a burst, warns, and auto-submits on the third violation', async () => {
    const ev = (at: number) => call('POST', `/campus/attempts/${start.attemptId}/events`, { events: [{ kind: 'fullscreen_exit', at }, { kind: 'window_blur', at: at + 50 }, { kind: 'tab_hidden', at: at + 120 }] }, token);
    const t0 = Date.now();
    expect((await ev(t0)).body).toEqual({ warnings: { used: 1, max: 2 }, status: 'in_progress' });
    expect((await ev(t0 + 5000)).body.warnings.used).toBe(2);
    const third = await ev(t0 + 10000);
    expect(third.body.status).toBe('submitted');
    const row = await withTenant(demo.tenantId, (t) => t.one('SELECT submit_reason FROM campus_attempts WHERE id = $1', [start.attemptId]));
    expect(row.submit_reason).toBe('violations');
  });

  it('submit is idempotent, shows no score, and later saves are refused', async () => {
    const s1 = await call('POST', `/campus/attempts/${start.attemptId}/submit`, { reason: 'manual' }, token);
    const s2 = await call('POST', `/campus/attempts/${start.attemptId}/submit`, { reason: 'manual' }, token);
    expect(s1.body).toEqual(s2.body);
    expect(Object.keys(s1.body).sort()).toEqual(['status', 'submittedAt']);
    const late = await call('PUT', `/campus/attempts/${start.attemptId}/answers`, { answers: [] }, token, { 'X-Client-Id': start.clientId });
    expect(late.body.error.code).toBe('attempt_closed');
  });

  it('refuses saves after deadline + 60 s and the job submits overdue attempts', async () => {
    const tok = await testToken(2);
    const a = (await call('POST', '/campus/attempts/start', {}, tok)).body;
    await asSystem((t) => t.q(`UPDATE campus_attempts SET deadline_at = now() - interval '2 minutes' WHERE id = $1`, [a.attemptId]));
    const r = await call('PUT', `/campus/attempts/${a.attemptId}/answers`, { answers: [] }, tok, { 'X-Client-Id': a.clientId });
    expect(r.body.error.code).toBe('attempt_closed');
    const tok2 = await testToken(1);
    const b = (await call('POST', '/campus/attempts/start', {}, tok2)).body;
    await asSystem((t) => t.q(`UPDATE campus_attempts SET deadline_at = now() - interval '2 minutes' WHERE id = $1`, [b.attemptId]));
    expect(await autoSubmitOverdue()).toBeGreaterThanOrEqual(1);
    const row = await asSystem((t) => t.one('SELECT status, submit_reason FROM campus_attempts WHERE id = $1', [b.attemptId]));
    expect(row).toEqual({ status: 'submitted', submit_reason: 'time_up' });
  });
});

describe('scope rules and permissions', () => {
  it('a proctor not on the session gets 404 on the monitor; the assigned proctor sees it', async () => {
    const admin = await staffToken('admin@scored.test');
    const drives = (await call('GET', '/campus/drives', undefined, admin)).body;
    const sessions = (await call('GET', `/campus/drives/${drives[0].id}/sessions`, undefined, admin)).body;
    const live = sessions.find((s: any) => s.name.includes('today'));
    const proctor = await staffToken('proctor@scored.test');
    expect((await call('GET', `/campus/sessions/${live.id}/monitor`, undefined, proctor)).status).toBe(200);
    await call('POST', '/campus/staff', { name: 'Other Proctor', email: 'p2@scored.test', password: 'Campus@2027', roles: ['campus_proctor'] }, admin);
    const p2 = await staffToken('p2@scored.test');
    expect((await call('GET', `/campus/sessions/${live.id}/monitor`, undefined, p2)).status).toBe(404);
    expect((await call('GET', `/campus/drives/${drives[0].id}/sessions`, undefined, p2)).body).toEqual([]);
  });
  it('answer keys need campus-key:read, and interviewers cannot read results', async () => {
    const coord = await staffToken('coordinator@scored.test');
    const admin = await staffToken('admin@scored.test');
    const drive = (await call('GET', '/campus/drives', undefined, admin)).body[0];
    const papers = (await call('GET', `/campus/drives/${drive.id}/papers`, undefined, admin)).body;
    expect((await call('GET', `/campus/papers/${papers[0].id}/key`, undefined, coord)).status).toBe(403);
    expect((await call('GET', `/campus/papers/${papers[0].id}/key`, undefined, admin)).status).toBe(200);
    const preview = (await call('GET', `/campus/papers/${papers[0].id}`, undefined, coord)).raw;
    expect(preview).not.toContain('"correct"');
    const iv = await staffToken('interviewer1@scored.test');
    expect((await call('GET', `/campus/drives/${drive.id}/results?track=technical`, undefined, iv)).status).toBe(403);
  });
  it('an interviewer cannot read a booking they are not on', async () => {
    const iv = await staffToken('interviewer1@scored.test');
    expect((await call('GET', '/campus/bookings/00000000-0000-0000-0000-000000000000/brief', undefined, iv)).status).toBe(404);
  });
});

describe('papers', () => {
  it('a locked paper cannot change (trigger)', async () => {
    await expect(withTenant(demo.tenantId, (t) => t.q(`DELETE FROM campus_paper_questions WHERE paper_id = (SELECT id FROM campus_papers WHERE status = 'locked' LIMIT 1)`))).rejects.toThrow(/paper_locked/);
  });
  it('live generation never uses campus_sample questions', async () => {
    const used = await withTenant(demo.tenantId, async (t) => {
      const drive = await t.one('SELECT id FROM campus_drives LIMIT 1');
      const p = await generatePaper(t, { driveId: drive.id, patternCode: 'CAMPUS_MKT', practice: false, label: 'test' });
      return t.q(`SELECT q.tags FROM campus_paper_questions pq JOIN questions q ON q.id = pq.question_id WHERE pq.paper_id = $1`, [p.id]);
    });
    expect(used).toHaveLength(70);
    expect(used.every((u) => !u.tags.includes('campus_sample'))).toBe(true);
  });
});

describe('registration', () => {
  it('OTP, registration and a CCCDDNNNN Candidate ID', async () => {
    const drive = (await call('GET', '/public/campus/drives/campus-2027')).body;
    const college = drive.colleges.find((c: any) => c.code === 'SRM');
    const dept = drive.departments.find((d: any) => d.code === '02');
    const otp = await call('POST', '/public/campus/registrations/otp', { driveSlug: 'campus-2027', mobile: '9000000001' });
    const verified = await call('POST', '/public/campus/registrations/otp/verify', { mobile: '9000000001', code: otp.body.devCode });
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPj/HwAEBQIAhd9DXQAAAABJRU5ErkJggg==';
    const body = {
      driveSlug: 'campus-2027', otpToken: verified.body.otpToken, fullName: 'Test Person', email: 'test.person@x.test', mobile: '9000000001', dateOfBirth: '2004-01-02',
      collegeId: college.id, departmentId: dept.id, degree: 'B.Tech', passingYear: 2027, aggregateValue: 8.1, aggregateScale: 'cgpa10', activeBacklogs: 0, track: 'technical', language: 'java',
      resume: { filename: 'cv.pdf', mime: 'application/pdf', dataBase64: Buffer.from('%PDF-1.4 test').toString('base64') }, photo: { filename: 'p.png', mime: 'image/png', dataBase64: png },
      consents: { dataUse: true, communications: true },
    };
    const r = await call('POST', '/public/campus/registrations', body);
    expect(r.status).toBe(201);
    expect(r.body.candidateId).toMatch(/^SRM02\d{4}$/);
    expect(r.body.eligible).toBe(true);
    expect((await call('POST', '/public/campus/registrations', { ...body })).body.error.code).toBe('already_registered');
  });
});
