import type { Pattern, MarkRule } from './patterns.ts';
import type { CandidateResponse, QType } from './types.ts';

export interface KeyedQuestion {
  id: string;
  sectionId: string;
  type: QType;
  marks: number;
  correct: string[]; // option labels (MCQ: one, MSQ: the full set)
  min?: number | null;
  max?: number | null;
}
export type Outcome = 'correct' | 'incorrect' | 'unattempted';
export interface SectionScore { score: number; max: number; correct: number; incorrect: number; unattempted: number }
export interface MarkResult {
  total: number;
  max: number;
  sections: Record<string, SectionScore>;
  outcomes: Record<string, Outcome>;
}

const NUMBER = /^-?\d+(\.\d+)?$/;

export function isAttempted(r: CandidateResponse | null | undefined): boolean {
  if (!r) return false;
  if (r.selected && r.selected.length > 0) return true;
  return typeof r.value === 'string' && r.value.trim() !== '';
}

export function outcomeOf(q: KeyedQuestion, r: CandidateResponse | null | undefined): Outcome {
  if (!isAttempted(r)) return 'unattempted';
  if (q.type === 'numeric') {
    const raw = (r!.value ?? '').trim();
    if (!NUMBER.test(raw) || q.min == null || q.max == null) return 'incorrect';
    const v = Number(raw);
    return v >= Number(q.min) && v <= Number(q.max) ? 'correct' : 'incorrect';
  }
  const got = [...new Set(r!.selected ?? [])].sort();
  const want = [...new Set(q.correct)].sort();
  if (q.type === 'single_correct' && got.length !== 1) return 'incorrect';
  return got.length === want.length && got.every((l, i) => l === want[i]) ? 'correct' : 'incorrect';
}

function fraction(s: string): number {
  const [a, b] = s.split('/');
  return b ? Number(a) / Number(b) : Number(a);
}

function pointsFor(rule: MarkRule, outcome: Outcome, marks: number): number {
  if (outcome === 'unattempted') return 0;
  if (outcome === 'incorrect') return fraction(rule.incorrect.points);
  if (rule.correct.ofMarks != null) return fraction(rule.correct.ofMarks) * marks;
  return fraction(rule.correct.points ?? '0');
}

/** Marks an attempt against its own pattern. Server-only: keys never reach a browser. */
export function markAttempt(pattern: Pattern, questions: KeyedQuestion[], responses: Record<string, CandidateResponse | null | undefined>): MarkResult {
  const sections: Record<string, SectionScore> = {};
  for (const s of pattern.sections) sections[s.id] = { score: 0, max: 0, correct: 0, incorrect: 0, unattempted: 0 };
  const outcomes: Record<string, Outcome> = {};
  let total = 0;
  let max = 0;
  for (const q of questions) {
    const rule = pattern.markingRules[pattern.rules[q.type]];
    const o = outcomeOf(q, responses[q.id]);
    const pts = pointsFor(rule, o, q.marks);
    outcomes[q.id] = o;
    const s = (sections[q.sectionId] ??= { score: 0, max: 0, correct: 0, incorrect: 0, unattempted: 0 });
    s.score += pts;
    s.max += q.marks;
    s[o] += 1;
    total += pts;
    max += q.marks;
  }
  return { total, max, sections, outcomes };
}
