import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '../db.ts';
import { HttpError, conflict, need, notFound, parse, tenantBySlug, tx } from '../http.ts';
import { sessionCodeHash, sign } from '../security.ts';
import { documentUrl } from '../lib.ts';
import { limit, strike } from './public.ts';
import { attemptPayload, lockAttempt, recordEvents, saveAnswers, startLiveAttempt, submitAttempt } from '../services/attempts.ts';
import { patternByCode, TYPE_LABEL } from '../../../shared/patterns.ts';
import { CLIENT_EVENT_KINDS } from '../../../shared/types.ts';

export const r = Router();

const LOCK_AFTER = 5;
const LOCK_MINUTES = 10;

/** Test-day sign-in: Candidate ID + date of birth + the session code read out by the proctor (§4, §7.2). */
r.post('/campus/test/sign-in', async (req, res) => {
  const body = parse(
    z.object({
      tenantSlug: z.string().default('scored'),
      candidateId: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3}\d{6}$/, 'Candidate ID is 9 characters, like SRM010042'),
      dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      sessionCode: z.string().trim().toUpperCase().length(6),
    }),
    req.body,
  );
  // A whole lab signs in from one address at the start of a session, so only failures count against the IP. Guessing a
  // single candidate is stopped by that candidate's own lockout below.
  const ipKey = `testsignin:fail:${req.ip}`;
  limit(ipKey, 100, 10 * 60_000, false);
  const tenant = tenantBySlug(body.tenantSlug);
  const out = await withTenant(tenant.id, async (t) => {
    const cand = await t.one(`SELECT id, full_name, candidate_code, to_char(date_of_birth, 'YYYY-MM-DD') AS dob FROM campus_candidates WHERE candidate_code = $1`, [body.candidateId]);
    if (!cand) return { error: new HttpError(401, 'invalid_details', 'Those details do not match our records') };
    const cards = await t.q(
      `SELECT sc.registration_id, s.* FROM campus_session_candidates sc JOIN campus_sessions s ON s.id = sc.session_id
       JOIN campus_registrations r ON r.id = sc.registration_id
       WHERE r.candidate_id = $1 AND sc.superseded_at IS NULL ORDER BY s.window_start`,
      [cand.id],
    );
    if (!cards.length) return { error: new HttpError(401, 'invalid_details', 'You are not assigned to a test session') };
    for (const s of cards) {
      const f = await t.one('SELECT failures, locked_until FROM campus_signin_failures WHERE candidate_id = $1 AND session_id = $2', [cand.id, s.id]);
      if (f?.locked_until && new Date(f.locked_until) > new Date()) return { error: new HttpError(423, 'locked', 'Too many wrong tries', { until: f.locked_until }) };
    }
    const session = cards.find((s) => s.code_hash === sessionCodeHash(s.id, body.sessionCode));
    if (!session || cand.dob !== body.dateOfBirth) {
      // Count the failure against every current session of this candidate.
      let lockedUntil: Date | null = null;
      for (const s of cards) {
        const f = await t.one(
          `INSERT INTO campus_signin_failures (candidate_id, session_id, failures) VALUES ($1, $2, 1)
           ON CONFLICT (tenant_id, candidate_id, session_id) DO UPDATE SET failures = CASE WHEN campus_signin_failures.locked_until < now() THEN 1 ELSE campus_signin_failures.failures + 1 END,
             locked_until = NULL
           RETURNING failures`,
          [cand.id, s.id],
        );
        if (f.failures >= LOCK_AFTER) {
          lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60_000);
          await t.q('UPDATE campus_signin_failures SET locked_until = $3, failures = 0 WHERE candidate_id = $1 AND session_id = $2', [cand.id, s.id, lockedUntil]);
        }
      }
      return { error: lockedUntil ? new HttpError(423, 'locked', 'Too many wrong tries', { until: lockedUntil }) : new HttpError(401, 'invalid_details', 'Those details do not match our records') };
    }
    await t.q('DELETE FROM campus_signin_failures WHERE candidate_id = $1 AND session_id = $2', [cand.id, session.id]);
    const attempt = await t.one('SELECT status FROM campus_attempts WHERE registration_id = $1 AND session_id = $2 AND NOT is_practice', [session.registration_id, session.id]);
    if (attempt?.status === 'submitted') return { error: conflict('already_submitted', 'You have already submitted this test') };
    const drive = await t.one('SELECT d.duration_minutes, d.late_start_policy FROM campus_drives d WHERE d.id = $1', [session.drive_id]);
    const now = Date.now();
    const ext = session.extension_minutes * 60_000;
    const end = new Date(session.window_end).getTime() + ext;
    const lastStart = drive.late_start_policy === 'full_time' ? end - drive.duration_minutes * 60_000 : end;
    if (now < new Date(session.window_start).getTime()) return { error: conflict('session_not_open', 'The session has not opened yet', { opensAt: session.window_start }) };
    // An attempt already in progress can always be resumed until its own deadline.
    if (!attempt && (now > lastStart || session.status === 'closed')) return { error: conflict('session_closed', 'The session is closed') };
    const ttl = Math.max(600, Math.ceil((end + drive.duration_minutes * 60_000 - now) / 1000));
    return {
      body: {
        accessToken: sign({ k: 'test', tid: tenant.id, cid: cand.id, rid: session.registration_id, sid: session.id, name: cand.full_name }, ttl),
        session: { id: session.id, name: session.name, windowStart: session.window_start, windowEnd: session.window_end },
      },
    };
  });
  if (out.error) {
    if (out.error.status === 401 || out.error.status === 423) strike(ipKey);
    throw out.error;
  }
  res.json(out.body);
});

r.get('/campus/test/session', need('campus-test:attempt'), async (req, res) => {
  if (req.p!.kind !== 'test') throw notFound();
  const out = await tx(req, async (t) => {
    const row = await t.one(
      `SELECT s.name, s.window_start, s.window_end, s.venue, s.extension_minutes, d.name AS drive_name, d.duration_minutes, d.max_warnings,
              r.track, r.language, r.pattern_code, c.full_name, c.candidate_code, c.photo_document_id
       FROM campus_sessions s JOIN campus_registrations r ON r.id = $2 JOIN campus_drives d ON d.id = r.drive_id
       JOIN campus_candidates c ON c.id = r.candidate_id WHERE s.id = $1`,
      [req.p!.sessionId, req.p!.registrationId],
    );
    if (!row) throw notFound();
    const pattern = patternByCode(row.pattern_code);
    const attempt = await t.one('SELECT id, status FROM campus_attempts WHERE registration_id = $1 AND session_id = $2 AND NOT is_practice', [req.p!.registrationId, req.p!.sessionId]);
    return {
      session: { name: row.name, windowStart: row.window_start, windowEnd: row.window_end, venue: row.venue },
      drive: row.drive_name,
      candidate: { name: row.full_name, candidateId: row.candidate_code, photoUrl: documentUrl(t.tenantId, row.photo_document_id), track: row.track, language: row.language },
      pattern: {
        name: pattern.name,
        durationMinutes: row.duration_minutes,
        totalQuestions: pattern.totalQuestions,
        totalMarks: pattern.totalMarks,
        sections: pattern.sections.map((s) => ({ name: s.name, questions: s.slots.reduce((a, x) => a + x.count, 0), marks: s.slots.reduce((a, x) => a + x.count * x.marks, 0) })),
      },
      instructions: instructionsFor(row.duration_minutes, row.max_warnings),
      maxWarnings: row.max_warnings,
      attempt: attempt ? { status: attempt.status } : null,
    };
  });
  res.json(out);
});

export function instructionsFor(duration: number, maxWarnings: number) {
  return [
    `The test has 70 questions for 120 marks and lasts ${duration} minutes. The clock is kept by the server and keeps running if you leave.`,
    'Domain questions carry 2 marks each and Communication questions 1 mark each. There is no negative marking: wrong and unattempted answers score 0.',
    `${TYPE_LABEL.single_correct}: exactly one option is correct. ${TYPE_LABEL.msq}: choose every correct option; marks only if your set is exactly right. Numerical: type the number only.`,
    'Your questions and options are in an order made for you. You can move freely between questions and sections.',
    'Answers are saved automatically. If the connection drops, keep working: answers are kept on this computer and sent when it returns.',
    `The test runs in fullscreen. Leaving fullscreen, switching tabs or switching windows is recorded. You get ${maxWarnings} warning${maxWarnings === 1 ? '' : 's'}; the next time, your test is submitted.`,
    'Copy, paste, right-click and printing are disabled. No calculator is allowed; use the rough sheets provided.',
    'After you submit, you will see only a Submitted message.',
  ];
}

const clientInfo = z.object({ deviceId: z.string().max(80).optional(), screen: z.string().max(40).optional() }).partial();

r.post('/campus/attempts/start', need('campus-test:attempt'), async (req, res) => {
  if (req.p!.kind !== 'test') throw notFound();
  const c = parse(clientInfo, req.body ?? {});
  const out = await tx(req, (t) =>
    startLiveAttempt(t, { candidateId: req.p!.candidateId!, registrationId: req.p!.registrationId!, sessionId: req.p!.sessionId! }, { ...c, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300) }),
  );
  res.json(out);
});

r.get('/campus/attempts/:id', need('campus-test:attempt'), async (req, res) => {
  res.json(await tx(req, async (t) => attemptPayload(t, await lockAttempt(t, req.params.id, req.p!))));
});

const responseSchema = z.object({ selected: z.array(z.string().max(5)).max(10).optional(), value: z.string().max(40).optional() }).nullable();

r.put('/campus/attempts/:id/answers', need('campus-test:attempt'), async (req, res) => {
  const body = parse(
    z.object({ answers: z.array(z.object({ seq: z.number().int().min(1), questionId: z.string().uuid(), response: responseSchema, markedForReview: z.boolean(), timeSpentMs: z.number().min(0).max(1e8) })).max(100) }),
    req.body,
  );
  const clientId = String(req.headers['x-client-id'] ?? '');
  const out = await tx(req, async (t) => saveAnswers(t, await lockAttempt(t, req.params.id, req.p!), clientId, body.answers));
  if (out.error) throw out.error;
  res.json(out.body);
});

r.post('/campus/attempts/:id/events', need('campus-test:attempt'), async (req, res) => {
  const body = parse(
    z.object({ events: z.array(z.object({ kind: z.enum(CLIENT_EVENT_KINDS), at: z.number(), detail: z.record(z.string(), z.unknown()).optional() })).max(50) }),
    req.body,
  );
  const out = await tx(req, async (t) => recordEvents(t, await lockAttempt(t, req.params.id, req.p!), body.events));
  res.json(out);
});

r.post('/campus/attempts/:id/submit', need('campus-test:attempt'), async (req, res) => {
  const { reason } = parse(z.object({ reason: z.enum(['manual', 'time_up']) }), req.body);
  const out = await tx(req, async (t) => {
    const a = await lockAttempt(t, req.params.id, req.p!);
    await submitAttempt(t, a, reason);
    const row = await t.one('SELECT status, submitted_at FROM campus_attempts WHERE id = $1', [a.id]);
    return { status: row.status, submittedAt: row.submitted_at };
  });
  res.json(out);
});
