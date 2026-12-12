import { describe, expect, it } from 'vitest';
import { fileFor, portal, practice, publicPages, testday } from './pageFiles.ts';

// The file loaded before the first render must be the one the address shows, or the loading placeholder comes back.
describe('the page file for the address the candidate app opens on', () => {
  it('is the public pages for sign-in, a drive, registration and verification', () => {
    for (const p of ['/campus/sign-in', '/campus/d/campus-2027', '/campus/d/x/register', '/campus/registered', '/campus/verify/abc']) expect(fileFor(p, false)).toBe(publicPages);
  });
  it('is the test-day pages on test day, signed in to the portal or not', () => {
    for (const p of ['/campus/test', '/campus/test/run', '/campus/test/submitted']) { expect(fileFor(p, false)).toBe(testday); expect(fileFor(p, true)).toBe(testday); }
  });
  it('is the portal for a signed-in candidate, and the sign-in page for anyone else', () => {
    for (const p of ['/campus', '/campus/', '/campus/home', '/campus/offer', '/campus/admit-card']) { expect(fileFor(p, true)).toBe(portal); expect(fileFor(p, false)).toBe(publicPages); }
  });
  it('is the practice pages for practice', () => {
    expect(fileFor('/campus/practice', true)).toBe(practice);
    expect(fileFor('/campus/practice/run', false)).toBe(practice);
  });
  it('is nothing for an address with no page', () => {
    expect(fileFor('/campus/homework', true)).toBeUndefined();
  });
});
