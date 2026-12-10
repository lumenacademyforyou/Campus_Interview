import { Router, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Tx } from '../db.ts';
import { badRequest, conflict, has, need, needAny, notFound, page, parse, tx, uuid } from '../http.ts';
import { audit, documentUrl, parseCsv, saveDocument, setStage } from '../lib.ts';
import { hashPassword, sign } from '../security.ts';
import { config } from '../config.ts';
import { notifyCandidate, fmtDate, fmtTime } from '../notify.ts';
import { DEFAULT_ROUNDS, DEFAULT_RUBRICS } from '../../../shared/rubric.ts';
import { ROLES } from '../../../shared/rbac.ts';
import { DRIVE_STATUSES } from '../../../shared/types.ts';
import { instructionsFor } from './delivery.ts';
import type { AdmitSnapshot } from '../services/pdf.ts';

export const r = Router();

// ---------- drives ----------
const programme = z.object({ degree: z.string().min(1), departments: z.array(z.string().regex(/^\d{2}$/)).optional() });
const driveSchema = z.object({
  yearId: uuid.nullable().optional(),
  name: z.string().trim().min(3).max(120),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{3,60}$/, 'Use lower-case letters, digits and hyphens'),
  description: z.string().max(4000).nullable().optional(),
  roles: z.array(z.object({ title: z.string().min(1), track: z.enum(['technical', 'marketing']).optional() })).default([]),
  ctcBand: z.string().max(80).nullable().optional(),
  locations: z.array(z.string().min(1)).default([]),
  keyDates: z.array(z.object({ label: z.string().min(1), date: z.string().min(1) })).default([]),
  registrationOpensAt: z.string().datetime({ offset: true }).nullable().optional(),
  registrationClosesAt: z.string().datetime({ offset: true }).nullable().optional(),
  eligibility: z.object({
    passingYears: z.array(z.number().int()).min(1),
    programmes: z.object({ technical: z.array(programme), marketing: z.array(programme) }),
    minPercent: z.number().min(0).max(100),
    minCgpa: z.number().min(0).max(10),
    maxActiveBacklogs: z.number().int().min(0),
  }),
  tracks: z.object({
    technical: z.object({ enabled: z.boolean(), languages: z.array(z.enum(['python', 'java'])).min(1) }),
    marketing: z.object({ enabled: z.boolean() }),
  }),
  durationMinutes: z.number().int().min(10).max(300).default(90),
  maxWarnings: z.number().int().min(0).max(5).default(2),
  lateStartPolicy: z.enum(['full_time', 'window_end']).default('full_time'),
  practiceEnabled: z.boolean().default(true),
  rescheduleCutoffHours: z.number().int().min(0).max(240).default(12),
  channels: z.object({ email: z.boolean(), sms: z.boolean(), whatsapp: z.boolean() }).default({ email: true, sms: false, whatsapp: false }),
  collegeIds: z.array(uuid).default([]),
  logo: z.object({ filename: z.string(), mime: z.string(), dataBase64: z.string() }).nullable().optional(),
});

const driveOut = (d: any, collegeIds: string[] = []) => ({
  id: d.id, yearId: d.year_id ?? null, name: d.name, slug: d.slug, description: d.description, status: d.status, roles: d.roles, ctcBand: d.ctc_band, locations: d.locations,
  keyDates: d.key_dates, registrationOpensAt: d.registration_opens_at, registrationClosesAt: d.registration_closes_at, eligibility: d.eligibility,
  tracks: d.tracks, durationMinutes: d.duration_minutes, maxWarnings: d.max_warnings, lateStartPolicy: d.late_start_policy, practiceEnabled: d.practice_enabled,
  rescheduleCutoffHours: d.reschedule_cutoff_hours, channels: d.channels, logoUrl: documentUrl(d.tenant_id, d.logo_document_id), collegeIds, createdAt: d.created_at,
});

async function setDriveColleges(t: Tx, driveId: string, ids: string[]) {
  await t.q('DELETE FROM campus_drive_colleges WHERE drive_id = $1 AND NOT (college_id = ANY($2::uuid[]))', [driveId, ids]);
  for (const id of ids) await t.q('INSERT INTO campus_drive_colleges (drive_id, college_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [driveId, id]);
}

r.get('/campus/drives', needAny('campus:manage', 'campus-result:read', 'campus-candidate:read', 'campus-test:proctor', 'campus-interview:score', 'paper:generate', 'question:read'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const rows = await t.q(
        `SELECT d.*, (SELECT count(*)::int FROM campus_registrations r WHERE r.drive_id = d.id) AS registrations
         FROM campus_drives d ORDER BY d.created_at DESC`,
      );
      return rows.map((d) => ({ ...driveOut(d), registrations: d.registrations }));
    }),
  );
});

r.get('/campus/drives/:id', needAny('campus:manage', 'campus-result:read', 'campus-candidate:read', 'campus-test:proctor', 'campus-interview:score', 'paper:generate'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const d = await t.one('SELECT * FROM campus_drives WHERE id = $1', [req.params.id]);
      if (!d) throw notFound('Drive not found');
      const ids = (await t.q('SELECT college_id FROM campus_drive_colleges WHERE drive_id = $1', [d.id])).map((x) => x.college_id);
      return driveOut(d, ids);
    }),
  );
});

r.post('/campus/drives', need('campus:manage'), async (req, res) => {
  const b = parse(driveSchema, req.body);
  res.status(201).json(
    await tx(req, async (t) => {
      const logoId = b.logo ? await saveDocument(t, 'logo', b.logo) : null;
      const d = await t.one(
        `INSERT INTO campus_drives (name, slug, description, roles, ctc_band, locations, key_dates, registration_opens_at, registration_closes_at, eligibility, tracks,
           duration_minutes, max_warnings, late_start_policy, practice_enabled, reschedule_cutoff_hours, channels, logo_document_id, year_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
           coalesce($19::uuid, (SELECT id FROM campus_years WHERE is_current))) RETURNING *`,
        [b.name, b.slug, b.description ?? null, JSON.stringify(b.roles), b.ctcBand ?? null, b.locations, JSON.stringify(b.keyDates), b.registrationOpensAt ?? null, b.registrationClosesAt ?? null,
          b.eligibility, b.tracks, b.durationMinutes, b.maxWarnings, b.lateStartPolicy, b.practiceEnabled, b.rescheduleCutoffHours, b.channels, logoId, b.yearId ?? null],
      );
      await setDriveColleges(t, d.id, b.collegeIds);
      for (const track of ['technical', 'marketing'] as const) {
        if (!b.tracks[track].enabled) continue;
        let pos = 1;
        for (const rd of DEFAULT_ROUNDS[track]) {
          await t.q('INSERT INTO campus_rounds (drive_id, track, position, name, kind, duration_minutes, rubric) VALUES ($1, $2, $3, $4, $5, $6, $7)', [d.id, track, pos++, rd.name, rd.kind, rd.duration, JSON.stringify(DEFAULT_RUBRICS[rd.kind])]);
        }
      }
      await audit(t, req.p!.userId, 'drive.create', 'drive', d.id, { name: b.name });
      return driveOut(d, b.collegeIds);
    }),
  );
});

r.patch('/campus/drives/:id', need('campus:manage'), async (req, res) => {
  const b = parse(driveSchema.partial(), req.body);
  res.json(
    await tx(req, async (t) => {
      const cur = await t.one('SELECT * FROM campus_drives WHERE id = $1 FOR UPDATE', [req.params.id]);
      if (!cur) throw notFound('Drive not found');
      const logoId = b.logo ? await saveDocument(t, 'logo', b.logo) : cur.logo_document_id;
      const v = <K extends keyof typeof b>(k: K, col: string) => (b[k] === undefined ? cur[col] : b[k]);
      const d = await t.one(
        `UPDATE campus_drives SET name = $2, slug = $3, description = $4, roles = $5, ctc_band = $6, locations = $7, key_dates = $8, registration_opens_at = $9,
           registration_closes_at = $10, eligibility = $11, tracks = $12, duration_minutes = $13, max_warnings = $14, late_start_policy = $15, practice_enabled = $16,
           reschedule_cutoff_hours = $17, channels = $18, logo_document_id = $19 WHERE id = $1 RETURNING *`,
        [cur.id, v('name', 'name'), v('slug', 'slug'), v('description', 'description'), JSON.stringify(v('roles', 'roles')), v('ctcBand', 'ctc_band'), v('locations', 'locations'),
          JSON.stringify(v('keyDates', 'key_dates')), v('registrationOpensAt', 'registration_opens_at'), v('registrationClosesAt', 'registration_closes_at'), v('eligibility', 'eligibility'),
          v('tracks', 'tracks'), v('durationMinutes', 'duration_minutes'), v('maxWarnings', 'max_warnings'), v('lateStartPolicy', 'late_start_policy'), v('practiceEnabled', 'practice_enabled'),
          v('rescheduleCutoffHours', 'reschedule_cutoff_hours'), v('channels', 'channels'), logoId],
      );
      if (b.collegeIds) await setDriveColleges(t, d.id, b.collegeIds);
      if (b.yearId !== undefined) Object.assign(d, await t.one('UPDATE campus_drives SET year_id = $2 WHERE id = $1 RETURNING year_id', [d.id, b.yearId]));
      await audit(t, req.p!.userId, 'drive.update', 'drive', d.id, { fields: Object.keys(b) });
      const ids = (await t.q('SELECT college_id FROM campus_drive_colleges WHERE drive_id = $1', [d.id])).map((x) => x.college_id);
      return driveOut(d, ids);
    }),
  );
});

async function setDriveStatus(req: Request, status: string) {
  return tx(req, async (t) => {
    const d = await t.one('SELECT * FROM campus_drives WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!d) throw notFound('Drive not found');
    if (status === 'registration_open') {
      const n = (await t.one('SELECT count(*)::int AS n FROM campus_drive_colleges WHERE drive_id = $1', [d.id])).n;
      if (!n) throw badRequest('no_colleges', 'Add at least one college before publishing');
      if (!d.tracks.technical?.enabled && !d.tracks.marketing?.enabled) throw badRequest('no_tracks', 'Enable at least one track');
    }
    await t.q(`UPDATE campus_drives SET status = $2, closed_at = CASE WHEN $2 = 'closed' THEN now() ELSE closed_at END WHERE id = $1`, [d.id, status]);
    await audit(t, req.p!.userId, 'drive.status', 'drive', d.id, { from: d.status, to: status });
    return { id: d.id, status };
  });
}
r.post('/campus/drives/:id/publish', need('campus:manage'), async (req, res) => res.json(await setDriveStatus(req, 'registration_open')));
r.post('/campus/drives/:id/close', need('campus:manage'), async (req, res) => res.json(await setDriveStatus(req, 'closed')));
r.post('/campus/drives/:id/status', need('campus:manage'), async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(DRIVE_STATUSES) }), req.body);
  res.json(await setDriveStatus(req, status));
});

// ---------- colleges and departments ----------
const collegeSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3}$/, 'Code is three upper-case letters or digits'),
  name: z.string().trim().min(2).max(200),
  city: z.string().trim().max(80).nullable().optional(),
  state: z.string().trim().max(80).nullable().optional(),
  tpoName: z.string().trim().max(120).nullable().optional(),
  tpoEmail: z.string().trim().email().nullable().optional().or(z.literal('').transform(() => null)),
  tpoPhone: z.string().trim().max(20).nullable().optional(),
  active: z.boolean().default(true),
});
const collegeOut = (c: any) => ({ id: c.id, code: c.code, name: c.name, city: c.city, state: c.state, tpoName: c.tpo_name, tpoEmail: c.tpo_email, tpoPhone: c.tpo_phone, active: c.active });

r.get('/campus/colleges', needAny('campus:manage', 'campus-candidate:read', 'campus-result:read'), async (req, res) => {
  res.json(await tx(req, async (t) => (await t.q('SELECT * FROM campus_colleges ORDER BY name')).map(collegeOut)));
});
r.post('/campus/colleges', need('campus:manage'), async (req, res) => {
  const b = parse(collegeSchema, req.body);
  res.status(201).json(
    await tx(req, async (t) => {
      const c = await t.one('INSERT INTO campus_colleges (code, name, city, state, tpo_name, tpo_email, tpo_phone, active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *', [b.code, b.name, b.city ?? null, b.state ?? null, b.tpoName ?? null, b.tpoEmail ?? null, b.tpoPhone ?? null, b.active]);
      await audit(t, req.p!.userId, 'college.create', 'college', c.id, { code: b.code });
      return collegeOut(c);
    }),
  );
});
r.patch('/campus/colleges/:id', need('campus:manage'), async (req, res) => {
  const b = parse(collegeSchema, req.body);
  res.json(
    await tx(req, async (t) => {
      const c = await t.one('UPDATE campus_colleges SET code = $2, name = $3, city = $4, state = $5, tpo_name = $6, tpo_email = $7, tpo_phone = $8, active = $9 WHERE id = $1 RETURNING *', [req.params.id, b.code, b.name, b.city ?? null, b.state ?? null, b.tpoName ?? null, b.tpoEmail ?? null, b.tpoPhone ?? null, b.active]);
      if (!c) throw notFound('College not found');
      await audit(t, req.p!.userId, 'college.update', 'college', c.id);
      return collegeOut(c);
    }),
  );
});

/** CSV import: preview with row errors first, then commit (dryRun false). Columns: code,name,city,state,tpo_name,tpo_email,tpo_phone */
r.post('/campus/colleges/import', need('campus:manage'), async (req, res) => {
  const { csv, dryRun } = parse(z.object({ csv: z.string().min(1).max(2_000_000), dryRun: z.boolean().default(true) }), req.body);
  const rows = parseCsv(csv);
  res.json(
    await tx(req, async (t) => {
      const existing = new Set((await t.q('SELECT code FROM campus_colleges')).map((x) => x.code));
      const seen = new Set<string>();
      const errors: { row: number; message: string }[] = [];
      const valid: z.infer<typeof collegeSchema>[] = [];
      rows.forEach((row, i) => {
        const p = collegeSchema.safeParse({ code: row.code, name: row.name, city: row.city || null, state: row.state || null, tpoName: row.tpo_name || null, tpoEmail: row.tpo_email || null, tpoPhone: row.tpo_phone || null });
        if (!p.success) return errors.push({ row: i + 2, message: p.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') });
        if (existing.has(p.data.code) || seen.has(p.data.code)) return errors.push({ row: i + 2, message: `Code ${p.data.code} already exists` });
        seen.add(p.data.code);
        valid.push(p.data);
      });
      if (dryRun || errors.length) return { dryRun: true, valid: valid.length, errors, preview: valid.slice(0, 20) };
      for (const b of valid) await t.q('INSERT INTO campus_colleges (code, name, city, state, tpo_name, tpo_email, tpo_phone) VALUES ($1, $2, $3, $4, $5, $6, $7)', [b.code, b.name, b.city, b.state, b.tpoName, b.tpoEmail, b.tpoPhone]);
      await audit(t, req.p!.userId, 'college.import', 'college', null, { count: valid.length });
      return { dryRun: false, created: valid.length, errors: [] };
    }),
  );
});

const deptSchema = z.object({ code: z.string().trim().regex(/^\d{2}$/, 'Code is two digits'), name: z.string().trim().min(2).max(120) });
r.get('/campus/departments', needAny('campus:manage', 'campus-candidate:read', 'campus-result:read'), async (req, res) => {
  res.json(await tx(req, (t) => t.q('SELECT id, code, name FROM campus_departments ORDER BY code')));
});
r.post('/campus/departments', need('campus:manage'), async (req, res) => {
  const b = parse(deptSchema, req.body);
  res.status(201).json(await tx(req, (t) => t.one('INSERT INTO campus_departments (code, name) VALUES ($1, $2) RETURNING id, code, name', [b.code, b.name])));
});
r.patch('/campus/departments/:id', need('campus:manage'), async (req, res) => {
  const b = parse(deptSchema, req.body);
  res.json(await tx(req, (t) => t.one('UPDATE campus_departments SET code = $2, name = $3 WHERE id = $1 RETURNING id, code, name', [req.params.id, b.code, b.name])));
});

// ---------- staff ----------
const staffRoles = Object.keys(ROLES).filter((x) => x !== 'candidate') as [string, ...string[]];
r.get('/campus/staff', needAny('staff:manage', 'campus:manage', 'campus-interview:manage'), async (req, res) => {
  res.json(await tx(req, (t) => t.q(`SELECT id, name, email, mobile, designation, roles, extra_permissions, active, last_login_at FROM users WHERE NOT ('candidate' = ANY(roles)) ORDER BY name`)));
});
r.get('/campus/staff/:id/activity', need('staff:manage'), async (req, res) => {
  res.json(await tx(req, (t) => t.q('SELECT action, entity, entity_id, at FROM audit_log WHERE actor_id = $1 ORDER BY at DESC LIMIT 50', [parse(uuid, req.params.id)])));
});
r.post('/campus/staff', need('staff:manage'), async (req, res) => {
  const b = parse(z.object({ name: z.string().min(2), email: z.string().email().toLowerCase(), password: z.string().min(8), roles: z.array(z.enum(staffRoles)).min(1), extraPermissions: z.array(z.string()).default([]), designation: z.string().trim().max(80).nullable().optional() }), req.body);
  res.status(201).json(
    await tx(req, async (t) => {
      const u = await t.one('INSERT INTO users (name, email, password_hash, roles, extra_permissions, designation) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, name, email, designation, roles, extra_permissions, active', [b.name, b.email, hashPassword(b.password), b.roles, b.extraPermissions, b.designation || null]);
      await audit(t, req.p!.userId, 'staff.create', 'user', u.id, { roles: b.roles, extra: b.extraPermissions });
      return u;
    }),
  );
});
r.patch('/campus/staff/:id', need('staff:manage'), async (req, res) => {
  const b = parse(z.object({ roles: z.array(z.enum(staffRoles)).min(1).optional(), extraPermissions: z.array(z.string()).optional(), active: z.boolean().optional(), password: z.string().min(8).optional(), name: z.string().trim().min(2).max(80).optional(), designation: z.string().trim().max(80).nullable().optional() }), req.body);
  res.json(
    await tx(req, async (t) => {
      const u = await t.one(
        `UPDATE users SET roles = coalesce($2, roles), extra_permissions = coalesce($3, extra_permissions), active = coalesce($4, active), password_hash = coalesce($5, password_hash),
           name = coalesce($6, name), designation = CASE WHEN $7::boolean THEN $8 ELSE designation END
         WHERE id = $1 AND NOT ('candidate' = ANY(roles)) RETURNING id, name, email, designation, roles, extra_permissions, active, last_login_at`,
        [req.params.id, b.roles ?? null, b.extraPermissions ?? null, b.active ?? null, b.password ? hashPassword(b.password) : null, b.name ?? null, b.designation !== undefined, b.designation || null],
      );
      if (!u) throw notFound('Staff member not found');
      await audit(t, req.p!.userId, 'staff.update', 'user', u.id, { roles: b.roles, extra: b.extraPermissions, active: b.active, password: !!b.password });
      return u;
    }),
  );
});

// ---------- settings and audit ----------
r.get('/campus/settings', need('campus:manage'), async (req, res) => {
  res.json(await tx(req, async (t) => (await t.one('SELECT settings FROM tenants WHERE id = $1', [t.tenantId])).settings));
});
r.get('/campus/audit', need('audit:read'), async (req, res) => {
  const { limit, offset } = page(req);
  res.json(
    await tx(req, (t) =>
      t.q(
        `SELECT a.id, a.action, a.entity, a.entity_id, a.detail, a.at, u.name AS actor FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
         WHERE ($3::text IS NULL OR a.action LIKE $3 || '%') ORDER BY a.at DESC LIMIT $1 OFFSET $2`,
        [limit, offset, (req.query.action as string) || null],
      ),
    ),
  );
});

// ---------- overview ----------
r.get('/campus/drives/:id/overview', needAny('campus:manage', 'campus-result:read'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const id = req.params.id;
      const stages = Object.fromEntries((await t.q('SELECT stage, count(*)::int AS n FROM campus_registrations WHERE drive_id = $1 GROUP BY stage', [id])).map((x) => [x.stage, x.n]));
      const sessions = await t.q(
        `SELECT s.id, s.name, s.window_start, s.window_end, s.venue,
                (SELECT count(*)::int FROM campus_session_candidates sc WHERE sc.session_id = s.id AND sc.superseded_at IS NULL) AS assigned,
                (SELECT count(*)::int FROM campus_attempts a WHERE a.session_id = s.id AND a.status = 'in_progress') AS in_progress,
                (SELECT count(*)::int FROM campus_attempts a WHERE a.session_id = s.id AND a.status = 'submitted') AS submitted,
                (SELECT count(*)::int FROM campus_session_proctors p WHERE p.session_id = s.id) AS proctors
         FROM campus_sessions s WHERE s.drive_id = $1 AND s.window_end > now() - interval '12 hours' AND s.window_start < now() + interval '36 hours' ORDER BY s.window_start`,
        [id],
      );
      const alerts: { tone: string; text: string }[] = [];
      const inReview = (await t.one(`SELECT count(*)::int AS n FROM questions WHERE status = 'in_review'`)).n;
      if (inReview) alerts.push({ tone: 'amber', text: `${inReview} question${inReview === 1 ? '' : 's'} awaiting review` });
      const unlocked = (await t.one(`SELECT count(*)::int AS n FROM campus_papers WHERE drive_id = $1 AND status <> 'locked' AND NOT is_practice`, [id])).n;
      if (unlocked) alerts.push({ tone: 'amber', text: `${unlocked} paper${unlocked === 1 ? '' : 's'} not locked` });
      for (const s of sessions) if (!s.proctors && new Date(s.window_start).getTime() - Date.now() < 86400_000) alerts.push({ tone: 'red', text: `${s.name} starts within 24 hours without proctors` });
      const noPanel = (await t.one(`SELECT count(*)::int AS n FROM campus_slots s JOIN campus_rounds r ON r.id = s.round_id WHERE r.drive_id = $1 AND s.starts_at > now() AND NOT EXISTS (SELECT 1 FROM campus_slot_panelists p WHERE p.slot_id = s.id)`, [id])).n;
      if (noPanel) alerts.push({ tone: 'amber', text: `${noPanel} interview slot${noPanel === 1 ? '' : 's'} without panelists` });
      const live = sessions.some((s) => new Date(s.window_start) <= new Date() && new Date(s.window_end) >= new Date());
      if (live) alerts.unshift({ tone: 'red', text: 'A test session is live. Do not deploy until it ends.' });
      return { stages, sessions, alerts };
    }),
  );
});

// ---------- candidates ----------
/** Proctors (without campus:manage) see only candidates in sessions they're assigned to (scope rule, §3). */
export function proctorScope(req: Request, sessionCol = 'sc.session_id') {
  return has(req, 'campus:manage') ? 'TRUE' : `EXISTS (SELECT 1 FROM campus_session_proctors sp WHERE sp.session_id = ${sessionCol} AND sp.user_id = '${req.p!.userId}')`;
}

r.get('/campus/drives/:id/candidates', need('campus-candidate:read'), async (req, res) => {
  const f = req.query as Record<string, string | undefined>;
  res.json(
    await tx(req, (t) =>
      t.q(
        `SELECT r.id, r.track, r.language, r.stage, r.eligibility, r.eligibility_override_reason, r.created_at, c.candidate_code, c.full_name, c.email, c.mobile, c.degree,
                c.passing_year, c.aggregate_value::float8 AS aggregate_value, c.aggregate_scale, col.id AS college_id, col.name AS college, dep.code AS department_code, dep.name AS department,
                sc.session_id, s.name AS session_name
         FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id
         JOIN campus_colleges col ON col.id = c.college_id JOIN campus_departments dep ON dep.id = c.department_id
         LEFT JOIN campus_session_candidates sc ON sc.registration_id = r.id AND sc.superseded_at IS NULL
         LEFT JOIN campus_sessions s ON s.id = sc.session_id
         WHERE r.drive_id = $1 AND ${has(req, 'campus:manage') ? 'TRUE' : `sc.session_id IS NOT NULL AND ${proctorScope(req)}`}
           AND ($2::uuid IS NULL OR c.college_id = $2) AND ($3::uuid IS NULL OR c.department_id = $3) AND ($4::text IS NULL OR r.track = $4)
           AND ($5::text IS NULL OR r.language = $5) AND ($6::text IS NULL OR r.stage = $6) AND ($7::uuid IS NULL OR sc.session_id = $7)
           AND ($8::text IS NULL OR c.full_name ILIKE '%' || $8 || '%' OR c.candidate_code ILIKE '%' || $8 || '%' OR c.email ILIKE '%' || $8 || '%')
         ORDER BY c.candidate_code LIMIT 5000`,
        [req.params.id, f.college || null, f.department || null, f.track || null, f.language || null, f.stage || null, f.session || null, f.q || null],
      ),
    ),
  );
});

r.get('/campus/registrations/:id', need('campus-candidate:read'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const reg = await t.one(
        `SELECT r.*, c.candidate_code, c.full_name, c.email, c.mobile, to_char(c.date_of_birth, 'YYYY-MM-DD') AS dob, c.gender, c.degree, c.passing_year,
                c.aggregate_value::float8 AS aggregate_value, c.aggregate_scale, c.active_backlogs, c.photo_document_id, c.resume_document_id,
                col.name AS college, dep.name AS department, d.name AS drive_name
         FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id JOIN campus_colleges col ON col.id = c.college_id
         JOIN campus_departments dep ON dep.id = c.department_id JOIN campus_drives d ON d.id = r.drive_id WHERE r.id = $1`,
        [req.params.id],
      );
      if (!reg) throw notFound('Registration not found');
      if (!has(req, 'campus:manage')) {
        const ok = await t.one(`SELECT 1 FROM campus_session_candidates sc WHERE sc.registration_id = $1 AND ${proctorScope(req)}`, [reg.id]);
        if (!ok) throw notFound('Registration not found');
      }
      const history = await t.q('SELECT h.from_stage, h.to_stage, h.reason, h.at, u.name AS by FROM campus_stage_history h LEFT JOIN users u ON u.id = h.by_user_id WHERE h.registration_id = $1 ORDER BY h.at', [reg.id]);
      const attempts = await t.q(
        `SELECT a.id, a.status, a.submit_reason, a.started_at, a.deadline_at, a.submitted_at, a.warnings_used, a.max_warnings, a.user_agent, a.screen, s.name AS session,
                res.total_display::float8 AS total, res.sections
         FROM campus_attempts a LEFT JOIN campus_sessions s ON s.id = a.session_id LEFT JOIN campus_attempt_results res ON res.attempt_id = a.id
         WHERE a.registration_id = $1 AND NOT a.is_practice ORDER BY a.started_at`,
        [reg.id],
      );
      const canScores = has(req, 'campus-result:read');
      for (const a of attempts) {
        a.events = await t.q('SELECT e.kind, e.client_at, e.server_at, e.detail, e.counted, e.reason, u.name AS by FROM campus_attempt_events e LEFT JOIN users u ON u.id = e.by_user_id WHERE e.attempt_id = $1 ORDER BY e.server_at', [a.id]);
        if (!canScores) delete a.total, delete a.sections;
      }
      const sessions = await t.q('SELECT sc.id, s.name, s.window_start, sc.superseded_at, sc.serial FROM campus_session_candidates sc JOIN campus_sessions s ON s.id = sc.session_id WHERE sc.registration_id = $1 ORDER BY sc.created_at', [reg.id]);
      const bookings = await t.q(
        `SELECT b.id, b.status, rd.name AS round, s.starts_at, s.mode, s.room,
                (SELECT json_agg(json_build_object('interviewer', u.name, 'weighted', sc.weighted, 'recommendation', sc.recommendation, 'comments', sc.comments)) FROM campus_scorecards sc JOIN users u ON u.id = sc.interviewer_id WHERE sc.booking_id = b.id) AS scorecards
         FROM campus_bookings b JOIN campus_rounds rd ON rd.id = b.round_id JOIN campus_slots s ON s.id = b.slot_id WHERE b.registration_id = $1 ORDER BY s.starts_at`,
        [reg.id],
      );
      const decisions = await t.q('SELECT d.outcome, d.panel_mean::float8 AS panel_mean, d.suggested, d.reason, d.at, rd.name AS round FROM campus_round_decisions d JOIN campus_rounds rd ON rd.id = d.round_id WHERE d.registration_id = $1', [reg.id]);
      const offers = await t.q('SELECT id, number, version, status, issued_at, deadline_at, responded_at, superseded_at, decline_reason, withdraw_reason FROM campus_offers WHERE registration_id = $1 ORDER BY created_at', [reg.id]);
      const notifications = await t.q('SELECT channel, template, subject, status, created_at FROM notifications WHERE candidate_id = $1 ORDER BY created_at DESC LIMIT 100', [reg.candidate_id]);
      const auditRows = await t.q(`SELECT a.action, a.detail, a.at, u.name AS actor FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id WHERE a.entity_id = $1 OR a.entity_id = ANY($2::text[]) ORDER BY a.at DESC LIMIT 100`, [reg.id, attempts.map((a) => a.id)]);
      return {
        registration: { id: reg.id, track: reg.track, language: reg.language, stage: reg.stage, eligibility: reg.eligibility, overrideReason: reg.eligibility_override_reason, drive: reg.drive_name, createdAt: reg.created_at, violationsCleared: reg.violations_cleared },
        candidate: { candidateId: reg.candidate_code, name: reg.full_name, email: reg.email, mobile: reg.mobile, dob: reg.dob, gender: reg.gender, degree: reg.degree, passingYear: reg.passing_year, aggregate: reg.aggregate_value, scale: reg.aggregate_scale, backlogs: reg.active_backlogs, college: reg.college, department: reg.department, photoUrl: documentUrl(t.tenantId, reg.photo_document_id), resumeUrl: documentUrl(t.tenantId, reg.resume_document_id) },
        history, attempts, sessions, bookings, decisions, offers, notifications, audit: auditRows,
      };
    }),
  );
});

export async function buildAdmitSnapshot(t: Tx, registrationId: string, sessionId: string, serial: number): Promise<AdmitSnapshot> {
  const row = await t.one(
    `SELECT c.full_name, c.candidate_code, r.track, r.language, d.name AS drive, d.duration_minutes, d.max_warnings, s.name AS session, s.window_start, s.window_end, s.venue, tn.name AS tenant
     FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id JOIN campus_drives d ON d.id = r.drive_id
     JOIN campus_sessions s ON s.id = $2 JOIN tenants tn ON tn.id = r.tenant_id WHERE r.id = $1`,
    [registrationId, sessionId],
  );
  return {
    serial, tenantName: row.tenant, drive: row.drive, candidateName: row.full_name, candidateCode: row.candidate_code, track: row.track, language: row.language,
    sessionName: row.session, windowStart: new Date(row.window_start).toISOString(), windowEnd: new Date(row.window_end).toISOString(),
    reportingAt: new Date(new Date(row.window_start).getTime() - 30 * 60_000).toISOString(), venue: row.venue,
    instructions: ['Report 30 minutes before the window opens with this card and your college ID.', 'Phones must be switched off and handed in at the lab door.', 'The proctor reads out the session code at the start time.', ...instructionsFor(row.duration_minutes, row.max_warnings).slice(0, 2)],
  };
}

/** Assigns registrations to a session and issues the admit card (§5: eligible → scheduled). */
export async function assignToSession(t: Tx, registrationIds: string[], sessionId: string, byUserId: string) {
  const s = await t.one('SELECT * FROM campus_sessions WHERE id = $1 FOR UPDATE', [sessionId]);
  if (!s) throw notFound('Session not found');
  if (s.status === 'closed') throw conflict('session_closed', 'That session is closed');
  const current = (await t.one('SELECT count(*)::int AS n FROM campus_session_candidates WHERE session_id = $1 AND superseded_at IS NULL', [sessionId])).n;
  let added = 0;
  const skipped: { id: string; reason: string }[] = [];
  for (const id of registrationIds) {
    const reg = await t.one('SELECT r.id, r.stage, r.candidate_id, r.drive_id FROM campus_registrations r WHERE r.id = $1', [id]);
    if (!reg || reg.drive_id !== s.drive_id) { skipped.push({ id, reason: 'Not in this drive' }); continue; }
    if (!['eligible', 'scheduled', 'absent'].includes(reg.stage)) { skipped.push({ id, reason: `Stage is ${reg.stage}` }); continue; }
    const live = await t.one(`SELECT 1 FROM campus_attempts WHERE registration_id = $1 AND NOT is_practice AND status = 'in_progress'`, [id]);
    if (live) { skipped.push({ id, reason: 'Test in progress' }); continue; }
    const existing = await t.one('SELECT session_id FROM campus_session_candidates WHERE registration_id = $1 AND superseded_at IS NULL', [id]);
    if (existing?.session_id === sessionId) { skipped.push({ id, reason: 'Already in this session' }); continue; }
    if (s.capacity && current + added >= s.capacity) { skipped.push({ id, reason: 'Session is full' }); continue; }
    if (existing) await t.q('UPDATE campus_session_candidates SET superseded_at = now() WHERE registration_id = $1 AND superseded_at IS NULL', [id]);
    const scId = randomUUID();
    const serial = (await t.one(`SELECT coalesce(max(serial), 0) + 1 AS n FROM campus_session_candidates`)).n;
    const snap = await buildAdmitSnapshot(t, id, sessionId, serial);
    await t.q('INSERT INTO campus_session_candidates (id, session_id, registration_id, admit_card_token, admit_snapshot, serial) VALUES ($1, $2, $3, $4, $5, $6)', [scId, sessionId, id, sign({ k: 'admit', tid: t.tenantId, scid: scId }, 365 * 86400), snap, serial]);
    await setStage(t, id, 'scheduled', byUserId, `Assigned to ${s.name}`);
    await notifyCandidate(t, { candidateId: reg.candidate_id, driveId: reg.drive_id, template: 'admit_card', vars: { date: fmtDate(s.window_start), time: fmtTime(snap.reportingAt), venue: s.venue ?? 'the venue on your card' }, link: '/campus/admit-card', dedupeKey: `admit:${scId}` });
    added++;
  }
  return { added, skipped };
}

r.post('/campus/registrations/bulk', need('campus-candidate:manage'), async (req, res) => {
  const b = parse(
    z.discriminatedUnion('action', [
      z.object({ action: z.literal('eligible'), ids: z.array(uuid).min(1), reason: z.string().min(3) }),
      z.object({ action: z.literal('ineligible'), ids: z.array(uuid).min(1), reason: z.string().min(3) }),
      z.object({ action: z.literal('assign_session'), ids: z.array(uuid).min(1), sessionId: uuid }),
      z.object({ action: z.literal('message'), ids: z.array(uuid).min(1), subject: z.string().min(1).max(200), body: z.string().min(1).max(2000) }),
      z.object({ action: z.literal('clear_violations'), ids: z.array(uuid).min(1), reason: z.string().min(3) }),
    ]),
    req.body,
  );
  res.json(
    await tx(req, async (t) => {
      if (b.action === 'assign_session') return assignToSession(t, b.ids, b.sessionId, req.p!.userId!);
      let done = 0;
      for (const id of b.ids) {
        const reg = await t.one('SELECT id, stage, candidate_id, drive_id FROM campus_registrations WHERE id = $1', [id]);
        if (!reg) continue;
        if (b.action === 'message') {
          await notifyCandidate(t, { candidateId: reg.candidate_id, driveId: reg.drive_id, template: 'message', vars: { subject: b.subject, body: b.body } });
        } else if (b.action === 'clear_violations') {
          await t.q('UPDATE campus_registrations SET violations_cleared = true WHERE id = $1', [id]);
          await audit(t, req.p!.userId, 'registration.clear_violations', 'registration', id, { reason: b.reason });
        } else {
          if (!['registered', 'eligible', 'ineligible'].includes(reg.stage)) continue;
          await t.q('UPDATE campus_registrations SET eligibility_override_reason = $2 WHERE id = $1', [id, b.reason]);
          await setStage(t, id, b.action, req.p!.userId, `Override: ${b.reason}`);
          await audit(t, req.p!.userId, 'registration.eligibility_override', 'registration', id, { to: b.action, reason: b.reason });
          const drive = await t.one('SELECT name FROM campus_drives WHERE id = $1', [reg.drive_id]);
          await notifyCandidate(t, { candidateId: reg.candidate_id, driveId: reg.drive_id, template: b.action, vars: { drive: drive.name, rule: b.reason } });
        }
        done++;
      }
      return { done };
    }),
  );
});

