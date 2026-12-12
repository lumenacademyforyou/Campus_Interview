import { createElement, lazy, useState, type ComponentType } from 'react';

// A page from a file that is downloaded when one of its pages first opens. React holds a lazy page's loading
// placeholder on screen for at least 300 ms, even when the file is already downloaded, and on a slow phone that came on
// top of the wait for the file itself. So once a file is in, its pages render at once, and each app loads the file for
// the address it opens on before its first render (the build already asks for that file alongside the HTML).
export type Pages = Record<string, unknown>;
export type PageFile = () => Promise<Pages>;

const loaded = new Map<PageFile, Pages>();

export function lazyPage(file: PageFile, name: string): ComponentType {
  const Lazy = lazy(async () => {
    const pages = await file();
    loaded.set(file, pages);
    return { default: pages[name] as ComponentType };
  });
  return function Page() {
    // Fixed for the life of the page: switching from the lazy wrapper to the page itself would remount it and lose
    // what the user had typed.
    const [Component] = useState(() => (loaded.get(file)?.[name] as ComponentType | undefined) ?? Lazy);
    return createElement(Component);
  };
}

/** Load a page file now, so its pages render without a placeholder. A failure is left for the page itself to show. */
export const loadPages = (file: PageFile | undefined): Promise<void> =>
  file ? file().then((pages) => { loaded.set(file, pages); }, () => undefined) : Promise.resolve();
