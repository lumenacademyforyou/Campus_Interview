import { createElement, lazy, useState, type ComponentType } from 'react';

// A page from a file that is downloaded when one of its pages first opens. React holds a lazy page's loading
// placeholder on screen for at least 300 ms, even when the file is already downloaded, and on a slow phone that came on
// top of the wait for the file itself. So once a file is in, its pages render at once, and each app loads the file for
// the address it opens on before its first render (the build already asks for that file alongside the HTML).
export type Pages = Record<string, unknown>;
export type PageFile = () => Promise<Pages>;

const loaded = new Map<PageFile, Pages>();
// One download per file at a time: a preload still on its way is the one a page waits for. A failed one is forgotten,
// so the next asks afresh.
const pending = new Map<PageFile, Promise<Pages>>();

// A phone's connection drops for a moment and a page file fails to download: React keeps that failure for the life of
// the tab, so the page could only be had again by reloading. Asking again after a pause gets most of those through. A
// file that a deploy has removed fails every time; PageError offers the reload for that (web/src/ui/PageError.tsx).
export const RETRY_DELAYS_MS = [400, 1500];

export async function loadWithRetry<T>(load: () => Promise<T>, delaysMs: readonly number[] = RETRY_DELAYS_MS): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await load();
    } catch (err) {
      if (attempt >= delaysMs.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]));
    }
  }
}

function fetchPages(file: PageFile, delaysMs: readonly number[] = RETRY_DELAYS_MS): Promise<Pages> {
  let download = pending.get(file);
  if (!download) {
    download = loadWithRetry(file, delaysMs).then(
      (pages) => { loaded.set(file, pages); return pages; },
      (err: unknown) => { pending.delete(file); throw err; },
    );
    pending.set(file, download);
  }
  return download;
}

export function lazyPage(file: PageFile, name: string): ComponentType {
  const Lazy = lazy(async () => ({ default: (await fetchPages(file))[name] as ComponentType }));
  return function Page() {
    // Fixed for the life of the page: switching from the lazy wrapper to the page itself would remount it and lose
    // what the user had typed.
    const [Component] = useState(() => (loaded.get(file)?.[name] as ComponentType | undefined) ?? Lazy);
    return createElement(Component);
  };
}

/** Load a page file now, so its pages render without a placeholder. A failure is left for the page itself to show. */
export const loadPages = (file: PageFile | undefined, delaysMs?: readonly number[]): Promise<void> =>
  file ? fetchPages(file, delaysMs).then(() => undefined, () => undefined) : Promise.resolve();
