import { Router, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { Tx } from '../db.ts';
import { badRequest, conflict, forbidden, has, need, needAny, notFound, parse, tx, uuid } from '../http.ts';
import { audit, documentUrl, parseCsv, publish, setStage } from '../lib.ts';
import { randomToken, sessionCode, sessionCodeHash } from '../security.ts';
import { config } from '../config.ts';
import { notifyCandidate } from '../notify.ts';
import { coverage, generatePaper, importQuestions, paperQuestions, SAMPLE_TAG } from '../services/papers.ts';
import { addEvent, markAndStore, submitAttempt, type AttemptRow } from '../services/attempts.ts';
import { admitCardPdfMany } from '../services/pdf.ts';
import { assignToSession, buildAdmitSnapshot, proctorScope } from './admin-setup.ts';
import { patternByCode } from '../../../shared/patterns.ts';
import { rankDrive } from '../../../shared/ranking.ts';
import { previewShortlist, type ShortlistRules } from '../../../shared/shortlist.ts';
import { histogram, mean, median, stdDev, round2 } from '../../../shared/stats.ts';
import { sign } from '../security.ts';

export const r = Router();

// ---------- question bank ----------
const keyFields = (q: any, withKey: boolean) => {
  const { correct, min_value, max_value, solution, ...rest } = q;
  return withKey ? { ...rest, correct, min: min_value == null ? null : Number(min_value), max: max_value == null ? null : Number(max_value), solution } : rest;
};

r.get('/campus/questions', need('question:read'), async (req, res) => {
  const f = req.query as Record<string, string | undefined>;
  res.json(
    await tx(req, async (t) => {
      const rows = await t.q(
        `SELECT q.id, q.exam_targets, q.section_id, q.subject, q.topic, q.type, q.tags, q.status, q.current_version, q.fixed_option_order, q.external_ref, q.passage_id,
                v.stem, v.options, v.correct, v.min_value, v.max_value, v.unit, v.solution
         FROM questions q JOIN question_versions v ON v.question_id = q.id AND v.version = q.current_version
         WHERE ($1::text IS NULL OR q.section_id = $1) AND ($2::text IS NULL OR q.type = $2) AND ($3::text IS NULL OR q.status = $3)
           AND ($4::text IS NULL OR $4 = ANY(q.tags)) AND ($5::text IS NULL OR v.stem ILIKE '%' || $5 || '%')
           AND ($6::text IS NULL OR ($6 = 'live' AND NOT ('${SAMPLE_TAG}' = ANY(q.tags))) OR ($6 = 'sample' AND '${SAMPLE_TAG}' = ANY(q.tags)))
         ORDER BY q.section_id, q.type, q.created_at LIMIT 1000`,
        [f.section || null, f.type || null, f.status || null, f.tag || null, f.q || null, f.bank || null],
      );
      return rows.map((q) => keyFields(q, has(req, 'campus-key:read')));
    }),
  );
});

r.get('/campus/questions/coverage', need('question:read'), async (req, res) => res.json(await tx(req, coverage)));

r.post('/campus/questions/import', need('question:author'), async (req, res) => {
  const b = parse(z.object({ csv: z.string().min(1).max(5_000_000), dryRun: z.boolean().default(true), approve: z.boolean().default(false), sample: z.boolean().default(false) }), req.body);
  if (b.approve && !has(req, 'question:review')) throw forbidden('Approving on import needs question:review');
  res.json(
    await tx(req, async (t) => {
      const out = await importQuestions(t, parseCsv(b.csv) as any, { dryRun: b.dryRun, status: b.approve ? 'approved' : 'in_review', userId: req.p!.userId, extraTags: b.sample ? [SAMPLE_TAG] : [] });
      if (!b.dryRun && out.created) await audit(t, req.p!.userId, 'question.import', 'question', null, { count: out.created, sample: b.sample, approved: b.approve });
      return out;
    }),
  );
});

r.post('/campus/questions/:id/status', need('question:review'), async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['approved', 'in_review', 'retired']) }), req.body);
  res.json(
    await tx(req, async (t) => {
      const q = await t.one('UPDATE questions SET status = $2, reviewed_by = $3 WHERE id = $1 RETURNING id, status', [req.params.id, status, req.p!.userId]);
      if (!q) throw notFound('Question not found');
      await audit(t, req.p!.userId, `question.${status}`, 'question', q.id);
      return q;
    }),
  );
});

/** A key correction publishes a new version; Re-mark then applies it (§8.3). */
r.post('/campus/questions/:id/versions', need('question:review', 'campus-key:read'), async (req, res) => {
  const b = parse(
    z.object({ stem: z.string().min(1), options: z.array(z.object({ label: z.string().regex(/^[A-E]$/), text: z.string().min(1) })), correct: z.array(z.string()).default([]), min: z.number().nullable().optional(), max: z.number().nullable().optional(), unit: z.string().nullable().optional(), solution: z.string().nullable().optional(), note: z.string().min(3) }),
    req.body,
  );
  res.json(
    await tx(req, async (t) => {
      const q = await t.one('SELECT * FROM questions WHERE id = $1 FOR UPDATE', [req.params.id]);
      if (!q) throw notFound('Question not found');
      if (q.type === 'numeric' && (b.min == null || b.max == null || b.min > b.max)) throw badRequest('range', 'Give a valid min and max');
      if (q.type !== 'numeric' && (!b.correct.length || b.correct.some((c) => !b.options.some((o) => o.label === c)))) throw badRequest('key', 'The key must name existing options');
      if (q.type === 'single_correct' && b.correct.length !== 1) throw badRequest('key', 'MCQ needs exactly one answer');
      const version = q.current_version + 1;
      await t.q('INSERT INTO question_versions (question_id, version, stem, options, correct, min_value, max_value, unit, solution, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [q.id, version, b.stem, JSON.stringify(b.options), b.correct, b.min ?? null, b.max ?? null, b.unit ?? null, b.solution ?? null, req.p!.userId]);
      await t.q('UPDATE questions SET current_version = $2 WHERE id = $1', [q.id, version]);
      await audit(t, req.p!.userId, 'question.new_version', 'question', q.id, { version, note: b.note });
      return { id: q.id, version };
    }),
  );
});

// ---------- papers ----------
r.get('/campus/drives/:id/papers', needAny('paper:generate', 'paper:approve', 'campus:manage'), async (req, res) => {
  res.json(
    await tx(req, (t) =>
      t.q(
        `SELECT p.*, (SELECT count(*)::int FROM campus_paper_questions pq WHERE pq.paper_id = p.id) AS questions, u.name AS approved_by_name
         FROM campus_papers p LEFT JOIN users u ON u.id = p.approved_by WHERE p.drive_id = $1 OR (p.drive_id IS NULL AND p.is_practice) ORDER BY p.is_practice, p.created_at DESC`,
        [req.params.id],
      ),
    ),
  );
});

r.post('/campus/drives/:id/papers', need('paper:generate'), async (req, res) => {
  const b = parse(z.object({ patternCode: z.enum(['CAMPUS_TECH_PY', 'CAMPUS_TECH_JAVA', 'CAMPUS_MKT']), label: z.string().min(1).max(80), practice: z.boolean().default(false) }), req.body);
  res.status(201).json(
    await tx(req, async (t) => {
      const p = await generatePaper(t, { driveId: req.params.id, patternCode: b.patternCode, practice: b.practice, label: b.label, userId: req.p!.userId });
      await audit(t, req.p!.userId, 'paper.generate', 'paper', p.id, { pattern: b.patternCode, practice: b.practice });
      return p;
    }),
  );
});

/** Preview as a candidate sees it: never keys. */
r.get('/campus/papers/:id', needAny('paper:generate', 'paper:approve'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const p = await t.one('SELECT * FROM campus_papers WHERE id = $1', [req.params.id]);
      if (!p) throw notFound('Paper not found');
      const qs = (await paperQuestions(t, p.id)).map(({ correct, min, max, solution, ...q }) => q);
      const { code, name, durationMinutes, sections } = patternByCode(p.pattern_code);
      return { paper: p, pattern: { code, name, durationMinutes, sections }, questions: qs };
    }),
  );
});

r.get('/campus/papers/:id/key', need('campus-key:read'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const qs = await paperQuestions(t, req.params.id);
      await audit(t, req.p!.userId, 'paper.key_view', 'paper', req.params.id);
      return qs;
    }),
  );
});

const paperAction = (action: 'approve' | 'lock') => async (req: Request, res: any) => {
  res.json(
    await tx(req, async (t) => {
      const p = await t.one('SELECT * FROM campus_papers WHERE id = $1 FOR UPDATE', [req.params.id]);
      if (!p) throw notFound('Paper not found');
      if (action === 'approve') {
        if (p.status !== 'draft') throw conflict('not_draft', 'Only a draft paper can be approved');
        await t.q(`UPDATE campus_papers SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [p.id, req.p!.userId]);
      } else {
        if (p.status !== 'approved') throw conflict('not_approved', 'Approve the paper before locking it');
        await t.q(`UPDATE campus_papers SET status = 'locked', locked_at = now() WHERE id = $1`, [p.id]);
      }
      await audit(t, req.p!.userId, `paper.${action}`, 'paper', p.id);
      return { id: p.id, status: action === 'approve' ? 'approved' : 'locked' };
    }),
  );
};
r.post('/campus/papers/:id/approve', need('paper:approve'), paperAction('approve'));
r.post('/campus/papers/:id/lock', need('paper:approve'), paperAction('lock'));

r.delete('/campus/papers/:id', need('paper:generate'), async (req, res) => {
  await tx(req, async (t) => {
    const p = await t.one('SELECT status FROM campus_papers WHERE id = $1', [req.params.id]);
    if (!p) throw notFound('Paper not found');
    if (p.status !== 'draft') throw conflict('not_draft', 'Only a draft paper can be deleted');
    await t.q('DELETE FROM campus_papers WHERE id = $1', [req.params.id]);
  });
  res.json({ ok: true });
});

// ---------- sessions ----------
const sessionSchema = z.object({
  name: z.string().min(2).max(120),
  windowStart: z.string().datetime({ offset: true }),
  windowEnd: z.string().datetime({ offset: true }),
  venue: z.string().max(200).nullable().optional(),
  capacity: z.number().int().min(1).max(5000).nullable().optional(),
  proctorIds: z.array(uuid).default([]),
  papers: z.record(z.string(), uuid).default({}),
});

async function canProctor(t: Tx, req: Request, sessionId: string) {
  if (has(req, 'campus:manage')) return;
  const ok = await t.one('SELECT 1 FROM campus_session_proctors WHERE session_id = $1 AND user_id = $2', [sessionId, req.p!.userId]);
  if (!ok) throw notFound('Session not found');
}

async function setSessionLinks(t: Tx, sessionId: string, b: { proctorIds?: string[]; papers?: Record<string, string> }) {
  if (b.proctorIds) {
    await t.q('DELETE FROM campus_session_proctors WHERE session_id = $1', [sessionId]);
    for (const u of b.proctorIds) await t.q('INSERT INTO campus_session_proctors (session_id, user_id) VALUES ($1, $2)', [sessionId, u]);
  }
  if (b.papers) {
    await t.q('DELETE FROM campus_session_papers WHERE session_id = $1', [sessionId]);
    for (const [code, paperId] of Object.entries(b.papers)) {
      const p = await t.one('SELECT pattern_code, status FROM campus_papers WHERE id = $1', [paperId]);
      if (!p || p.pattern_code !== code) throw badRequest('wrong_paper', `Paper for ${code} doesn't match`);
      if (p.status !== 'locked') throw badRequest('paper_not_locked', 'Lock a paper before attaching it to a session');
      await t.q('INSERT INTO campus_session_papers (session_id, pattern_code, paper_id) VALUES ($1, $2, $3)', [sessionId, code, paperId]);
    }
  }
}

r.get('/campus/drives/:id/sessions', needAny('campus:manage', 'campus-test:proctor'), async (req, res) => {
  res.json(
    await tx(req, (t) =>
      t.q(
        `SELECT s.id, s.name, s.window_start, s.window_end, s.venue, s.capacity, s.status, s.extension_minutes, s.code_reveal_at,
                (SELECT count(*)::int FROM campus_session_candidates sc WHERE sc.session_id = s.id AND sc.superseded_at IS NULL) AS assigned,
                (SELECT count(*)::int FROM campus_attempts a WHERE a.session_id = s.id AND a.status = 'submitted') AS submitted,
                (SELECT json_agg(json_build_object('id', u.id, 'name', u.name)) FROM campus_session_proctors p JOIN users u ON u.id = p.user_id WHERE p.session_id = s.id) AS proctors,
                (SELECT json_object_agg(sp.pattern_code, sp.paper_id) FROM campus_session_papers sp WHERE sp.session_id = s.id) AS papers
         FROM campus_sessions s WHERE s.drive_id = $1 AND ${proctorScope(req, 's.id')} ORDER BY s.window_start`,
        [req.params.id],
      ),
    ),
  );
});

r.post('/campus/drives/:id/sessions', need('campus:manage'), async (req, res) => {
  const b = parse(sessionSchema, req.body);
  if (new Date(b.windowEnd) <= new Date(b.windowStart)) throw badRequest('window', 'The window must end after it starts');
  res.status(201).json(
    await tx(req, async (t) => {
      const id = randomUUID();
      const salt = randomToken(9);
      const s = await t.one(
        `INSERT INTO campus_sessions (id, drive_id, name, window_start, window_end, venue, capacity, code_salt, code_hash, code_reveal_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $4::timestamptz - interval '15 minutes') RETURNING id, name`,
        [id, req.params.id, b.name, b.windowStart, b.windowEnd, b.venue ?? null, b.capacity ?? null, salt, sessionCodeHash(id, sessionCode(id, salt))],
      );
      await setSessionLinks(t, id, b);
      await audit(t, req.p!.userId, 'session.create', 'session', id, { name: b.name });
      return s;
    }),
  );
});

r.patch('/campus/sessions/:id', need('campus:manage'), async (req, res) => {
  const b = parse(sessionSchema.partial(), req.body);
  res.json(
    await tx(req, async (t) => {
      const s = await t.one(
        `UPDATE campus_sessions SET name = coalesce($2, name), window_start = coalesce($3, window_start), window_end = coalesce($4, window_end), venue = coalesce($5, venue),
           capacity = coalesce($6, capacity), code_reveal_at = coalesce($3::timestamptz, window_start) - interval '15 minutes' WHERE id = $1 RETURNING id`,
        [req.params.id, b.name ?? null, b.windowStart ?? null, b.windowEnd ?? null, b.venue ?? null, b.capacity ?? null],
      );
      if (!s) throw notFound('Session not found');
      await setSessionLinks(t, s.id, b);
      await audit(t, req.p!.userId, 'session.update', 'session', s.id, { fields: Object.keys(b) });
      return s;
    }),
  );
});

r.post('/campus/sessions/:id/candidates', need('campus:manage'), async (req, res) => {
  const b = parse(z.object({ registrationIds: z.array(uuid).default([]), collegeId: uuid.optional(), departmentId: uuid.optional(), track: z.enum(['technical', 'marketing']).optional() }), req.body);
  res.json(
    await tx(req, async (t) => {
      let ids = b.registrationIds;
      if (!ids.length) {
        const s = await t.one('SELECT drive_id FROM campus_sessions WHERE id = $1', [req.params.id]);
        ids = (await t.q(
          `SELECT r.id FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id WHERE r.drive_id = $1 AND r.stage = 'eligible'
             AND ($2::uuid IS NULL OR c.college_id = $2) AND ($3::uuid IS NULL OR c.department_id = $3) AND ($4::text IS NULL OR r.track = $4) ORDER BY c.candidate_code`,
          [s?.drive_id, b.collegeId ?? null, b.departmentId ?? null, b.track ?? null],
        )).map((x) => x.id);
      }
      return assignToSession(t, ids, req.params.id, req.p!.userId!);
    }),
  );
});

/** Re-renders the admit snapshots (after a venue or time change) and returns one PDF with every card. */
r.post('/campus/sessions/:id/admit-cards', need('campus:manage'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const cards = await t.q('SELECT id, registration_id, serial FROM campus_session_candidates WHERE session_id = $1 AND superseded_at IS NULL', [req.params.id]);
      for (const c of cards) await t.q('UPDATE campus_session_candidates SET admit_snapshot = $2 WHERE id = $1', [c.id, await buildAdmitSnapshot(t, c.registration_id, req.params.id, c.serial)]);
      await audit(t, req.p!.userId, 'session.admit_cards', 'session', req.params.id, { count: cards.length });
      return { regenerated: cards.length };
    }),
  );
});

r.get('/campus/sessions/:id/admit-cards.pdf', need('campus:manage'), async (req, res) => {
  // The rows inside the transaction; the PDF (seconds, for a big session) after it, so no connection is held meanwhile.
  const cards = await tx(req, (t) => t.q(
    `SELECT sc.id, sc.admit_snapshot, d.storage_key, d.mime FROM campus_session_candidates sc JOIN campus_registrations r ON r.id = sc.registration_id
     JOIN campus_candidates c ON c.id = r.candidate_id LEFT JOIN documents d ON d.id = c.photo_document_id
     WHERE sc.session_id = $1 AND sc.superseded_at IS NULL ORDER BY c.candidate_code`,
    [req.params.id],
  ));
  if (!cards.length) throw notFound('No candidates assigned');
  const tid = req.p!.tenantId;
  const pdf = await admitCardPdfMany(cards.map((c) => ({
    snapshot: c.admit_snapshot,
    verifyUrl: `${config.publicUrl}/campus/verify/${sign({ k: 'admit', tid, scid: c.id }, 365 * 86400)}`,
    photo: c.storage_key ? () => readFile(join(config.uploadsDir, c.storage_key)).then((bytes) => ({ bytes, mime: c.mime }), () => null) : null,
  })));
  res.type('application/pdf').setHeader('Content-Disposition', 'inline; filename="admit-cards.pdf"');
  res.send(pdf);
});

/** Shown to proctors only from 15 minutes before the start (§13.4). */
r.get('/campus/sessions/:id/code', need('campus-test:proctor'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      await canProctor(t, req, req.params.id);
      const s = await t.one('SELECT id, code_salt, code_reveal_at, window_end, extension_minutes FROM campus_sessions WHERE id = $1', [req.params.id]);
      if (!s) throw notFound('Session not found');
      if (new Date(s.code_reveal_at) > new Date()) return { code: null, revealAt: s.code_reveal_at };
      await audit(t, req.p!.userId, 'session.code_view', 'session', s.id);
      return { code: sessionCode(s.id, s.code_salt), revealAt: s.code_reveal_at };
    }),
  );
});

r.post('/campus/sessions/:id/close', need('campus:manage'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const s = await t.one(`UPDATE campus_sessions SET status = 'closed' WHERE id = $1 RETURNING id`, [req.params.id]);
      if (!s) throw notFound('Session not found');
      const open = await t.q(`SELECT * FROM campus_attempts WHERE session_id = $1 AND status = 'in_progress'`, [s.id]);
      for (const a of open) await submitAttempt(t, a, 'time_up', req.p!.userId);
      const absent = await t.q(
        `SELECT sc.registration_id FROM campus_session_candidates sc JOIN campus_registrations r ON r.id = sc.registration_id
         WHERE sc.session_id = $1 AND sc.superseded_at IS NULL AND r.stage = 'scheduled'
           AND NOT EXISTS (SELECT 1 FROM campus_attempts a WHERE a.registration_id = sc.registration_id AND a.session_id = sc.session_id)`,
        [s.id],
      );
      for (const a of absent) await setStage(t, a.registration_id, 'absent', req.p!.userId, 'Session closed with no attempt');
      await audit(t, req.p!.userId, 'session.close', 'session', s.id, { submitted: open.length, absent: absent.length });
      return { submitted: open.length, absent: absent.length };
    }),
  );
});

// ---------- live monitor and proctor actions (§13.5) ----------
r.get('/campus/sessions/:id/monitor', need('campus-test:proctor'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      await canProctor(t, req, req.params.id);
      const s = await t.one('SELECT id, name, window_start, window_end, extension_minutes, code_reveal_at, venue, status, drive_id FROM campus_sessions WHERE id = $1', [req.params.id]);
      if (!s) throw notFound('Session not found');
      const tiles = await t.q(
        `SELECT r.id AS registration_id, c.full_name, c.candidate_code, r.track, r.language, a.id AS attempt_id, a.status, a.submit_reason, a.deadline_at, a.warnings_used, a.max_warnings,
                a.last_seen_at, a.started_at, a.submitted_at,
                (SELECT count(*)::int FROM campus_attempt_answers x WHERE x.attempt_id = a.id AND x.response IS NOT NULL AND (jsonb_array_length(coalesce(x.response->'selected', '[]')) > 0 OR coalesce(x.response->>'value', '') <> '')) AS answered,
                (SELECT count(*)::int FROM campus_attempt_events e WHERE e.attempt_id = a.id AND e.kind = 'second_client') AS second_client
         FROM campus_session_candidates sc JOIN campus_registrations r ON r.id = sc.registration_id JOIN campus_candidates c ON c.id = r.candidate_id
         LEFT JOIN campus_attempts a ON a.registration_id = r.id AND a.session_id = sc.session_id AND NOT a.is_practice
         WHERE sc.session_id = $1 AND sc.superseded_at IS NULL ORDER BY c.candidate_code`,
        [s.id],
      );
      const now = Date.now();
      const offline = (x: any) => x.status === 'in_progress' && (!x.last_seen_at || now - new Date(x.last_seen_at).getTime() > 120_000);
      return {
        session: s,
        serverTime: now,
        counts: {
          assigned: tiles.length,
          notStarted: tiles.filter((x) => !x.attempt_id).length,
          inProgress: tiles.filter((x) => x.status === 'in_progress').length,
          submitted: tiles.filter((x) => x.status === 'submitted').length,
          autoSubmitted: tiles.filter((x) => x.submit_reason === 'violations').length,
          offline: tiles.filter(offline).length,
        },
        tiles: tiles.map((x) => ({ ...x, offline: offline(x) })),
      };
    }),
  );
});

async function proctorAttempt(t: Tx, req: Request) {
  const a = await t.one<AttemptRow>('SELECT * FROM campus_attempts WHERE id = $1 AND NOT is_practice FOR UPDATE', [req.params.id]);
  if (!a) throw notFound('Attempt not found');
  await canProctor(t, req, a.session_id!);
  return a;
}

r.get('/campus/attempts/:id/timeline', need('campus-test:proctor'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const a = await proctorAttempt(t, req);
      const events = await t.q('SELECT e.kind, e.client_at, e.server_at, e.detail, e.counted, e.reason, u.name AS by FROM campus_attempt_events e LEFT JOIN users u ON u.id = e.by_user_id WHERE e.attempt_id = $1 ORDER BY e.server_at', [a.id]);
      return { attempt: { id: a.id, status: a.status, userAgent: (a as any).user_agent, screen: (a as any).screen, deadlineAt: a.deadline_at, warnings: a.warnings_used, max: a.max_warnings }, events };
    }),
  );
});

const reasonSchema = z.object({ reason: z.string().trim().min(3, 'Give a reason'), minutes: z.number().int().min(1).max(120).optional() });

r.post('/campus/attempts/:id/extend', need('campus-test:proctor'), async (req, res) => {
  const b = parse(reasonSchema.required({ minutes: true }), req.body);
  res.json(
    await tx(req, async (t) => {
      const a = await proctorAttempt(t, req);
      if (a.status !== 'in_progress') throw conflict('not_in_progress', 'Only an attempt in progress can be extended');
      const row = await t.one(`UPDATE campus_attempts SET deadline_at = deadline_at + make_interval(mins => $2) WHERE id = $1 RETURNING deadline_at`, [a.id, b.minutes]);
      await addEvent(t, a.id, 'time_extended', { minutes: b.minutes }, { userId: req.p!.userId, reason: b.reason });
      await audit(t, req.p!.userId, 'attempt.extend', 'attempt', a.id, b);
      publish(t.tenantId, 'campus.session.changed', { sessionId: a.session_id });
      return { deadlineAt: row.deadline_at };
    }),
  );
});

r.post('/campus/sessions/:id/extend', need('campus-test:proctor'), async (req, res) => {
  const b = parse(reasonSchema.required({ minutes: true }), req.body);
  res.json(
    await tx(req, async (t) => {
      await canProctor(t, req, req.params.id);
      await t.q('UPDATE campus_sessions SET extension_minutes = extension_minutes + $2 WHERE id = $1', [req.params.id, b.minutes]);
      const open = await t.q(`UPDATE campus_attempts SET deadline_at = deadline_at + make_interval(mins => $2) WHERE session_id = $1 AND status = 'in_progress' RETURNING id`, [req.params.id, b.minutes]);
      for (const a of open) await addEvent(t, a.id, 'time_extended', { minutes: b.minutes, sessionWide: true }, { userId: req.p!.userId, reason: b.reason });
      await audit(t, req.p!.userId, 'session.extend', 'session', req.params.id, { ...b, attempts: open.length });
      publish(t.tenantId, 'campus.session.changed', { sessionId: req.params.id });
      return { extended: open.length };
    }),
  );
});

r.post('/campus/attempts/:id/allow-reentry', need('campus-test:proctor'), async (req, res) => {
  const b = parse(reasonSchema, req.body);
  res.json(
    await tx(req, async (t) => {
      const a = await proctorAttempt(t, req);
      if (a.status !== 'in_progress') throw conflict('not_in_progress', 'The attempt is not in progress');
      await t.q('UPDATE campus_attempts SET warnings_used = 0 WHERE id = $1', [a.id]);
      await addEvent(t, a.id, 'reentry_allowed', { previous: a.warnings_used }, { userId: req.p!.userId, reason: b.reason });
      await audit(t, req.p!.userId, 'attempt.allow_reentry', 'attempt', a.id, b);
      publish(t.tenantId, 'campus.session.changed', { sessionId: a.session_id });
      return { warnings: 0 };
    }),
  );
});

r.post('/campus/attempts/:id/force-submit', need('campus-test:proctor'), async (req, res) => {
  const b = parse(reasonSchema, req.body);
  res.json(
    await tx(req, async (t) => {
      const a = await proctorAttempt(t, req);
      await submitAttempt(t, a, 'proctor', req.p!.userId);
      await addEvent(t, a.id, 'force_submitted', {}, { userId: req.p!.userId, reason: b.reason });
      await audit(t, req.p!.userId, 'attempt.force_submit', 'attempt', a.id, b);
      return { status: 'submitted' };
    }),
  );
});

/** Back to in_progress with the time it had left (§13.5). */
r.post('/campus/attempts/:id/reopen', need('campus-test:reopen'), async (req, res) => {
  const b = parse(reasonSchema, req.body);
  res.json(
    await tx(req, async (t) => {
      const a = await proctorAttempt(t, req);
      if (a.status !== 'submitted') throw conflict('not_submitted', 'Only a submitted attempt can be reopened');
      const left = Math.max(60_000, new Date(a.deadline_at).getTime() - new Date(a.submitted_at!).getTime());
      await t.q(`UPDATE campus_attempts SET status = 'in_progress', submit_reason = NULL, submitted_at = NULL, deadline_at = $2 WHERE id = $1`, [a.id, new Date(Date.now() + left)]);
      await addEvent(t, a.id, 'reopened', { minutesLeft: Math.round(left / 60_000) }, { userId: req.p!.userId, reason: b.reason });
      const reg = await t.one('SELECT stage FROM campus_registrations WHERE id = $1', [a.registration_id]);
      if (reg.stage === 'tested') await setStage(t, a.registration_id!, 'scheduled', req.p!.userId, `Attempt reopened: ${b.reason}`);
      await audit(t, req.p!.userId, 'attempt.reopen', 'attempt', a.id, b);
      publish(t.tenantId, 'campus.session.changed', { sessionId: a.session_id });
      return { status: 'in_progress', minutesLeft: Math.round(left / 60_000) };
    }),
  );
});

// ---------- results (§8) ----------
export async function driveResults(t: Tx, driveId: string, track: string) {
  const rows = await t.q(
    `SELECT a.id AS attempt_id, a.submit_reason, a.warnings_used, a.started_at, a.submitted_at, r.id AS registration_id, r.language, r.stage, r.violations_cleared,
            c.candidate_code, c.full_name, col.id AS college_id, col.name AS college, dep.name AS department,
            res.total_display::float8 AS total, res.sections
     FROM campus_attempts a JOIN campus_attempt_results res ON res.attempt_id = a.id JOIN campus_registrations r ON r.id = a.registration_id
     JOIN campus_candidates c ON c.id = r.candidate_id JOIN campus_colleges col ON col.id = c.college_id JOIN campus_departments dep ON dep.id = c.department_id
     WHERE r.drive_id = $1 AND r.track = $2 AND NOT a.is_practice AND a.status = 'submitted'`,
    [driveId, track],
  );
  const ranked = rankDrive(rows.map((x) => ({ attemptId: x.attempt_id, candidateCode: x.candidate_code, language: x.language, total: x.total, sections: x.sections })));
  const byId = new Map(rows.map((x) => [x.attempt_id, x]));
  return ranked.map((k) => {
    const x = byId.get(k.attemptId)!;
    return {
      ...k, registrationId: x.registration_id, name: x.full_name, collegeId: x.college_id, college: x.college, department: x.department, stage: x.stage,
      warnings: x.warnings_used, submitReason: x.submit_reason, violationsCleared: x.violations_cleared,
      timeTakenMinutes: Math.round((new Date(x.submitted_at).getTime() - new Date(x.started_at).getTime()) / 60000),
    };
  });
}

r.get('/campus/drives/:id/results', need('campus-result:read'), async (req, res) => {
  const track = z.enum(['technical', 'marketing']).parse(req.query.track ?? 'technical');
  res.json(
    await tx(req, async (t) => {
      const rows = await driveResults(t, req.params.id, track);
      const pattern = patternByCode(track === 'technical' ? 'CAMPUS_TECH_PY' : 'CAMPUS_MKT');
      const totals = rows.map((x) => x.total);
      const sectionIds = [...new Set(rows.flatMap((x) => Object.keys(x.sections)))];
      return {
        rows,
        stats: { n: rows.length, mean: round2(mean(totals)), median: median(totals), sd: round2(stdDev(totals)), histogram: histogram(totals, pattern.totalMarks) },
        sections: sectionIds.map((sid) => {
          const xs = rows.filter((x) => x.sections[sid]).map((x) => x.sections[sid].score);
          const max = (rows.find((x) => x.sections[sid])?.sections[sid] as { max?: number } | undefined)?.max ?? 0;
          return { id: sid, max, mean: round2(mean(xs)), median: median(xs), histogram: histogram(xs, max || 1, 10) };
        }),
        lastRemark: await t.one('SELECT at, changed_totals, changed_ranks FROM campus_remark_log WHERE drive_id = $1 ORDER BY at DESC LIMIT 1', [req.params.id]),
      };
    }),
  );
});

/** A candidate's paper in their order. Correctness and keys only with campus-key:read. */
r.get('/campus/attempts/:id/paper', need('campus-result:read'), async (req, res) => {
  const withKey = has(req, 'campus-key:read');
  res.json(
    await tx(req, async (t) => {
      const a = await t.one('SELECT a.*, res.outcomes, res.total_display::float8 AS total, res.sections FROM campus_attempts a LEFT JOIN campus_attempt_results res ON res.attempt_id = a.id WHERE a.id = $1 AND NOT a.is_practice', [req.params.id]);
      if (!a) throw notFound('Attempt not found');
      const qs = await t.q(
        `SELECT aq.question_id, aq.section_id, aq.option_order, q.type, pq.marks, v.stem, v.options, cv.correct, cv.min_value::float8 AS min, cv.max_value::float8 AS max, cv.solution,
                ans.response, ans.marked_for_review, ans.time_spent_ms
         FROM campus_attempt_questions aq JOIN questions q ON q.id = aq.question_id JOIN campus_paper_questions pq ON pq.paper_id = $2 AND pq.question_id = aq.question_id
         JOIN question_versions v ON v.id = pq.question_version_id JOIN question_versions cv ON cv.question_id = q.id AND cv.version = q.current_version
         LEFT JOIN campus_attempt_answers ans ON ans.attempt_id = aq.attempt_id AND ans.question_id = aq.question_id
         WHERE aq.attempt_id = $1 ORDER BY aq.display_order`,
        [a.id, a.paper_id],
      );
      if (withKey) await audit(t, req.p!.userId, 'attempt.paper_view_with_key', 'attempt', a.id);
      return {
        total: a.total, sections: a.sections,
        questions: qs.map((q, i) => ({
          number: i + 1, sectionId: q.section_id, type: q.type, marks: q.marks, stem: q.stem,
          options: (q.option_order as string[]).map((l) => ({ label: l, text: (q.options as any[]).find((o) => o.label === l)?.text })),
          response: q.response, markedForReview: q.marked_for_review, timeSpentMs: q.time_spent_ms,
          ...(withKey ? { correct: q.correct, range: q.type === 'numeric' ? { min: q.min, max: q.max } : null, solution: q.solution, outcome: a.outcomes?.[q.question_id] } : {}),
        })),
      };
    }),
  );
});

r.post('/campus/drives/:id/remark', need('campus-key:read', 'campus:manage'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const before = new Map<string, { total: number; rank: number }>();
      for (const track of ['technical', 'marketing']) for (const x of await driveResults(t, req.params.id, track)) before.set(x.attemptId, { total: x.total, rank: x.rank });
      const attempts = await t.q(`SELECT a.id FROM campus_attempts a JOIN campus_registrations r ON r.id = a.registration_id WHERE r.drive_id = $1 AND NOT a.is_practice AND a.status = 'submitted'`, [req.params.id]);
      for (const a of attempts) await markAndStore(t, a.id);
      let changedTotals = 0;
      let changedRanks = 0;
      const changes: unknown[] = [];
      for (const track of ['technical', 'marketing']) {
        for (const x of await driveResults(t, req.params.id, track)) {
          const b = before.get(x.attemptId);
          if (!b) continue;
          if (b.total !== x.total) changedTotals++;
          if (b.rank !== x.rank) changedRanks++;
          if (b.total !== x.total || b.rank !== x.rank) changes.push({ candidateId: x.candidateCode, before: b, after: { total: x.total, rank: x.rank } });
        }
      }
      // A published shortlist isn't changed: report who would now cross the cut-off.
      const runs = await t.q('SELECT track, rules FROM campus_shortlist_runs WHERE drive_id = $1 AND published_at IS NOT NULL', [req.params.id]);
      let wouldCross = 0;
      for (const run of runs) {
        const rows = await driveResults(t, req.params.id, run.track);
        const prev = previewShortlist(rows, run.rules);
        const inSet = new Set(prev.inIds);
        wouldCross += rows.filter((x) => inSet.has(x.registrationId) !== (x.stage === 'shortlisted' || ['interviewing', 'selected', 'waitlisted', 'offered', 'accepted', 'declined', 'expired'].includes(x.stage))).length;
      }
      await t.q('INSERT INTO campus_remark_log (drive_id, by_user_id, changed_totals, changed_ranks, detail) VALUES ($1, $2, $3, $4, $5)', [req.params.id, req.p!.userId, changedTotals, changedRanks, { changes, wouldCross }]);
      await audit(t, req.p!.userId, 'results.remark', 'drive', req.params.id, { attempts: attempts.length, changedTotals, changedRanks, wouldCross });
      return { attempts: attempts.length, changedTotals, changedRanks, wouldCross, changes };
    }),
  );
});

// ---------- shortlist (§8.4) ----------
const rulesSchema = z.object({
  minTotal: z.number().min(0).max(120).nullable().optional(),
  sectionMinimums: z.record(z.string(), z.number().min(0)).default({}),
  topN: z.number().int().min(1).nullable().optional(),
  collegeQuota: z.number().int().min(1).nullable().optional(),
  excludeViolations: z.boolean().default(true),
  includeIds: z.array(uuid).max(5000).default([]),
  excludeIds: z.array(uuid).max(5000).default([]),
}).refine((r) => r.minTotal != null || r.topN != null || r.collegeQuota != null || Object.keys(r.sectionMinimums).length > 0 || r.includeIds.length > 0, {
  message: 'Set at least one rule (a minimum, top N or quota), pick candidates by hand, or choose a smart preset',
});
const trackSchema = z.object({ track: z.enum(['technical', 'marketing']), rules: rulesSchema });

r.get('/campus/drives/:id/shortlist', need('campus-shortlist:manage'), async (req, res) => {
  res.json(await tx(req, (t) => t.q('SELECT * FROM campus_shortlist_runs WHERE drive_id = $1 ORDER BY created_at DESC', [req.params.id])));
});

r.post('/campus/drives/:id/shortlist/preview', need('campus-shortlist:manage'), async (req, res) => {
  const b = parse(trackSchema, req.body);
  res.json(
    await tx(req, async (t) => {
      const rows = await driveResults(t, req.params.id, b.track);
      const p = previewShortlist(rows.map((x) => ({ ...x, collegeName: x.college })), b.rules as ShortlistRules);
      return { total: rows.length, shortlisted: p.inIds.length, inIds: p.inIds, perCollege: p.perCollege, boundary: p.boundary, reasons: p.reasons };
    }),
  );
});

r.post('/campus/drives/:id/shortlist/apply', need('campus-shortlist:manage'), async (req, res) => {
  const b = parse(trackSchema, req.body);
  res.json(
    await tx(req, async (t) => {
      if (await t.one('SELECT 1 FROM campus_shortlist_runs WHERE drive_id = $1 AND track = $2 AND published_at IS NOT NULL', [req.params.id, b.track])) {
        throw conflict('published', 'The shortlist is published. Change single candidates with a reason instead.');
      }
      const rows = await driveResults(t, req.params.id, b.track);
      const p = previewShortlist(rows, b.rules as ShortlistRules);
      const inSet = new Set(p.inIds);
      for (const x of rows) {
        if (!['tested', 'shortlisted', 'not_shortlisted'].includes(x.stage)) continue;
        await setStage(t, x.registrationId, inSet.has(x.registrationId) ? 'shortlisted' : 'not_shortlisted', req.p!.userId, inSet.has(x.registrationId) ? 'Shortlist applied' : p.reasons[x.registrationId] ?? 'Shortlist applied');
      }
      await t.q('DELETE FROM campus_shortlist_runs WHERE drive_id = $1 AND track = $2 AND published_at IS NULL', [req.params.id, b.track]);
      const run = await t.one('INSERT INTO campus_shortlist_runs (drive_id, track, rules, counts, by_user_id, applied_at) VALUES ($1, $2, $3, $4, $5, now()) RETURNING *', [req.params.id, b.track, b.rules, { shortlisted: p.inIds.length, notShortlisted: p.outIds.length }, req.p!.userId]);
      await audit(t, req.p!.userId, 'shortlist.apply', 'drive', req.params.id, { track: b.track, rules: b.rules, shortlisted: p.inIds.length });
      return run;
    }),
  );
});

r.post('/campus/drives/:id/shortlist/publish', need('campus-shortlist:manage'), async (req, res) => {
  const { track } = parse(z.object({ track: z.enum(['technical', 'marketing']) }), req.body);
  res.json(
    await tx(req, async (t) => {
      const run = await t.one('SELECT * FROM campus_shortlist_runs WHERE drive_id = $1 AND track = $2 AND applied_at IS NOT NULL AND published_at IS NULL FOR UPDATE', [req.params.id, track]);
      if (!run) throw conflict('not_applied', 'Apply the shortlist first');
      const drive = await t.one('SELECT name FROM campus_drives WHERE id = $1', [req.params.id]);
      const regs = await t.q(`SELECT id, candidate_id, stage FROM campus_registrations WHERE drive_id = $1 AND track = $2 AND stage IN ('shortlisted', 'not_shortlisted')`, [req.params.id, track]);
      for (const x of regs) {
        await notifyCandidate(t, { candidateId: x.candidate_id, driveId: req.params.id, template: x.stage, vars: { drive: drive.name }, link: x.stage === 'shortlisted' ? '/campus/interviews' : undefined, dedupeKey: `shortlist:${req.params.id}:${x.id}` });
      }
      await t.q('UPDATE campus_shortlist_runs SET published_at = now() WHERE id = $1', [run.id]);
      await audit(t, req.p!.userId, 'shortlist.publish', 'drive', req.params.id, { track, messages: regs.length });
      return { published: true, messages: regs.length };
    }),
  );
});

r.post('/campus/registrations/:id/shortlist', need('campus-shortlist:manage'), async (req, res) => {
  const b = parse(z.object({ shortlisted: z.boolean(), reason: z.string().trim().min(3) }), req.body);
  res.json(
    await tx(req, async (t) => {
      const reg = await t.one('SELECT r.*, d.name AS drive FROM campus_registrations r JOIN campus_drives d ON d.id = r.drive_id WHERE r.id = $1', [req.params.id]);
      if (!reg || !['shortlisted', 'not_shortlisted', 'tested'].includes(reg.stage)) throw conflict('stage', 'Only tested candidates can be changed here');
      const to = b.shortlisted ? 'shortlisted' : 'not_shortlisted';
      await setStage(t, reg.id, to, req.p!.userId, b.reason);
      await audit(t, req.p!.userId, 'shortlist.single_change', 'registration', reg.id, b);
      const published = await t.one('SELECT 1 FROM campus_shortlist_runs WHERE drive_id = $1 AND track = $2 AND published_at IS NOT NULL', [reg.drive_id, reg.track]);
      if (published) await notifyCandidate(t, { candidateId: reg.candidate_id, driveId: reg.drive_id, template: to, vars: { drive: reg.drive }, link: '/campus/interviews' });
      return { stage: to };
    }),
  );
});

