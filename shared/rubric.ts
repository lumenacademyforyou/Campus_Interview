import type { Recommendation } from './types.ts';

export interface Criterion { id: string; name: string; weight: number }
export const SCALE_ANCHORS = ['', 'Poor', 'Below expectations', 'Meets expectations', 'Strong', 'Exceptional'];
export const RECOMMENDATION_LABEL: Record<Recommendation, string> = { strong_hire: 'Strong hire', hire: 'Hire', hold: 'Hold', no_hire: 'No hire' };

const c = (name: string, weight: number): Criterion => ({ id: name.toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, ''), name, weight });

export const DEFAULT_RUBRICS: Record<string, Criterion[]> = {
  technical: [c('Problem solving', 25), c('CS fundamentals (DB, OS, DS)', 25), c('Programming in chosen language', 20), c('System design', 15), c('Communication', 15)],
  domain: [c('Marketing fundamentals', 25), c('Product thinking', 20), c('Digital marketing', 15), c('Negotiation and persuasion', 20), c('Communication', 20)],
  hr: [c('Communication', 25), c('Attitude and ownership', 25), c('Team fit', 20), c('Career goals and motivation', 15), c('Flexibility (location, shifts)', 15)],
};

export const DEFAULT_ROUNDS = {
  technical: [
    { name: 'Technical interview', kind: 'technical', duration: 45 },
    { name: 'HR interview', kind: 'hr', duration: 30 },
  ],
  marketing: [
    { name: 'Domain interview', kind: 'domain', duration: 45 },
    { name: 'HR interview', kind: 'hr', duration: 30 },
  ],
} as const;

export function validateRubric(rubric: Criterion[]): string | null {
  if (!rubric.length) return 'Add at least one criterion';
  const sum = rubric.reduce((s, x) => s + x.weight, 0);
  if (sum !== 100) return `Weights add up to ${sum}; they must add up to 100`;
  return null;
}

/** Weighted score out of 100 = Σ (criterion score ÷ 5 × weight) (§9.2). */
export function weightedScore(rubric: Criterion[], scores: Record<string, number>): number {
  const raw = rubric.reduce((s, cr) => s + ((scores[cr.id] ?? 0) / 5) * cr.weight, 0);
  return Math.round(raw * 100) / 100;
}

export function validateScorecard(rubric: Criterion[], scores: Record<string, number>, recommendation: string, comments: string): string | null {
  for (const cr of rubric) {
    const v = scores[cr.id];
    if (!Number.isInteger(v) || v < 1 || v > 5) return `Score ${cr.name} from 1 to 5`;
  }
  if (!(recommendation in RECOMMENDATION_LABEL)) return 'Choose a recommendation';
  if ((recommendation === 'hold' || recommendation === 'no_hire') && !comments.trim()) return 'Comments are required for Hold and No hire';
  return null;
}

/** Pass if the mean is at or above the pass mark and most panelists said Hire or Strong hire (§9.4). */
export function panelResult(cards: { weighted: number; recommendation: Recommendation }[], passMark: number) {
  const counts: Record<Recommendation, number> = { strong_hire: 0, hire: 0, hold: 0, no_hire: 0 };
  for (const card of cards) counts[card.recommendation]++;
  const mean = cards.length ? Math.round((cards.reduce((s, x) => s + x.weighted, 0) / cards.length) * 100) / 100 : 0;
  const positive = counts.strong_hire + counts.hire;
  const suggested: 'pass' | 'fail' = cards.length > 0 && mean >= passMark && positive > cards.length / 2 ? 'pass' : 'fail';
  return { mean, counts, suggested, n: cards.length };
}
