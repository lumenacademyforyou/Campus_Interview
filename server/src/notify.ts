import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Tx } from './db.ts';
import { asSystem } from './db.ts';
import { config } from './config.ts';

/** Template bodies from §11. `{…}` are fields. */
export const TEMPLATES: Record<string, { subject: string; body: string }> = {
  registration_received: { subject: 'Registration received', body: "You're registered for {drive}. Your Candidate ID is {candidateId}. Track: {track}." },
  eligible: { subject: 'You are eligible', body: "You're eligible for {drive}. We'll send your test date soon." },
  ineligible: { subject: 'Eligibility result', body: "You're not eligible for {drive}: {rule}." },
  admit_card: { subject: 'Admit card ready', body: 'Your test is on {date}, reporting at {time}, at {venue}. Download your admit card: {link}' },
  test_reminder: { subject: 'Test reminder', body: 'Reminder: your {drive} test starts at {time} on {date}, {venue}. Bring your admit card and college ID.' },
  test_submitted: { subject: 'Test received', body: "We've received your test for {drive}, submitted at {time}." },
  shortlisted: { subject: 'Shortlisted for interviews', body: "You're shortlisted for interviews in {drive}. Book your slot: {link}" },
  not_shortlisted: { subject: 'Test result', body: "Thank you for taking the {drive} test. You haven't been shortlisted this time." },
  interview_booked: { subject: 'Interview booked', body: '{round}: {date} {time}, {where}.' },
  interview_reminder: { subject: 'Interview reminder', body: 'Reminder: {round}: {date} {time}, {where}.' },
  round_pass: { subject: 'Interview result', body: "You've cleared {round}. Next: {nextRound}." },
  round_fail: { subject: 'Interview result', body: "Thank you for interviewing. You won't be moving forward this time." },
  offer_issued: { subject: 'Your offer', body: "Congratulations, you've been offered {role}. View and respond by {deadline}: {link}" },
  offer_reminder: { subject: 'Offer expiring', body: 'Your offer expires on {deadline}.' },
  offer_withdrawn: { subject: 'Offer withdrawn', body: 'Your offer for {role} has been withdrawn. {reason}' },
  tpo_digest: { subject: '{drive}: daily digest for {college}', body: 'Registered {registered}, eligible {eligible}, tested {tested}, shortlisted {shortlisted}, selected {selected}.' },
  message: { subject: '{subject}', body: '{body}' },
};

export const render = (s: string, vars: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));

export const fmtDate = (d: Date | string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
export const fmtTime = (d: Date | string) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/**
 * Queues a message for a candidate on every channel the drive enables: in-app and email always,
 * SMS and WhatsApp only where enabled (DLT and template approval, Q11). The dispatcher job sends the queue.
 */
export async function notifyCandidate(t: Tx, opts: { candidateId: string; driveId?: string; template: string; vars?: Record<string, unknown>; link?: string; dedupeKey?: string }) {
  const tpl = TEMPLATES[opts.template];
  const c = await t.one('SELECT user_id, email, mobile, anonymised_at FROM campus_candidates WHERE id = $1', [opts.candidateId]);
  if (!tpl || !c || c.anonymised_at) return;
  const channels = opts.driveId ? (await t.one('SELECT channels FROM campus_drives WHERE id = $1', [opts.driveId]))?.channels ?? {} : {};
  const vars = { link: opts.link ? `${config.publicUrl}${opts.link}` : '', ...opts.vars };
  const subject = render(tpl.subject, vars);
  const body = render(tpl.body, vars);
  const targets: [string, string | null, string][] = [['inapp', null, 'sent'], ['email', c.email, 'queued']];
  if (channels.sms) targets.push(['sms', c.mobile, 'queued']);
  if (channels.whatsapp) targets.push(['whatsapp', c.mobile, 'queued']);
  for (const [channel, to, status] of targets) {
    await t.q(
      `INSERT INTO notifications (user_id, candidate_id, channel, template, to_addr, subject, body, link, status, dedupe_key, sent_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $9 = 'sent' THEN now() END)
       ON CONFLICT DO NOTHING`,
      [c.user_id, opts.candidateId, channel, opts.template, to, subject, body, opts.link ?? null, status, opts.dedupeKey ?? null],
    );
  }
}

export async function notifyAddress(t: Tx, opts: { email: string; template: string; vars: Record<string, unknown>; dedupeKey?: string }) {
  const tpl = TEMPLATES[opts.template];
  await t.q(
    `INSERT INTO notifications (channel, template, to_addr, subject, body, dedupe_key) VALUES ('email', $1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [opts.template, opts.email, render(tpl.subject, opts.vars), render(tpl.body, opts.vars), opts.dedupeKey ?? null],
  );
}

/**
 * Sends queued email, SMS and WhatsApp. Provider credentials aren't configured in this repo, so the default
 * transport writes each message to data/outbox.log; swap `transport` for Resend, MSG91 or Meta WhatsApp.
 */
export let transport = async (m: { channel: string; to: string; subject: string; body: string }) => {
  mkdirSync(config.dataDir, { recursive: true });
  appendFileSync(join(config.dataDir, 'outbox.log'), `${new Date().toISOString()} [${m.channel}] to=${m.to} | ${m.subject} | ${m.body}\n`);
};

export async function dispatchQueued(limit = 200) {
  const rows = await asSystem((t) => t.q(`SELECT id, channel, to_addr, subject, body FROM notifications WHERE status = 'queued' ORDER BY created_at LIMIT $1`, [limit]));
  for (const r of rows) {
    let status = 'sent';
    try {
      if (!r.to_addr) status = 'skipped';
      else await transport({ channel: r.channel, to: r.to_addr, subject: r.subject ?? '', body: r.body });
    } catch (e) {
      console.error('notification failed', e);
      status = 'failed';
    }
    await asSystem((t) => t.q('UPDATE notifications SET status = $2, sent_at = now() WHERE id = $1', [r.id, status]));
  }
}
