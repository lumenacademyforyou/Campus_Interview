export interface RankInput {
  attemptId: string;
  candidateCode: string;
  language: string | null;
  total: number;
  sections: Record<string, { score: number }>;
}
export interface Ranked extends RankInput {
  rank: number;
  percentile: number;
  sectionRanks: Record<string, number>;
}

/** Equal scores share a rank and the next rank is skipped (1, 1, 3). */
export function competitionRanks(scores: number[]): number[] {
  const sorted = [...scores].sort((a, b) => b - a);
  return scores.map((s) => sorted.indexOf(s) + 1);
}

/** Share of the cohort at or below the score, as a percentage with two decimals. */
export function percentileOf(score: number, scores: number[]): number {
  if (!scores.length) return 0;
  const atOrBelow = scores.filter((s) => s <= score).length;
  return Math.round((atOrBelow / scores.length) * 10000) / 100;
}

/**
 * Merges the Python and Java cohorts into one track list (§8.2). Sectional ranks are across the track,
 * except language-specific sections (prog_*) which rank within the language. No hidden tie-breaks.
 */
export function rankDrive(results: RankInput[]): Ranked[] {
  const totals = results.map((r) => r.total);
  const ranks = competitionRanks(totals);
  const sectionIds = new Set(results.flatMap((r) => Object.keys(r.sections)));
  const sectionRanks: Record<string, number>[] = results.map(() => ({}));
  for (const sid of sectionIds) {
    const perLanguage = sid.startsWith('prog_');
    const holders = results.map((r, i) => ({ r, i })).filter(({ r }) => r.sections[sid]);
    const groups = new Map<string, typeof holders>();
    for (const h of holders) {
      const k = perLanguage ? (h.r.language ?? '') : '*';
      groups.set(k, [...(groups.get(k) ?? []), h]);
    }
    for (const g of groups.values()) {
      const rs = competitionRanks(g.map(({ r }) => r.sections[sid].score));
      g.forEach(({ i }, j) => (sectionRanks[i][sid] = rs[j]));
    }
  }
  return results
    .map((r, i) => ({ ...r, rank: ranks[i], percentile: percentileOf(r.total, totals), sectionRanks: sectionRanks[i] }))
    .sort((a, b) => a.rank - b.rank || a.candidateCode.localeCompare(b.candidateCode));
}
