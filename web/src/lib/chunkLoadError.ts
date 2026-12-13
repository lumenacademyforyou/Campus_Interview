// How each browser reports a page file that could not be downloaded, or that a deploy has removed: Chrome and Edge,
// Firefox, Safari, Vite's own preloader (a page's stylesheet), and the webpack wording some extensions add.
const CHUNK_LOAD_FAILURE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|Loading (CSS )?chunk .+ failed/i;

// A failed download is not fixed by drawing the page again: React keeps the failure for the life of the tab, and only
// a reload asks the server for the current build.
export function isChunkLoadError(error: unknown): boolean {
  if (error instanceof Error) return CHUNK_LOAD_FAILURE.test(`${error.name}: ${error.message}`);
  return typeof error === 'string' && CHUNK_LOAD_FAILURE.test(error);
}
