import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeDb, asSystem, dbKind, dumpDb, exclusive, withTenant } from './db.ts';
import { config } from './config.ts';
import { audit, setStage } from './lib.ts';
import { dispatchQueued, fmtDate, fmtTime, notifyAddress, notifyCandidate } from './notify.ts';
import { GRACE_MS, submitAttempt } from './services/attempts.ts';
import { whereText } from './services/interviews.ts';

/** Server backstop: submits every in_progress attempt past deadline + 60 s grace with the answers it holds (§7.8). */
export async function autoSubmitOverdue() {
  const due = await asSystem((t) => t.q(`SELECT id, tenant_id FROM campus_attempts WHERE status = 'in_progress' AND deadline_at < now() - make_interval(secs => $1)`, [GRACE_MS / 1000]));
  for (const d of due) {
    await withTenant(d.tenant_id, async (t) => {
      const a = await t.one('SELECT * FROM campus_attempts WHERE id = $1 FOR UPDATE', [d.id]);
      if (a?.status === 'in_progress') await submitAttempt(t, a, 'time_up');
    });
  }
  return due.length;
}

/** Offers past their deadline expire (nightly in production; cheap enough to run hourly). */
export async function expireOffers() {
  const due = await asSystem((t) => t.q(`SELECT id, tenant_id, registration_id FROM campus_offers WHERE status = 'issued' AND superseded_at IS NULL AND deadline_at < now()`));
  for (const o of due) {
    await withTenant(o.tenant_id, async (t) => {
      await t.q(`UPDATE campus_offers SET status = 'expired' WHERE id = $1 AND status = 'issued'`, [o.id]);
      await setStage(t, o.registration_id, 'expired', null, 'Offer deadline passed');
    });
  }
  return due.length;
}

/** Test and interview reminders at 24 h and 1 h, offer reminders 48 h before the deadline. Deduped per message. */
export async function sendReminders() {
  const tenants = await asSystem((t) => t.q(`SELECT id FROM tenants WHERE 'campus_recruitment' = ANY(features)`));
  for (const { id } of tenants) {
    await withTenant(id, async (t) => {
      for (const [hours, label] of [[24, '24h'], [1, '1h']] as const) {
        const tests = await t.q(
          `SELECT r.candidate_id, r.drive_id, d.name AS drive, s.id AS session_id, s.window_start, s.venue FROM campus_session_candidates sc
           JOIN campus_sessions s ON s.id = sc.session_id JOIN campus_registrations r ON r.id = sc.registration_id JOIN campus_drives d ON d.id = r.drive_id
           WHERE sc.superseded_at IS NULL AND r.stage = 'scheduled' AND s.window_start BETWEEN now() AND now() + make_interval(hours => $1)`,
          [hours],
        );
        for (const x of tests) await notifyCandidate(t, { candidateId: x.candidate_id, driveId: x.drive_id, template: 'test_reminder', vars: { drive: x.drive, time: fmtTime(x.window_start), date: fmtDate(x.window_start), venue: x.venue ?? '' }, dedupeKey: `test_reminder:${x.session_id}:${x.candidate_id}:${label}` });
        const interviews = await t.q(
          `SELECT b.id, r.candidate_id, r.drive_id, rd.name, s.starts_at, s.mode, s.room, s.meeting_url FROM campus_bookings b JOIN campus_slots s ON s.id = b.slot_id
           JOIN campus_rounds rd ON rd.id = b.round_id JOIN campus_registrations r ON r.id = b.registration_id
           WHERE b.status = 'booked' AND s.starts_at BETWEEN now() AND now() + make_interval(hours => $1)`,
          [hours],
        );
        for (const x of interviews) await notifyCandidate(t, { candidateId: x.candidate_id, driveId: x.drive_id, template: 'interview_reminder', vars: { round: x.name, date: fmtDate(x.starts_at), time: fmtTime(x.starts_at), where: whereText(x) }, dedupeKey: `interview_reminder:${x.id}:${label}` });
      }
      const offers = await t.q(
        `SELECT o.id, o.deadline_at, r.candidate_id, r.drive_id FROM campus_offers o JOIN campus_registrations r ON r.id = o.registration_id
         WHERE o.status = 'issued' AND o.superseded_at IS NULL AND o.deadline_at BETWEEN now() AND now() + interval '48 hours'`,
      );
      for (const o of offers) await notifyCandidate(t, { candidateId: o.candidate_id, driveId: o.drive_id, template: 'offer_reminder', vars: { deadline: fmtDate(o.deadline_at) }, link: '/campus/offer', dedupeKey: `offer_reminder:${o.id}` });
    });
  }
}

/** TPOs get one digest per college per day while a drive runs: counts only, never scores (§11). */
export async function tpoDigests() {
  const tenants = await asSystem((t) => t.q(`SELECT id FROM tenants WHERE 'campus_recruitment' = ANY(features)`));
  const day = new Date().toISOString().slice(0, 10);
  for (const { id } of tenants) {
    await withTenant(id, async (t) => {
      const rows = await t.q(
        `SELECT d.id AS drive_id, d.name AS drive, col.id AS college_id, col.name AS college, col.tpo_email,
                count(DISTINCT r.id)::int AS registered,
                count(DISTINCT r.id) FILTER (WHERE EXISTS (SELECT 1 FROM campus_stage_history h WHERE h.registration_id = r.id AND h.to_stage = 'eligible'))::int AS eligible,
                count(DISTINCT r.id) FILTER (WHERE EXISTS (SELECT 1 FROM campus_stage_history h WHERE h.registration_id = r.id AND h.to_stage = 'tested'))::int AS tested,
                count(DISTINCT r.id) FILTER (WHERE EXISTS (SELECT 1 FROM campus_stage_history h WHERE h.registration_id = r.id AND h.to_stage = 'shortlisted'))::int AS shortlisted,
                count(DISTINCT r.id) FILTER (WHERE EXISTS (SELECT 1 FROM campus_stage_history h WHERE h.registration_id = r.id AND h.to_stage = 'selected'))::int AS selected
         FROM campus_drives d JOIN campus_drive_colleges dc ON dc.drive_id = d.id JOIN campus_colleges col ON col.id = dc.college_id
         LEFT JOIN campus_candidates c ON c.college_id = col.id LEFT JOIN campus_registrations r ON r.candidate_id = c.id AND r.drive_id = d.id
         WHERE d.status NOT IN ('draft', 'closed') AND col.tpo_email IS NOT NULL GROUP BY d.id, d.name, col.id, col.name, col.tpo_email`,
      );
      const depts = await t.q(
        `SELECT r.drive_id, c.college_id, dep.name AS department,
                count(*)::int AS registered,
                count(*) FILTER (WHERE EXISTS (SELECT 1 FROM campus_stage_history h WHERE h.registration_id = r.id AND h.to_stage = 'eligible'))::int AS eligible,
                count(*) FILTER (WHERE EXISTS (SELECT 1 FROM campus_stage_history h WHERE h.registration_id = r.id AND h.to_stage = 'tested'))::int AS tested,
                count(*) FILTER (WHERE EXISTS (SELECT 1 FROM campus_stage_history h WHERE h.registration_id = r.id AND h.to_stage = 'shortlisted'))::int AS shortlisted,
                count(*) FILTER (WHERE EXISTS (SELECT 1 FROM campus_stage_history h WHERE h.registration_id = r.id AND h.to_stage = 'selected'))::int AS selected
         FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id JOIN campus_departments dep ON dep.id = c.department_id
         GROUP BY r.drive_id, c.college_id, dep.name ORDER BY dep.name`,
      );
      for (const x of rows) {
        const departments = depts.filter((d: any) => d.drive_id === x.drive_id && d.college_id === x.college_id).map(({ drive_id, college_id, ...d }: any) => d);
        await notifyAddress(t, { email: x.tpo_email, template: 'tpo_digest', vars: { ...x, day, departments }, dedupeKey: `tpo:${x.drive_id}:${x.college_id}:${day}` });
      }
    });
  }
}

/**
 * DPDP retention: personal data of candidates not selected is anonymised N months after every drive they were in closed
 * (tenant setting retentionMonths, default 12).
 */
export async function applyRetention() {
  const tenants = await asSystem((t) => t.q(`SELECT id, coalesce((settings->>'retentionMonths')::int, 12) AS months FROM tenants`));
  let n = 0;
  for (const tn of tenants) {
    await withTenant(tn.id, async (t) => {
      const due = await t.q(
        `SELECT c.id, c.user_id, c.resume_document_id, c.photo_document_id FROM campus_candidates c WHERE c.anonymised_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM campus_registrations r JOIN campus_drives d ON d.id = r.drive_id WHERE r.candidate_id = c.id
                           AND (d.closed_at IS NULL OR d.closed_at > now() - make_interval(months => $1) OR r.stage IN ('selected', 'offered', 'accepted')))
           AND EXISTS (SELECT 1 FROM campus_registrations r WHERE r.candidate_id = c.id)`,
        [tn.months],
      );
      for (const c of due) {
        for (const docId of [c.resume_document_id, c.photo_document_id].filter(Boolean)) {
          const d = await t.one('SELECT storage_key FROM documents WHERE id = $1', [docId]);
          if (d) rmSync(join(config.uploadsDir, d.storage_key), { force: true });
          await t.q('DELETE FROM documents WHERE id = $1', [docId]);
        }
        await t.q(
          `UPDATE campus_candidates SET full_name = 'Anonymised candidate', email = 'anon-' || id || '@invalid', mobile = 'anon-' || id, date_of_birth = '1900-01-01',
             gender = NULL, resume_document_id = NULL, photo_document_id = NULL, anonymised_at = now() WHERE id = $1`,
          [c.id],
        );
        if (c.user_id) await t.q(`UPDATE users SET name = 'Anonymised candidate', email = NULL, mobile = NULL, active = false WHERE id = $1`, [c.user_id]);
        await t.q('DELETE FROM notifications WHERE candidate_id = $1', [c.id]);
        await audit(t, null, 'retention.anonymise', 'candidate', c.id);
        n++;
      }
    });
  }
  return n;
}

/** One-time codes are only worth keeping for the rate limit's window; a day is plenty. */
export async function purgeOtpCodes() {
  const rows = await asSystem((t) => t.q(`DELETE FROM otp_codes WHERE expires_at < now() - interval '1 day' RETURNING id`));
  return rows.length;
}

/**
 * The embedded database is a directory on this machine, so this machine has to back it up: a gzipped copy each night,
 * the last BACKUP_DAYS kept. A hosted Postgres (DATABASE_URL) is backed up by its provider instead.
 */
export async function backupDatabase(now = new Date()) {
  if (dbKind() !== 'pglite' || config.backupDays <= 0) return null;
  const blob = await dumpDb();
  if (!blob) return null;
  mkdirSync(config.backupDir, { recursive: true });
  const file = join(config.backupDir, `campus-${now.toISOString().slice(0, 10)}.tar.gz`);
  writeFileSync(file, Buffer.from(await blob.arrayBuffer()));
  const keep = now.getTime() - config.backupDays * 24 * 60 * 60_000;
  for (const f of readdirSync(config.backupDir)) {
    const day = /^campus-(\d{4}-\d{2}-\d{2})\.tar\.gz$/.exec(f)?.[1];
    if (day && Date.parse(day) < keep) rmSync(join(config.backupDir, f));
  }
  return file;
}

const timers: NodeJS.Timeout[] = [];
let inFlight = 0;

/**
 * Runs `fn` every `ms`. With several processes or servers, a job marked `single` runs in one of them at a time (the
 * others skip that round); the message sender is safe to run everywhere, as it claims its rows with SKIP LOCKED.
 */
function every(ms: number, name: string, job: () => Promise<unknown>, single = true) {
  const fn = single ? () => exclusive(`job:${name}`, job) : job;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    inFlight++;
    try {
      await fn();
    } catch (e) {
      console.error(`[job ${name}]`, e);
    } finally {
      running = false;
      inFlight--;
    }
  };
  timers.push(setInterval(tick, ms).unref(), setTimeout(tick, 2000).unref());
}

/** Stops scheduling and waits (up to `waitMs`) for the jobs already running, so shutdown doesn't cut a submit in half. */
export async function stopJobs(waitMs = 10_000) {
  for (const t of timers.splice(0)) clearTimeout(t);
  const until = Date.now() + waitMs;
  while (inFlight > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
}

export function startJobs() {
  every(60_000, 'auto-submit', autoSubmitOverdue);
  every(5_000, 'notifications', () => dispatchQueued(), false);
  every(10 * 60_000, 'reminders', sendReminders);
  every(60 * 60_000, 'offer-expiry', expireOffers);
  every(6 * 60 * 60_000, 'tpo-digest', tpoDigests);
  every(24 * 60 * 60_000, 'retention', applyRetention);
  every(60 * 60_000, 'otp-purge', purgeOtpCodes);
  every(10 * 60_000, 'analyze', () => analyzeDb());
  every(24 * 60 * 60_000, 'backup', backupDatabase);
}
