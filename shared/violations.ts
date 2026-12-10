import { VIOLATION_KINDS } from './types.ts';

export const DEDUPE_WINDOW_MS = 2000;
export const isViolation = (kind: string) => (VIOLATION_KINDS as readonly string[]).includes(kind);

/**
 * Events within 2 s of each other are one violation (Esc fires fullscreen_exit, blur and tab_hidden together).
 * `lastViolationAt` is the client time of the latest earlier violation event, counted or not.
 * Returns, per event (sorted by `at`), whether it counts, plus the new last violation time.
 */
export function dedupe<E extends { kind: string; at: number }>(events: E[], lastViolationAt: number | null, windowMs = DEDUPE_WINDOW_MS) {
  const sorted = [...events].sort((a, b) => a.at - b.at);
  let last = lastViolationAt;
  const out: { event: E; counted: boolean }[] = [];
  for (const e of sorted) {
    if (!isViolation(e.kind)) {
      out.push({ event: e, counted: false });
      continue;
    }
    const counted = last == null || e.at - last > windowMs;
    last = e.at;
    out.push({ event: e, counted });
  }
  return { events: out, lastViolationAt: last };
}

/** Warning n of max; the violation after the last warning submits (§7.5). */
export function warningOutcome(used: number, max: number, practice: boolean): 'ok' | 'warning' | 'auto_submit' {
  if (used === 0) return 'ok';
  if (!practice && used > max) return 'auto_submit';
  return 'warning';
}
