import { Router } from 'express';
import { z } from 'zod';
import type { Tx } from '../db.ts';
import { badRequest, need, needAny, notFound, parse, tx, uuid } from '../http.ts';
import { audit } from '../lib.ts';

/** Hiring years: a campus hiring season that groups its drives, set up and closed like an academic year. */
export const r = Router();

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date');
const yearSchema = z.object({
  name: z.string().trim().min(3, 'Name the year, such as Campus Hiring 2028').max(80),
  startsOn: day,
  endsOn: day,
  targetHires: z.number().int().min(1).max(100000).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
}).refine((y) => y.endsOn > y.startsOn, { message: 'The year must end after it starts', path: ['endsOn'] });

const yearOut = (y: any) => ({
  id: y.id, name: y.name, startsOn: String(y.starts_on instanceof Date ? y.starts_on.toISOString() : y.starts_on).slice(0, 10),
  endsOn: String(y.ends_on instanceof Date ? y.ends_on.toISOString() : y.ends_on).slice(0, 10), status: y.status, isCurrent: y.is_current,
  targetHires: y.target_hires, notes: y.notes, createdAt: y.created_at,
  drives: y.drives ?? 0, openDrives: y.open_drives ?? 0, registrations: y.registrations ?? 0, offers: y.offers ?? 0, accepted: y.accepted ?? 0,
});

const YEAR_COUNTS = `SELECT y.*,
  (SELECT count(*)::int FROM campus_drives d WHERE d.year_id = y.id) AS drives,
  (SELECT count(*)::int FROM campus_drives d WHERE d.year_id = y.id AND d.status <> 'closed') AS open_drives,
  (SELECT count(*)::int FROM campus_registrations g JOIN campus_drives d ON d.id = g.drive_id WHERE d.year_id = y.id) AS registrations,
  (SELECT count(*)::int FROM campus_offers o JOIN campus_registrations g ON g.id = o.registration_id JOIN campus_drives d ON d.id = g.drive_id WHERE d.year_id = y.id) AS offers,
  (SELECT count(*)::int FROM campus_offers o JOIN campus_registrations g ON g.id = o.registration_id JOIN campus_drives d ON d.id = g.drive_id WHERE d.year_id = y.id AND o.status = 'accepted') AS accepted
  FROM campus_years y`;

const getYear = async (t: Tx, id: string) => {
  const y = await t.one(`${YEAR_COUNTS} WHERE y.id = $1`, [id]);
  if (!y) throw notFound('Hiring year not found');
  return y;
};

r.get('/campus/years', needAny('campus:manage', 'campus-result:read', 'campus-candidate:read', 'campus-test:proctor', 'campus-interview:score', 'paper:generate', 'question:read'), async (req, res) => {
  res.json(await tx(req, async (t) => (await t.q(`${YEAR_COUNTS} ORDER BY y.starts_on DESC`)).map(yearOut)));
});

/**
 * Starts a new hiring year. `copyDriveIds` brings drives forward as drafts in the new year, with their colleges,
 * eligibility, tracks, interview rounds and offer templates; registrations, papers, sessions and results stay behind.
 */
r.post('/campus/years', need('campus:manage'), async (req, res) => {
  const b = parse(yearSchema.and(z.object({ copyDriveIds: z.array(uuid).max(50).default([]), makeCurrent: z.boolean().default(false) })), req.body);
  res.status(201).json(
    await tx(req, async (t) => {
      const y = await t.one('INSERT INTO campus_years (name, starts_on, ends_on, target_hires, notes) VALUES ($1, $2, $3, $4, $5) RETURNING *', [b.name, b.startsOn, b.endsOn, b.targetHires ?? null, b.notes ?? null]);
      // A season is named for the year it ends in: June 2027 to May 2028 is the 2028 season.
      const suffix = b.endsOn.slice(0, 4);
      for (const id of b.copyDriveIds) {
        const src = await t.one('SELECT * FROM campus_drives WHERE id = $1', [id]);
        if (!src) throw notFound('A drive to bring forward was not found');
        let slug = `${src.slug.replace(/-\d{4}$/, '')}-${suffix}`;
        for (let n = 2; await t.one('SELECT 1 FROM campus_drives WHERE slug = $1', [slug]); n++) slug = `${src.slug.replace(/-\d{4}(-\d+)?$/, '')}-${suffix}-${n}`;
        const d = await t.one(
          `INSERT INTO campus_drives (name, slug, description, roles, ctc_band, locations, key_dates, eligibility, tracks, duration_minutes, max_warnings,
             late_start_policy, practice_enabled, reschedule_cutoff_hours, channels, logo_document_id, year_id)
           SELECT CASE WHEN name ~ '\\d{4}' THEN regexp_replace(name, '\\d{4}', $3) ELSE name || ' ' || $3 END, $2, description, roles, ctc_band, locations, '[]', eligibility, tracks, duration_minutes, max_warnings,
             late_start_policy, practice_enabled, reschedule_cutoff_hours, channels, logo_document_id, $4
           FROM campus_drives WHERE id = $1 RETURNING id`,
          [id, slug, suffix, y.id],
        );
        await t.q('INSERT INTO campus_drive_colleges (drive_id, college_id) SELECT $2, college_id FROM campus_drive_colleges WHERE drive_id = $1', [id, d.id]);
        await t.q(`INSERT INTO campus_rounds (drive_id, track, position, name, kind, duration_minutes, mode, rubric, pass_mark, min_panel)
                   SELECT $2, track, position, name, kind, duration_minutes, mode, rubric, pass_mark, min_panel FROM campus_rounds WHERE drive_id = $1`, [id, d.id]);
        await t.q(`INSERT INTO campus_offer_templates (drive_id, role_title, ctc_annual_paise, ctc_breakup, location, probation_months, terms, deadline_days, signatory_name, signatory_title, signature_document_id, letter_source)
                   SELECT $2, role_title, ctc_annual_paise, ctc_breakup, location, probation_months, terms, deadline_days, signatory_name, signatory_title, signature_document_id, letter_source
                   FROM campus_offer_templates WHERE drive_id = $1`, [id, d.id]);
      }
      if (b.makeCurrent) await makeCurrent(t, y.id);
      await audit(t, req.p!.userId, 'year.create', 'year', y.id, { name: b.name, copied: b.copyDriveIds.length, current: b.makeCurrent });
      return yearOut(await getYear(t, y.id));
    }),
  );
});

r.patch('/campus/years/:id', need('campus:manage'), async (req, res) => {
  const b = parse(yearSchema, req.body);
  res.json(
    await tx(req, async (t) => {
      const y = await t.one('UPDATE campus_years SET name = $2, starts_on = $3, ends_on = $4, target_hires = $5, notes = $6 WHERE id = $1 RETURNING id', [parse(uuid, req.params.id), b.name, b.startsOn, b.endsOn, b.targetHires ?? null, b.notes ?? null]);
      if (!y) throw notFound('Hiring year not found');
      await audit(t, req.p!.userId, 'year.update', 'year', y.id);
      return yearOut(await getYear(t, y.id));
    }),
  );
});

async function makeCurrent(t: Tx, id: string) {
  await t.q('UPDATE campus_years SET is_current = false WHERE is_current AND id <> $1', [id]);
  await t.q(`UPDATE campus_years SET is_current = true, status = 'active' WHERE id = $1`, [id]);
}

r.post('/campus/years/:id/switch', need('campus:manage'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const y = await getYear(t, parse(uuid, req.params.id));
      if (y.status === 'archived') throw badRequest('archived', 'Reopen this year before making it current');
      await makeCurrent(t, y.id);
      await audit(t, req.p!.userId, 'year.switch', 'year', y.id);
      return yearOut(await getYear(t, y.id));
    }),
  );
});

/** Archives a year once every drive in it is closed; reopening puts it back to active. */
r.post('/campus/years/:id/archive', need('campus:manage'), async (req, res) => {
  const { archived } = parse(z.object({ archived: z.boolean().default(true) }), req.body ?? {});
  res.json(
    await tx(req, async (t) => {
      const y = await getYear(t, parse(uuid, req.params.id));
      if (archived && y.open_drives) throw badRequest('open_drives', `Close the ${y.open_drives} open drive${y.open_drives === 1 ? '' : 's'} in this year first`);
      if (archived && y.is_current) throw badRequest('current', 'Make another year current before archiving this one');
      await t.q('UPDATE campus_years SET status = $2 WHERE id = $1', [y.id, archived ? 'archived' : 'active']);
      await audit(t, req.p!.userId, archived ? 'year.archive' : 'year.reopen', 'year', y.id);
      return yearOut(await getYear(t, y.id));
    }),
  );
});

/** Where the year stands against its setup checklist: every step is counted from real rows, never guessed. */
r.get('/campus/years/:id/setup', need('campus:manage'), async (req, res) => {
  res.json(
    await tx(req, async (t) => {
      const y = await getYear(t, parse(uuid, req.params.id));
      const n = async (sql: string) => (await t.one(sql, [y.id])).n as number;
      const IN_YEAR = 'drive_id IN (SELECT id FROM campus_drives WHERE year_id = $1)';
      return {
        year: yearOut(y),
        counts: {
          colleges: await n(`SELECT count(DISTINCT college_id)::int AS n FROM campus_drive_colleges WHERE ${IN_YEAR}`),
          drives: y.drives,
          publishedDrives: await n(`SELECT count(*)::int AS n FROM campus_drives WHERE year_id = $1 AND status <> 'draft'`),
          questions: (await t.one(`SELECT count(*)::int AS n FROM questions WHERE status = 'approved'`)).n,
          papers: await n(`SELECT count(*)::int AS n FROM campus_papers WHERE ${IN_YEAR} AND status IN ('approved', 'locked')`),
          sessions: await n(`SELECT count(*)::int AS n FROM campus_sessions WHERE ${IN_YEAR}`),
          rounds: await n(`SELECT count(*)::int AS n FROM campus_rounds WHERE ${IN_YEAR}`),
          offerTemplates: await n(`SELECT count(*)::int AS n FROM campus_offer_templates WHERE ${IN_YEAR}`),
          proctors: (await t.one(`SELECT count(*)::int AS n FROM users WHERE active AND 'campus_proctor' = ANY(roles)`)).n,
          interviewers: (await t.one(`SELECT count(*)::int AS n FROM users WHERE active AND 'campus_interviewer' = ANY(roles)`)).n,
          registrations: y.registrations,
          shortlistRuns: await n(`SELECT count(*)::int AS n FROM campus_shortlist_runs WHERE ${IN_YEAR}`),
          offers: y.offers,
          accepted: y.accepted,
        },
      };
    }),
  );
});
