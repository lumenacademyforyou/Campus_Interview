import { describe, expect, it } from 'vitest';
import { CAMPUS_PATTERNS, definePattern, patternByCode, type Pattern } from './patterns.ts';
import { markAttempt, type KeyedQuestion } from './marking.ts';
import { rankDrive, percentileOf } from './ranking.ts';
import { previewShortlist, type ShortlistRow } from './shortlist.ts';
import { dedupe, warningOutcome } from './violations.ts';
import { keepPassagesTogether, rngFrom, seedFrom, shuffled } from './shuffle.ts';
import { DEFAULT_RUBRICS, panelResult, validateRubric, validateScorecard, weightedScore } from './rubric.ts';
import { checkEligibility, DEFAULT_ELIGIBILITY } from './eligibility.ts';
import { discrimination } from './stats.ts';
import { DEFAULT_LETTER, fillLetter, LETTER_FIELDS, parseLetter } from './letter.ts';

describe('campus patterns', () => {
  it('every pattern has 70 questions and 120 marks with the fixed type mix', () => {
    expect(CAMPUS_PATTERNS.map((p) => p.code)).toEqual(['CAMPUS_TECH_PY', 'CAMPUS_TECH_JAVA', 'CAMPUS_MKT']);
    for (const p of CAMPUS_PATTERNS) {
      const slots = p.sections.flatMap((s) => s.slots);
      expect(slots.reduce((a, s) => a + s.count, 0)).toBe(70);
      expect(slots.reduce((a, s) => a + s.count * s.marks, 0)).toBe(120);
      const byType = (t: string) => slots.filter((s) => s.types[0] === t).reduce((a, s) => a + s.count, 0);
      expect([byType('single_correct'), byType('msq'), byType('numeric')]).toEqual([47, 13, 10]);
    }
  });
  it('Python and Java differ only in section B', () => {
    const py = patternByCode('CAMPUS_TECH_PY').sections.map((s) => s.id);
    const jv = patternByCode('CAMPUS_TECH_JAVA').sections.map((s) => s.id);
    expect(py).toEqual(['system_design', 'prog_python', 'db_os_ds', 'communication']);
    expect(jv).toEqual(['system_design', 'prog_java', 'db_os_ds', 'communication']);
  });
  it('definePattern rejects a typo in the totals at start-up', () => {
    const bad = { ...patternByCode('CAMPUS_MKT'), totalMarks: 121 } as Pattern;
    expect(() => definePattern(bad)).toThrow(/marks/);
  });
});

describe('markAttempt with the campus rule (synthetic questions only)', () => {
  const pattern = patternByCode('CAMPUS_TECH_PY');
  const qs: KeyedQuestion[] = [
    { id: 'mcq', sectionId: 'system_design', type: 'single_correct', marks: 2, correct: ['D'] },
    { id: 'msq', sectionId: 'system_design', type: 'msq', marks: 2, correct: ['B', 'C', 'D'] },
    { id: 'num', sectionId: 'system_design', type: 'numeric', marks: 2, correct: [], min: 3.4, max: 3.6 },
    { id: 'exact', sectionId: 'communication', type: 'numeric', marks: 1, correct: [], min: 100, max: 100 },
  ];
  it('MSQ is all or nothing, numeric uses the range, nothing negative', () => {
    expect(markAttempt(pattern, qs, { mcq: { selected: ['D'] }, msq: { selected: ['B', 'C', 'D'] }, num: { value: '3.5' }, exact: { value: '100' } }).total).toBe(7);
    const partial = markAttempt(pattern, qs, { mcq: { selected: ['A'] }, msq: { selected: ['B', 'C'] }, num: { value: '3.7' }, exact: { value: '100.0' } });
    expect(partial.total).toBe(1);
    expect(partial.outcomes).toEqual({ mcq: 'incorrect', msq: 'incorrect', num: 'incorrect', exact: 'correct' });
    expect(markAttempt(pattern, qs, { msq: { selected: ['B', 'C', 'D', 'A'] } }).total).toBe(0);
  });
  it('unattempted and wrong both score 0; malformed numbers are wrong', () => {
    const r = markAttempt(pattern, qs, { num: { value: '3.5abc' }, exact: { value: '' } });
    expect(r.total).toBe(0);
    expect(r.outcomes.num).toBe('incorrect');
    expect(r.outcomes.exact).toBe('unattempted');
    expect(r.outcomes.mcq).toBe('unattempted');
    expect(r.sections.system_design).toMatchObject({ score: 0, max: 6, incorrect: 1, unattempted: 2 });
  });
  it('range bounds are inclusive', () => {
    expect(markAttempt(pattern, qs, { num: { value: '3.4' } }).total).toBe(2);
    expect(markAttempt(pattern, qs, { num: { value: '3.6' } }).total).toBe(2);
  });
});

describe('rankDrive', () => {
  it('merges Python and Java with shared ranks, skipped next rank and per-language section B ranks', () => {
    const ranked = rankDrive([
      { attemptId: '1', candidateCode: 'SRM010002', language: 'python', total: 90, sections: { system_design: { score: 50 }, prog_python: { score: 10 } } },
      { attemptId: '2', candidateCode: 'SRM010001', language: 'java', total: 90, sections: { system_design: { score: 40 }, prog_java: { score: 20 } } },
      { attemptId: '3', candidateCode: 'PSG010001', language: 'java', total: 80, sections: { system_design: { score: 50 }, prog_java: { score: 18 } } },
    ]);
    expect(ranked.map((r) => [r.candidateCode, r.rank])).toEqual([['SRM010001', 1], ['SRM010002', 1], ['PSG010001', 3]]);
    const byCode = Object.fromEntries(ranked.map((r) => [r.candidateCode, r]));
    expect(byCode.SRM010002.sectionRanks).toEqual({ system_design: 1, prog_python: 1 });
    expect(byCode.SRM010001.sectionRanks).toEqual({ system_design: 3, prog_java: 1 });
    expect(byCode.PSG010001.sectionRanks.prog_java).toBe(2);
    expect(byCode.PSG010001.percentile).toBe(33.33);
  });
  it('percentile is the share at or below', () => expect(percentileOf(50, [10, 50, 50, 90])).toBe(75));
});

describe('shortlist rules', () => {
  const row = (id: string, rank: number, total: number, college = 'c1', extra: Partial<ShortlistRow> = {}): ShortlistRow => ({ registrationId: id, collegeId: college, rank, total, sections: { communication: { score: 15 } }, submitReason: 'manual', ...extra });
  it('includes every tie at the top-N boundary', () => {
    const p = previewShortlist([row('a', 1, 100), row('b', 2, 90), row('c', 2, 90), row('d', 4, 80)], { topN: 2 });
    expect(p.inIds).toEqual(['a', 'b', 'c']);
    expect(p.reasons.d).toMatch(/top 2/);
  });
  it('applies cut-off, section minimums, violations and college quota best first', () => {
    const p = previewShortlist(
      [row('a', 1, 100, 'x'), row('b', 2, 95, 'x'), row('c', 3, 90, 'x'), row('d', 4, 85, 'y', { sections: { communication: { score: 5 } } }), row('e', 5, 80, 'y', { submitReason: 'violations' }), row('f', 6, 60, 'y')],
      { minTotal: 66, sectionMinimums: { communication: 10 }, collegeQuota: 2 },
    );
    expect(p.inIds).toEqual(['a', 'b']);
    expect(p.reasons).toMatchObject({ c: expect.stringMatching(/quota/), d: expect.stringMatching(/communication/), e: expect.stringMatching(/violations/), f: expect.stringMatching(/below 66/) });
    expect(previewShortlist([row('e', 1, 80, 'y', { submitReason: 'violations', violationsCleared: true })], {}).inIds).toEqual(['e']);
  });
  it('keeps hand picks whatever the rules say', () => {
    const p = previewShortlist([row('a', 1, 100), row('b', 2, 90), row('c', 3, 50)], { topN: 2, includeIds: ['c'], excludeIds: ['a'] });
    expect(p.inIds.sort()).toEqual(['b', 'c']);
    expect(p.reasons.a).toMatch(/by hand/);
  });
  it('a section minimum skips candidates whose paper had no such section', () => {
    const p = previewShortlist([row('py', 1, 90, 'c1', { sections: { prog_python: { score: 20 } } }), row('jv', 2, 80, 'c1', { sections: { prog_java: { score: 2 } } })], { sectionMinimums: { prog_java: 6, prog_python: 6 } });
    expect(p.inIds).toEqual(['py']);
  });
});

describe('violation dedupe and the auto-submit count', () => {
  it('Esc fires three events in a burst: one violation', () => {
    const r = dedupe([{ kind: 'fullscreen_exit', at: 1000 }, { kind: 'window_blur', at: 1100 }, { kind: 'tab_hidden', at: 1300 }], null);
    expect(r.events.filter((e) => e.counted)).toHaveLength(1);
  });
  it('events more than 2 s apart count separately; logged-only kinds never count', () => {
    const r = dedupe([{ kind: 'tab_hidden', at: 0 }, { kind: 'copy', at: 100 }, { kind: 'tab_hidden', at: 2101 }], null);
    expect(r.events.map((e) => e.counted)).toEqual([true, false, true]);
    expect(dedupe([{ kind: 'tab_hidden', at: 2500 }], 1000).events[0].counted).toBe(false);
  });
  it('warning n of 2, the third violation submits; practice never submits', () => {
    expect([0, 1, 2, 3].map((n) => warningOutcome(n, 2, false))).toEqual(['ok', 'warning', 'warning', 'auto_submit']);
    expect(warningOutcome(9, 2, true)).toBe('warning');
  });
});

describe('per-attempt order', () => {
  it('is reproducible from the seed and differs between attempts', () => {
    const ids = Array.from({ length: 20 }, (_, i) => `q${i}`);
    const a1 = shuffled(ids, rngFrom(seedFrom('attempt-1:system_design:order')));
    expect(shuffled(ids, rngFrom(seedFrom('attempt-1:system_design:order')))).toEqual(a1);
    expect(shuffled(ids, rngFrom(seedFrom('attempt-2:system_design:order')))).not.toEqual(a1);
    expect([...a1].sort()).toEqual([...ids].sort());
  });
  it('keeps a passage together, in order, where its first question landed', () => {
    const original = ['a', 'p1', 'p2', 'p3', 'b', 'c'];
    const passage = (id: string) => (id.startsWith('p') ? 'P' : null);
    expect(keepPassagesTogether(['c', 'p2', 'a', 'p3', 'b', 'p1'], original, passage)).toEqual(['c', 'p1', 'p2', 'p3', 'a', 'b']);
  });
});

describe('rubrics', () => {
  it('defaults add up to 100 and weight as Σ score/5 × weight', () => {
    for (const r of Object.values(DEFAULT_RUBRICS)) expect(validateRubric(r)).toBeNull();
    const tech = DEFAULT_RUBRICS.technical;
    expect(weightedScore(tech, Object.fromEntries(tech.map((c) => [c.id, 5])))).toBe(100);
    expect(weightedScore(tech, Object.fromEntries(tech.map((c) => [c.id, 3])))).toBe(60);
    expect(validateRubric([{ id: 'a', name: 'A', weight: 90 }])).toMatch(/100/);
  });
  it('comments are required for Hold and No hire', () => {
    const r = DEFAULT_RUBRICS.hr;
    const s = Object.fromEntries(r.map((c) => [c.id, 4]));
    expect(validateScorecard(r, s, 'no_hire', '')).toMatch(/Comments/);
    expect(validateScorecard(r, s, 'hire', '')).toBeNull();
    expect(validateScorecard(r, { ...s, [r[0].id]: 6 }, 'hire', '')).toMatch(/1 to 5/);
  });
  it('panel passes at the pass mark with a Hire majority', () => {
    expect(panelResult([{ weighted: 70, recommendation: 'hire' }, { weighted: 50, recommendation: 'strong_hire' }], 60).suggested).toBe('pass');
    expect(panelResult([{ weighted: 70, recommendation: 'hire' }, { weighted: 70, recommendation: 'hold' }], 60).suggested).toBe('fail');
    expect(panelResult([{ weighted: 55, recommendation: 'strong_hire' }], 60).suggested).toBe('fail');
  });
});

describe('eligibility', () => {
  const base = { collegeId: 'c1', departmentCode: '01', degree: 'B.Tech', passingYear: 2027, aggregateValue: 7.2, aggregateScale: 'cgpa10' as const, activeBacklogs: 0, track: 'technical' as const };
  it('passes a qualifying candidate and names the failing rule otherwise', () => {
    expect(checkEligibility(DEFAULT_ELIGIBILITY, base, ['c1']).eligible).toBe(true);
    const r = checkEligibility(DEFAULT_ELIGIBILITY, { ...base, departmentCode: '05', activeBacklogs: 1 }, ['c1']);
    expect(r.results.filter((x) => !x.pass).map((x) => x.rule)).toEqual(['programme', 'backlogs']);
    expect(checkEligibility(DEFAULT_ELIGIBILITY, { ...base, track: 'marketing', degree: 'B.Com', aggregateScale: 'percent', aggregateValue: 59 }, ['c1']).results.find((x) => !x.pass)?.rule).toBe('aggregate');
    expect(checkEligibility(DEFAULT_ELIGIBILITY, base, ['c2']).results[0].pass).toBe(false);
  });
});

it('discrimination: top 27% minus bottom 27% share correct', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ total: i, correct: i >= 5 }));
  expect(discrimination(rows)).toBe(1);
});

describe('offer letter source', () => {
  it('parses headings, lists, commands and inline emphasis', () => {
    const b = parseLetter('\\letterhead\n# Offer\n\nDear **Asha**, welcome *aboard*.\nSee below.\n\n- One\n---\n\\right {{issuedDate}}\n\\ctctable\n\\signature');
    expect(b.map((x) => x.kind)).toEqual(['letterhead', 'h1', 'p', 'li', 'hr', 'right', 'ctc', 'signature']);
    expect(b[2]).toEqual({ kind: 'p', spans: [{ text: 'Dear ' }, { text: 'Asha', bold: true }, { text: ', welcome ' }, { text: 'aboard', italic: true }, { text: '. See below.' }] });
  });
  it('fills known fields and leaves unknown ones visible', () => {
    expect(fillLetter('Hi {{ firstName }}, {{nope}}', { firstName: 'Asha' })).toBe('Hi Asha, {{nope}}');
    const used = [...DEFAULT_LETTER.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]);
    expect(used.filter((k) => !(k in LETTER_FIELDS))).toEqual([]);
  });
});
