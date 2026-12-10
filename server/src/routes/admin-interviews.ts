import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Tx } from '../db.ts';
import { badRequest, conflict, forbidden, has, need, needAny, notFound, parse, tx, uuid } from '../http.ts';
import { audit, documentUrl, readDocument, saveDocument } from '../lib.ts';
import { bookSlot, cancelBooking, decideRound, finalDecision, issueOffer, markNoShow, panelFor, withdrawOffer } from '../services/interviews.ts';
import { driveResults } from './admin-testing.ts';
import { offerPdf, type OfferSnapshot } from '../services/pdf.ts';
import { validateRubric, validateScorecard, weightedScore, type Criterion } from '../../../shared/rubric.ts';
import { RECOMMENDATIONS } from '../../../shared/types.ts';

export const r = Router();

// ---------- rounds and rubrics ----------
const criterion = z.object({ id: z.string().min(1), name: z.string().min(1), weight: z.number().int().min(1).max(100) });
const roundSchema = z.object({
  track: z.enum(['technical', 'marketing']),
  name: z.string().min(2).max(80),
  kind: z.enum(['technical', 'domain', 'hr', 'managerial', 'group_discussion']),
  durationMinutes: z.number().int().min(5).max(240),
  mode: z.enum(['in_person', 'online']).default('in_person'),
  rubric: z.array(criterion).min(1),
  passMark: z.number().min(0).max(100).default(60),
  minPanel: z.number().int().min(1).max(10).default(1),
  selfBookingOpen: z.boolean().default(false),
});

r.get('/campus/drives/:id/rounds', needAny('campus-interview:manage', 'campus-decision:make'), async (req, res) => {
  res.json(
    await tx(req, (t) =>
      t.q(
        `SELECT r.*, r.pass_mark::float8 AS pass_mark, (SELECT count(*)::int FROM campus_slots s WHERE s.round_id = r.id) AS slots,
                (SELECT count(*)::int FROM campus_bookings b WHERE b.round_id = r.id AND b.status IN ('booked', 'attended')) AS bookings
         FROM campus_rounds r WHERE r.drive_id = $1 ORDER BY r.track, r.position`,
        [req.params.id],
      ),
    ),
  );
});

r.post('/campus/drives/:id/rounds', need('campus-interview:manage'), async (req, res) => {
  const b = parse(roundSchema, req.body);
  const err = validateRubric(b.rubric);
  if (err) throw badRequest('rubric', err);
  res.status(201).json(
    await tx(req, async (t) => {
      const pos = (await t.one('SELECT coalesce(max(position), 0) + 1 AS n FROM campus_rounds WHERE drive_id = $1 AND track = $2', [req.params.id, b.track])).n;
      const rd = await t.one(
        'INSERT INTO campus_rounds (drive_id, track, position, name, kind, duration_minutes, mode, rubric, pass_mark, min_panel, self_booking_open) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *',
        [req.params.id, b.track, pos, b.name, b.kind, b.durationMinutes, b.mode, JSON.stringify(b.rubric), b.passMark, b.minPanel, b.selfBookingOpen],
      );
      await audit(t, req.p!.userId, 'round.create', 'round', rd.id, { name: b.name });
      return rd;
    }),
  );
});

r.patch('/campus/rounds/:id', need('campus-interview:manage'), async (req, res) => {
  const b = parse(roundSchema.omit({ track: true }).partial(), req.body);
  res.json(
    await tx(req, async (t) => {
      const cur = await t.one('SELECT * FROM campus_rounds WHERE id = $1 FOR UPDATE', [req.params.id]);
      if (!cur) throw notFound('Round not found');
      if (b.rubric) {
        if (cur.rubric_locked_at) throw conflict('rubric_locked', 'The rubric is locked once the first scorecard is submitted');
        const err = validateRubric(b.rubric);
        if (err) throw badRequest('rubric', err);
      }
      const rd = await t.one(
        `UPDATE campus_rounds SET name = coalesce($2, name), kind = coalesce($3, kind), duration_minutes = coalesce($4, duration_minutes), mode = coalesce($5, mode),
           rubric = coalesce($6, rubric), pass_mark = coalesce($7, pass_mark), min_panel = coalesce($8, min_panel), self_booking_open = coalesce($9, self_booking_open)
         WHERE id = $1 RETURNING *`,
        [cur.id, b.name ?? null, b.kind ?? null, b.durationMinutes ?? null, b.mode ?? null, b.rubric ? JSON.stringify(b.rubric) : null, b.passMark ?? null, b.minPanel ?? null, b.selfBookingOpen ?? null],
      );
      await audit(t, req.p!.userId, 'round.update', 'round', rd.id, { fields: Object.keys(b) });
      return rd;
    }),
  );
});

r.delete('/campus/rounds/:id', need('campus-interview:manage'), async (req, res) => {
  await tx(req, async (t) => {
    if ((await t.one('SELECT count(*)::int AS n FROM campus_slots WHERE round_id = $1', [req.params.id])).n) throw conflict('has_slots', 'Delete the round’s slots first');
    await t.q('DELETE FROM campus_rounds WHERE id = $1', [req.params.id]);
  });
  res.json({ ok: true });
});

// ---------- slots ----------
r.get('/campus/rounds/:id/slots', need('campus-interview:manage'), async (req, res) => {
  res.json(
    await tx(req, (t) =>
      t.q(
        `SELECT s.*, (SELECT json_agg(json_build_object('id', u.id, 'name', u.name)) FROM campus_slot_panelists p JOIN users u ON u.id = p.user_id WHERE p.slot_id = s.id) AS panelists,
                (SELECT json_build_object('id', b.id, 'status', b.status, 'registrationId', b.registration_id, 'name', c.full_name, 'candidateId', c.candidate_code,
                   'scorecards', (SELECT count(*)::int FROM campus_scorecards sc WHERE sc.booking_id = b.id))
                 FROM campus_bookings b JOIN campus_registrations r ON r.id = b.registration_id JOIN campus_candidates c ON c.id = r.candidate_id
                 WHERE b.slot_id = s.id AND b.status IN ('booked', 'attended', 'no_show') ORDER BY b.created_at DESC LIMIT 1) AS booking
         FROM campus_slots s WHERE s.round_id = $1 ORDER BY s.starts_at, s.panel_no`,
        [req.params.id],
      ),
    ),
  );
});

r.post('/campus/rounds/:id/slots/bulk', need('campus-interview:manage'), async (req, res) => {
  const b = parse(
    z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      startTime: z.string().regex(/^\d{2}:\d{2}$/),
      endTime: z.string().regex(/^\d{2}:\d{2}$/),
      slotMinutes: z.number().int().min(5).max(240),
      utcOffset: z.string().regex(/^[+-]\d{2}:\d{2}$/).default('+05:30'),
      mode: z.enum(['in_person', 'online']),
      panels: z.array(z.object({ panelistIds: z.array(uuid).min(1), room: z.string().nullable().optional(), meetingUrl: z.string().url().nullable().optional() })).min(1).max(20),
    }),
    req.body,
  );
  const start = new Date(`${b.date}T${b.startTime}:00${b.utcOffset}`).getTime();
  const end = new Date(`${b.date}T${b.endTime}:00${b.utcOffset}`).getTime();
  if (!(end > start)) throw badRequest('window', 'End must be after start');
  res.status(201).json(
    await tx(req, async (t) => {
      let n = 0;
      for (let at = start; at + b.slotMinutes * 60_000 <= end; at += b.slotMinutes * 60_000) {
        for (const [i, p] of b.panels.entries()) {
          const s = await t.one(
            'INSERT INTO campus_slots (round_id, starts_at, ends_at, mode, room, meeting_url, panel_no) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
            [req.params.id, new Date(at), new Date(at + b.slotMinutes * 60_000), b.mode, p.room ?? null, p.meetingUrl ?? null, i + 1],
          );
          for (const u of p.panelistIds) await t.q('INSERT INTO campus_slot_panelists (slot_id, user_id) VALUES ($1, $2)', [s.id, u]);
          n++;
        }
      }
      await audit(t, req.p!.userId, 'slots.bulk_create', 'round', req.params.id, { count: n, date: b.date });
      return { created: n };
    }),
  );
});

r.patch('/campus/slots/:id', need('campus-interview:manage'), async (req, res) => {
  const b = parse(z.object({ panelistIds: z.array(uuid).optional(), room: z.string().nullable().optional(), meetingUrl: z.string().nullable().optional() }), req.body);
  await tx(req, async (t) => {
    await t.q('UPDATE campus_slots SET room = coalesce($2, room), meeting_url = coalesce($3, meeting_url) WHERE id = $1', [req.params.id, b.room ?? null, b.meetingUrl ?? null]);
    if (b.panelistIds) {
      await t.q('DELETE FROM campus_slot_panelists WHERE slot_id = $1', [req.params.id]);
      for (const u of b.panelistIds) await t.q('INSERT INTO campus_slot_panelists (slot_id, user_id) VALUES ($1, $2)', [req.params.id, u]);
    }
  });
  res.json({ ok: true });
});

r.delete('/campus/slots/:id', need('campus-interview:manage'), async (req, res) => {
  await tx(req, async (t) => {
    if (await t.one(`SELECT 1 FROM campus_bookings WHERE slot_id = $1 AND status <> 'cancelled'`, [req.params.id])) throw conflict('has_booking', 'Only an empty slot can be deleted');
    await t.q(`DELETE FROM campus_bookings WHERE slot_id = $1`, [req.params.id]);
    await t.q('DELETE FROM campus_slots WHERE id = $1', [req.params.id]);
  });
  res.json({ ok: true });
});

// ---------- bookings board ----------
/** Candidates who may be booked into a round, best rank first. */
async function bookable(t: Tx, roundId: string) {
  const rd = await t.one('SELECT * FROM campus_rounds WHERE id = $1', [roundId]);
  if (!rd) throw notFound('Round not found');
  const ranks = new Map((await driveResults(t, rd.drive_id, rd.track)).map((x) => [x.registrationId, x.rank]));
  const rows = await t.q(
    `SELECT r.id, c.full_name, c.candidate_code, col.name AS college, r.language FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id
     JOIN campus_colleges col ON col.id = c.college_id
     WHERE r.drive_id = $1 AND r.track = $2 AND r.stage IN ('shortlisted', 'interviewing')
       AND NOT EXISTS (SELECT 1 FROM campus_bookings b WHERE b.registration_id = r.id AND b.round_id = $3 AND b.status IN ('booked', 'attended'))
       AND NOT EXISTS (SELECT 1 FROM campus_round_decisions d WHERE d.registration_id = r.id AND d.round_id = $3)
       AND ($4 = 1 OR EXISTS (SELECT 1 FROM campus_round_decisions d JOIN campus_rounds pr ON pr.id = d.round_id
             WHERE d.registration_id = r.id AND pr.drive_id = $1 AND pr.track = $2 AND pr.position = $4 - 1 AND d.outcome = 'pass'))`,
    [rd.drive_id, rd.track, rd.id, rd.position],
  );
  return rows.map((x) => ({ ...x, rank: ranks.get(x.id) ?? null })).sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9));
}

r.get('/campus/rounds/:id/board', need('campus-interview:manage'), async (req, res) => {
  res.json(await tx(req, async (t) => ({ unbooked: await bookable(t, req.params.id) })));
});

r.post('/campus/slots/:id/bookings', need('campus-interview:manage'), async (req, res) => {
  const { registrationId } = parse(z.object({ registrationId: uuid }), req.body);
  res.status(201).json(await tx(req, (t) => bookSlot(t, { registrationId, slotId: req.params.id, byUserId: req.p!.userId, self: false })));
});

/** Fills free future slots in rank order (§9.3). */
r.post('/campus/rounds/:id/autofill', need('campus-interview:manage'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const people = await bookable(t, req.params.id);
      const free = await t.q(
        `SELECT s.id FROM campus_slots s WHERE s.round_id = $1 AND s.starts_at > now()
           AND NOT EXISTS (SELECT 1 FROM campus_bookings b WHERE b.slot_id = s.id AND b.status IN ('booked', 'attended')) ORDER BY s.starts_at, s.panel_no`,
        [req.params.id],
      );
      let n = 0;
      for (let i = 0; i < Math.min(people.length, free.length); i++) {
        await bookSlot(t, { registrationId: people[i].id, slotId: free[i].id, byUserId: req.p!.userId, self: false });
        n++;
      }
      await audit(t, req.p!.userId, 'bookings.autofill', 'round', req.params.id, { booked: n });
      return { booked: n, waiting: people.length - n };
    }),
  );
});

r.delete('/campus/bookings/:id', need('campus-interview:manage'), async (req, res) => {
  await tx(req, (t) => cancelBooking(t, req.params.id, { self: false }));
  res.json({ ok: true });
});

r.get('/campus/rounds/:id/progress', need('campus-interview:manage'), async (req, res) => {
  res.json(
    await tx(req, (t) =>
      t.q(
        `SELECT s.panel_no, count(DISTINCT b.id)::int AS bookings, count(DISTINCT b.id) FILTER (WHERE b.status = 'attended')::int AS attended,
                (count(DISTINCT b.id) FILTER (WHERE b.status IN ('booked', 'attended')) * max((SELECT count(*) FROM campus_slot_panelists p WHERE p.slot_id = s.id)))::int AS expected,
                count(sc.id)::int AS submitted
         FROM campus_slots s LEFT JOIN campus_bookings b ON b.slot_id = s.id AND b.status IN ('booked', 'attended', 'no_show')
         LEFT JOIN campus_scorecards sc ON sc.booking_id = b.id WHERE s.round_id = $1 GROUP BY s.panel_no ORDER BY s.panel_no`,
        [req.params.id],
      ),
    ),
  );
});

// ---------- my interviews (scope: panelist on the slot) ----------
async function panelBooking(t: Tx, req: Request, bookingId: string) {
  const b = await t.one(
    `SELECT b.*, s.starts_at, s.ends_at, s.mode, s.room, s.meeting_url, rd.name AS round_name, rd.rubric, rd.id AS round_id, rd.track, rd.drive_id, rd.position, rd.pass_mark::float8 AS pass_mark,
            EXISTS (SELECT 1 FROM campus_slot_panelists p WHERE p.slot_id = b.slot_id AND p.user_id = $2) AS is_panelist
     FROM campus_bookings b JOIN campus_slots s ON s.id = b.slot_id JOIN campus_rounds rd ON rd.id = b.round_id WHERE b.id = $1`,
    [bookingId, req.p!.userId],
  );
  if (!b || (!b.is_panelist && !has(req, 'campus-interview:manage'))) throw notFound('Booking not found');
  return b;
}

r.get('/campus/my-interviews', need('campus-interview:score'), async (req, res) => {
  res.json(
    await tx(req, (t) =>
      t.q(
        `SELECT b.id, b.status, s.starts_at, s.ends_at, s.mode, s.room, s.meeting_url, rd.name AS round, c.full_name, c.candidate_code, r.track, r.language,
                (SELECT submitted_at FROM campus_scorecards sc WHERE sc.booking_id = b.id AND sc.interviewer_id = $1) AS my_submitted_at,
                EXISTS (SELECT 1 FROM campus_round_decisions d WHERE d.registration_id = b.registration_id AND d.round_id = b.round_id) AS decided
         FROM campus_slot_panelists p JOIN campus_slots s ON s.id = p.slot_id JOIN campus_bookings b ON b.slot_id = s.id AND b.status IN ('booked', 'attended', 'no_show')
         JOIN campus_rounds rd ON rd.id = s.round_id JOIN campus_registrations r ON r.id = b.registration_id JOIN campus_candidates c ON c.id = r.candidate_id
         WHERE p.user_id = $1 AND s.ends_at > now() - interval '14 days' ORDER BY s.starts_at`,
        [req.p!.userId],
      ),
    ),
  );
});

/** The candidate brief: profile, resume, section scores and rank (never answers), earlier rounds. No contact details (§9.4). */
r.get('/campus/bookings/:id/brief', need('campus-interview:score'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const b = await panelBooking(t, req, req.params.id);
      const c = await t.one(
        `SELECT c.full_name, c.candidate_code, c.degree, c.passing_year, c.aggregate_value::float8 AS aggregate_value, c.aggregate_scale, c.resume_document_id, c.photo_document_id,
                col.name AS college, dep.name AS department, r.track, r.language
         FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id JOIN campus_colleges col ON col.id = c.college_id JOIN campus_departments dep ON dep.id = c.department_id
         WHERE r.id = $1`,
        [b.registration_id],
      );
      const result = (await driveResults(t, b.drive_id, b.track)).find((x) => x.registrationId === b.registration_id);
      const earlier = await t.q(
        `SELECT rd.name, d.outcome, d.panel_mean::float8 AS panel_mean FROM campus_round_decisions d JOIN campus_rounds rd ON rd.id = d.round_id
         WHERE d.registration_id = $1 AND rd.position < $2 ORDER BY rd.position`,
        [b.registration_id, b.position],
      );
      const myNotes = await t.q(
        `SELECT rd.name AS round, sc.comments, sc.recommendation FROM campus_scorecards sc JOIN campus_bookings bk ON bk.id = sc.booking_id JOIN campus_rounds rd ON rd.id = bk.round_id
         WHERE bk.registration_id = $1 AND sc.interviewer_id = $2 AND sc.booking_id <> $3`,
        [b.registration_id, req.p!.userId, b.id],
      );
      return {
        booking: { id: b.id, status: b.status, round: b.round_name, startsAt: b.starts_at, endsAt: b.ends_at, mode: b.mode, room: b.room, meetingUrl: b.meeting_url },
        candidate: { name: c.full_name, candidateId: c.candidate_code, college: c.college, department: c.department, degree: c.degree, passingYear: c.passing_year, aggregate: c.aggregate_value, scale: c.aggregate_scale, track: c.track, language: c.language, resumeUrl: documentUrl(t.tenantId, c.resume_document_id), photoUrl: documentUrl(t.tenantId, c.photo_document_id) },
        test: result ? { rank: result.rank, percentile: result.percentile, total: result.total, sections: result.sections } : null,
        earlierRounds: earlier,
        myNotes,
      };
    }),
  );
});

r.get('/campus/bookings/:id/scorecard', need('campus-interview:score'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const b = await panelBooking(t, req, req.params.id);
      const card = await t.one('SELECT scores, weighted::float8 AS weighted, recommendation, comments, version, submitted_at FROM campus_scorecards WHERE booking_id = $1 AND interviewer_id = $2', [b.id, req.p!.userId]);
      const decided = !!(await t.one('SELECT 1 FROM campus_round_decisions WHERE registration_id = $1 AND round_id = $2', [b.registration_id, b.round_id]));
      return { rubric: b.rubric, card: card ?? null, editable: b.is_panelist && !decided && b.status !== 'no_show' && b.status !== 'cancelled' };
    }),
  );
});

r.put('/campus/bookings/:id/scorecard', need('campus-interview:score'), async (req, res) => {
  const body = parse(z.object({ scores: z.record(z.string(), z.number().int()), recommendation: z.enum(RECOMMENDATIONS), comments: z.string().max(4000).default('') }), req.body);
  res.json(
    await tx(req, async (t) => {
      const b = await panelBooking(t, req, req.params.id);
      if (!b.is_panelist) throw forbidden('Only panelists on this slot can score');
      if (['no_show', 'cancelled'].includes(b.status)) throw conflict('not_attended', 'This booking can’t be scored');
      if (await t.one('SELECT 1 FROM campus_round_decisions WHERE registration_id = $1 AND round_id = $2', [b.registration_id, b.round_id])) throw conflict('decided', 'The round decision is recorded; scorecards are closed');
      const rubric = b.rubric as Criterion[];
      const err = validateScorecard(rubric, body.scores, body.recommendation, body.comments);
      if (err) throw badRequest('scorecard', err);
      const weighted = weightedScore(rubric, body.scores);
      const cur = await t.one('SELECT * FROM campus_scorecards WHERE booking_id = $1 AND interviewer_id = $2 FOR UPDATE', [b.id, req.p!.userId]);
      if (cur) {
        await t.q('INSERT INTO campus_scorecard_versions (scorecard_id, version, scores, weighted, recommendation, comments) VALUES ($1, $2, $3, $4, $5, $6)', [cur.id, cur.version, cur.scores, cur.weighted, cur.recommendation, cur.comments]);
        await t.q('UPDATE campus_scorecards SET scores = $2, weighted = $3, recommendation = $4, comments = $5, version = version + 1, submitted_at = now() WHERE id = $1', [cur.id, body.scores, weighted, body.recommendation, body.comments]);
      } else {
        await t.q('INSERT INTO campus_scorecards (booking_id, interviewer_id, scores, weighted, recommendation, comments) VALUES ($1, $2, $3, $4, $5, $6)', [b.id, req.p!.userId, body.scores, weighted, body.recommendation, body.comments]);
      }
      await t.q(`UPDATE campus_bookings SET status = 'attended', updated_at = now() WHERE id = $1 AND status = 'booked'`, [b.id]);
      await t.q('UPDATE campus_rounds SET rubric_locked_at = coalesce(rubric_locked_at, now()) WHERE id = $1', [b.round_id]);
      return { weighted };
    }),
  );
});

/** Blind until submitted: a panelist sees the others only after submitting their own (§9.4). */
r.get('/campus/bookings/:id/panel', need('campus-interview:score'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const b = await panelBooking(t, req, req.params.id);
      const mine = await t.one('SELECT 1 FROM campus_scorecards WHERE booking_id = $1 AND interviewer_id = $2', [b.id, req.p!.userId]);
      if (!mine && !has(req, 'campus-interview:manage')) throw forbidden('Submit your own scorecard first');
      const cards = await t.q('SELECT u.name, sc.scores, sc.weighted::float8 AS weighted, sc.recommendation, sc.comments, sc.version FROM campus_scorecards sc JOIN users u ON u.id = sc.interviewer_id WHERE sc.booking_id = $1', [b.id]);
      return { cards, panel: await panelFor(t, b.registration_id, b.round_id) };
    }),
  );
});

r.post('/campus/bookings/:id/no-show', need('campus-interview:score'), async (req, res) => {
  await tx(req, async (t) => {
    await panelBooking(t, req, req.params.id);
    await markNoShow(t, req.params.id, req.p!.userId!);
  });
  res.json({ ok: true });
});

// ---------- decisions ----------
r.get('/campus/rounds/:id/decisions', need('campus-decision:make'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const rows = await t.q(
        `SELECT DISTINCT ON (r.id) r.id AS registration_id, c.full_name, c.candidate_code, b.status AS booking_status, d.outcome, d.reason
         FROM campus_bookings b JOIN campus_registrations r ON r.id = b.registration_id JOIN campus_candidates c ON c.id = r.candidate_id
         LEFT JOIN campus_round_decisions d ON d.registration_id = r.id AND d.round_id = b.round_id
         WHERE b.round_id = $1 AND b.status IN ('attended', 'no_show', 'booked') ORDER BY r.id, (b.status = 'attended') DESC`,
        [req.params.id],
      );
      for (const x of rows) Object.assign(x, await panelFor(t, x.registration_id, req.params.id));
      return rows;
    }),
  );
});

r.post('/campus/rounds/:id/decisions', need('campus-decision:make'), async (req, res) => {
  const b = parse(z.object({ items: z.array(z.object({ registrationId: uuid, outcome: z.enum(['pass', 'fail', 'hold']), reason: z.string().nullable().optional() })).min(1) }), req.body);
  res.json(
    await tx(req, async (t) => {
      for (const it of b.items) await decideRound(t, { ...it, roundId: req.params.id, byUserId: req.p!.userId! });
      return { done: b.items.length };
    }),
  );
});

r.get('/campus/drives/:id/final', need('campus-decision:make'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const regs = await t.q(
        `SELECT r.id AS registration_id, r.track, r.stage, c.full_name, c.candidate_code,
                (SELECT json_agg(json_build_object('round', rd.name, 'position', rd.position, 'outcome', d.outcome, 'mean', d.panel_mean) ORDER BY rd.position)
                 FROM campus_round_decisions d JOIN campus_rounds rd ON rd.id = d.round_id WHERE d.registration_id = r.id) AS rounds,
                (SELECT count(*)::int FROM campus_rounds rd WHERE rd.drive_id = r.drive_id AND rd.track = r.track) AS round_count
         FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id
         WHERE r.drive_id = $1 AND r.stage IN ('interviewing', 'waitlisted', 'selected', 'offered', 'accepted', 'declined', 'expired') ORDER BY r.track, c.candidate_code`,
        [req.params.id],
      );
      return regs.map((x) => ({ ...x, allPassed: (x.rounds ?? []).filter((y: any) => y.outcome === 'pass').length === x.round_count }));
    }),
  );
});

r.post('/campus/drives/:id/final-decisions', need('campus-decision:make'), async (req, res) => {
  const b = parse(z.object({ items: z.array(z.object({ registrationId: uuid, decision: z.enum(['selected', 'waitlisted', 'rejected']), reason: z.string().nullable().optional() })).min(1) }), req.body);
  res.json(
    await tx(req, async (t) => {
      for (const it of b.items) {
        const rounds = await t.q(
          `SELECT d.outcome FROM campus_rounds rd LEFT JOIN campus_round_decisions d ON d.round_id = rd.id AND d.registration_id = $1
           WHERE rd.drive_id = $2 AND rd.track = (SELECT track FROM campus_registrations WHERE id = $1)`,
          [it.registrationId, req.params.id],
        );
        const panelSays = rounds.every((x) => x.outcome === 'pass') ? 'selected' : 'rejected';
        if (it.decision !== panelSays && it.decision !== 'waitlisted' && !it.reason?.trim()) throw badRequest('reason_required', 'Give a reason when the decision goes against the panel');
        await finalDecision(t, { ...it, byUserId: req.p!.userId! });
      }
      return { done: b.items.length };
    }),
  );
});

// ---------- offers ----------
const templateSchema = z.object({
  roleTitle: z.string().min(2).max(120),
  ctcAnnualRupees: z.number().positive(),
  ctcBreakup: z.array(z.object({ component: z.string().min(1), annualRupees: z.number().min(0) })).default([]),
  location: z.string().min(2),
  joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  probationMonths: z.number().int().min(0).max(24).default(6),
  terms: z.string().max(10000).default(''),
  deadlineDays: z.number().int().min(1).max(60).default(7),
  signatoryName: z.string().min(2),
  signatoryTitle: z.string().nullable().optional(),
  signature: z.object({ filename: z.string(), mime: z.string(), dataBase64: z.string() }).nullable().optional(),
  letterSource: z.string().max(20000).nullable().optional(),
});
const tplOut = (x: any) => ({ id: x.id, driveId: x.drive_id, roleTitle: x.role_title, ctcAnnualRupees: x.ctc / 100, ctcBreakup: (x.ctc_breakup ?? []).map((b: any) => ({ component: b.component, annualRupees: b.annualPaise / 100 })), location: x.location, joiningDate: x.joining_date, probationMonths: x.probation_months, terms: x.terms, deadlineDays: x.deadline_days, signatoryName: x.signatory_name, signatoryTitle: x.signatory_title, hasSignature: !!x.signature_document_id, letterSource: x.letter_source ?? null });

r.get('/campus/drives/:id/offer-templates', need('campus-offer:issue'), async (req, res) => {
  res.json(await tx(req, async (t) => (await t.q('SELECT *, ctc_annual_paise::float8 AS ctc FROM campus_offer_templates WHERE drive_id = $1 ORDER BY created_at', [req.params.id])).map(tplOut)));
});

async function saveTemplate(t: Tx, req: Request, b: z.infer<typeof templateSchema>, id?: string) {
  const sig = b.signature ? await saveDocument(t, 'signature', b.signature) : null;
  const breakup = JSON.stringify(b.ctcBreakup.map((x) => ({ component: x.component, annualPaise: Math.round(x.annualRupees * 100) })));
  const vals = [b.roleTitle, Math.round(b.ctcAnnualRupees * 100), breakup, b.location, b.joiningDate ?? null, b.probationMonths, b.terms, b.deadlineDays, b.signatoryName, b.signatoryTitle ?? null, sig, b.letterSource?.trim() || null];
  const row = id
    ? await t.one(
        `UPDATE campus_offer_templates SET role_title = $2, ctc_annual_paise = $3, ctc_breakup = $4, location = $5, joining_date = $6, probation_months = $7, terms = $8, deadline_days = $9,
           signatory_name = $10, signatory_title = $11, signature_document_id = coalesce($12, signature_document_id), letter_source = $13 WHERE id = $1 RETURNING *, ctc_annual_paise::float8 AS ctc`,
        [id, ...vals],
      )
    : await t.one(
        `INSERT INTO campus_offer_templates (drive_id, role_title, ctc_annual_paise, ctc_breakup, location, joining_date, probation_months, terms, deadline_days, signatory_name, signatory_title, signature_document_id, letter_source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *, ctc_annual_paise::float8 AS ctc`,
        [req.params.id, ...vals],
      );
  if (!row) throw notFound('Template not found');
  return tplOut(row);
}
r.post('/campus/drives/:id/offer-templates', need('campus-offer:issue'), async (req, res) => {
  const b = parse(templateSchema, req.body);
  res.status(201).json(await tx(req, (t) => saveTemplate(t, req, b)));
});
r.patch('/campus/offer-templates/:id', need('campus-offer:issue'), async (req, res) => {
  const b = parse(templateSchema, req.body);
  res.json(await tx(req, (t) => saveTemplate(t, req, b, req.params.id)));
});

r.get('/campus/offer-templates/:id/preview.pdf', need('campus-offer:issue'), async (req, res) => {
  const pdf = await tx(req, async (t) => {
    const x = await t.one('SELECT ot.*, ot.ctc_annual_paise::float8 AS ctc, d.logo_document_id, tn.name AS company FROM campus_offer_templates ot JOIN campus_drives d ON d.id = ot.drive_id JOIN tenants tn ON tn.id = ot.tenant_id WHERE ot.id = $1', [req.params.id]);
    if (!x) throw notFound('Template not found');
    const snap: OfferSnapshot = { number: 'CO-PREVIEW', version: 1, company: x.company, candidateName: 'Candidate Name', candidateCode: 'ABC010001', roleTitle: x.role_title, ctcAnnualPaise: x.ctc, breakup: x.ctc_breakup, location: x.location, joiningDate: x.joining_date ? new Date(x.joining_date).toISOString() : null, probationMonths: x.probation_months, terms: x.terms, deadline: new Date(Date.now() + x.deadline_days * 86400_000).toISOString(), signatoryName: x.signatory_name, signatoryTitle: x.signatory_title, issuedAt: new Date().toISOString(), letterSource: x.letter_source };
    const sig = x.signature_document_id ? await readDocument(t, x.signature_document_id) : null;
    const logo = x.logo_document_id ? await readDocument(t, x.logo_document_id) : null;
    return offerPdf(snap, logo?.bytes, sig?.bytes);
  });
  res.type('application/pdf').send(pdf);
});

r.post('/campus/offers/issue', need('campus-offer:issue'), async (req, res) => {
  const b = parse(z.object({ templateId: uuid, registrationIds: z.array(uuid).min(1) }), req.body);
  res.json(
    await tx(req, async (t) => {
      const issued = [];
      for (const id of b.registrationIds) issued.push((await issueOffer(t, { registrationId: id, templateId: b.templateId, byUserId: req.p!.userId! })).number);
      return { issued };
    }),
  );
});

r.get('/campus/drives/:id/offers', need('campus-offer:issue'), async (req, res) => {
  res.json(
    await tx(req, (t) =>
      t.q(
        `SELECT o.id, o.number, o.version, o.status, o.issued_at, o.deadline_at, o.responded_at, o.decline_reason, o.withdraw_reason, o.template_id, o.snapshot->>'roleTitle' AS role,
                r.id AS registration_id, c.full_name, c.candidate_code
         FROM campus_offers o JOIN campus_registrations r ON r.id = o.registration_id JOIN campus_candidates c ON c.id = r.candidate_id
         WHERE r.drive_id = $1 AND o.superseded_at IS NULL ORDER BY o.issued_at DESC`,
        [req.params.id],
      ),
    ),
  );
});

r.get('/campus/drives/:id/selected', need('campus-offer:issue'), async (req, res) => {
  res.json(
    await tx(req, (t) =>
      t.q(
        `SELECT r.id AS registration_id, r.track, c.full_name, c.candidate_code FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id
         WHERE r.drive_id = $1 AND r.stage = 'selected' ORDER BY c.candidate_code`,
        [req.params.id],
      ),
    ),
  );
});

r.post('/campus/offers/:id/withdraw', need('campus-offer:issue'), async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().min(3) }), req.body);
  await tx(req, (t) => withdrawOffer(t, req.params.id, reason, req.p!.userId!));
  res.json({ ok: true });
});

r.post('/campus/offers/:id/reissue', need('campus-offer:issue'), async (req, res) => {
  const b = parse(z.object({ templateId: uuid.optional() }), req.body ?? {});
  res.json(
    await tx(req, async (t) => {
      const o = await t.one('SELECT registration_id, template_id FROM campus_offers WHERE id = $1 AND superseded_at IS NULL', [req.params.id]);
      if (!o) throw notFound('Offer not found');
      return issueOffer(t, { registrationId: o.registration_id, templateId: b.templateId ?? o.template_id, byUserId: req.p!.userId!, reissue: true });
    }),
  );
});

r.get('/campus/offers/:id/pdf', need('campus-offer:issue'), async (req, res) => {
  const pdf = await tx(req, async (t) => {
    const o = await t.one('SELECT o.snapshot, ot.signature_document_id, d.logo_document_id FROM campus_offers o JOIN campus_offer_templates ot ON ot.id = o.template_id JOIN campus_drives d ON d.id = ot.drive_id WHERE o.id = $1', [req.params.id]);
    if (!o) throw notFound('Offer not found');
    const sig = o.signature_document_id ? await readDocument(t, o.signature_document_id) : null;
    const logo = o.logo_document_id ? await readDocument(t, o.logo_document_id) : null;
    return offerPdf(o.snapshot, logo?.bytes, sig?.bytes);
  });
  res.type('application/pdf').send(pdf);
});
