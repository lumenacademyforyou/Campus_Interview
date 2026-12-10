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
  tpo_digest: { subject: '{drive}: daily digest for {college}', body: 'Registered {registered}, eligible {eligible}, tested {tested}, shortlisted {shortlisted}, selected {selected}. The attached PDF has the funnel and the same figures by department.' },
  message: { subject: '{subject}', body: '{body}' },
  otp: { subject: 'Your Scored code', body: '{otp} is your Scored verification code. It expires in 10 minutes. Do not share it with anyone.' },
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
      `INSERT INTO notifications (user_id, candidate_id, channel, template, to_addr, subject, body, link, status, dedupe_key, sent_at, vars)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $9 = 'sent' THEN now() END, $11)
       ON CONFLICT DO NOTHING`,
      [c.user_id, opts.candidateId, channel, opts.template, to, subject, body, opts.link ?? null, status, opts.dedupeKey ?? null, channel === 'inapp' ? null : vars],
    );
  }
}

export async function notifyAddress(t: Tx, opts: { email: string; template: string; vars: Record<string, unknown>; dedupeKey?: string }) {
  const tpl = TEMPLATES[opts.template];
  await t.q(
    `INSERT INTO notifications (channel, template, to_addr, subject, body, dedupe_key, vars) VALUES ('email', $1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [opts.template, opts.email, render(tpl.subject, opts.vars), render(tpl.body, opts.vars), opts.dedupeKey ?? null, opts.vars],
  );
}

/** Queues a one-time code by SMS and sends it now rather than on the next dispatcher tick. */
export async function queueOtp(t: Tx, mobile: string, code: string) {
  const vars = { otp: code };
  await t.q(`INSERT INTO notifications (channel, template, to_addr, subject, body, vars) VALUES ('sms', 'otp', $1, $2, $3, $4)`,
    [mobile, TEMPLATES.otp.subject, render(TEMPLATES.otp.body, vars), vars]);
}

export interface Attachment { filename: string; content: Buffer; contentType: string }
export interface OutMessage { id: string; channel: string; template: string; to: string; subject: string; body: string; vars: Record<string, unknown> | null; attachments?: Attachment[] }

/** Attachments are made when the message is sent, from its variables, so the queue holds no files. */
async function attachmentsFor(channel: string, template: string, vars: any): Promise<Attachment[] | undefined> {
  if (channel !== 'email' || !vars) return undefined;
  if (template === 'tpo_digest') {
    const { tpoDigestPdf } = await import('./services/pdf.ts');
    const name = `${String(vars.college ?? 'college').replace(/[^\w-]+/g, '-')}-digest-${vars.day ?? 'today'}.pdf`;
    return [{ filename: name, content: await tpoDigestPdf(vars), contentType: 'application/pdf' }];
  }
  return undefined;
}
/** A provider sends one message and returns its reference, or throws; `permanent` errors are not retried. */
export type Transport = (m: OutMessage) => Promise<string | void>;
export class PermanentSendError extends Error {}

/** Development and tests: every message goes to data/outbox.log. */
const logTransport: Transport = async (m) => {
  mkdirSync(config.dataDir, { recursive: true });
  const files = m.attachments?.length ? ` | attached ${m.attachments.map((a) => `${a.filename} (${a.content.length} bytes)`).join(', ')}` : '';
  appendFileSync(join(config.dataDir, 'outbox.log'), `${new Date().toISOString()} [${m.channel}] to=${m.to} | ${m.subject} | ${m.body}${files}\n`);
};

/** Production transports, by channel, from the environment (see README → Production → Messages). */
export const transports: Partial<Record<string, Transport>> = config.production ? providersFromEnv() : { email: logTransport, sms: logTransport, whatsapp: logTransport };

function providersFromEnv(): Partial<Record<string, Transport>> {
  const out: Partial<Record<string, Transport>> = {};
  if (process.env.SMTP_URL) {
    let mailer: Promise<any> | undefined;
    out.email = async (m) => {
      mailer ??= import('nodemailer').then((n) => n.default.createTransport(process.env.SMTP_URL!));
      const info = await (await mailer).sendMail({ from: process.env.EMAIL_FROM ?? 'Scored <no-reply@scored.co.in>', to: m.to, subject: m.subject, text: m.body, attachments: m.attachments });
      return info.messageId;
    };
  }
  if (process.env.MSG91_AUTH_KEY) {
    // MSG91 Flow: each message is a DLT-approved template, chosen by our template name, filled with its variables.
    const templates: Record<string, string> = JSON.parse(process.env.MSG91_TEMPLATES ?? '{}');
    out.sms = async (m) => {
      const templateId = templates[m.template];
      if (!templateId) throw new PermanentSendError(`No MSG91 template is configured for "${m.template}"`);
      const res = await fetch('https://control.msg91.com/api/v5/flow', {
        method: 'POST',
        headers: { authkey: process.env.MSG91_AUTH_KEY!, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ template_id: templateId, short_url: '0', recipients: [{ mobiles: `91${m.to}`, ...stringVars(m.vars) }] }),
        signal: AbortSignal.timeout(15_000),
      });
      const text = await res.text();
      if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new PermanentSendError(`MSG91 ${res.status}: ${text.slice(0, 300)}`);
      if (!res.ok || /"type"\s*:\s*"error"/.test(text)) throw new Error(`MSG91 ${res.status}: ${text.slice(0, 300)}`);
      return text.slice(0, 200);
    };
  }
  return out;
}
const stringVars = (v: Record<string, unknown> | null) => Object.fromEntries(Object.entries(v ?? {}).map(([k, x]) => [k, x == null ? '' : String(x)]));

/** Overridable in tests. */
export function setTransport(channel: string, t: Transport | undefined) { transports[channel] = t; }

export const MAX_SEND_ATTEMPTS = 5;
/** A claimed message is not picked again for this long, so a second server can't send it while the first still is. */
const LEASE = "interval '2 minutes'";

let running: Promise<number> | null = null;
/** Sends what is due now. Safe to call often and from several servers: rows are claimed with SKIP LOCKED. */
export function dispatchQueued(limit = 200): Promise<number> {
  running ??= sendDue(limit).finally(() => { running = null; });
  return running;
}

async function sendDue(limit: number): Promise<number> {
  const rows = await asSystem((t) => t.q(
    `UPDATE notifications SET attempts = attempts + 1, next_attempt_at = now() + ${LEASE}
     WHERE id IN (SELECT id FROM notifications WHERE status = 'queued' AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING id, channel, template, to_addr, subject, body, vars, attempts`, [limit]));
  for (const r of rows) {
    const send = transports[r.channel];
    let status = 'sent', error: string | null = null, ref: string | null = null, retryIn: number | null = null;
    if (!r.to_addr) { status = 'skipped'; error = 'No address'; }
    else if (!send) { status = 'skipped'; error = `No ${r.channel} provider is configured`; }
    else {
      try {
        const attachments = await attachmentsFor(r.channel, r.template, r.vars);
        ref = (await send({ id: r.id, channel: r.channel, template: r.template, to: r.to_addr, subject: r.subject ?? '', body: r.body, vars: r.vars, attachments })) || null;
      } catch (e: any) {
        error = String(e?.message ?? e).slice(0, 500);
        if (e instanceof PermanentSendError || r.attempts >= MAX_SEND_ATTEMPTS) status = 'failed';
        else { status = 'queued'; retryIn = 2 ** (r.attempts - 1); }
        console.error(`[notify] ${r.channel} ${r.template} attempt ${r.attempts}: ${error}`);
      }
    }
    // A one-time code is useless after its send and must not sit in the database: scrub it either way.
    const scrub = r.template === 'otp' && status !== 'queued';
    await asSystem((t) => t.q(
      `UPDATE notifications SET status = $2, last_error = $3, provider_ref = coalesce($4, provider_ref),
         sent_at = CASE WHEN $2 = 'sent' THEN now() ELSE sent_at END,
         next_attempt_at = CASE WHEN $5::int IS NULL THEN next_attempt_at ELSE now() + make_interval(mins => $5::int) END,
         body = CASE WHEN $6 THEN '[code removed after sending]' ELSE body END, vars = CASE WHEN $6 THEN NULL ELSE vars END
       WHERE id = $1`, [r.id, status, error, ref, retryIn, scrub]));
  }
  return rows.length;
}
