import { Router, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import QRCode from 'qrcode';
import type { Tx } from '../db.ts';
import { badRequest, conflict, need, notFound, parse, tx, uuid } from '../http.ts';
import { audit, documentUrl, normaliseName, readDocument, saveDocument, setStage } from '../lib.ts';
import { sign } from '../security.ts';
import { config } from '../config.ts';
import { academicSchema, checkAggregate, drivePublic, eligibilityFor } from './public.ts';
import { attemptPayload, fixOrder } from '../services/attempts.ts';
import { admitCardPdf, offerPdf } from '../services/pdf.ts';
import { bookSlot, cancelBooking, whereText } from '../services/interviews.ts';
import { patternByCode } from '../../../shared/patterns.ts';
import { patternCodeFor } from '../../../shared/types.ts';

export const r = Router();
const self = need('campus:self');

async function myRegistration(t: Tx, req: Request) {
  if (!req.p!.candidateId) throw notFound('No candidate profile');
  const reg = await t.one(
    `SELECT r.*, d.name AS drive_name, d.slug AS drive_slug, d.status AS drive_status, d.practice_enabled, d.duration_minutes, d.max_warnings,
            d.registration_closes_at, d.registration_opens_at, d.key_dates, d.reschedule_cutoff_hours, d.tracks AS drive_tracks, d.tenant_id
     FROM campus_registrations r JOIN campus_drives d ON d.id = r.drive_id WHERE r.candidate_id = $1 ORDER BY r.created_at DESC LIMIT 1`,
    [req.p!.candidateId],
  );
  if (!reg) throw notFound('No registration');
  return reg;
}

async function currentCard(t: Tx, registrationId: string) {
  return t.one(
    `SELECT sc.id, sc.admit_snapshot, sc.serial, s.window_start, s.status AS session_status FROM campus_session_candidates sc
     JOIN campus_sessions s ON s.id = sc.session_id WHERE sc.registration_id = $1 AND sc.superseded_at IS NULL AND sc.admit_snapshot IS NOT NULL`,
    [registrationId],
  );
}

r.get('/campus/me', self, async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const c = await t.one('SELECT * FROM campus_candidates WHERE id = $1', [req.p!.candidateId]);
      const reg = await myRegistration(t, req);
      const history = await t.q('SELECT from_stage, to_stage, reason, at FROM campus_stage_history WHERE registration_id = $1 ORDER BY at', [reg.id]);
      const card = await currentCard(t, reg.id);
      const offer = await t.one('SELECT status, deadline_at FROM campus_offers WHERE registration_id = $1 AND superseded_at IS NULL', [reg.id]);
      const openRound = await t.one(
        `SELECT r.id, r.name FROM campus_rounds r WHERE r.drive_id = $1 AND r.track = $2 AND r.self_booking_open
           AND NOT EXISTS (SELECT 1 FROM campus_bookings b WHERE b.round_id = r.id AND b.registration_id = $3 AND b.status IN ('booked', 'attended'))
           AND NOT EXISTS (SELECT 1 FROM campus_round_decisions d WHERE d.round_id = r.id AND d.registration_id = $3)
           AND (r.position = 1 OR EXISTS (SELECT 1 FROM campus_round_decisions d JOIN campus_rounds pr ON pr.id = d.round_id
                 WHERE d.registration_id = $3 AND pr.drive_id = r.drive_id AND pr.track = r.track AND pr.position = r.position - 1 AND d.outcome = 'pass'))
         ORDER BY r.position LIMIT 1`,
        [reg.drive_id, reg.track, reg.id],
      );
      const nextBooking = await t.one(
        `SELECT s.starts_at, rd.name FROM campus_bookings b JOIN campus_slots s ON s.id = b.slot_id JOIN campus_rounds rd ON rd.id = b.round_id
         WHERE b.registration_id = $1 AND b.status = 'booked' AND s.ends_at > now() ORDER BY s.starts_at LIMIT 1`,
        [reg.id],
      );
      const stage = reg.stage as string;
      let next: { kind: string; label: string; detail?: string } | null = null;
      if (stage === 'offered' && offer?.status === 'issued') next = { kind: 'offer', label: 'Respond to your offer', detail: `Respond by ${new Date(offer.deadline_at).toDateString()}` };
      else if (['shortlisted', 'interviewing'].includes(stage) && openRound) next = { kind: 'book_interview', label: `Book your ${openRound.name}` };
      else if (['shortlisted', 'interviewing'].includes(stage) && nextBooking) next = { kind: 'interview', label: `${nextBooking.name}`, detail: new Date(nextBooking.starts_at).toISOString() };
      else if (stage === 'scheduled' && card) next = { kind: 'admit_card', label: 'Download your admit card' };
      else if (['eligible', 'scheduled'].includes(stage) && reg.practice_enabled) next = { kind: 'practice', label: 'Take the practice test' };
      else if (['eligible', 'scheduled'].includes(stage)) next = { kind: 'system_check', label: 'Run the system check' };
      const pub = drivePublic({ ...reg, id: reg.drive_id, status: reg.drive_status, tracks: reg.drive_tracks, slug: reg.drive_slug, name: reg.drive_name, roles: [], locations: [] }, [], []);
      return {
        candidate: {
          id: c.id, candidateId: c.candidate_code, name: c.full_name, email: c.email, mobile: c.mobile, dateOfBirth: c.date_of_birth, gender: c.gender,
          collegeId: c.college_id, departmentId: c.department_id, degree: c.degree, passingYear: c.passing_year, aggregateValue: Number(c.aggregate_value),
          aggregateScale: c.aggregate_scale, activeBacklogs: c.active_backlogs, photoUrl: documentUrl(t.tenantId, c.photo_document_id), resumeUrl: documentUrl(t.tenantId, c.resume_document_id),
        },
        registration: { id: reg.id, track: reg.track, language: reg.language, stage, eligibility: reg.eligibility, createdAt: reg.created_at },
        drive: { id: reg.drive_id, name: reg.drive_name, slug: reg.drive_slug, status: reg.drive_status, keyDates: reg.key_dates, registrationClosesAt: reg.registration_closes_at, practiceEnabled: reg.practice_enabled },
        editable: pub.registrationOpen && ['registered', 'eligible', 'ineligible'].includes(stage),
        history,
        admitCard: !!card,
        offer: offer ? { status: offer.status, deadlineAt: offer.deadline_at } : null,
        nextAction: next,
      };
    }),
  );
});

r.patch('/campus/me', self, async (req, res) => {
  const body = parse(academicSchema.extend({ resume: z.any().optional(), photo: z.any().optional() }), req.body);
  if (body.track === 'technical' && !body.language) throw badRequest('language_required', 'Choose Python or Java');
  checkAggregate(body);
  res.json(
    await tx(req, async (t) => {
      const reg = await myRegistration(t, req);
      const drive = await t.one('SELECT * FROM campus_drives WHERE id = $1', [reg.drive_id]);
      if (!drivePublic(drive, [], []).registrationOpen || !['registered', 'eligible', 'ineligible'].includes(reg.stage)) throw conflict('locked', 'Details can only be changed while registration is open');
      const elig = await eligibilityFor(t, drive, body);
      const resumeId = body.resume ? await saveDocument(t, 'resume', body.resume) : null;
      const photoId = body.photo ? await saveDocument(t, 'photo', body.photo) : null;
      await t.q(
        `UPDATE campus_candidates SET college_id = $2, department_id = $3, degree = $4, passing_year = $5, aggregate_value = $6, aggregate_scale = $7, active_backlogs = $8,
           resume_document_id = coalesce($9, resume_document_id), photo_document_id = coalesce($10, photo_document_id) WHERE id = $1`,
        [req.p!.candidateId, body.collegeId, body.departmentId, body.degree, body.passingYear, body.aggregateValue, body.aggregateScale, body.activeBacklogs, resumeId, photoId],
      );
      const language = body.track === 'technical' ? body.language! : null;
      await t.q('UPDATE campus_registrations SET track = $2, language = $3, pattern_code = $4, eligibility = $5, updated_at = now() WHERE id = $1', [reg.id, body.track, language, patternCodeFor(body.track, language), elig.results]);
      if (!reg.eligibility_override_reason) await setStage(t, reg.id, elig.eligible ? 'eligible' : 'ineligible', req.p!.userId, 'Details changed by candidate');
      return { eligible: elig.eligible, eligibility: elig.results };
    }),
  );
});

r.post('/campus/me/withdraw', self, async (req, res) => {
  await tx(req, async (t) => {
    const reg = await myRegistration(t, req);
    if (['withdrawn', 'accepted', 'declined', 'expired', 'rejected'].includes(reg.stage)) throw conflict('cannot_withdraw', 'You can no longer withdraw');
    await t.q(`UPDATE campus_bookings SET status = 'cancelled', updated_at = now() WHERE registration_id = $1 AND status = 'booked'`, [reg.id]);
    await setStage(t, reg.id, 'withdrawn', req.p!.userId, 'Withdrawn by candidate');
  });
  res.json({ ok: true });
});

// ---------- admit card ----------
r.get('/campus/me/admit-card', self, async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const reg = await myRegistration(t, req);
      const card = await currentCard(t, reg.id);
      if (!card) return { issued: false };
      const verifyUrl = `${config.publicUrl}/campus/verify/${sign({ k: 'admit', tid: t.tenantId, scid: card.id }, 365 * 86400)}`;
      const c = await t.one('SELECT photo_document_id FROM campus_candidates WHERE id = $1', [req.p!.candidateId]);
      return { issued: true, card: card.admit_snapshot, verifyUrl, qr: await QRCode.toDataURL(verifyUrl, { margin: 1, width: 200 }), photoUrl: documentUrl(t.tenantId, c.photo_document_id) };
    }),
  );
});

r.get('/campus/me/admit-card.pdf', self, async (req, res) => {
  const pdf = await tx(req, async (t) => {
    const reg = await myRegistration(t, req);
    const card = await currentCard(t, reg.id);
    if (!card) throw notFound('Admit card not issued yet');
    const c = await t.one('SELECT photo_document_id FROM campus_candidates WHERE id = $1', [req.p!.candidateId]);
    const photo = c.photo_document_id ? await readDocument(t, c.photo_document_id) : null;
    return admitCardPdf(card.admit_snapshot, `${config.publicUrl}/campus/verify/${sign({ k: 'admit', tid: t.tenantId, scid: card.id }, 365 * 86400)}`, photo);
  });
  res.type('application/pdf').setHeader('Content-Disposition', 'inline; filename="admit-card.pdf"');
  res.send(pdf);
});

// ---------- practice (§7.9) ----------
r.post('/campus/practice/attempts', self, async (req, res) => {
  const body = parse(z.object({ deviceId: z.string().max(80).optional(), screen: z.string().max(40).optional() }), req.body ?? {});
  res.json(
    await tx(req, async (t) => {
      const reg = await myRegistration(t, req);
      if (!reg.practice_enabled) throw conflict('practice_off', 'Practice is not available for this drive');
      const open = await t.one(`SELECT * FROM campus_attempts WHERE candidate_id = $1 AND is_practice AND status = 'in_progress' AND deadline_at > now() ORDER BY started_at DESC LIMIT 1`, [req.p!.candidateId]);
      const clientId = randomUUID();
      if (open) {
        const a = await t.one('UPDATE campus_attempts SET client_id = $2 WHERE id = $1 RETURNING *', [open.id, clientId]);
        return attemptPayload(t, a, clientId);
      }
      const paper = await t.one(
        `SELECT id FROM campus_papers WHERE is_practice AND pattern_code = $1 AND status IN ('approved', 'locked') AND (drive_id = $2 OR drive_id IS NULL)
         ORDER BY (drive_id IS NULL), created_at DESC LIMIT 1`,
        [reg.pattern_code, reg.drive_id],
      );
      if (!paper) throw conflict('practice_not_ready', 'The practice paper is not ready yet');
      const a = await t.one(
        `INSERT INTO campus_attempts (registration_id, candidate_id, paper_id, is_practice, deadline_at, client_id, device_id, max_warnings, last_seen_at, user_agent, screen)
         VALUES ($1, $2, $3, true, now() + make_interval(mins => $4), $5, $6, $7, now(), $8, $9) RETURNING *`,
        [reg.id, req.p!.candidateId, paper.id, reg.duration_minutes, clientId, body.deviceId ?? null, reg.max_warnings, String(req.headers['user-agent'] ?? '').slice(0, 300), body.screen ?? null],
      );
      await fixOrder(t, a.id, paper.id, reg.pattern_code);
      return attemptPayload(t, a, clientId);
    }),
  );
});

r.get('/campus/practice/attempts', self, async (req, res) => {
  res.json(
    await tx(req, (t) =>
      t.q(
        `SELECT a.id, a.status, a.started_at, a.submitted_at, a.deadline_at, res.total_display::float8 AS total, p.pattern_code
         FROM campus_attempts a JOIN campus_papers p ON p.id = a.paper_id LEFT JOIN campus_attempt_results res ON res.attempt_id = a.id
         WHERE a.candidate_id = $1 AND a.is_practice ORDER BY a.started_at DESC`,
        [req.p!.candidateId],
      ),
    ),
  );
});

/** Practice only: the sample is public, so score, keys and notes are shown after submit. */
r.get('/campus/practice/attempts/:id/review', self, async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const a = await t.one(`SELECT a.*, p.pattern_code FROM campus_attempts a JOIN campus_papers p ON p.id = a.paper_id WHERE a.id = $1 AND a.candidate_id = $2 AND a.is_practice`, [req.params.id, req.p!.candidateId]);
      if (!a) throw notFound('Practice attempt not found');
      if (a.status !== 'submitted') throw conflict('not_submitted', 'Submit the practice test to see the review');
      const result = await t.one('SELECT total_display::float8 AS total, sections, outcomes FROM campus_attempt_results WHERE attempt_id = $1', [a.id]);
      const qs = await t.q(
        `SELECT aq.question_id, aq.section_id, aq.option_order, q.type, pq.marks, cv.stem, cv.options, cv.correct, cv.min_value::float8 AS min, cv.max_value::float8 AS max, cv.unit, cv.solution,
                ans.response, p.body AS passage
         FROM campus_attempt_questions aq JOIN questions q ON q.id = aq.question_id
         JOIN campus_paper_questions pq ON pq.paper_id = $2 AND pq.question_id = aq.question_id
         JOIN question_versions cv ON cv.question_id = q.id AND cv.version = q.current_version
         LEFT JOIN question_passages p ON p.id = q.passage_id
         LEFT JOIN campus_attempt_answers ans ON ans.attempt_id = aq.attempt_id AND ans.question_id = aq.question_id
         WHERE aq.attempt_id = $1 ORDER BY aq.display_order`,
        [a.id, a.paper_id],
      );
      const pattern = patternByCode(a.pattern_code);
      return {
        total: result.total, max: pattern.totalMarks, sections: pattern.sections.map((s) => ({ id: s.id, name: s.name, ...result.sections[s.id] })),
        questions: qs.map((q, i) => {
          const text = new Map((q.options as any[]).map((o) => [o.label, o.text]));
          return {
            number: i + 1, sectionId: q.section_id, type: q.type, marks: q.marks, stem: q.stem, passage: q.passage, unit: q.unit,
            options: (q.option_order as string[]).map((l, k) => ({ label: l, position: 'ABCDE'[k], text: text.get(l) })),
            correct: q.correct, range: q.type === 'numeric' ? { min: q.min, max: q.max } : null, solution: q.solution,
            response: q.response, outcome: result.outcomes[q.question_id],
          };
        }),
      };
    }),
  );
});

// ---------- interviews ----------
r.get('/campus/me/interviews', self, async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const reg = await myRegistration(t, req);
      const rounds = await t.q('SELECT id, name, kind, position, duration_minutes, mode, self_booking_open FROM campus_rounds WHERE drive_id = $1 AND track = $2 ORDER BY position', [reg.drive_id, reg.track]);
      const out = [];
      let prevPassed = true;
      for (const rd of rounds) {
        const b = await t.one(
          `SELECT b.id, b.status, s.starts_at, s.ends_at, s.mode, s.room, s.meeting_url FROM campus_bookings b JOIN campus_slots s ON s.id = b.slot_id
           WHERE b.registration_id = $1 AND b.round_id = $2 AND b.status IN ('booked', 'attended', 'no_show') ORDER BY b.created_at DESC LIMIT 1`,
          [reg.id, rd.id],
        );
        const d = await t.one('SELECT outcome FROM campus_round_decisions WHERE registration_id = $1 AND round_id = $2', [reg.id, rd.id]);
        const inInterviews = ['shortlisted', 'interviewing'].includes(reg.stage);
        const outcome = d?.outcome === 'hold' ? null : d?.outcome ?? null; // pass or fail only, never marks
        const canBook = inInterviews && prevPassed && !outcome && rd.self_booking_open && (!b || b.status === 'no_show');
        const now = Date.now();
        out.push({
          id: rd.id, name: rd.name, kind: rd.kind, durationMinutes: rd.duration_minutes, outcome, canBook,
          canReschedule: !!b && b.status === 'booked' && rd.self_booking_open && new Date(b.starts_at).getTime() - now > reg.reschedule_cutoff_hours * 3600_000,
          booking: b ? { id: b.id, status: b.status, startsAt: b.starts_at, endsAt: b.ends_at, mode: b.mode, room: b.room,
            meetingUrl: b.mode === 'online' && new Date(b.starts_at).getTime() - now < 10 * 60_000 ? b.meeting_url : null } : null,
        });
        prevPassed = outcome === 'pass';
      }
      return { stage: reg.stage, cutoffHours: reg.reschedule_cutoff_hours, rounds: out };
    }),
  );
});

r.get('/campus/me/interviews/:roundId/slots', self, async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const reg = await myRegistration(t, req);
      const rd = await t.one('SELECT * FROM campus_rounds WHERE id = $1 AND drive_id = $2 AND track = $3', [req.params.roundId, reg.drive_id, reg.track]);
      if (!rd?.self_booking_open) return [];
      return t.q(
        `SELECT s.id, s.starts_at, s.ends_at, s.mode, s.room FROM campus_slots s WHERE s.round_id = $1 AND s.starts_at > now() + make_interval(hours => $2)
           AND NOT EXISTS (SELECT 1 FROM campus_bookings b WHERE b.slot_id = s.id AND b.status IN ('booked', 'attended')) ORDER BY s.starts_at`,
        [rd.id, reg.reschedule_cutoff_hours],
      );
    }),
  );
});

r.post('/campus/me/bookings', self, async (req, res) => {
  const { slotId } = parse(z.object({ slotId: uuid }), req.body);
  res.status(201).json(await tx(req, async (t) => bookSlot(t, { registrationId: (await myRegistration(t, req)).id, slotId, byUserId: req.p!.userId, self: true })));
});

r.delete('/campus/me/bookings/:id', self, async (req, res) => {
  await tx(req, async (t) => cancelBooking(t, req.params.id, { registrationId: (await myRegistration(t, req)).id, self: true }));
  res.json({ ok: true });
});

r.get('/campus/me/bookings/:id.ics', self, async (req, res) => {
  const b = await tx(req, async (t) => {
    const reg = await myRegistration(t, req);
    return t.one(
      `SELECT b.id, s.starts_at, s.ends_at, s.mode, s.room, s.meeting_url, rd.name FROM campus_bookings b JOIN campus_slots s ON s.id = b.slot_id JOIN campus_rounds rd ON rd.id = b.round_id
       WHERE b.id = $1 AND b.registration_id = $2`,
      [req.params.id, reg.id],
    );
  });
  if (!b) throw notFound('Booking not found');
  const stamp = (d: Date) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  res.type('text/calendar').setHeader('Content-Disposition', 'attachment; filename="interview.ics"');
  res.send(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Scored//Campus//EN', 'BEGIN:VEVENT', `UID:${b.id}@campus`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(b.starts_at)}`, `DTEND:${stamp(b.ends_at)}`, `SUMMARY:${b.name}`, `LOCATION:${whereText(b)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'));
});

// ---------- offer ----------
async function myOffer(t: Tx, req: Request) {
  const reg = await myRegistration(t, req);
  const offer = await t.one('SELECT * FROM campus_offers WHERE registration_id = $1 AND superseded_at IS NULL', [reg.id]);
  return { reg, offer };
}

r.get('/campus/me/offer', self, async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const { offer } = await myOffer(t, req);
      if (!offer) return { offer: null };
      return { offer: { id: offer.id, number: offer.number, version: offer.version, status: offer.status, snapshot: offer.snapshot, deadlineAt: offer.deadline_at, respondedAt: offer.responded_at, withdrawReason: offer.withdraw_reason } };
    }),
  );
});

r.get('/campus/me/offer.pdf', self, async (req, res) => {
  const pdf = await tx(req, async (t) => {
    const { offer } = await myOffer(t, req);
    if (!offer || offer.status === 'withdrawn') throw notFound('No offer');
    const tpl = await t.one('SELECT signature_document_id, d.logo_document_id FROM campus_offer_templates ot JOIN campus_drives d ON d.id = ot.drive_id WHERE ot.id = $1', [offer.template_id]);
    const sig = tpl?.signature_document_id ? await readDocument(t, tpl.signature_document_id) : null;
    const logo = tpl?.logo_document_id ? await readDocument(t, tpl.logo_document_id) : null;
    return offerPdf(offer.snapshot, logo?.bytes, sig?.bytes);
  });
  res.type('application/pdf').setHeader('Content-Disposition', 'inline; filename="offer.pdf"');
  res.send(pdf);
});

r.post('/campus/me/offer/accept', self, async (req, res) => {
  const { typedName } = parse(z.object({ typedName: z.string().min(1), accept: z.literal(true) }), req.body);
  await tx(req, async (t) => {
    const { reg, offer } = await myOffer(t, req);
    if (!offer || offer.status !== 'issued') throw conflict('not_open', 'This offer is not open for a response');
    if (new Date(offer.deadline_at) < new Date()) throw conflict('expired', 'This offer has expired');
    const c = await t.one('SELECT full_name FROM campus_candidates WHERE id = $1', [req.p!.candidateId]);
    if (normaliseName(typedName) !== normaliseName(c.full_name)) throw badRequest('name_mismatch', 'Type your full name exactly as registered');
    await t.q(`UPDATE campus_offers SET status = 'accepted', responded_at = now(), typed_name = $2 WHERE id = $1`, [offer.id, typedName.trim()]);
    await setStage(t, reg.id, 'accepted', req.p!.userId, 'Offer accepted');
    await audit(t, req.p!.userId, 'offer.accept', 'offer', offer.id, { typedName, ip: req.ip });
  });
  res.json({ ok: true });
});

r.post('/campus/me/offer/decline', self, async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().max(1000).optional() }), req.body);
  await tx(req, async (t) => {
    const { reg, offer } = await myOffer(t, req);
    if (!offer || offer.status !== 'issued') throw conflict('not_open', 'This offer is not open for a response');
    await t.q(`UPDATE campus_offers SET status = 'declined', responded_at = now(), decline_reason = $2 WHERE id = $1`, [offer.id, reason ?? null]);
    await setStage(t, reg.id, 'declined', req.p!.userId, 'Offer declined');
    await audit(t, req.p!.userId, 'offer.decline', 'offer', offer.id, { reason });
  });
  res.json({ ok: true });
});

// ---------- notifications ----------
r.get('/campus/me/notifications', self, async (req, res) => {
  res.json(await tx(req, (t) => t.q(`SELECT id, template, subject, body, link, created_at, read_at FROM notifications WHERE candidate_id = $1 AND channel = 'inapp' ORDER BY created_at DESC LIMIT 100`, [req.p!.candidateId])));
});
r.post('/campus/me/notifications/read', self, async (req, res) => {
  await tx(req, (t) => t.q(`UPDATE notifications SET read_at = now() WHERE candidate_id = $1 AND channel = 'inapp' AND read_at IS NULL`, [req.p!.candidateId]));
  res.json({ ok: true });
});
