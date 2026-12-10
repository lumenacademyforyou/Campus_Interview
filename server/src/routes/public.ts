import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '../db.ts';
import { HttpError, badRequest, conflict, notFound, parse, tenantById, tenantBySlug, uuid } from '../http.ts';
import { checkPassword, hashPassword, otpCode, randomToken, sha256, sign, verify } from '../security.ts';
import { config } from '../config.ts';
import { audit, documentUrl, nextSerial, readDocument, saveDocument, setStage, subscribe } from '../lib.ts';
import { dispatchQueued, notifyCandidate, queueOtp } from '../notify.ts';
import { checkEligibility, CGPA_RULE, type EligibilityRules } from '../../../shared/eligibility.ts';
import { patternByCode } from '../../../shared/patterns.ts';
import { patternCodeFor } from '../../../shared/types.ts';
import { APP_ACCEPTS } from '../../../shared/rbac.ts';
import { check } from '../../../shared/validate.ts';

export const r = Router();

// ---------- rate limiting (in memory, per process) ----------
const hits = new Map<string, number[]>();
// Keys are per mobile, email and IP, so the map would grow for ever: drop the ones with nothing left in their window.
setInterval(() => {
  const now = Date.now();
  for (const [k, list] of hits) if (!list.some((x) => now - x < 60 * 60_000)) hits.delete(k);
}, 10 * 60_000).unref();
export function limit(key: string, max: number, windowMs: number, count = true) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((x) => now - x < windowMs);
  if (list.length >= max) throw new HttpError(429, 'rate_limited', 'Too many tries. Wait a few minutes and try again.');
  if (count) list.push(now);
  hits.set(key, list);
}
/** Counts one against `key` without checking it: for limits on failures only. */
export function strike(key: string) {
  hits.set(key, [...(hits.get(key) ?? []), Date.now()]);
}

const tenantOf = (req: Request) => tenantBySlug(String(req.query.tenant ?? req.body?.tenantSlug ?? config.defaultTenant));
const mobileSchema = z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number');
/** A string run through one of the shared form checks, so the API says what the form says. */
const checked = (c: (v: string) => string | null) => z.string().trim().superRefine((v, ctx) => { const m = c(v); if (m) ctx.addIssue({ code: 'custom', message: m }); });
/** A CGPA is out of 10; the schema alone only knows 0–100. */
export function checkAggregate(b: { aggregateValue: number; aggregateScale: 'percent' | 'cgpa10' }) {
  const m = check.aggregate(b.aggregateScale)(String(b.aggregateValue));
  if (m) throw badRequest('aggregate_invalid', m);
}

/**
 * Why this mobile and email can't register for the drive, or null. Checked before the
 * candidate fills in the rest, and again on submit.
 */
async function identityProblem(t: Tx, driveId: string, mobile: string, email?: string) {
  const byMobile = await t.one('SELECT id, email, candidate_code FROM campus_candidates WHERE mobile = $1', [mobile]);
  if (byMobile && (await t.one('SELECT 1 FROM campus_registrations WHERE drive_id = $1 AND candidate_id = $2', [driveId, byMobile.id]))) {
    return { code: 'already_registered', message: `This mobile number is already registered for this drive, with Candidate ID ${byMobile.candidate_code}. Sign in instead.`, field: 'mobile' };
  }
  if (!email) return null;
  const e = email.toLowerCase();
  if (byMobile && byMobile.email.toLowerCase() !== e) {
    const [u, dom] = byMobile.email.split('@');
    return { code: 'identity_mismatch', message: `This mobile number is registered with the email ${u.slice(0, 2)}•••@${dom}. Use that email, or sign in.`, field: 'email' };
  }
  const byEmail = await t.one('SELECT mobile FROM campus_candidates WHERE lower(email) = $1', [e]);
  if (byEmail && byEmail.mobile !== mobile) return { code: 'identity_mismatch', message: `This email is registered with another mobile number ending ${byEmail.mobile.slice(-4)}. Use that number, or a different email.`, field: 'email' };
  if (!byMobile && (await t.one(`SELECT 1 FROM users WHERE lower(email) = $1`, [e]))) return { code: 'email_taken', message: 'This email already belongs to an account here. Use a different email.', field: 'email' };
  if (!byMobile && (await t.one(`SELECT 1 FROM users WHERE mobile = $1`, [mobile]))) return { code: 'mobile_taken', message: 'This mobile number already belongs to an account here. Sign in, or use a different number.', field: 'mobile' };
  return null;
}


// ---------- OTP ----------
async function createOtp(t: Tx, mobile: string, purpose: string) {
  const code = otpCode();
  await t.q(`INSERT INTO otp_codes (mobile, purpose, code_hash, expires_at) VALUES ($1, $2, $3, now() + interval '10 minutes')`, [mobile, purpose, sha256(`${mobile}:${code}`)]);
  if (config.devOtp) console.log(`[otp] ${purpose} ${mobile}: ${code}`);
  await queueOtp(t, mobile, code);
  return code;
}
async function checkOtp(t: Tx, mobile: string, purpose: string, code: string) {
  const row = await t.one(`SELECT id, code_hash, attempts FROM otp_codes WHERE mobile = $1 AND purpose = $2 AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`, [mobile, purpose]);
  if (!row || row.attempts >= 5) return false;
  if (row.code_hash !== sha256(`${mobile}:${code.trim()}`)) {
    await t.q('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
    return false;
  }
  await t.q('UPDATE otp_codes SET consumed_at = now() WHERE id = $1', [row.id]);
  return true;
}

r.get('/health', (_req, res) => res.json({ ok: true, serverTime: Date.now() }));

// ---------- drive page ----------
export function drivePublic(d: any, colleges: any[], departments: any[]) {
  const now = Date.now();
  const open = d.status === 'registration_open' && (!d.registration_opens_at || now >= +d.registration_opens_at) && (!d.registration_closes_at || now <= +d.registration_closes_at);
  const trackPatterns = (track: string) => (track === 'technical' ? (d.tracks.technical?.languages ?? ['python', 'java']).map((l: string) => patternCodeFor('technical', l as any)) : ['CAMPUS_MKT']);
  return {
    id: d.id, slug: d.slug, name: d.name, description: d.description, status: d.status, roles: d.roles, ctcBand: d.ctc_band, locations: d.locations,
    keyDates: d.key_dates, registrationOpensAt: d.registration_opens_at, registrationClosesAt: d.registration_closes_at, registrationOpen: open,
    eligibility: d.eligibility, cgpaRule: CGPA_RULE, durationMinutes: d.duration_minutes, maxWarnings: d.max_warnings, practiceEnabled: d.practice_enabled,
    logoUrl: documentUrl(d.tenant_id, d.logo_document_id, 3600),
    tracks: (['technical', 'marketing'] as const).filter((k) => d.tracks[k]?.enabled).map((k) => ({
      track: k,
      languages: k === 'technical' ? d.tracks.technical.languages ?? ['python', 'java'] : [],
      patterns: trackPatterns(k).map((code: string) => {
        const p = patternByCode(code);
        return { code, name: p.name, sections: p.sections.map((s) => ({ id: s.id, name: s.name, questions: s.slots.reduce((a, x) => a + x.count, 0), marks: s.slots.reduce((a, x) => a + x.count * x.marks, 0), mcq: s.slots[0].count, msq: s.slots[1].count, num: s.slots[2].count })) };
      }),
    })),
    colleges: colleges.map((c) => ({ id: c.id, code: c.code, name: c.name, city: c.city })),
    departments: departments.map((x) => ({ id: x.id, code: x.code, name: x.name })),
  };
}

async function loadPublishedDrive(t: Tx, slug: string) {
  const d = await t.one(`SELECT * FROM campus_drives WHERE slug = $1 AND status <> 'draft'`, [slug]);
  if (!d) throw notFound('Drive not found');
  const colleges = await t.q('SELECT c.* FROM campus_colleges c JOIN campus_drive_colleges dc ON dc.college_id = c.id WHERE dc.drive_id = $1 AND c.active ORDER BY c.name', [d.id]);
  const departments = await t.q('SELECT * FROM campus_departments ORDER BY code');
  return { d, colleges, departments };
}

function featureOn(tenantId: string) {
  if (!tenantById(tenantId)?.features.includes('campus_recruitment')) throw notFound('Campus recruitment is not enabled');
}

r.get('/public/campus/drives/:slug', async (req, res) => {
  const tenant = tenantOf(req);
  featureOn(tenant.id);
  const out = await withTenant(tenant.id, async (t) => {
    const { d, colleges, departments } = await loadPublishedDrive(t, req.params.slug);
    return drivePublic(d, colleges, departments);
  });
  res.json({ ...out, tenant: { slug: tenant.slug, name: tenant.name } });
});

// ---------- registration ----------
r.post('/public/campus/registrations/otp', async (req, res) => {
  const body = parse(z.object({ driveSlug: z.string(), mobile: mobileSchema }), req.body);
  const tenant = tenantOf(req);
  featureOn(tenant.id);
  limit(`otp:m:${body.mobile}`, 5, 15 * 60_000);
  limit(`otp:ip:${req.ip}`, 150, 15 * 60_000);
  const code = await withTenant(tenant.id, async (t) => {
    await loadPublishedDrive(t, body.driveSlug);
    return createOtp(t, body.mobile, 'campus_registration');
  });
  void dispatchQueued(20).catch(() => {});
  res.json({ sent: true, ...(config.devOtp ? { devCode: code } : {}) });
});

r.post('/public/campus/registrations/otp/verify', async (req, res) => {
  const body = parse(z.object({ mobile: mobileSchema, code: z.string().min(4).max(8), driveSlug: z.string().optional() }), req.body);
  const tenant = tenantOf(req);
  const ok = await withTenant(tenant.id, (t) => checkOtp(t, body.mobile, 'campus_registration', body.code));
  if (!ok) throw badRequest('otp_invalid', 'That code is wrong or has expired');
  const problem = body.driveSlug
    ? await withTenant(tenant.id, async (t) => identityProblem(t, (await loadPublishedDrive(t, body.driveSlug!)).d.id, body.mobile))
    : null;
  res.json({ otpToken: sign({ k: 'otp', tid: tenant.id, mobile: body.mobile }, 30 * 60), problem });
});

/** Checks the mobile and email together before the candidate fills in the rest. */
r.post('/public/campus/registrations/check', async (req, res) => {
  const body = parse(z.object({ driveSlug: z.string(), otpToken: z.string(), email: checked(check.email) }), req.body);
  const tenant = tenantOf(req);
  limit(`regcheck:ip:${req.ip}`, 150, 15 * 60_000);
  const otp = verify<{ k: string; tid: string; mobile: string }>(body.otpToken);
  if (!otp || otp.k !== 'otp' || otp.tid !== tenant.id) throw badRequest('otp_required', 'Verify your mobile number again');
  const problem = await withTenant(tenant.id, async (t) => identityProblem(t, (await loadPublishedDrive(t, body.driveSlug)).d.id, otp.mobile, body.email));
  res.json({ problem });
});

const upload = z.object({ filename: z.string().min(1), mime: z.string(), dataBase64: z.string().min(1) });
export const academicSchema = z.object({
  collegeId: uuid,
  departmentId: uuid,
  degree: z.string().trim().min(2).max(40),
  passingYear: z.coerce.number().int().min(2000).max(2100),
  aggregateValue: z.coerce.number().min(0).max(100),
  aggregateScale: z.enum(['percent', 'cgpa10']),
  activeBacklogs: z.coerce.number().int().min(0).max(60),
  track: z.enum(['technical', 'marketing']),
  language: z.enum(['python', 'java']).nullable().optional(),
});
const registrationSchema = academicSchema.extend({
  driveSlug: z.string(),
  otpToken: z.string(),
  fullName: checked(check.name),
  email: checked(check.email).transform((v) => v.toLowerCase()),
  mobile: mobileSchema,
  dateOfBirth: checked(check.dateOfBirth()),
  gender: z.string().trim().max(30).nullable().optional(),
  resume: upload,
  photo: upload,
  consents: z.object({ dataUse: z.literal(true, { error: 'Consent to data use is required' }), communications: z.boolean() }),
});

export async function eligibilityFor(t: Tx, drive: any, input: { collegeId: string; departmentId: string; degree: string; passingYear: number; aggregateValue: number; aggregateScale: 'percent' | 'cgpa10'; activeBacklogs: number; track: 'technical' | 'marketing' }) {
  const dept = await t.one('SELECT code FROM campus_departments WHERE id = $1', [input.departmentId]);
  if (!dept) throw badRequest('unknown_department', 'Choose a department');
  const collegeIds = (await t.q('SELECT college_id FROM campus_drive_colleges WHERE drive_id = $1', [drive.id])).map((x) => x.college_id);
  return checkEligibility(drive.eligibility as EligibilityRules, { ...input, departmentCode: dept.code }, collegeIds);
}

r.post('/public/campus/registrations', async (req, res) => {
  const body = parse(registrationSchema, req.body);
  const tenant = tenantOf(req);
  featureOn(tenant.id);
  limit(`reg:ip:${req.ip}`, 150, 15 * 60_000);
  const otp = verify<{ k: string; tid: string; mobile: string }>(body.otpToken);
  if (!otp || otp.k !== 'otp' || otp.tid !== tenant.id || otp.mobile !== body.mobile) throw badRequest('otp_required', 'Verify your mobile number again');
  if (body.track === 'technical' && !body.language) throw badRequest('language_required', 'Choose Python or Java');
  checkAggregate(body);
  const language = body.track === 'technical' ? body.language! : null;
  const out = await withTenant(tenant.id, async (t) => {
    const { d } = await loadPublishedDrive(t, body.driveSlug);
    const pub = drivePublic(d, [], []);
    if (!pub.registrationOpen) throw conflict('registration_closed', 'Registration for this drive is closed');
    if (!d.tracks[body.track]?.enabled) throw badRequest('track_unavailable', 'That track is not offered');
    if (language && !(d.tracks.technical.languages ?? []).includes(language)) throw badRequest('language_unavailable', 'That language is not offered');
    const elig = await eligibilityFor(t, d, body);
    const college = await t.one('SELECT code FROM campus_colleges WHERE id = $1', [body.collegeId]);
    const dept = await t.one('SELECT code FROM campus_departments WHERE id = $1', [body.departmentId]);
    if (!college || !dept) throw badRequest('unknown_college', 'Choose your college and department');

    const problem = await identityProblem(t, d.id, body.mobile, body.email);
    if (problem) throw conflict(problem.code, problem.message, { field: problem.field });
    let cand = await t.one('SELECT * FROM campus_candidates WHERE mobile = $1', [body.mobile]);
    const resumeId = await saveDocument(t, 'resume', body.resume);
    const photoId = await saveDocument(t, 'photo', body.photo);
    const fields = [body.fullName, body.dateOfBirth, body.gender ?? null, body.degree, body.passingYear, body.aggregateValue, body.aggregateScale, body.activeBacklogs, resumeId, photoId];
    if (cand) {
      // Same person, new drive: keep the Candidate ID, refresh the details.
      cand = await t.one(
        `UPDATE campus_candidates SET full_name = $2, date_of_birth = $3, gender = $4, degree = $5, passing_year = $6, aggregate_value = $7, aggregate_scale = $8,
           active_backlogs = $9, resume_document_id = $10, photo_document_id = $11 WHERE id = $1 RETURNING *`,
        [cand.id, ...fields],
      );
    } else {
      const user = await t.one(`INSERT INTO users (name, email, mobile, roles) VALUES ($1, $2, $3, '{candidate}') RETURNING id`, [body.fullName, body.email, body.mobile]);
      const serial = await nextSerial(t, 'campus_candidate', `${college.code}${dept.code}`);
      if (serial > 9999) throw conflict('serial_exhausted', 'Candidate numbers for this college and department are used up');
      const code = `${college.code}${dept.code}${String(serial).padStart(4, '0')}`;
      cand = await t.one(
        `INSERT INTO campus_candidates (user_id, candidate_code, college_id, department_id, email, mobile, full_name, date_of_birth, gender, degree, passing_year,
           aggregate_value, aggregate_scale, active_backlogs, resume_document_id, photo_document_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING *`,
        [user.id, code, body.collegeId, body.departmentId, body.email, body.mobile, ...fields],
      );
    }
    const reg = await t.one(
      `INSERT INTO campus_registrations (drive_id, candidate_id, track, language, pattern_code, stage, eligibility, consented_at)
       VALUES ($1, $2, $3, $4, $5, 'registered', $6, now()) RETURNING id`,
      [d.id, cand.id, body.track, language, patternCodeFor(body.track, language), elig.results],
    );
    await t.q(`INSERT INTO campus_stage_history (registration_id, from_stage, to_stage, reason) VALUES ($1, NULL, 'registered', 'Registration submitted')`, [reg.id]);
    const failed = elig.results.find((x) => !x.pass);
    await setStage(t, reg.id, elig.eligible ? 'eligible' : 'ineligible', null, elig.eligible ? 'Automatic eligibility check' : failed!.message);
    await t.q(`INSERT INTO consents (candidate_id, purpose, text, granted) VALUES ($1, 'data_use', $2, true), ($1, 'communications', $3, $4)`, [
      cand.id,
      `I agree that ${tenant.name} may use my details to run ${d.name}.`,
      'I agree to receive messages about this drive by email, SMS and WhatsApp.',
      body.consents.communications,
    ]);
    const trackLabel = body.track === 'technical' ? `Technical, ${language === 'python' ? 'Python' : 'Java'}` : 'Marketing';
    await notifyCandidate(t, { candidateId: cand.id, driveId: d.id, template: 'registration_received', vars: { drive: d.name, candidateId: cand.candidate_code, track: trackLabel } });
    await notifyCandidate(t, { candidateId: cand.id, driveId: d.id, template: elig.eligible ? 'eligible' : 'ineligible', vars: { drive: d.name, rule: failed?.message } });
    return { candidateId: cand.candidate_code, eligible: elig.eligible, eligibility: elig.results };
  });
  res.status(201).json(out);
});

// Live eligibility check for the wizard (no data stored).
r.post('/public/campus/eligibility', async (req, res) => {
  const body = parse(academicSchema.extend({ driveSlug: z.string() }), req.body);
  const tenant = tenantOf(req);
  const out = await withTenant(tenant.id, async (t) => eligibilityFor(t, (await loadPublishedDrive(t, body.driveSlug)).d, body));
  res.json(out);
});

// ---------- admit card verification at the lab door ----------
r.get('/public/campus/admit-cards/verify/:token', async (req, res) => {
  const tok = verify<{ k: string; tid: string; scid: string }>(req.params.token);
  if (!tok || tok.k !== 'admit') throw notFound('Admit card not recognised');
  const out = await withTenant(tok.tid, async (t) => {
    const row = await t.one(
      `SELECT sc.superseded_at, sc.admit_snapshot, s.status AS session_status, s.window_end, c.photo_document_id
       FROM campus_session_candidates sc JOIN campus_sessions s ON s.id = sc.session_id
       JOIN campus_registrations r ON r.id = sc.registration_id JOIN campus_candidates c ON c.id = r.candidate_id WHERE sc.id = $1`,
      [tok.scid],
    );
    if (!row) throw notFound('Admit card not recognised');
    const current = !row.superseded_at && row.session_status !== 'closed';
    return { current, reason: row.superseded_at ? 'Replaced by a newer card' : row.session_status === 'closed' ? 'Session closed' : null, card: row.admit_snapshot, photoUrl: documentUrl(tok.tid, row.photo_document_id) };
  });
  res.json(out);
});

// ---------- files (signed, short-lived) ----------
r.get('/files/:token', async (req, res) => {
  const tok = verify<{ k: string; tid: string; did: string }>(req.params.token);
  if (!tok || tok.k !== 'file') throw notFound('Link expired');
  const doc = await withTenant(tok.tid, (t) => readDocument(t, tok.did));
  if (!doc) throw notFound('File not found');
  res.setHeader('Content-Type', doc.mime);
  res.setHeader('Content-Disposition', `inline; filename="${doc.filename.replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.send(doc.bytes);
});

// ---------- sign-in ----------
const DUMMY_HASH = hashPassword(randomToken());
r.post('/auth/login', async (req, res) => {
  const body = parse(z.object({ email: z.string().trim().toLowerCase(), password: z.string().min(1) }), req.body);
  const tenant = tenantOf(req);
  const user = await withTenant(tenant.id, (t) => t.one('SELECT id, name, password_hash, roles, active FROM users WHERE lower(email) = $1', [body.email]));
  // Admins are never told "too many tries" (product decision); everyone else is limited.
  if (!(user?.active && user.roles.includes('campus_admin'))) {
    limit(`login:${body.email}`, 10, 15 * 60_000);
    limit(`login:ip:${req.ip}`, 50, 15 * 60_000);
  }
  // Hash even for an unknown email, so the answer takes as long whether or not the account exists.
  if (!user?.active || !(await checkPassword(body.password, user?.password_hash ?? DUMMY_HASH)) || !user.roles.some((x: string) => APP_ACCEPTS.console.includes(x))) {
    throw new HttpError(401, 'invalid_credentials', 'Email or password is wrong');
  }
  await withTenant(tenant.id, async (t) => { await t.q('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]); await audit(t, user.id, 'auth.login', 'user', user.id); });
  res.json({ accessToken: sign({ k: 'user', tid: tenant.id, sub: user.id }, 12 * 3600) });
});

r.post('/auth/otp/request', async (req, res) => {
  const body = parse(z.object({ mobile: mobileSchema }), req.body);
  const tenant = tenantOf(req);
  limit(`otp:m:${body.mobile}`, 5, 15 * 60_000);
  limit(`otp:ip:${req.ip}`, 150, 15 * 60_000);
  const code = await withTenant(tenant.id, async (t) => {
    const u = await t.one(`SELECT id FROM users WHERE mobile = $1 AND 'candidate' = ANY(roles) AND active`, [body.mobile]);
    return u ? createOtp(t, body.mobile, 'portal_signin') : null;
  });
  if (code) void dispatchQueued(20).catch(() => {});
  // Same answer whether or not the number is registered.
  res.json({ sent: true, ...(config.devOtp && code ? { devCode: code } : {}) });
});

r.post('/auth/otp/verify', async (req, res) => {
  const body = parse(z.object({ mobile: mobileSchema, code: z.string().min(4).max(8) }), req.body);
  const tenant = tenantOf(req);
  const user = await withTenant(tenant.id, async (t) => {
    if (!(await checkOtp(t, body.mobile, 'portal_signin', body.code))) return null;
    return t.one(`SELECT id FROM users WHERE mobile = $1 AND 'candidate' = ANY(roles) AND active`, [body.mobile]);
  });
  if (!user) throw badRequest('otp_invalid', 'That code is wrong or has expired');
  res.json({ accessToken: sign({ k: 'user', tid: tenant.id, sub: user.id }, 7 * 24 * 3600) });
});

r.get('/auth/me', (req, res) => {
  if (!req.p) throw new HttpError(401, 'unauthenticated', 'Sign in again');
  const t = tenantById(req.p.tenantId)!;
  res.json({ kind: req.p.kind, userId: req.p.userId, name: req.p.name, roles: req.p.roles, permissions: [...req.p.perms], tenant: { slug: t.slug, name: t.name, features: t.features } });
});

// ---------- my profile (staff) ----------
const staffOnly = (req: Request) => {
  if (!req.p || req.p.kind !== 'user' || req.p.roles.every((x) => x === 'candidate')) throw new HttpError(401, 'unauthenticated', 'Sign in again');
  return req.p;
};
const PROFILE_COLS = 'id, name, email, mobile, designation, roles, extra_permissions, last_login_at, created_at';
r.get('/auth/me/profile', async (req, res) => {
  const p = staffOnly(req);
  res.json(await withTenant(p.tenantId!, async (t) => ({
    ...(await t.one(`SELECT ${PROFILE_COLS} FROM users WHERE id = $1`, [p.userId])),
    activity: await t.q('SELECT action, entity, at FROM audit_log WHERE actor_id = $1 ORDER BY at DESC LIMIT 30', [p.userId]),
  })));
});
r.patch('/auth/me/profile', async (req, res) => {
  const p = staffOnly(req);
  const b = parse(z.object({
    name: z.string().trim().min(2, 'Enter your full name').max(80),
    mobile: mobileSchema.nullable().optional(),
    designation: z.string().trim().max(80).nullable().optional(),
  }), req.body);
  res.json(await withTenant(p.tenantId!, async (t) => {
    const u = await t.one(`UPDATE users SET name = $2, mobile = $3, designation = $4 WHERE id = $1 RETURNING ${PROFILE_COLS}`, [p.userId, b.name, b.mobile || null, b.designation || null]);
    await audit(t, p.userId!, 'profile.update', 'user', p.userId!);
    return u;
  }));
});
r.post('/auth/me/password', async (req, res) => {
  const p = staffOnly(req);
  const b = parse(z.object({ current: z.string().min(1, 'Enter your current password'), next: z.string().min(8, 'Use at least 8 characters').max(128) }), req.body);
  limit(`pw:${p.userId}`, 10, 15 * 60_000);
  await withTenant(p.tenantId!, async (t) => {
    const u = await t.one('SELECT password_hash FROM users WHERE id = $1', [p.userId]);
    if (!u?.password_hash || !(await checkPassword(b.current, u.password_hash))) throw badRequest('wrong_password', 'Your current password is wrong', { field: 'current' });
    await t.q('UPDATE users SET password_hash = $2 WHERE id = $1', [p.userId, hashPassword(b.next)]);
    await audit(t, p.userId!, 'profile.password', 'user', p.userId!);
  });
  res.json({ ok: true });
});

// ---------- live events ----------
r.get('/events', (req: Request, res: Response) => {
  if (!req.p || req.p.kind !== 'user' || !req.p.perms.has('campus-test:proctor')) throw new HttpError(401, 'unauthenticated', 'Sign in again');
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write(`event: hello\ndata: {}\n\n`);
  subscribe(req.p.tenantId, res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  res.on('close', () => clearInterval(ping));
});

