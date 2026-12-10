export interface ShortlistRules {
  minTotal?: number | null;
  sectionMinimums?: Record<string, number>;
  topN?: number | null;
  collegeQuota?: number | null;
  excludeViolations?: boolean;
  /** Picked by hand: always in, or always out, whatever the rules say. */
  includeIds?: string[];
  excludeIds?: string[];
}
export interface ShortlistRow {
  registrationId: string;
  collegeId: string;
  collegeName?: string;
  rank: number;
  total: number;
  sections: Record<string, { score: number }>;
  submitReason: string | null;
  violationsCleared?: boolean;
}
export interface ShortlistPreview {
  inIds: string[];
  outIds: string[];
  perCollege: { collegeId: string; collegeName?: string; eligible: number; shortlisted: number }[];
  boundary: { justIn: ShortlistRow[]; justOut: ShortlistRow[] };
  reasons: Record<string, string>;
}

/** Applies §8.4: cut-offs, section minimums, top N with all boundary ties in, then a per-college quota (best first). */
export function previewShortlist(rows: ShortlistRow[], rules: ShortlistRules): ShortlistPreview {
  const reasons: Record<string, string> = {};
  const sorted = [...rows].sort((a, b) => a.rank - b.rank);
  let pool = sorted.filter((r) => {
    if (rules.excludeViolations !== false && r.submitReason === 'violations' && !r.violationsCleared) return !(reasons[r.registrationId] = 'Auto-submitted for violations');
    if (rules.minTotal != null && r.total < rules.minTotal) return !(reasons[r.registrationId] = `Total below ${rules.minTotal}`);
    for (const [sid, min] of Object.entries(rules.sectionMinimums ?? {})) {
      // A minimum binds only candidates whose paper had that section: a Python paper has no Java section.
      if (r.sections[sid] && r.sections[sid].score < min) return !(reasons[r.registrationId] = `${sid} below ${min}`);
    }
    return true;
  });
  if (rules.topN != null && pool.length > rules.topN) {
    const boundaryTotal = pool[rules.topN - 1].total;
    pool = pool.filter((r, i) => {
      const keep = i < rules.topN! || r.total === boundaryTotal;
      if (!keep) reasons[r.registrationId] = `Outside top ${rules.topN}`;
      return keep;
    });
  }
  if (rules.collegeQuota != null) {
    const used = new Map<string, number>();
    pool = pool.filter((r) => {
      const n = used.get(r.collegeId) ?? 0;
      if (n >= rules.collegeQuota!) return !(reasons[r.registrationId] = `College quota of ${rules.collegeQuota} reached`);
      used.set(r.collegeId, n + 1);
      return true;
    });
  }
  if (rules.excludeIds?.length) {
    const out = new Set(rules.excludeIds);
    pool = pool.filter((r) => !out.has(r.registrationId) || !(reasons[r.registrationId] = 'Left out by hand'));
  }
  if (rules.includeIds?.length) {
    const have = new Set(pool.map((r) => r.registrationId));
    const add = sorted.filter((r) => rules.includeIds!.includes(r.registrationId) && !have.has(r.registrationId));
    for (const r of add) delete reasons[r.registrationId];
    pool = [...pool, ...add].sort((a, b) => a.rank - b.rank);
  }
  const inSet = new Set(pool.map((r) => r.registrationId));
  const outRows = sorted.filter((r) => !inSet.has(r.registrationId));
  const colleges = new Map<string, { collegeId: string; collegeName?: string; eligible: number; shortlisted: number }>();
  for (const r of sorted) {
    const c = colleges.get(r.collegeId) ?? { collegeId: r.collegeId, collegeName: r.collegeName, eligible: 0, shortlisted: 0 };
    c.eligible++;
    if (inSet.has(r.registrationId)) c.shortlisted++;
    colleges.set(r.collegeId, c);
  }
  return {
    inIds: pool.map((r) => r.registrationId),
    outIds: outRows.map((r) => r.registrationId),
    perCollege: [...colleges.values()],
    boundary: { justIn: pool.slice(-5), justOut: outRows.slice(0, 5) },
    reasons,
  };
}
