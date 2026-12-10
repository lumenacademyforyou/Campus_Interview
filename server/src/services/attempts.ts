import { randomUUID } from 'node:crypto';
import type { Tx } from '../db.ts';
import { patternByCode } from '../../../shared/patterns.ts';
import { markAttempt, type KeyedQuestion, type MarkResult } from '../../../shared/marking.ts';
import { keepPassagesTogether, rngFrom, seedFrom, shuffled } from '../../../shared/shuffle.ts';
import { dedupe } from '../../../shared/violations.ts';
import { VIOLATION_KINDS, type CandidateResponse } from '../../../shared/types.ts';
import { HttpError, conflict, notFound } from '../http.ts';
import { publish, setStage } from '../lib.ts';
import { fmtTime, notifyCandidate } from '../notify.ts';

export const GRACE_MS = 60_000;

export interface AttemptRow {
  id: string;
  registration_id: string | null;
  candidate_id: string;
  session_id: string | null;
  paper_id: string;
  is_practice: boolean;
  status: 'in_progress' | 'submitted';
  submit_reason: string | null;
  started_at: Date;
  deadline_at: Date;
  submitted_at: Date | null;
  client_id: string;
  device_id: string | null;
  warnings_used: number;
  max_warnings: number;
}

export async function addEvent(t: Tx, attemptId: string, kind: string, detail: Record<string, unknown> = {}, by?: { userId?: string; reason?: string }) {
  await t.q('INSERT INTO campus_attempt_events (attempt_id, kind, detail, by_user_id, reason) VALUES ($1, $2, $3, $4, $5)', [attemptId, kind, detail, by?.userId ?? null, by?.reason ?? null]);
}

/** Fixes and stores the candidate's question and option order (§6.6). */
export async function fixOrder(t: Tx, attemptId: string, paperId: string, patternCode: string) {
  const pattern = patternByCode(patternCode);
  const rows = await t.q(
    `SELECT pq.question_id, pq.section_id, q.passage_id, q.fixed_option_order, v.options
     FROM campus_paper_questions pq JOIN questions q ON q.id = pq.question_id JOIN question_versions v ON v.id = pq.question_version_id
     WHERE pq.paper_id = $1 ORDER BY pq.position`,
    [paperId],
  );
  let order = 0;
  const out: { q: string; s: string; o: number; opt: string[] }[] = [];
  for (const s of pattern.sections) {
    const inSection = rows.filter((r) => r.section_id === s.id);
    const ids = inSection.map((r) => r.question_id as string);
    const byId = new Map(inSection.map((r) => [r.question_id, r]));
    const ordered = keepPassagesTogether(shuffled(ids, rngFrom(seedFrom(`${attemptId}:${s.id}:order`))), ids, (id) => byId.get(id)?.passage_id);
    for (const qid of ordered) {
      const r = byId.get(qid)!;
      const labels = (r.options as { label: string }[]).map((o) => o.label);
      const optionOrder = r.fixed_option_order ? labels : shuffled(labels, rngFrom(seedFrom(`${attemptId}:${qid}:options`)));
      out.push({ q: qid, s: s.id, o: order++, opt: optionOrder });
    }
  }
  // One statement, not one per question: a whole lab starts in the same minute.
  await t.q(
    `INSERT INTO campus_attempt_questions (attempt_id, question_id, section_id, display_order, option_order)
     SELECT $1, x.q, x.s, x.o, ARRAY(SELECT jsonb_array_elements_text(x.opt)) FROM jsonb_to_recordset($2::text::jsonb) AS x(q uuid, s text, o int, opt jsonb)`,
    [attemptId, JSON.stringify(out)],
  );
}

/**
 * The delivery payload, built from an allow-list of fields. Never correct, min, max, solution or tags (§16).
 */
type PaperQuestion = { marks: number; type: string; passage_id: string | null; stem: string; options: { label: string; text: string }[]; unit: string | null; passage_title: string | null; passage_body: string | null };

/**
 * A locked paper never changes (locking is one-way, and a question version is never edited), so its text is read once
 * per process rather than once per candidate: when a lab starts together this was the biggest query of each start.
 */
const lockedPapers = new Map<string, Map<string, PaperQuestion>>();
async function paperQuestions(t: Tx, paperId: string, locked: boolean) {
  const key = `${t.tenantId}:${paperId}`;
  const hit = locked ? lockedPapers.get(key) : undefined;
  if (hit) return hit;
  const rows = await t.q(
    `SELECT pq.question_id, pq.marks, q.type, q.passage_id, v.stem, v.options, v.unit, p.title AS passage_title, p.body AS passage_body
     FROM campus_paper_questions pq
     JOIN questions q ON q.id = pq.question_id
     JOIN question_versions v ON v.id = pq.question_version_id
     LEFT JOIN question_passages p ON p.id = q.passage_id
     WHERE pq.paper_id = $1`,
    [paperId],
  );
  const map = new Map(rows.map((r) => [r.question_id as string, r as PaperQuestion]));
  if (locked) {
    if (lockedPapers.size > 200) lockedPapers.clear();
    lockedPapers.set(key, map);
  }
  return map;
}

export async function attemptPayload(t: Tx, a: AttemptRow, clientId?: string) {
  const paper = await t.one('SELECT pattern_code, status FROM campus_papers WHERE id = $1', [a.paper_id]);
  const pattern = patternByCode(paper.pattern_code);
  const content = await paperQuestions(t, a.paper_id, paper.status === 'locked');
  const order = await t.q('SELECT question_id, section_id, option_order FROM campus_attempt_questions WHERE attempt_id = $1 ORDER BY display_order', [a.id]);
  const rows = order.filter((o) => content.has(o.question_id)).map((o) => ({ ...content.get(o.question_id)!, ...o }));
  const answers = await t.q('SELECT question_id, response, marked_for_review, time_spent_ms, seq FROM campus_attempt_answers WHERE attempt_id = $1', [a.id]);
  return {
    attemptId: a.id,
    clientId: clientId ?? null,
    isPractice: a.is_practice,
    paperName: pattern.name,
    durationMinutes: pattern.durationMinutes,
    deadlineAt: new Date(a.deadline_at).getTime(),
    serverTime: Date.now(),
    status: a.status,
    warnings: { used: a.warnings_used, max: a.max_warnings },
    sections: pattern.sections.map((s) => ({ id: s.id, name: s.name, questionIds: rows.filter((r) => r.section_id === s.id).map((r) => r.question_id) })),
    questions: rows.map((r, i) => {
      const text = new Map((r.options as { label: string; text: string }[]).map((o) => [o.label, o.text]));
      return {
        id: r.question_id as string,
        number: i + 1,
        sectionId: r.section_id as string,
        type: r.type as string,
        stem: r.stem as string,
        options: (r.option_order as string[]).map((label) => ({ label, text: text.get(label) ?? '' })),
        passage: r.passage_id ? { id: r.passage_id as string, title: r.passage_title as string | null, body: r.passage_body as string } : null,
        unit: (r.unit as string | null) ?? null,
        marks: r.marks as number,
      };
    }),
    answers: Object.fromEntries(answers.map((x) => [x.question_id, { response: x.response, markedForReview: x.marked_for_review, timeSpentMs: x.time_spent_ms }])),
    savedSeq: answers.reduce((m, x) => Math.max(m, x.seq), 0),
  };
}

/** Loads and locks an attempt that belongs to the caller; 404 otherwise (another candidate's attempt is invisible). */
export async function lockAttempt(t: Tx, attemptId: string, who: { candidateId?: string; sessionId?: string; kind: string }): Promise<AttemptRow> {
  const a = await t.one<AttemptRow>('SELECT * FROM campus_attempts WHERE id = $1 AND candidate_id = $2 FOR UPDATE', [attemptId, who.candidateId ?? null]);
  if (!a) throw notFound('Attempt not found');
  // A live attempt is reachable only with the session-scoped test token.
  if (!a.is_practice && (who.kind !== 'test' || who.sessionId !== a.session_id)) throw notFound('Attempt not found');
  return a;
}

export function deadlineFor(now: number, session: { window_end: Date; extension_minutes: number }, drive: { duration_minutes: number; late_start_policy: string }) {
  const ext = session.extension_minutes * 60_000;
  const full = now + drive.duration_minutes * 60_000 + ext;
  return drive.late_start_policy === 'window_end' ? Math.min(full, new Date(session.window_end).getTime() + ext) : full;
}

/** Start or resume a live attempt (§7.2, §7.7). */
export async function startLiveAttempt(t: Tx, p: { candidateId: string; registrationId: string; sessionId: string }, client: { deviceId?: string; userAgent?: string; screen?: string }) {
  const clientId = randomUUID();
  let a = await t.one<AttemptRow>('SELECT * FROM campus_attempts WHERE registration_id = $1 AND session_id = $2 AND NOT is_practice FOR UPDATE', [p.registrationId, p.sessionId]);
  if (a) {
    if (a.status === 'in_progress') {
      const second = !!(a.device_id && client.deviceId && a.device_id !== client.deviceId);
      a = (await t.one<AttemptRow>(
        'UPDATE campus_attempts SET client_id = $2, device_id = coalesce($3, device_id), last_seen_at = now(), user_agent = coalesce($4, user_agent), screen = coalesce($5, screen) WHERE id = $1 RETURNING *',
        [a.id, clientId, client.deviceId ?? null, client.userAgent ?? null, client.screen ?? null],
      ))!;
      await addEvent(t, a.id, 'resumed', { deviceId: client.deviceId });
      if (second) await addEvent(t, a.id, 'second_client', { deviceId: client.deviceId, userAgent: client.userAgent });
      publish(t.tenantId, 'campus.session.changed', { sessionId: p.sessionId });
    }
    return attemptPayload(t, a, a.status === 'in_progress' ? clientId : undefined);
  }
  const s = await t.one('SELECT * FROM campus_sessions WHERE id = $1', [p.sessionId]);
  const reg = await t.one(
    `SELECT r.pattern_code, r.stage, d.duration_minutes, d.max_warnings, d.late_start_policy
     FROM campus_registrations r JOIN campus_drives d ON d.id = r.drive_id WHERE r.id = $1 AND r.candidate_id = $2`,
    [p.registrationId, p.candidateId],
  );
  if (!s || !reg) throw notFound('Session not found');
  const now = Date.now();
  const ext = s.extension_minutes * 60_000;
  const lastStart = reg.late_start_policy === 'full_time' ? new Date(s.window_end).getTime() + ext - reg.duration_minutes * 60_000 : new Date(s.window_end).getTime() + ext;
  if (now < new Date(s.window_start).getTime()) throw conflict('session_not_open', 'The session has not opened yet', { opensAt: s.window_start });
  if (now > lastStart || s.status === 'closed') throw conflict('session_closed', 'The session is closed');
  const paper = await t.one(
    `SELECT sp.paper_id FROM campus_session_papers sp JOIN campus_papers p ON p.id = sp.paper_id
     WHERE sp.session_id = $1 AND sp.pattern_code = $2 AND p.status = 'locked'`,
    [p.sessionId, reg.pattern_code],
  );
  if (!paper) throw conflict('paper_not_ready', 'The paper for your track is not ready. Tell the proctor.');
  a = (await t.one<AttemptRow>(
    `INSERT INTO campus_attempts (registration_id, candidate_id, session_id, paper_id, deadline_at, client_id, device_id, max_warnings, last_seen_at, user_agent, screen)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), $9, $10) RETURNING *`,
    [p.registrationId, p.candidateId, p.sessionId, paper.paper_id, new Date(deadlineFor(now, s, reg)), clientId, client.deviceId ?? null, reg.max_warnings, client.userAgent ?? null, client.screen ?? null],
  ))!;
  await fixOrder(t, a.id, paper.paper_id, reg.pattern_code);
  await addEvent(t, a.id, 'started', { deviceId: client.deviceId });
  publish(t.tenantId, 'campus.session.changed', { sessionId: p.sessionId });
  return attemptPayload(t, a, clientId);
}

export interface SaveItem { seq: number; questionId: string; response: CandidateResponse | null; markedForReview: boolean; timeSpentMs: number }

/** Upserts each answer only when its seq is higher than the stored one (§7.6). Returns an error instead of throwing so a time-up submit commits. */
export async function saveAnswers(t: Tx, a: AttemptRow, clientId: string, items: SaveItem[]): Promise<{ error?: HttpError; body?: Record<string, unknown> }> {
  if (a.client_id !== clientId) return { error: conflict('superseded_client', 'This test was opened on another computer') };
  if (a.status !== 'in_progress') return { error: conflict('attempt_closed', 'This test has been submitted') };
  if (Date.now() > new Date(a.deadline_at).getTime() + GRACE_MS) {
    await submitAttempt(t, a, 'time_up');
    return { error: conflict('attempt_closed', 'Time is up') };
  }
  const valid = new Set((await t.q('SELECT question_id FROM campus_attempt_questions WHERE attempt_id = $1', [a.id])).map((r) => r.question_id));
  for (const it of items) {
    if (!valid.has(it.questionId)) continue;
    await t.q(
      `INSERT INTO campus_attempt_answers (attempt_id, question_id, response, marked_for_review, time_spent_ms, seq, saved_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (tenant_id, attempt_id, question_id) DO UPDATE
         SET response = excluded.response, marked_for_review = excluded.marked_for_review, time_spent_ms = excluded.time_spent_ms, seq = excluded.seq, saved_at = now()
         WHERE excluded.seq > campus_attempt_answers.seq`,
      [a.id, it.questionId, it.response, it.markedForReview, Math.max(0, Math.round(it.timeSpentMs)), it.seq],
    );
  }
  await t.q('UPDATE campus_attempts SET last_seen_at = now() WHERE id = $1', [a.id]);
  const stored = await t.one('SELECT coalesce(max(seq), 0) AS m FROM campus_attempt_answers WHERE attempt_id = $1', [a.id]);
  const savedSeq = Math.max(stored.m, ...items.map((i) => i.seq));
  return { body: { savedSeq, serverTime: Date.now(), deadlineAt: new Date(a.deadline_at).getTime(), status: a.status, warnings: { used: a.warnings_used, max: a.max_warnings } } };
}

/** The server dedupes, counts, warns and, at the limit, submits (§7.5). */
export async function recordEvents(t: Tx, a: AttemptRow, events: { kind: string; at: number; detail?: Record<string, unknown> }[]) {
  if (a.status !== 'in_progress') return { warnings: { used: a.warnings_used, max: a.max_warnings }, status: a.status };
  const last = await t.one('SELECT max(client_at) AS m FROM campus_attempt_events WHERE attempt_id = $1 AND kind = ANY($2::text[])', [a.id, [...VIOLATION_KINDS]]);
  const { events: out } = dedupe(events, last?.m ?? null);
  let used = a.warnings_used;
  for (const { event, counted } of out) {
    await t.q('INSERT INTO campus_attempt_events (attempt_id, kind, client_at, detail, counted) VALUES ($1, $2, $3, $4, $5)', [a.id, event.kind, event.at, event.detail ?? {}, counted]);
    if (counted) {
      used++;
      await addEvent(t, a.id, 'warning_issued', { n: used, max: a.max_warnings });
    }
  }
  await t.q('UPDATE campus_attempts SET warnings_used = $2, last_seen_at = now() WHERE id = $1', [a.id, used]);
  let status: string = a.status;
  if (!a.is_practice && used > a.max_warnings) {
    await submitAttempt(t, { ...a, warnings_used: used }, 'violations');
    await addEvent(t, a.id, 'auto_submitted', { warnings: used });
    status = 'submitted';
  }
  if (a.session_id) publish(t.tenantId, 'campus.session.changed', { sessionId: a.session_id });
  return { warnings: { used, max: a.max_warnings }, status };
}

/** Marks against the current key version of every question and stores the result (§8.1). */
export async function markAndStore(t: Tx, attemptId: string): Promise<MarkResult & { keyVersion: number }> {
  const a = await t.one('SELECT a.id, p.pattern_code, a.paper_id FROM campus_attempts a JOIN campus_papers p ON p.id = a.paper_id WHERE a.id = $1', [attemptId]);
  const keyed = await t.q(
    `SELECT pq.question_id AS id, pq.section_id, pq.marks, q.type, v.correct, v.min_value, v.max_value, v.version
     FROM campus_paper_questions pq JOIN questions q ON q.id = pq.question_id
     JOIN question_versions v ON v.question_id = q.id AND v.version = q.current_version
     WHERE pq.paper_id = $1`,
    [a.paper_id],
  );
  const answers = await t.q('SELECT question_id, response FROM campus_attempt_answers WHERE attempt_id = $1', [attemptId]);
  const questions: KeyedQuestion[] = keyed.map((k) => ({ id: k.id, sectionId: k.section_id, type: k.type, marks: k.marks, correct: k.correct, min: k.min_value == null ? null : Number(k.min_value), max: k.max_value == null ? null : Number(k.max_value) }));
  const res = markAttempt(patternByCode(a.pattern_code), questions, Object.fromEntries(answers.map((x) => [x.question_id, x.response])));
  const keyVersion = keyed.reduce((m, k) => Math.max(m, k.version), 1);
  await t.q(
    `INSERT INTO campus_attempt_results (attempt_id, total, total_display, sections, outcomes, key_version, marked_at) VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (tenant_id, attempt_id) DO UPDATE SET total = excluded.total, total_display = excluded.total_display, sections = excluded.sections,
       outcomes = excluded.outcomes, key_version = excluded.key_version, marked_at = now()`,
    [attemptId, String(res.total), res.total, res.sections, res.outcomes, keyVersion],
  );
  return { ...res, keyVersion };
}

/** Closes the attempt and marks it in the same transaction. Idempotent. Never returns a score. */
export async function submitAttempt(t: Tx, a: AttemptRow, reason: 'manual' | 'time_up' | 'violations' | 'proctor', byUserId?: string) {
  if (a.status === 'submitted') return;
  const row = await t.one(`UPDATE campus_attempts SET status = 'submitted', submit_reason = $2, submitted_at = now() WHERE id = $1 AND status = 'in_progress' RETURNING submitted_at`, [a.id, reason]);
  if (!row) return;
  a.status = 'submitted';
  await markAndStore(t, a.id);
  if (!a.is_practice && a.registration_id) {
    const reg = await t.one('SELECT stage, drive_id FROM campus_registrations WHERE id = $1', [a.registration_id]);
    if (reg && ['scheduled', 'absent'].includes(reg.stage)) await setStage(t, a.registration_id, 'tested', byUserId, `Test submitted (${reason})`);
    const drive = await t.one('SELECT name FROM campus_drives WHERE id = $1', [reg.drive_id]);
    await notifyCandidate(t, { candidateId: a.candidate_id, driveId: reg.drive_id, template: 'test_submitted', vars: { drive: drive.name, time: fmtTime(row.submitted_at) }, dedupeKey: `submitted:${a.id}:${row.submitted_at.getTime()}` });
  }
  if (a.session_id) publish(t.tenantId, 'campus.session.changed', { sessionId: a.session_id });
}
