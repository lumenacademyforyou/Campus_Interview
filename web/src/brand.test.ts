import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The company is Scored Technologies, and the wordmark says so: TECHNOLOGIES is set under the word in the artwork, so
// every page that draws the file shows it. The lockup is 406 x 149 (the word alone was 406 x 112); a file swapped back
// to the bare word would be 112 px tall and fail here.
const web = join(import.meta.dirname, '..');
const png = (f: string) => { const b = readFileSync(join(web, 'public/brand', f)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

describe('the Scored wordmark carries TECHNOLOGIES', () => {
  it('in both cuts', () => {
    expect(png('scored-wordmark.png')).toEqual([406, 149]);
    expect(png('scored-wordmark-reversed.png')).toEqual([406, 149]);
  });
  it('and is named Scored Technologies wherever it is drawn with a name', () => {
    expect(readFileSync(join(web, 'src/ui/kit.tsx'), 'utf8')).toContain("alt={app ? `Scored Technologies ${app}` : 'Scored Technologies'}");
    expect(readFileSync(join(web, 'index.html'), 'utf8')).not.toMatch(/alt="Scored"/);
  });
});
