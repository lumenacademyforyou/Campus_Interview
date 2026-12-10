import type { Tx } from '../db.ts';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../http.ts';
import { audit, nextSerial, setStage } from '../lib.ts';
import { fmtDate, fmtTime, notifyCandidate } from '../notify.ts';
import { panelResult } from '../../../shared/rubric.ts';
import type { OfferSnapshot } from './pdf.ts';

const LIVE = `status IN ('booked', 'attended')`;
export const whereText = (s: { mode: string; room: string | null; meeting_url: string | null }) =>
  s.mode === 'online' ? `online: ${s.meeting_url ?? 'link to follow'}` : `in person, ${s.room ?? 'room to be announced'}`;

/** Books (or moves) a candidate into a slot. The slot row is locked so two candidates can't take the last place (§9.3). */
export async function bookSlot(t: Tx, o: { registrationId: string; slotId: string; byUserId?: string | null; self: boolean }) {
  const slot = await t.one(
    `SELECT s.*, r.drive_id, r.track, r.position, r.name AS round_name, r.self_booking_open FROM campus_slots s JOIN campus_rounds r ON r.id = s.round_id WHERE s.id = $1 FOR UPDATE OF s`,
    [o.slotId],
  );
  if (!slot) throw notFound('Slot not found');
  const reg = await t.one(`SELECT r.*, d.reschedule_cutoff_hours FROM campus_registrations r JOIN campus_drives d ON d.id = r.drive_id WHERE r.id = $1`, [o.registrationId]);
  if (!reg || reg.drive_id !== slot.drive_id || reg.track !== slot.track) throw badRequest('wrong_round', 'This slot is for a different drive or track');
  if (!['shortlisted', 'interviewing'].includes(reg.stage)) throw conflict('not_in_interviews', 'This candidate is not in the interview stage');
  const cutoffMs = reg.reschedule_cutoff_hours * 3600_000;
  if (new Date(slot.starts_at).getTime() <= Date.now()) throw conflict('slot_past', 'That slot has already started');
  if (o.self) {
    if (!slot.self_booking_open) throw forbidden('Booking is not open for this round');
    if (new Date(slot.starts_at).getTime() - Date.now() < cutoffMs) throw conflict('too_late', `Slots must be booked at least ${reg.reschedule_cutoff_hours} hours ahead`);
  }
  if (slot.position > 1) {
    const prev = await t.one(
      `SELECT d.outcome FROM campus_round_decisions d JOIN campus_rounds r ON r.id = d.round_id WHERE d.registration_id = $1 AND r.drive_id = $2 AND r.track = $3 AND r.position = $4`,
      [o.registrationId, slot.drive_id, slot.track, slot.position - 1],
    );
    if (prev?.outcome !== 'pass') throw conflict('previous_round', 'The previous round must be passed first');
  }
  if (await t.one('SELECT 1 FROM campus_round_decisions WHERE registration_id = $1 AND round_id = $2', [o.registrationId, slot.round_id])) throw conflict('round_decided', 'This round is already decided');
  if (await t.one(`SELECT 1 FROM campus_bookings WHERE slot_id = $1 AND ${LIVE}`, [o.slotId])) throw conflict('slot_taken', 'That slot has just been taken. Choose another.');
  const noShows = (await t.one(`SELECT count(*)::int AS n FROM campus_bookings WHERE registration_id = $1 AND round_id = $2 AND status = 'no_show'`, [o.registrationId, slot.round_id])).n;
  if (noShows >= 2) throw conflict('no_show_limit', 'A no-show can be rebooked only once');
  const existing = await t.one(
    `SELECT b.*, s.starts_at FROM campus_bookings b JOIN campus_slots s ON s.id = b.slot_id WHERE b.registration_id = $1 AND b.round_id = $2 AND b.${LIVE} FOR UPDATE OF b`,
    [o.registrationId, slot.round_id],
  );
  if (existing) {
    if (existing.status === 'attended') throw conflict('already_attended', 'This round has already been attended');
    if (o.self && new Date(existing.starts_at).getTime() - Date.now() < cutoffMs) throw conflict('too_late', 'Your booking can no longer be changed');
    await t.q(`UPDATE campus_bookings SET status = 'cancelled', updated_at = now() WHERE id = $1`, [existing.id]);
  }
  const b = await t.one('INSERT INTO campus_bookings (slot_id, registration_id, round_id, booked_by) VALUES ($1, $2, $3, $4) RETURNING *', [o.slotId, o.registrationId, slot.round_id, o.byUserId ?? null]);
  if (reg.stage === 'shortlisted') await setStage(t, o.registrationId, 'interviewing', o.byUserId, `Booked into ${slot.round_name}`);
  await notifyCandidate(t, {
    candidateId: reg.candidate_id, driveId: reg.drive_id, template: 'interview_booked',
    vars: { round: slot.round_name, date: fmtDate(slot.starts_at), time: fmtTime(slot.starts_at), where: whereText(slot) }, link: '/campus/interviews',
  });
  return b;
}

export async function cancelBooking(t: Tx, bookingId: string, o: { registrationId?: string; self: boolean }) {
  const b = await t.one(
    `SELECT b.*, s.starts_at, d.reschedule_cutoff_hours FROM campus_bookings b JOIN campus_slots s ON s.id = b.slot_id
     JOIN campus_registrations r ON r.id = b.registration_id JOIN campus_drives d ON d.id = r.drive_id WHERE b.id = $1 FOR UPDATE OF b`,
    [bookingId],
  );
  if (!b || (o.registrationId && b.registration_id !== o.registrationId)) throw notFound('Booking not found');
  if (b.status !== 'booked') throw conflict('not_cancellable', 'Only a booked slot can be cancelled');
  if (o.self && new Date(b.starts_at).getTime() - Date.now() < b.reschedule_cutoff_hours * 3600_000) throw conflict('too_late', 'Your booking can no longer be changed');
  await t.q(`UPDATE campus_bookings SET status = 'cancelled', updated_at = now() WHERE id = $1`, [bookingId]);
}

/** Second no-show in a round rejects the candidate for that round (§9.3). */
export async function markNoShow(t: Tx, bookingId: string, byUserId: string) {
  const b = await t.one('SELECT * FROM campus_bookings WHERE id = $1 FOR UPDATE', [bookingId]);
  if (!b) throw notFound('Booking not found');
  if (b.status !== 'booked') throw conflict('not_booked', 'Only a booked slot can be marked as a no-show');
  await t.q(`UPDATE campus_bookings SET status = 'no_show', updated_at = now() WHERE id = $1`, [bookingId]);
  const n = (await t.one(`SELECT count(*)::int AS n FROM campus_bookings WHERE registration_id = $1 AND round_id = $2 AND status = 'no_show'`, [b.registration_id, b.round_id])).n;
  await audit(t, byUserId, 'interview.no_show', 'booking', bookingId, { count: n });
  if (n >= 2) await decideRound(t, { registrationId: b.registration_id, roundId: b.round_id, outcome: 'fail', reason: 'Second no-show', byUserId, allowOverride: true });
}

export async function panelFor(t: Tx, registrationId: string, roundId: string) {
  const round = await t.one('SELECT pass_mark FROM campus_rounds WHERE id = $1', [roundId]);
  const cards = await t.q(
    `SELECT sc.weighted::float8 AS weighted, sc.recommendation FROM campus_scorecards sc JOIN campus_bookings b ON b.id = sc.booking_id
     WHERE b.registration_id = $1 AND b.round_id = $2 AND b.status = 'attended'`,
    [registrationId, roundId],
  );
  return panelResult(cards, Number(round?.pass_mark ?? 60));
}

/** Records pass, fail or hold for a round. Overriding the suggestion needs a reason (§9.4). */
export async function decideRound(t: Tx, o: { registrationId: string; roundId: string; outcome: 'pass' | 'fail' | 'hold'; reason?: string | null; byUserId: string; allowOverride?: boolean }) {
  const round = await t.one('SELECT * FROM campus_rounds WHERE id = $1', [o.roundId]);
  const reg = await t.one('SELECT * FROM campus_registrations WHERE id = $1', [o.registrationId]);
  if (!round || !reg) throw notFound();
  const panel = await panelFor(t, o.registrationId, o.roundId);
  if (o.outcome !== 'hold' && o.outcome !== panel.suggested && !o.reason?.trim() && !o.allowOverride) throw badRequest('reason_required', 'Give a reason when overriding the panel suggestion');
  await t.q(
    `INSERT INTO campus_round_decisions (registration_id, round_id, outcome, panel_mean, suggested, reason, by_user_id) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (tenant_id, registration_id, round_id) DO UPDATE SET outcome = excluded.outcome, panel_mean = excluded.panel_mean, suggested = excluded.suggested,
       reason = excluded.reason, by_user_id = excluded.by_user_id, at = now()`,
    [o.registrationId, o.roundId, o.outcome, panel.mean, panel.suggested, o.reason ?? null, o.byUserId],
  );
  await audit(t, o.byUserId, 'interview.decision', 'registration', o.registrationId, { round: round.name, outcome: o.outcome, suggested: panel.suggested, reason: o.reason });
  if (o.outcome === 'hold') return;
  if (o.outcome === 'fail') {
    await setStage(t, o.registrationId, 'rejected', o.byUserId, `Did not clear ${round.name}`);
    await notifyCandidate(t, { candidateId: reg.candidate_id, driveId: reg.drive_id, template: 'round_fail', vars: { round: round.name }, dedupeKey: `round:${o.roundId}:${o.registrationId}:fail` });
    return;
  }
  const next = await t.one('SELECT name FROM campus_rounds WHERE drive_id = $1 AND track = $2 AND position = $3', [round.drive_id, round.track, round.position + 1]);
  await notifyCandidate(t, {
    candidateId: reg.candidate_id, driveId: reg.drive_id, template: 'round_pass',
    vars: { round: round.name, nextRound: next?.name ?? 'the final decision' }, link: '/campus/interviews', dedupeKey: `round:${o.roundId}:${o.registrationId}:pass`,
  });
}

const FINAL_STAGE = { selected: 'selected', waitlisted: 'waitlisted', rejected: 'rejected' } as const;
export async function finalDecision(t: Tx, o: { registrationId: string; decision: keyof typeof FINAL_STAGE; reason?: string | null; byUserId: string }) {
  const reg = await t.one('SELECT stage FROM campus_registrations WHERE id = $1', [o.registrationId]);
  if (!reg) throw notFound();
  if (!['interviewing', 'waitlisted', 'selected', 'rejected'].includes(reg.stage)) throw conflict('not_decidable', `A candidate in stage ${reg.stage} can't get a final decision`);
  await setStage(t, o.registrationId, FINAL_STAGE[o.decision], o.byUserId, o.reason ?? 'Final decision');
  await audit(t, o.byUserId, 'decision.final', 'registration', o.registrationId, { decision: o.decision, reason: o.reason });
}

/** Issues an offer as a numbered, versioned snapshot; a reissue supersedes the old one (§10). */
export async function issueOffer(t: Tx, o: { registrationId: string; templateId: string; byUserId: string; reissue?: boolean }) {
  const reg = await t.one(
    `SELECT r.*, c.full_name, c.candidate_code, d.name AS drive_name FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id
     JOIN campus_drives d ON d.id = r.drive_id WHERE r.id = $1`,
    [o.registrationId],
  );
  const tpl = await t.one('SELECT *, ctc_annual_paise::float8 AS ctc FROM campus_offer_templates WHERE id = $1', [o.templateId]);
  if (!reg || !tpl || tpl.drive_id !== reg.drive_id) throw notFound('Offer template not found for this drive');
  const current = await t.one('SELECT * FROM campus_offers WHERE registration_id = $1 AND superseded_at IS NULL FOR UPDATE', [o.registrationId]);
  if (o.reissue) {
    if (!current) throw conflict('no_offer', 'There is no offer to reissue');
  } else {
    if (reg.stage !== 'selected') throw conflict('not_selected', 'Only selected candidates can be offered');
    if (current && current.status !== 'withdrawn') throw conflict('already_offered', 'This candidate already has an offer');
  }
  if (current) await t.q('UPDATE campus_offers SET superseded_at = now() WHERE id = $1', [current.id]);
  const number = current?.number ?? `CO-${String(await nextSerial(t, 'campus_offer_letter')).padStart(5, '0')}`;
  const version = current ? current.version + 1 : 1;
  const tenant = await t.one('SELECT name FROM tenants WHERE id = $1', [t.tenantId]);
  const deadline = new Date(Date.now() + tpl.deadline_days * 86400_000);
  const snapshot: OfferSnapshot = {
    number, version, company: tenant.name, candidateName: reg.full_name, candidateCode: reg.candidate_code, roleTitle: tpl.role_title,
    ctcAnnualPaise: tpl.ctc, breakup: tpl.ctc_breakup, location: tpl.location, joiningDate: tpl.joining_date ? new Date(tpl.joining_date).toISOString().slice(0, 10) : null,
    probationMonths: tpl.probation_months, terms: tpl.terms, deadline: deadline.toISOString(), signatoryName: tpl.signatory_name, signatoryTitle: tpl.signatory_title,
    issuedAt: new Date().toISOString(), letterSource: tpl.letter_source ?? null,
  };
  const offer = await t.one(
    'INSERT INTO campus_offers (registration_id, template_id, number, version, snapshot, deadline_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
    [o.registrationId, o.templateId, number, version, snapshot, deadline],
  );
  await setStage(t, o.registrationId, 'offered', o.byUserId, o.reissue ? `Offer reissued (version ${version})` : 'Offer issued');
  await audit(t, o.byUserId, o.reissue ? 'offer.reissue' : 'offer.issue', 'offer', offer.id, { number, version });
  await notifyCandidate(t, { candidateId: reg.candidate_id, driveId: reg.drive_id, template: 'offer_issued', vars: { role: tpl.role_title, deadline: fmtDate(deadline) }, link: '/campus/offer', dedupeKey: `offer:${offer.id}` });
  return offer;
}

export async function withdrawOffer(t: Tx, offerId: string, reason: string, byUserId: string) {
  const offer = await t.one('SELECT o.*, r.candidate_id, r.drive_id FROM campus_offers o JOIN campus_registrations r ON r.id = o.registration_id WHERE o.id = $1 AND o.superseded_at IS NULL FOR UPDATE OF o', [offerId]);
  if (!offer) throw notFound('Offer not found');
  if (!['issued', 'accepted'].includes(offer.status)) throw conflict('not_withdrawable', `An ${offer.status} offer can't be withdrawn`);
  await t.q(`UPDATE campus_offers SET status = 'withdrawn', withdraw_reason = $2 WHERE id = $1`, [offerId, reason]);
  await setStage(t, offer.registration_id, 'selected', byUserId, `Offer withdrawn: ${reason}`);
  await audit(t, byUserId, 'offer.withdraw', 'offer', offerId, { reason });
  await notifyCandidate(t, { candidateId: offer.candidate_id, driveId: offer.drive_id, template: 'offer_withdrawn', vars: { role: offer.snapshot.roleTitle, reason } });
}

export function assertOwnBooking(b: any, registrationId: string) {
  if (!b || b.registration_id !== registrationId) throw new HttpError(404, 'not_found', 'Booking not found');
}
