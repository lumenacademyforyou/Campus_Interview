import { describe, expect, it } from 'vitest';
import type { OutputBundle } from 'rollup';
import { FIRST_SCREEN, firstScreenTags } from './firstScreen.ts';

const root = '/app/web';
const chunk = (fileName: string, facade: string | null, imports: string[] = []) =>
  ({ type: 'chunk', fileName, facadeModuleId: facade, imports }) as unknown;
const bundle = {
  'assets/sans.woff2': { type: 'asset', fileName: 'assets/sans.woff2' },
  'assets/icons.woff2': { type: 'asset', fileName: 'assets/icons.woff2' },
  'assets/kit.js': chunk('assets/kit.js', null),
  'assets/format.js': chunk('assets/format.js', null),
  'assets/public.js': chunk('assets/public.js', `${root}/campus/src/pages/public.tsx`, ['assets/kit.js', 'assets/format.js']),
  'assets/portal.js': chunk('assets/portal.js', `${root}/campus/src/pages/portal.tsx`, ['assets/kit.js']),
  'assets/testday.js': chunk('assets/testday.js', `${root}/campus/src/pages/testday.tsx`),
} as unknown as OutputBundle;
const hrefs = (rel: string, html = '') => firstScreenTags(bundle, root, 'campus/index.html', html).filter((t) => t.attrs?.rel === rel).map((t) => t.attrs!.href);

describe('the first screen is asked for alongside the HTML', () => {
  it('preloads every font, so text never draws in a fallback face first', () => {
    expect(hrefs('preload')).toEqual(['/assets/sans.woff2', '/assets/icons.woff2']);
  });

  it('preloads the pages a visitor lands on, with the files they import, once each', () => {
    expect(hrefs('modulepreload')).toEqual(['/assets/public.js', '/assets/kit.js', '/assets/format.js', '/assets/portal.js', '/assets/testday.js']);
  });

  it('leaves out what the page already asks for', () => {
    expect(hrefs('modulepreload', '<link rel="modulepreload" href="/assets/kit.js">')).not.toContain('/assets/kit.js');
  });

  it('fails the build when a named page has no chunk, instead of quietly dropping its preload', () => {
    const missing = { ...bundle } as Record<string, unknown>;
    delete missing['assets/testday.js'];
    expect(() => firstScreenTags(missing as OutputBundle, root, 'campus/index.html', '')).toThrow(/testday\.tsx/);
  });

  it('names a page for each app that lazily loads its pages', () => {
    expect(Object.keys(FIRST_SCREEN).sort()).toEqual(['campus/index.html', 'console/index.html']);
  });
});
