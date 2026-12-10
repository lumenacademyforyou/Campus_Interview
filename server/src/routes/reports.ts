import { Router } from 'express';
import { z } from 'zod';
import { forbidden, has, need, tx } from '../http.ts';
import { audit } from '../lib.ts';
import { driveResults } from './admin-testing.ts';
import { discrimination, histogram, mean, median, round2, stdDev } from '../../../shared/stats.ts';
import { outcomeOf } from '../../../shared/marking.ts';

export const r = Router();

const FUNNEL = ['registered', 'eligible', 'scheduled', 'tested', 'shortlisted', 'interviewing', 'selected', 'offered', 'accepted'] as const;

r.get('/campus/drives/:id/reports/:report', need('campus-result:read'), async (req, res) => {
  const report = z.enum(['funnel', 'college', 'distributions', 'questions', 'proctoring', 'calibration', 'time_to_offer']).parse(req.params.report);
  const f = req.query as Record<string, string | undefined>;
  const driveId = req.params.id;
  const filter = `r.drive_id = $1 AND ($2::text IS NULL OR r.track = $2) AND ($3::uuid IS NULL OR c.college_id = $3) AND ($4::uuid IS NULL OR c.department_id = $4)`;
  const args = [driveId, f.track || null, f.college || null, f.department || null];
  res.json(
    await tx(req, async (t) => {
      if (report === 'funnel' || report === 'college') {
        const rows = await t.q(
          `SELECT r.id, col.id AS college_id, col.name AS college, array_agg(DISTINCT h.to_stage) AS reached
           FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id JOIN campus_colleges col ON col.id = c.college_id
           JOIN campus_stage_history h ON h.registration_id = r.id WHERE ${filter} GROUP BY r.id, col.id, col.name`,
          args,
        );
        const interviewed = await t.q(
          `SELECT rd.name, rd.track, rd.position, count(DISTINCT b.registration_id)::int AS n FROM campus_bookings b JOIN campus_rounds rd ON rd.id = b.round_id
           JOIN campus_registrations r ON r.id = b.registration_id JOIN campus_candidates c ON c.id = r.candidate_id
           WHERE ${filter} AND b.status = 'attended' GROUP BY rd.name, rd.track, rd.position ORDER BY rd.track, rd.position`,
          args,
        );
        const funnelOf = (list: typeof rows) => {
          const steps = FUNNEL.map((stage) => ({ stage, count: list.filter((x) => x.reached.includes(stage)).length }));
          return steps.map((s, i) => ({ ...s, conversion: i === 0 || !steps[i - 1].count ? null : round2((s.count / steps[i - 1].count) * 100) }));
        };
        if (report === 'funnel') {
          const colleges = [...new Map(rows.map((x) => [x.college_id, x.college])).entries()];
          return { overall: funnelOf(rows), interviewed, perCollege: colleges.map(([id, name]) => ({ collegeId: id, college: name, funnel: funnelOf(rows.filter((x) => x.college_id === id)) })) };
        }
        const results = [...(await driveResults(t, driveId, 'technical')), ...(await driveResults(t, driveId, 'marketing'))];
        const colleges = [...new Map(rows.map((x) => [x.college_id, x.college])).entries()];
        return colleges.map(([id, name]) => {
          const scores = results.filter((x) => x.collegeId === id && (!f.track || true)).map((x) => x.total);
          const list = rows.filter((x) => x.college_id === id);
          return { collegeId: id, college: name, ...Object.fromEntries(FUNNEL.map((s) => [s, list.filter((x) => x.reached.includes(s)).length])), avg: round2(mean(scores)), median: median(scores), highest: scores.length ? Math.max(...scores) : null };
        });
      }

      if (report === 'distributions') {
        const track = (f.track as 'technical' | 'marketing') || 'technical';
        const rows = (await driveResults(t, driveId, track)).filter((x) => !f.college || x.collegeId === f.college);
        const run = await t.one('SELECT rules FROM campus_shortlist_runs WHERE drive_id = $1 AND track = $2 ORDER BY created_at DESC LIMIT 1', [driveId, track]);
        const totals = rows.map((x) => x.total);
        const sectionIds = [...new Set(rows.flatMap((x) => Object.keys(x.sections)))];
        return {
          track, n: rows.length, cutoff: run?.rules?.minTotal ?? null,
          total: { mean: round2(mean(totals)), median: median(totals), sd: round2(stdDev(totals)), histogram: histogram(totals, 120) },
          sections: sectionIds.map((sid) => {
            const xs = rows.filter((x) => x.sections[sid]).map((x) => x.sections[sid].score);
            const max = (rows.find((x) => x.sections[sid])?.sections[sid] as any)?.max ?? 1;
            return { id: sid, max, mean: round2(mean(xs)), median: median(xs), sd: round2(stdDev(xs)), histogram: histogram(xs, max, 10), cutoff: run?.rules?.sectionMinimums?.[sid] ?? null };
          }),
        };
      }

      if (report === 'questions') {
        if (!has(req, 'campus-key:read')) throw forbidden('Question analysis needs campus-key:read');
        await audit(t, req.p!.userId, 'report.question_analysis', 'drive', driveId);
        const attempts = await t.q(
          `SELECT a.id, a.paper_id, res.total_display::float8 AS total FROM campus_attempts a JOIN campus_attempt_results res ON res.attempt_id = a.id
           JOIN campus_registrations r ON r.id = a.registration_id JOIN campus_candidates c ON c.id = r.candidate_id WHERE ${filter} AND NOT a.is_practice AND a.status = 'submitted'`,
          args,
        );
        const totalOf = new Map(attempts.map((a) => [a.id, a.total]));
        const qs = await t.q(
          `SELECT DISTINCT q.id, q.type, q.section_id, q.topic, v.stem, cv.correct, cv.min_value::float8 AS min, cv.max_value::float8 AS max, pq.marks
           FROM campus_paper_questions pq JOIN questions q ON q.id = pq.question_id JOIN question_versions v ON v.id = pq.question_version_id
           JOIN question_versions cv ON cv.question_id = q.id AND cv.version = q.current_version WHERE pq.paper_id = ANY($1::uuid[])`,
          [[...new Set(attempts.map((a) => a.paper_id))]],
        );
        const answers = await t.q('SELECT attempt_id, question_id, response, time_spent_ms FROM campus_attempt_answers WHERE attempt_id = ANY($1::uuid[])', [attempts.map((a) => a.id)]);
        const byQ = new Map<string, typeof answers>();
        for (const a of answers) byQ.set(a.question_id, [...(byQ.get(a.question_id) ?? []), a]);
        const seenBy = await t.q('SELECT question_id, attempt_id FROM campus_attempt_questions WHERE attempt_id = ANY($1::uuid[])', [attempts.map((a) => a.id)]);
        const seen = new Map<string, string[]>();
        for (const s of seenBy) seen.set(s.question_id, [...(seen.get(s.question_id) ?? []), s.attempt_id]);
        return qs.map((q) => {
          const who = seen.get(q.id) ?? [];
          const ans = new Map((byQ.get(q.id) ?? []).map((a) => [a.attempt_id, a]));
          const keyed = { id: q.id, sectionId: q.section_id, type: q.type, marks: q.marks, correct: q.correct, min: q.min, max: q.max };
          const outcomes = who.map((aid) => ({ aid, o: outcomeOf(keyed, ans.get(aid)?.response) }));
          const n = who.length || 1;
          const choice: Record<string, number> = {};
          for (const a of ans.values()) for (const l of a.response?.selected ?? []) choice[l] = (choice[l] ?? 0) + 1;
          const correctShare = round2(outcomes.filter((x) => x.o === 'correct').length / n);
          const disc = discrimination(outcomes.map((x) => ({ total: totalOf.get(x.aid) ?? 0, correct: x.o === 'correct' })));
          const keyChosen = Math.min(...(q.correct.length ? q.correct.map((l: string) => choice[l] ?? 0) : [Infinity]));
          const flags = [
            correctShare < 0.2 ? 'Under 20% correct' : null,
            who.length >= 4 && disc < 0.1 ? 'Discrimination under 0.1' : null,
            q.type !== 'numeric' && Object.entries(choice).some(([l, c]) => !q.correct.includes(l) && c > keyChosen) ? 'A distractor beats the key' : null,
          ].filter(Boolean);
          return {
            id: q.id, section: q.section_id, topic: q.topic, type: q.type, stem: q.stem.slice(0, 140), seen: who.length, correctShare, discrimination: disc,
            unattemptedShare: round2(outcomes.filter((x) => x.o === 'unattempted').length / n),
            medianTimeSec: Math.round(median([...ans.values()].map((a) => a.time_spent_ms)) / 1000), choices: choice, key: q.correct.join(', ') || `${q.min}–${q.max}`, flags,
          };
        });
      }

      if (report === 'proctoring') {
        const rows = await t.q(
          `SELECT a.id, s.name AS session, c.candidate_code, c.full_name, a.warnings_used, a.submit_reason, a.status,
                  (SELECT json_object_agg(k, n) FROM (SELECT kind AS k, count(*)::int AS n FROM campus_attempt_events e WHERE e.attempt_id = a.id GROUP BY kind) z) AS kinds,
                  (SELECT count(*)::int FROM campus_attempt_events e WHERE e.attempt_id = a.id AND e.counted) AS violations,
                  (SELECT json_agg(json_build_object('kind', e.kind, 'reason', e.reason, 'by', u.name, 'at', e.server_at)) FROM campus_attempt_events e JOIN users u ON u.id = e.by_user_id WHERE e.attempt_id = a.id) AS actions,
                  (SELECT array_agg(e.client_at ORDER BY e.client_at) FILTER (WHERE e.kind IN ('offline', 'online')) FROM campus_attempt_events e WHERE e.attempt_id = a.id) AS net,
                  (SELECT array_agg(e.kind ORDER BY e.client_at) FILTER (WHERE e.kind IN ('offline', 'online')) FROM campus_attempt_events e WHERE e.attempt_id = a.id) AS net_kinds
           FROM campus_attempts a JOIN campus_sessions s ON s.id = a.session_id JOIN campus_registrations r ON r.id = a.registration_id JOIN campus_candidates c ON c.id = r.candidate_id
           WHERE ${filter} AND NOT a.is_practice ORDER BY s.window_start, c.candidate_code`,
          args,
        );
        return rows.map(({ net, net_kinds, ...x }) => {
          let offlineMs = 0;
          let since: number | null = null;
          (net_kinds ?? []).forEach((k: string, i: number) => {
            if (k === 'offline' && since == null) since = net[i];
            if (k === 'online' && since != null) { offlineMs += net[i] - since; since = null; }
          });
          return { ...x, offlineMinutes: Math.round(offlineMs / 60000), secondClient: x.kinds?.second_client ?? 0 };
        });
      }

      if (report === 'calibration') {
        const cards = await t.q(
          `SELECT u.id AS interviewer_id, u.name, sc.booking_id, sc.weighted::float8 AS weighted FROM campus_scorecards sc JOIN users u ON u.id = sc.interviewer_id
           JOIN campus_bookings b ON b.id = sc.booking_id JOIN campus_registrations r ON r.id = b.registration_id JOIN campus_candidates c ON c.id = r.candidate_id WHERE ${filter}`,
          args,
        );
        const panelMean = new Map<string, number>();
        for (const bId of new Set(cards.map((c) => c.booking_id))) panelMean.set(bId, mean(cards.filter((c) => c.booking_id === bId).map((c) => c.weighted)));
        const people = [...new Map(cards.map((c) => [c.interviewer_id, c.name])).entries()];
        return people.map(([id, name]) => {
          const mine = cards.filter((c) => c.interviewer_id === id);
          const diffs = mine.map((c) => c.weighted - panelMean.get(c.booking_id)!);
          const offset = round2(mean(diffs));
          return { interviewerId: id, name, scored: mine.length, mean: round2(mean(mine.map((c) => c.weighted))), panelMean: round2(mean(mine.map((c) => panelMean.get(c.booking_id)!))), offset, spread: round2(stdDev(mine.map((c) => c.weighted))), flag: Math.abs(offset) > 15 };
        });
      }

      // time_to_offer
      const rows = await t.q(
        `SELECT r.id, c.candidate_code, json_object_agg(h.to_stage, h.at) AS at FROM campus_registrations r JOIN campus_candidates c ON c.id = r.candidate_id
         JOIN (SELECT registration_id, to_stage, min(at) AS at FROM campus_stage_history GROUP BY registration_id, to_stage) h ON h.registration_id = r.id
         WHERE ${filter} GROUP BY r.id, c.candidate_code`,
        args,
      );
      const days = (a?: string, b?: string) => (a && b ? (new Date(b).getTime() - new Date(a).getTime()) / 86400_000 : null);
      const steps = FUNNEL.slice(1).map((stage, i) => {
        const xs = rows.map((x) => days(x.at[FUNNEL[i]], x.at[stage])).filter((x): x is number => x != null);
        return { from: FUNNEL[i], to: stage, n: xs.length, meanDays: round2(mean(xs)), medianDays: round2(median(xs)) };
      });
      const total = rows.map((x) => days(x.at.registered, x.at.offered)).filter((x): x is number => x != null);
      return { steps, registrationToOffer: { n: total.length, meanDays: round2(mean(total)), medianDays: round2(median(total)) } };
    }),
  );
});
