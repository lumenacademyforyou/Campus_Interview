// A page file that fails to download is asked for again before its page gives up, and one download serves every page
// in the file. Rendered to a string: a page draws only once its file is in, with no loading placeholder.
import { createElement, Suspense, type ComponentType } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { isChunkLoadError } from './chunkLoadError.ts';
import { lazyPage, loadPages, loadWithRetry, type PageFile } from './lazyPage.ts';

const Home = () => createElement('h1', null, 'Hello, Asha');
const Offer = () => createElement('h1', null, 'Your offer');
const draw = (Page: ComponentType) => renderToString(createElement(Suspense, { fallback: createElement('p', null, 'Loading') }, createElement(Page)));
const dropped = () => new TypeError('Failed to fetch dynamically imported module: https://campus.example/assets/portal-Ab12.js');

describe('loadWithRetry', () => {
  it('asks again after each pause, and gives back the first answer that arrives', async () => {
    const load = vi.fn().mockRejectedValueOnce(dropped()).mockRejectedValueOnce(dropped()).mockResolvedValue('file');
    await expect(loadWithRetry(load, [0, 0])).resolves.toBe('file');
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('gives up with the failure once the pauses run out', async () => {
    const load = vi.fn().mockRejectedValue(dropped());
    await expect(loadWithRetry(load, [0])).rejects.toThrow(/dynamically imported module/);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('lazyPage when a download fails', () => {
  it('a page whose file failed to download once still opens, with no placeholder', async () => {
    const file = vi.fn<PageFile>().mockRejectedValueOnce(dropped()).mockResolvedValue({ Home });
    await loadPages(file, [0]);
    const html = draw(lazyPage(file, 'Home'));
    expect(html).toContain('Hello, Asha');
    expect(html).not.toContain('Loading');
    expect(file).toHaveBeenCalledTimes(2);
  });

  it('the pages of one file share one download', async () => {
    const file = vi.fn<PageFile>().mockResolvedValue({ Home, Offer });
    await Promise.all([loadPages(file, [0]), loadPages(file, [0])]);
    expect(draw(lazyPage(file, 'Home'))).toContain('Hello, Asha');
    expect(draw(lazyPage(file, 'Offer'))).toContain('Your offer');
    expect(file).toHaveBeenCalledTimes(1);
  });

  it('a load that failed is forgotten, so the next one asks afresh', async () => {
    const file = vi.fn<PageFile>().mockRejectedValueOnce(dropped()).mockResolvedValue({ Home });
    await loadPages(file, []);
    await loadPages(file, []);
    expect(file).toHaveBeenCalledTimes(2);
    expect(draw(lazyPage(file, 'Home'))).toContain('Hello, Asha');
  });
});

describe('isChunkLoadError', () => {
  it("recognises each browser's wording for a page file that did not download", () => {
    for (const message of [
      'Failed to fetch dynamically imported module: https://campus.example/assets/practice-Ab12.js',
      'error loading dynamically imported module: https://campus.example/assets/practice-Ab12.js',
      'Importing a module script failed.',
      'Unable to preload CSS for /assets/practice-Ab12.css',
    ]) expect(isChunkLoadError(new TypeError(message)), message).toBe(true);
  });

  it('leaves ordinary errors alone, so they keep their Try again', () => {
    expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'map')"))).toBe(false);
    expect(isChunkLoadError(new Error('Failed to fetch'))).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});
