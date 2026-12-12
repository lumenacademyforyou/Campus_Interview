import type { PageFile } from '../../src/lib/lazyPage.ts';

// The candidate app's page files. Each is downloaded when one of its pages first opens; the test-day pages are one file,
// so signing in for the test downloads all of it and nothing has to load while a student is answering.
export const publicPages: PageFile = () => import('./pages/public.tsx');
export const portal: PageFile = () => import('./pages/portal.tsx');
export const practice: PageFile = () => import('./pages/practice.tsx');
export const testday: PageFile = () => import('./pages/testday.tsx');

// The page file for the address the app opens on. It is loaded before the first render, so the page appears whole
// rather than behind a loading placeholder (the build asks for these files alongside the HTML: web/firstScreen.ts).
export function fileFor(path: string, signedIn: boolean): PageFile | undefined {
  const p = path.replace(/^\/campus/, '') || '/';
  if (/^\/test(\/|$)/.test(p)) return testday;
  if (/^\/practice\/run(\/|$)/.test(p)) return practice;
  if (/^\/(d|registered|sign-in|verify)(\/|$)/.test(p)) return publicPages;
  // A page behind sign-in sends a visitor who isn't signed in to the sign-in page.
  if (!signedIn) return /^\/(home|profile|admit-card|system-check|practice|interviews|offer|notifications)?(\/|$)/.test(p) ? publicPages : undefined;
  if (/^\/practice(\/|$)/.test(p)) return practice;
  if (/^\/(home|profile|admit-card|system-check|interviews|offer|notifications)?(\/|$)/.test(p)) return portal;
  return undefined;
}

