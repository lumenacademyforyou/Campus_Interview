import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// A CSS blur over a large, drifting shape is redrawn on every frame, and on a weak phone or laptop it held the first
// second of a page still. Glows are radial gradients (`soft-glow`, `.bd-glow` in index.css); frosted glass on a bar
// (`backdrop-blur`) is a different, smaller effect and is allowed.
const web = join(import.meta.dirname, '..');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (n === 'node_modules' || n === 'public') return [];
  return statSync(p).isDirectory() ? files(p) : /\.(tsx?|css|html)$/.test(n) && !n.endsWith('.test.ts') ? [p] : [];
});

describe('the pages draw no heavy blur', () => {
  it('has no blur filter or blur utility on a shape', () => {
    const found = files(web).filter((f) => /(?<!backdrop-)\bblur-(sm|md|lg|xl|2xl|3xl)\b|(?<!backdrop-)filter:\s*blur\(/.test(readFileSync(f, 'utf8')));
    expect(found).toEqual([]);
  });
});
