export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function stdDev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
}

export function histogram(xs: number[], max: number, buckets = 12): { from: number; to: number; count: number }[] {
  const width = Math.max(1, Math.ceil(max / buckets));
  const out = Array.from({ length: Math.ceil(max / width) }, (_, i) => ({ from: i * width, to: Math.min(max, (i + 1) * width), count: 0 }));
  for (const x of xs) out[Math.min(out.length - 1, Math.max(0, Math.floor(x / width)))].count++;
  return out;
}

/** Top 27% minus bottom 27% share correct (§12.4). `rows` is per candidate: total and whether this question was right. */
export function discrimination(rows: { total: number; correct: boolean }[]): number {
  if (rows.length < 4) return 0;
  const s = [...rows].sort((a, b) => b.total - a.total);
  const k = Math.max(1, Math.round(s.length * 0.27));
  const share = (g: typeof s) => g.filter((r) => r.correct).length / g.length;
  return Math.round((share(s.slice(0, k)) - share(s.slice(-k))) * 100) / 100;
}

export const round2 = (x: number) => Math.round(x * 100) / 100;
