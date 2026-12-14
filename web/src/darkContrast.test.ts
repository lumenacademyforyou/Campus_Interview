import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The kit's primary button keeps its white words at WCAG AA, 4.5:1, in the dark theme too, at rest and under the
// pointer: its dark fill #3f7ee6 gave 3.9:1 and its hover onto the dark brand-700, a light blue for words, 1.8:1
// (14 Dec 2026). Read from index.css and the kit, so a token edit that breaks it fails here; e2e/journey.ts measures
// the built console sign-in in a browser.
const web = join(import.meta.dirname, '..');
const css = readFileSync(join(web, 'src/index.css'), 'utf8');
const kit = readFileSync(join(web, 'src/ui/kit.tsx'), 'utf8');

const tokensIn = (text: string) => {
  const found = new Map<string, string>();
  for (const m of text.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) if (!found.has(m[1]!)) found.set(m[1]!, m[2]!.toLowerCase());
  return found;
};
const darkAt = css.indexOf("[data-theme='dark'] {");
const LIGHT = tokensIn(css.slice(0, darkAt));
const DARK = tokensIn(css.slice(darkAt));
const inDark = (token: string) => DARK.get(token) ?? LIGHT.get(token);

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

describe('the primary button reads at WCAG AA in both themes', () => {
  const primary = /primary: '([^']+)'/.exec(kit)![1]!.split(/\s+/);
  const fills = primary.flatMap((c) => /^(?:hover:)?bg-([a-z]+-[a-z0-9]+)$/.exec(c)?.[1] ?? []);

  it('has white words on a brand fill, at rest and under the pointer', () => {
    expect(darkAt).toBeGreaterThan(0);
    expect(primary).toContain('text-white');
    expect(fills).toEqual(['brand-600', 'brand-strong']);
  });

  it.each(['brand-600', 'brand-strong'])('white on %s is at least 4.5:1, light and dark', (token) => {
    expect(ratio('#ffffff', LIGHT.get(token)!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#ffffff', inDark(token)!)).toBeGreaterThanOrEqual(4.5);
  });
});
