import { relative, resolve } from 'node:path';
import type { HtmlTagDescriptor, Plugin } from 'vite';
import type { OutputBundle, OutputChunk } from 'rollup';

// What each page's first screen needs, asked for alongside the HTML instead of one after another. Without it a phone
// on a slow line (150 ms, 1.6 Mbit/s) drew the page in a fallback font and with blank icons, and the candidate app sat
// on its "loading" placeholder for about a second: a browser finds a font only once it has parsed the styles, and a
// lazily loaded page only once the app's own code has run. The pages named here are the ones a visitor lands on: the
// candidate's sign-in, drive and registration pages, their portal, and the test-day sign-in; the console's overview.
export const FIRST_SCREEN: Record<string, string[]> = {
  'campus/index.html': ['campus/src/pages/public.tsx', 'campus/src/pages/portal.tsx', 'campus/src/pages/testday.tsx'],
  'console/index.html': ['console/src/pages/setup.tsx'],
};

/** The preload tags for one HTML page of the build: every font, and the named pages' chunks with what they import. */
export function firstScreenTags(bundle: OutputBundle, root: string, page: string, html: string, base = '/'): HtmlTagDescriptor[] {
  const tags: HtmlTagDescriptor[] = [];
  const files = Object.values(bundle);
  for (const f of files) {
    if (f.type === 'asset' && f.fileName.endsWith('.woff2')) {
      tags.push({ tag: 'link', attrs: { rel: 'preload', href: base + f.fileName, as: 'font', type: 'font/woff2', crossorigin: '' }, injectTo: 'head' });
    }
  }
  const want: string[] = [];
  const add = (c: OutputChunk) => {
    if (want.includes(c.fileName)) return;
    want.push(c.fileName);
    for (const i of c.imports) { const dep = bundle[i]; if (dep?.type === 'chunk') add(dep); }
  };
  for (const src of FIRST_SCREEN[page] ?? []) {
    const chunk = files.find((f): f is OutputChunk => f.type === 'chunk' && f.facadeModuleId === resolve(root, src));
    // A renamed page would otherwise drop its preload without a word, and the slow first load would quietly come back.
    if (!chunk) throw new Error(`first-screen preload: no chunk was built for ${src}; update FIRST_SCREEN in web/firstScreen.ts`);
    add(chunk);
  }
  for (const f of want) {
    if (!html.includes(`${base}${f}"`)) tags.push({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: '', href: base + f }, injectTo: 'head' });
  }
  return tags;
}

export const preloadFirstScreen = (root: string): Plugin => {
  let base = '/';
  return {
    name: 'preload-first-screen',
    apply: 'build',
    configResolved(config) { base = config.base; },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (!ctx.bundle) return html;
        const page = relative(root, ctx.filename).replaceAll('\\', '/');
        return { html, tags: firstScreenTags(ctx.bundle, root, page, html, base) };
      },
    },
  };
};
