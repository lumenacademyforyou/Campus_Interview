import type { Tx } from '../db.ts';
import { blueprint, patternByCode, EXAM_CONFIGS } from '../../../shared/patterns.ts';
import type { QType } from '../../../shared/types.ts';
import { badRequest, conflict } from '../http.ts';

export const SAMPLE_TAG = 'campus_sample';
const TYPE_ALIASES: Record<string, QType> = { mcq: 'single_correct', single_correct: 'single_correct', msq: 'msq', num: 'numeric', numeric: 'numeric', numerical: 'numeric' };
const SECTION_IDS = new Set(Object.values(EXAM_CONFIGS).flatMap((c) => Object.keys(c.sections)));
const NUMERIC_KEY = /^\s*(-?\d+(?:\.\d+)?)\s*(?:(?:-|to)\s*(-?\d+(?:\.\d+)?))?\s*$/i;

export interface ImportRow {
  ref?: string; exam_targets: string; section_id: string; subject?: string; topic?: string; type: string; stem: string;
  option_a?: string; option_b?: string; option_c?: string; option_d?: string; option_e?: string;
  answer: string; unit?: string; solution?: string; tags?: string; fixed_option_order?: string;
  passage_ref?: string; passage_title?: string; passage_body?: string;
}

interface Parsed {
  ref: string | null; targets: string[]; sectionId: string; subject: string | null; topic: string | null; type: QType; stem: string;
  options: { label: string; text: string }[]; correct: string[]; min: number | null; max: number | null; unit: string | null;
  solution: string | null; tags: string[]; fixed: boolean; passageRef: string | null; passageTitle: string | null; passageBody: string | null;
}

export function parseImportRow(r: ImportRow): Parsed {
  const type = TYPE_ALIASES[(r.type ?? '').trim().toLowerCase()];
  if (!type) throw new Error(`type must be MCQ, MSQ or NUM`);
  if (!SECTION_IDS.has(r.section_id)) throw new Error(`unknown section ${r.section_id}`);
  if (!r.stem?.trim()) throw new Error('stem is empty');
  const targets = (r.exam_targets ?? '').split(/[;|]/).map((s) => s.trim()).filter(Boolean);
  if (!targets.length || targets.some((x) => !EXAM_CONFIGS[x])) throw new Error('exam_targets must be CAMPUS_TECH and/or CAMPUS_MKT');
  const options = (['a', 'b', 'c', 'd', 'e'] as const)
    .map((l) => ({ label: l.toUpperCase(), text: (r[`option_${l}` as keyof ImportRow] ?? '').trim() }))
    .filter((o) => o.text);
  let correct: string[] = [];
  let min: number | null = null;
  let max: number | null = null;
  if (type === 'numeric') {
    const m = NUMERIC_KEY.exec(r.answer ?? '');
    if (!m) throw new Error('numeric answer must be a number or a range like 3.4-3.6');
    min = Number(m[1]);
    max = m[2] != null ? Number(m[2]) : min;
    if (min > max) throw new Error('range minimum is above maximum');
  } else {
    if (options.length < 2) throw new Error('needs at least two options');
    correct = (r.answer ?? '').split(/[,;\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
    if (!correct.length || correct.some((c) => !options.some((o) => o.label === c))) throw new Error('answer must name existing option labels');
    if (type === 'single_correct' && correct.length !== 1) throw new Error('MCQ needs exactly one answer');
    if (type === 'msq' && correct.length < 1) throw new Error('MSQ needs at least one answer');
  }
  return {
    ref: r.ref?.trim() || null, targets, sectionId: r.section_id, subject: r.subject?.trim() || null, topic: r.topic?.trim() || null, type,
    stem: r.stem.trim(), options, correct, min, max, unit: r.unit?.trim() || null, solution: r.solution?.trim() || null,
    tags: (r.tags ?? '').split(/[;|]/).map((s) => s.trim()).filter(Boolean), fixed: /^(true|yes|1)$/i.test(r.fixed_option_order ?? ''),
    passageRef: r.passage_ref?.trim() || null, passageTitle: r.passage_title?.trim() || null, passageBody: r.passage_body?.trim() || null,
  };
}

/** CSV import into the bank. With dryRun, only validates and reports row errors. */
export async function importQuestions(t: Tx, rows: ImportRow[], opts: { dryRun: boolean; status: 'in_review' | 'approved'; userId?: string; extraTags?: string[] }) {
  const errors: { row: number; message: string }[] = [];
  const parsed: Parsed[] = [];
  rows.forEach((r, i) => {
    try {
      parsed.push(parseImportRow(r));
    } catch (e: any) {
      errors.push({ row: i + 2, message: e.message });
    }
  });
  if (opts.dryRun || errors.length) return { created: 0, valid: parsed.length, errors };
  const passages = new Map<string, string>();
  const order = new Map<string, number>();
  for (const p of parsed) {
    let passageId: string | null = null;
    if (p.passageRef) {
      passageId = passages.get(p.passageRef) ?? null;
      if (!passageId) {
        if (!p.passageBody) throw badRequest('passage_missing', `Passage ${p.passageRef} needs passage_body on its first row`);
        passageId = (await t.one('INSERT INTO question_passages (title, body, external_ref) VALUES ($1, $2, $3) RETURNING id', [p.passageTitle, p.passageBody, p.passageRef])).id;
        passages.set(p.passageRef, passageId!);
      }
      order.set(p.passageRef, (order.get(p.passageRef) ?? 0) + 1);
    }
    const q = await t.one(
      `INSERT INTO questions (exam_targets, section_id, subject, topic, type, tags, fixed_option_order, passage_id, passage_order, status, external_ref, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [p.targets, p.sectionId, p.subject, p.topic, p.type, [...new Set([...p.tags, ...(opts.extraTags ?? [])])], p.fixed, passageId, p.passageRef ? order.get(p.passageRef) : null, opts.status, p.ref, opts.userId ?? null],
    );
    await t.q(
      `INSERT INTO question_versions (question_id, version, stem, options, correct, min_value, max_value, unit, solution, created_by)
       VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [q.id, p.stem, p.options, p.correct, p.min, p.max, p.unit, p.solution, opts.userId ?? null],
    );
  }
  return { created: parsed.length, valid: parsed.length, errors };
}

/** Coverage per section and type against the 3x target (§6.5). */
export async function coverage(t: Tx) {
  const counts = await t.q(
    `SELECT section_id, type, count(*)::int AS n FROM questions
     WHERE status = 'approved' AND NOT ($1 = ANY(tags)) GROUP BY section_id, type`,
    [SAMPLE_TAG],
  );
  const have = new Map(counts.map((c) => [`${c.section_id}:${c.type}`, c.n]));
  const seen = new Set<string>();
  const out: { sectionId: string; type: QType; need: number; target: number; have: number }[] = [];
  for (const code of ['CAMPUS_TECH_PY', 'CAMPUS_TECH_JAVA', 'CAMPUS_MKT']) {
    for (const b of blueprint(patternByCode(code))) {
      const k = `${b.sectionId}:${b.type}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ sectionId: b.sectionId, type: b.type, need: b.count, target: b.count * 3, have: have.get(k) ?? 0 });
    }
  }
  return out;
}

/**
 * Builds a paper from the blueprint. Live papers never use campus_sample questions; practice papers only use them.
 * Questions already in another paper of the drive are used last, so days don't repeat while the bank allows.
 */
export async function generatePaper(t: Tx, opts: { driveId: string | null; patternCode: string; practice: boolean; label: string; userId?: string }) {
  const pattern = patternByCode(opts.patternCode);
  const picks: { sectionId: string; questionId: string; versionId: string; marks: number }[] = [];
  for (const s of pattern.sections) {
    const need = new Map<QType, number>(s.slots.map((sl) => [sl.types[0], sl.count]));
    const marksOf = new Map<QType, number>(s.slots.map((sl) => [sl.types[0], sl.marks]));
    const pool = await t.q(
      `SELECT q.id, q.type, q.passage_id, q.passage_order, v.id AS version_id,
              (SELECT count(*) FROM campus_paper_questions pq JOIN campus_papers p ON p.id = pq.paper_id
                WHERE pq.question_id = q.id AND p.drive_id IS NOT DISTINCT FROM $3 AND NOT p.is_practice)::int AS used
       FROM questions q JOIN question_versions v ON v.question_id = q.id AND v.version = q.current_version
       WHERE q.section_id = $1 AND q.status = 'approved' AND ($2 = ANY(q.tags)) = $4`,
      [s.id, SAMPLE_TAG, opts.driveId, opts.practice],
    );
    const units = new Map<string, typeof pool>();
    for (const q of pool) units.set(q.passage_id ?? q.id, [...(units.get(q.passage_id ?? q.id) ?? []), q]);
    let chosen: typeof pool | null = null;
    for (let attempt = 0; attempt < 30 && !chosen; attempt++) {
      const list = [...units.values()]
        .map((u) => ({ u, used: Math.max(...u.map((x) => x.used)), r: Math.random() }))
        .sort((a, b) => a.used - b.used || a.r - b.r)
        .map((x) => x.u);
      const left = new Map(need);
      const take: typeof pool = [];
      for (const u of list) {
        const per = new Map<QType, number>();
        for (const q of u) per.set(q.type, (per.get(q.type) ?? 0) + 1);
        if ([...per].every(([ty, n]) => (left.get(ty) ?? 0) >= n)) {
          for (const [ty, n] of per) left.set(ty, left.get(ty)! - n);
          take.push(...u.sort((a, b) => (a.passage_order ?? 0) - (b.passage_order ?? 0)));
        }
        if ([...left.values()].every((n) => n === 0)) break;
      }
      if ([...left.values()].every((n) => n === 0)) chosen = take;
    }
    if (!chosen) {
      const have = s.slots.map((sl) => `${sl.types[0]} ${pool.filter((q) => q.type === sl.types[0]).length}/${sl.count}`).join(', ');
      throw conflict('bank_too_small', `${s.name}: not enough approved ${opts.practice ? 'sample' : 'live'} questions (${have})`);
    }
    for (const q of chosen) picks.push({ sectionId: s.id, questionId: q.id, versionId: q.version_id, marks: marksOf.get(q.type)! });
  }
  const paper = await t.one(
    'INSERT INTO campus_papers (drive_id, pattern_code, pattern_year, label, is_practice, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
    [opts.driveId, pattern.code, pattern.year, opts.label, opts.practice, opts.userId ?? null],
  );
  let pos = 0;
  for (const p of picks) {
    await t.q('INSERT INTO campus_paper_questions (paper_id, section_id, position, question_id, question_version_id, marks) VALUES ($1, $2, $3, $4, $5, $6)', [paper.id, p.sectionId, pos++, p.questionId, p.versionId, p.marks]);
  }
  return paper;
}

/** Paper with keys, for campus-key:read holders and the admin preview (keys stripped by the caller when not allowed). */
export async function paperQuestions(t: Tx, paperId: string) {
  return t.q(
    `SELECT pq.position, pq.section_id, pq.marks, q.id, q.type, q.topic, q.passage_id, p.title AS passage_title, p.body AS passage_body,
            v.version, v.stem, v.options, v.correct, v.min_value::float8 AS min, v.max_value::float8 AS max, v.unit, v.solution,
            q.current_version
     FROM campus_paper_questions pq JOIN questions q ON q.id = pq.question_id JOIN question_versions v ON v.id = pq.question_version_id
     LEFT JOIN question_passages p ON p.id = q.passage_id
     WHERE pq.paper_id = $1 ORDER BY pq.position`,
    [paperId],
  );
}
