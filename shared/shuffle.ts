/** Deterministic, seedable shuffling (§6.6). Same seed, same order: resumes and disputes see what the candidate saw. */

export function seedFrom(text: string): number {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

/** mulberry32 */
export function rngFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * A passage's questions stay together, in their original order, at the place the first one landed.
 * `original` is the paper order; `passageOf` names each question's passage (or undefined).
 */
export function keepPassagesTogether(shuffledIds: string[], original: string[], passageOf: (id: string) => string | null | undefined): string[] {
  const groups = new Map<string, string[]>();
  for (const id of original) {
    const p = passageOf(id);
    if (p) groups.set(p, [...(groups.get(p) ?? []), id]);
  }
  const placed = new Set<string>();
  const out: string[] = [];
  for (const id of shuffledIds) {
    const p = passageOf(id);
    if (!p) out.push(id);
    else if (!placed.has(p)) {
      placed.add(p);
      out.push(...groups.get(p)!);
    }
  }
  return out;
}
