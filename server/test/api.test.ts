import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { createApp, startDraining } from '../src/app.ts';
import { publish } from '../src/lib.ts';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asSystem, closeDb, dbKind, exclusive, withTenant } from '../src/db.ts';
import { config } from '../src/config.ts';
import { dispatchQueued, MAX_SEND_ATTEMPTS, PermanentSendError, setTransport, transports, type OutMessage } from '../src/notify.ts';
import { loadTenants } from '../src/http.ts';
import { seedDemo, DEMO } from '../seed/seed.ts';
import { autoSubmitOverdue, backupDatabase, purgeOtpCodes, tpoDigests } from '../src/jobs.ts';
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

describe('staff profiles', () => {
  it('a staff member edits their profile and password; sign-in time and activity are recorded', async () => {
    const admin = await staffToken('admin@scored.test');
    const made = await call('POST', '/campus/staff', { name: 'Profile Person', email: 'profile@scored.test', password: 'Campus@2027', roles: ['campus_coordinator'], designation: 'Placement officer' }, admin);
    expect(made.status).toBe(201);
    const me = await staffToken('profile@scored.test');
    const p = (await call('GET', '/auth/me/profile', undefined, me)).body;
    expect(p).toMatchObject({ name: 'Profile Person', designation: 'Placement officer' });
    expect(p.last_login_at).toBeTruthy();
    expect(p.activity[0].action).toBe('auth.login');
    expect((await call('PATCH', '/auth/me/profile', { name: 'P', mobile: null }, me)).status).toBe(400);
    expect((await call('PATCH', '/auth/me/profile', { name: 'Profile Person', designation: 'Lead' }, me)).body.designation).toBe('Lead');
    const wrong = await call('POST', '/auth/me/password', { current: 'nope', next: 'Another@2027' }, me);
    expect(wrong.status).toBe(400);
    expect((await call('POST', '/auth/me/password', { current: 'Campus@2027', next: 'Another@2027' }, me)).status).toBe(200);
    expect((await call('POST', '/auth/login', { email: 'profile@scored.test', password: 'Another@2027' })).status).toBe(200);
    const acts = (await call('GET', `/campus/staff/${made.body.id}/activity`, undefined, admin)).body.map((a: any) => a.action);
    expect(acts).toEqual(expect.arrayContaining(['profile.update', 'profile.password']));
    const list = (await call('GET', '/campus/staff', undefined, admin)).body.find((u: any) => u.id === made.body.id);
    expect(list.last_login_at).toBeTruthy();
  });
  it('a shortlist preview needs at least one rule', async () => {
    const admin = await staffToken('admin@scored.test');
    const drive = (await call('GET', '/campus/drives', undefined, admin)).body[0];
    const r = await call('POST', `/campus/drives/${drive.id}/shortlist/preview`, { track: 'technical', rules: {} }, admin);
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/at least one rule/);
  });
});

describe('hiring years', () => {
  it('starts a year, brings a drive forward as a draft, switches and refuses to archive a year with open drives', async () => {
    const admin = await staffToken('admin@scored.test');
    const years = (await call('GET', '/campus/years', undefined, admin)).body;
    const cur = years.find((y: any) => y.isCurrent);
    expect(cur).toMatchObject({ name: 'Campus Hiring 2027', drives: 1 });
    const drive = (await call('GET', '/campus/drives', undefined, admin)).body.find((d: any) => d.yearId === cur.id);
    expect((await call('POST', '/campus/years', { name: 'Bad', startsOn: '2028-06-01', endsOn: '2028-01-01' }, admin)).status).toBe(400);
    const made = await call('POST', '/campus/years', { name: 'Campus Hiring 2028', startsOn: '2027-06-01', endsOn: '2028-05-31', targetHires: 50, copyDriveIds: [drive.id], makeCurrent: true }, admin);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ isCurrent: true, drives: 1, registrations: 0 });
    const copy = (await call('GET', '/campus/drives', undefined, admin)).body.find((d: any) => d.yearId === made.body.id);
    expect(copy).toMatchObject({ status: 'draft', slug: 'campus-2028', name: 'Scored Campus Hiring 2028' });
    expect((await call('GET', `/campus/drives/${copy.id}`, undefined, admin)).body.collegeIds.length).toBeGreaterThan(0);
    const setup = (await call('GET', `/campus/years/${made.body.id}/setup`, undefined, admin)).body;
    expect(setup.counts).toMatchObject({ drives: 1, publishedDrives: 0 });
    expect(setup.counts.rounds).toBeGreaterThan(0);
    const arch = await call('POST', `/campus/years/${cur.id}/archive`, { archived: true }, admin);
    expect(arch.status).toBe(400);
    expect(arch.body.error.code).toBe('open_drives');
    expect((await call('POST', `/campus/years/${cur.id}/switch`, undefined, admin)).body.isCurrent).toBe(true);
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

  it('says up front when a mobile or email is taken, and checks names, dates and CGPA', async () => {
    const verify = async (mobile: string) => {
      const otp = await call('POST', '/public/campus/registrations/otp', { driveSlug: 'campus-2027', mobile });
      return (await call('POST', '/public/campus/registrations/otp/verify', { mobile, code: otp.body.devCode, driveSlug: 'campus-2027' })).body;
    };
    // Registered in the test above: the code check already says so.
    expect((await verify('9000000001')).problem.code).toBe('already_registered');
    const fresh = await verify('9000000002');
    expect(fresh.problem).toBeNull();
    const ask = (email: string) => call('POST', '/public/campus/registrations/check', { driveSlug: 'campus-2027', otpToken: fresh.otpToken, email });
    expect((await ask('test.person@x.test')).body.problem.code).toBe('identity_mismatch');
    expect((await ask('admin@scored.test')).body.problem.code).toBe('email_taken');
    expect((await ask('new.person@x.test')).body.problem).toBeNull();
    expect((await ask('not-an-email')).body.error.message).toMatch(/valid email/);

    const drive = (await call('GET', '/public/campus/drives/campus-2027')).body;
    const base = {
      driveSlug: 'campus-2027', otpToken: fresh.otpToken, mobile: '9000000002', email: 'new.person@x.test', fullName: 'New Person', dateOfBirth: '2004-01-02',
      collegeId: drive.colleges[0].id, departmentId: drive.departments[0].id, degree: 'B.Tech', passingYear: 2027, aggregateValue: 8.1, aggregateScale: 'cgpa10', activeBacklogs: 0, track: 'marketing',
      resume: { filename: 'cv.pdf', mime: 'application/pdf', dataBase64: 'JVBERi0=' }, photo: { filename: 'p.png', mime: 'image/png', dataBase64: 'iVBORw0=' }, consents: { dataUse: true, communications: true },
    };
    const reg = (x: object) => call('POST', '/public/campus/registrations', { ...base, ...x });
    expect((await reg({ fullName: 'R2D2 <script>' })).body.error.message).toMatch(/letters/);
    expect((await reg({ dateOfBirth: '2004-02-30' })).body.error.message).toBe('Enter a valid date');
    expect((await reg({ dateOfBirth: '2099-01-01' })).body.error.message).toMatch(/future/);
    expect((await reg({ aggregateValue: 81 })).body.error.message).toMatch(/out of 10/);
  });
});

describe('go-live: probes and headers', () => {
  it('health answers without the database; ready checks the database and RLS', async () => {
    const h = await fetch(`${base}/api/health`);
    expect(h.status).toBe(200);
    expect(await h.json()).toEqual({ ok: true });
    const r = await call('GET', '/ready');
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
  });
  it('every response carries the security headers and a request id', async () => {
    const res = await fetch(`${base}/api/health`, { headers: { 'X-Request-Id': 'trace-12345678' } });
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('permissions-policy')).toMatch(/camera=\(\)/);
    expect(res.headers.get('x-request-id')).toBe('trace-12345678');
    const bad = await fetch(`${base}/api/health`, { headers: { 'X-Request-Id': 'bad id <script>' } });
    expect(bad.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('an unknown email and a wrong password get the same answer', async () => {
    const a = await call('POST', '/auth/login', { email: 'nobody@nowhere.test', password: 'whatever-123' });
    const b = await call('POST', '/auth/login', { email: DEMO.staff[0].email, password: 'wrong-password-1' });
    expect(a.status).toBe(b.status);
    expect(a.body.error.code).toBe(b.body.error.code);
  });
});

describe('go-live: messages', () => {
  it('a sign-in code goes out by SMS and is scrubbed from the database once sent', async () => {
    const sent: OutMessage[] = [];
    const before = transports.sms;
    setTransport('sms', async (m) => { sent.push(m); return 'ref-1'; });
    try {
      const otp = await call('POST', '/public/campus/registrations/otp', { driveSlug: 'campus-2027', mobile: '9000000077' });
      expect(otp.status).toBeLessThan(300);
      await dispatchQueued();
      await dispatchQueued();
      const m = sent.find((x) => x.to === '9000000077');
      expect(m?.template).toBe('otp');
      expect(m?.body).toContain(otp.body.devCode);
      expect(m?.vars).toEqual({ otp: otp.body.devCode });
      const row = await asSystem((t) => t.one(`SELECT status, body, vars, provider_ref FROM notifications WHERE to_addr = '9000000077' AND template = 'otp'`));
      expect(row.status).toBe('sent');
      expect(row.provider_ref).toBe('ref-1');
      expect(row.vars).toBeNull();
      expect(row.body).not.toContain(otp.body.devCode);
    } finally {
      setTransport('sms', before);
    }
  });

  it('a failed send is retried with backoff, then marked failed; a permanent error is not retried', async () => {
    await dispatchQueued();
    const before = transports.whatsapp;
    const insert = (to: string) => asSystem((t) => t.one(
      `INSERT INTO notifications (tenant_id, channel, template, to_addr, body) VALUES ($1, 'whatsapp', 'test', $2, 'hello') RETURNING id`, [demo.tenantId, to]));
    const row = (id: string) => asSystem((t) => t.one(`SELECT status, attempts, last_error, next_attempt_at > now() + interval '50 seconds' AS later FROM notifications WHERE id = $1`, [id]));
    try {
      setTransport('whatsapp', async (m) => { if (m.to === 'flaky') throw new Error('provider down'); throw new PermanentSendError('number not on WhatsApp'); });
      const flaky = (await insert('flaky')).id;
      const dead = (await insert('dead')).id;
      await dispatchQueued();
      expect(await row(flaky)).toMatchObject({ status: 'queued', attempts: 1, last_error: 'provider down', later: true });
      expect(await row(dead)).toMatchObject({ status: 'failed', attempts: 1, last_error: 'number not on WhatsApp' });
      // Not due yet: nothing happens.
      await dispatchQueued();
      expect((await row(flaky)).attempts).toBe(1);
      // The last allowed attempt fails for good.
      await asSystem((t) => t.q(`UPDATE notifications SET attempts = $2, next_attempt_at = now() WHERE id = $1`, [flaky, MAX_SEND_ATTEMPTS - 1]));
      await dispatchQueued();
      expect(await row(flaky)).toMatchObject({ status: 'failed', attempts: MAX_SEND_ATTEMPTS });
      // A message for a channel with no provider is skipped, not retried for ever.
      setTransport('whatsapp', undefined);
      const none = (await insert('none')).id;
      await dispatchQueued();
      expect((await row(none)).status).toBe('skipped');
    } finally {
      setTransport('whatsapp', before);
    }
  });
});

describe('go-live: TPO digest', () => {
  it('goes to each TPO by email with a PDF of the funnel and the departments', async () => {
    const sent: OutMessage[] = [];
    const before = transports.email;
    setTransport('email', async (m) => { if (m.template === 'tpo_digest') sent.push(m); });
    try {
      await tpoDigests();
      await dispatchQueued(1000);
      expect(sent.length).toBeGreaterThan(0);
      const m = sent.find((x) => (x.vars as any).registered > 0) ?? sent[0];
      expect(m.attachments?.[0].contentType).toBe('application/pdf');
      expect(m.attachments![0].content.subarray(0, 5).toString()).toBe('%PDF-');
      expect(m.attachments![0].filename).toMatch(/-digest-\d{4}-\d{2}-\d{2}\.pdf$/);
      expect(Array.isArray((m.vars as any).departments)).toBe(true);
      // Running it again the same day queues nothing new.
      await tpoDigests();
      await dispatchQueued(1000);
      expect(sent.filter((x) => x.to === m.to && (x.vars as any).drive_id === (m.vars as any).drive_id && (x.vars as any).college_id === (m.vars as any).college_id)).toHaveLength(1);
    } finally {
      setTransport('email', before);
    }
  });
});

describe('go-live: housekeeping', () => {
  it('expired one-time codes are purged after a day', async () => {
    const old = await asSystem((t) => t.one(`INSERT INTO otp_codes (tenant_id, mobile, purpose, code_hash, expires_at) VALUES ($1, '9000000088', 'x', 'h', now() - interval '2 days') RETURNING id`, [demo.tenantId]));
    const fresh = await asSystem((t) => t.one(`INSERT INTO otp_codes (tenant_id, mobile, purpose, code_hash, expires_at) VALUES ($1, '9000000088', 'x', 'h', now() - interval '1 hour') RETURNING id`, [demo.tenantId]));
    expect(await purgeOtpCodes()).toBeGreaterThanOrEqual(1);
    const left = await asSystem((t) => t.q(`SELECT id FROM otp_codes WHERE mobile = '9000000088'`));
    expect(left.map((r: any) => r.id)).toEqual([fresh.id]);
    expect(left.some((r: any) => r.id === old.id)).toBe(false);
  });

  it('the embedded database is backed up nightly, keeping BACKUP_DAYS of copies', async () => {
    if (dbKind() !== 'pglite') return expect(await backupDatabase()).toBeNull();
    const dir = mkdtempSync(join(tmpdir(), 'campus-backup-'));
    const saved = { dir: config.backupDir, days: config.backupDays };
    try {
      config.backupDir = dir;
      config.backupDays = 14;
      writeFileSync(join(dir, 'campus-2026-12-01.tar.gz'), 'old');
      writeFileSync(join(dir, 'campus-2027-01-01.tar.gz'), 'recent');
      const file = await backupDatabase(new Date('2027-01-11T00:00:00Z'));
      expect(file && existsSync(file)).toBeTruthy();
      expect(readdirSync(dir).sort()).toEqual(['campus-2027-01-01.tar.gz', 'campus-2027-01-11.tar.gz']);
      config.backupDays = 0;
      expect(await backupDatabase()).toBeNull();
    } finally {
      config.backupDir = saved.dir;
      config.backupDays = saved.days;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('production refuses to start without a strong APP_SECRET and an https PUBLIC_URL', () => {
    const env = { ...process.env, NODE_ENV: 'production', APP_SECRET: 'short', PUBLIC_URL: 'http://campus.example.com' };
    let out = '';
    try {
      execFileSync(process.execPath, ['--import', 'tsx', '-e', "await import('./server/src/config.ts')"], { env, stdio: 'pipe' });
    } catch (e: any) {
      out = String(e.stderr);
    }
    expect(out).toMatch(/Refusing to start in production/);
    expect(out).toMatch(/APP_SECRET/);
    expect(out).toMatch(/PUBLIC_URL must start with https/);
  });
});

describe('scale: several processes and many users', () => {
  it('the live monitor stream is never compressed and carries events, at most once a second per session', async () => {
    const token = await staffToken('proctor@scored.test');
    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/events?token=${encodeURIComponent(token)}`, { headers: { 'accept-encoding': 'gzip' }, signal: ctrl.signal });
    // Compressing the stream would hold every event back in a buffer: the monitor would go quiet.
    expect(res.headers.get('content-encoding')).toBeNull();
    const reader = res.body!.getReader();
    let text = '';
    const read = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) return; text += new TextDecoder().decode(value); } } catch { /* aborted */ } })();
    await new Promise((r) => setTimeout(r, 300));
    const sessionId = `throttle-${Date.now()}`;
    for (let i = 0; i < 20; i++) publish(demo.tenantId, 'campus.session.changed', { sessionId });
    await new Promise((r) => setTimeout(r, 1600));
    ctrl.abort();
    await read;
    expect(text).toContain('event: hello');
    // Twenty changes in a moment: one event now, one trailing at the end of the second.
    expect(text.split(sessionId).length - 1).toBe(2);
  });

  it('JSON is gzipped for clients that accept it, and every API answer carries Server-Timing', async () => {
    const res = await fetch(`${base}/api/public/campus/drives/campus-2027`, { headers: { 'accept-encoding': 'gzip' } });
    expect(res.headers.get('content-encoding')).toBe('gzip');
    expect((await res.json()).colleges.length).toBeGreaterThan(0);
    expect(res.headers.get('server-timing')).toMatch(/^app;dur=\d+(\.\d)?$/);
  });

  it('a job runs in one process at a time: a second runner skips while the first holds it', async () => {
    let inner: boolean | undefined;
    const outer = await exclusive('test-job', async () => { inner = await exclusive('test-job', async () => {}); });
    expect(outer).toBe(true);
    // Postgres holds a lock across processes; the embedded database has only one process, so it just runs.
    expect(inner).toBe(dbKind() === 'postgres' ? false : true);
    expect(await exclusive('test-job', async () => {})).toBe(true);
  });

  it('while shutting down, ready answers 503 so the load balancer drains this process', async () => {
    startDraining();
    try {
      const r = await call('GET', '/ready');
      expect(r.status).toBe(503);
      expect(r.body.reason).toBe('shutting down');
      expect((await fetch(`${base}/api/health`)).status).toBe(200);
    } finally {
      startDraining(false);
    }
  });
});
