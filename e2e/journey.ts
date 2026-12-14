/**
 * The whole journey in a real browser, against the built apps on a fresh server: a student registers, signs in to the
 * portal, a scheduled candidate sits and submits the test, and staff find the new candidate in the console and export
 * the list. Not part of `npm test`, because it needs a build: run `npm run e2e`.
 *
 * Fullscreen is entered here as on a lab PC, but what happens when a candidate leaves it can't be driven from a script:
 * check that by hand on a lab PC before each drive (docs/go-live.md).
 */
import { fork, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page, type Route } from 'playwright';

type Ready = { port: number; code: string; candidate: { candidateId: string; dob: string; name: string }; staff: { email: string; password: string } };

async function serve() {
  const { createApp } = await import('../server/src/app.ts');
  const { loadTenants } = await import('../server/src/http.ts');
  const { seedDemo, DEMO } = await import('../server/seed/seed.ts');
  const app = await createApp();
  const demo = (await seedDemo())!;
  await loadTenants();
  const server = app.listen(0, () => {
    const a = server.address();
    process.send!({ port: typeof a === 'object' && a ? a.port : 0, code: demo.liveSessionCode, candidate: demo.candidates[0], staff: { email: DEMO.staff[0].email, password: DEMO.password } } satisfies Ready);
  });
}

async function main() {
  if (!existsSync(resolve('dist/web/campus/index.html'))) throw new Error('Build the apps first: npm run build');
  const dataDir = mkdtempSync(join(tmpdir(), 'campus-e2e-'));
  const child: ChildProcess = fork(fileURLToPath(import.meta.url), ['--serve'], {
    execArgv: ['--import', 'tsx'], env: { ...process.env, DATA_DIR: dataDir, VITEST: '', JOBS: 'off' }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const ready = await new Promise<Ready>((res, rej) => { child.once('message', (m) => res(m as Ready)); child.once('exit', (c) => rej(new Error(`server exited (${c})`))); });
  const base = `http://127.0.0.1:${ready.port}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) problems.push(`console: ${m.text()}`); });
  let step = '';
  const run = async (name: string, fn: () => Promise<void>) => {
    step = name;
    const t0 = Date.now();
    await fn();
    console.log(`  ✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  };
  let ok = false;
  try {
    console.log(`Journey against ${base}`);
    await run('a student registers with an SMS code and gets a Candidate ID', () => register(page, base, dataDir));
    await run('they sign in to the portal with their mobile', () => portal(page, base));
    await run('a page whose file drops once still opens; one that keeps failing offers a reload', () => droppedDownloads(page, base));
    await run('a scheduled candidate signs in on test day, answers and submits', () => testDay(page, base, ready));
    await run('in the dark theme the primary button keeps its words at 4.5:1, under the pointer too', () => darkButton(page, base));
    await run('staff sign in, find the new candidate and export the list as Excel', () => consoleCheck(page, base, ready));
    if (problems.length) throw new Error(`The browser reported errors:\n  ${problems.join('\n  ')}`);
    ok = true;
    console.log('PASS');
  } catch (e: any) {
    const shot = join(tmpdir(), `campus-e2e-failure-${Date.now()}.png`);
    await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
    console.error(`FAIL at "${step}": ${e?.message ?? e}\n  screenshot: ${shot}`);
  } finally {
    await browser.close();
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
    rmSync(dataDir, { recursive: true, force: true });
  }
  process.exit(ok ? 0 : 1);
}

const devCode = async (page: Page) => (await page.getByText(/Demo mode: your code is/).locator('b').textContent())!.trim();
/** The first real option of a select, whatever the demo data calls it. */
const chooseFirst = async (page: Page, label: string) => {
  const sel = page.getByLabel(label, { exact: true });
  const value = await sel.evaluate((s: HTMLSelectElement) => [...s.options].find((o) => o.value)!.value);
  await sel.selectOption(value);
};

async function register(page: Page, base: string, dataDir: string) {
  const files = join(dataDir, 'e2e-files');
  mkdirSync(files, { recursive: true });
  writeFileSync(join(files, 'resume.pdf'), '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
  writeFileSync(join(files, 'photo.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPj/HwAEBQIAhd9DXQAAAABJRU5ErkJggg==', 'base64'));

  await page.goto(`${base}/campus/d/campus-2027`);
  await page.getByRole('link', { name: 'Register', exact: true }).click();
  await page.getByLabel('Mobile number').fill('9123456780');
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('Code', { exact: true }).fill(await devCode(page));
  await page.getByRole('button', { name: 'Verify' }).click();

  await page.getByLabel('Full name').fill('Asha Journey');
  await page.getByLabel('Email').fill('e2e.candidate@student.test');
  await page.getByLabel('Date of birth').fill('2004-03-04');
  await page.getByRole('button', { name: 'Continue' }).click();

  await page.getByLabel('Track').selectOption('technical');
  await chooseFirst(page, 'College');
  await chooseFirst(page, 'Department');
  await page.getByLabel('Degree').selectOption('B.Tech');
  await page.getByLabel('Year of passing').fill('2027');
  await page.getByLabel('Active backlogs').fill('0');
  await page.getByLabel('Aggregate').fill('8.2');
  await page.getByLabel('Scale').selectOption('cgpa10');
  await page.getByRole('button', { name: 'Continue' }).click();

  await page.getByLabel('Programming language for the test').selectOption('python');
  await page.getByLabel(/^Resume/).setInputFiles(join(files, 'resume.pdf'));
  await page.getByLabel(/^Photo/).setInputFiles(join(files, 'photo.png'));
  await page.getByRole('button', { name: 'Continue' }).click();

  await page.getByLabel(/may use my details/).check();
  await page.getByLabel(/Send me messages/).check();
  await page.getByRole('button', { name: 'Submit registration' }).click();
  await page.getByText('Registration received').waitFor();
  const id = (await page.locator('p.font-mono').first().textContent())!.trim();
  if (!/^[A-Z0-9]{3}\d{6}$/.test(id)) throw new Error(`Unexpected Candidate ID "${id}"`);
}

async function portal(page: Page, base: string) {
  await page.goto(`${base}/campus/sign-in`);
  await page.getByLabel('Registered mobile number').fill('9123456780');
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('Code', { exact: true }).fill(await devCode(page));
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(/\/campus\/home/);
  await page.getByRole('heading', { name: 'Hello, Asha' }).waitFor();
  await page.getByText('Your progress').waitFor();
}

// Each in a tab of its own (the same signed-in browser), so the failures it causes on purpose are not counted as the
// journey's errors, and each tab downloads the practice file afresh.
async function droppedDownloads(page: Page, base: string) {
  const practiceFile = '**/assets/practice-*.js';
  const openPractice = async (tab: Page) => {
    await tab.goto(`${base}/campus/home`);
    await tab.getByRole('heading', { name: 'Hello, Asha' }).waitFor();
    await tab.getByRole('link', { name: 'Practice', exact: true }).first().click();
  };

  // A dropped connection: the file is asked for again and the page opens.
  const flaky = await page.context().newPage();
  let asked = 0;
  await flaky.route(practiceFile, (r) => (asked++ === 0 ? r.abort('internetdisconnected') : r.continue()));
  await openPractice(flaky);
  await flaky.getByRole('heading', { name: 'Practice test' }).waitFor();
  if (asked < 2) throw new Error(`The practice file was asked for ${asked} time(s)`);
  await flaky.close();

  // A file that never arrives: the page says so with a reload, the header stays usable, and the reload opens the page.
  const failing = await page.context().newPage();
  const drop = (r: Route) => r.abort('internetdisconnected');
  await failing.route(practiceFile, drop);
  await openPractice(failing);
  await failing.getByRole('alert').filter({ hasText: 'This page couldn’t be downloaded' }).waitFor({ timeout: 15_000 });
  if (!(await failing.getByRole('link', { name: 'Home', exact: true }).first().isVisible())) throw new Error('The header went with the page');
  await failing.unroute(practiceFile, drop);
  await failing.getByRole('button', { name: 'Reload page' }).click();
  await failing.getByRole('heading', { name: 'Practice test' }).waitFor();
  await failing.close();
}

async function testDay(page: Page, base: string, ready: Ready) {
  await page.goto(`${base}/campus/test`);
  await page.getByLabel('Candidate ID').fill(ready.candidate.candidateId);
  await page.getByLabel('Date of birth').fill(ready.candidate.dob);
  await page.getByLabel('Session code').fill(ready.code);
  await page.locator('form button[type="submit"]').click();
  await page.getByLabel(/I have read the instructions/).check();
  await page.getByRole('button', { name: /Start the test|Resume the test/ }).click();
  await page.waitForURL(/\/campus\/test\/run/);
  await page.getByText('Question 1', { exact: true }).waitFor();
  const back = page.getByRole('button', { name: /Return to fullscreen|Continue the test/ });
  if (await back.isVisible()) await back.click();

  // Answer the first three questions, whatever their type.
  for (let i = 0; i < 3; i++) {
    const choice = page.locator('[role="radio"], [role="checkbox"]').first();
    if (await choice.count()) await choice.click();
    else await page.getByLabel('Your answer').fill('42');
    await page.getByRole('button', { name: 'Save & next' }).click();
  }
  // The answers reach the server before submit (the screen saves 0.8 s after a change).
  await page.waitForResponse((r) => r.url().includes('/answers') && r.request().method() === 'PUT' && r.ok(), { timeout: 10_000 });
  await page.getByRole('button', { name: 'Submit test' }).first().click();
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await page.waitForURL(/\/campus\/test\/submitted/);
}

// WCAG AA for the kit's primary button in the dark theme, measured on the console sign-in: its fill gave white words
// 3.9:1 and its hover 1.8:1 before 14 Dec 2026. Nothing is submitted, and the theme goes back to the default after.
async function darkButton(page: Page, base: string) {
  const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = (rgb: string) => {
    const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
    return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
  };
  await page.goto(`${base}/console/login`);
  await page.evaluate(() => localStorage.setItem('scored-theme', 'dark'));
  await page.reload();
  const button = page.locator('form button[type="submit"]');
  try {
    for (const state of ['at rest', 'under the pointer']) {
      if (state === 'under the pointer') await button.hover();
      await page.waitForTimeout(400); // past the colour transition
      const seen = await button.evaluate((el) => {
        const style = getComputedStyle(el);
        return { theme: document.documentElement.dataset.theme, fill: style.backgroundColor, words: style.color };
      });
      if (seen.theme !== 'dark') throw new Error(`the sign-in is in the ${seen.theme} theme, not dark`);
      if (!/^rgb\(/.test(seen.fill)) throw new Error(`the button's fill is ${seen.fill}, not a solid colour`);
      const [hi, lo] = [lum(seen.words), lum(seen.fill)].sort((a, b) => b - a);
      const ratio = (hi! + 0.05) / (lo! + 0.05);
      if (ratio < 4.5) throw new Error(`${state}: ${seen.words} on ${seen.fill} is ${ratio.toFixed(2)}:1, under 4.5:1`);
    }
  } finally {
    await page.evaluate(() => localStorage.removeItem('scored-theme'));
  }
}

async function consoleCheck(page: Page, base: string, ready: Ready) {
  await page.goto(`${base}/console/login`);
  await page.getByLabel('Email').fill(ready.staff.email);
  await page.getByLabel('Password').fill(ready.staff.password);
  await page.locator('form button[type="submit"]').click();
  await page.getByRole('link', { name: 'Candidates' }).first().click();
  await page.getByText('Asha Journey').first().waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export', exact: true }).click()]);
  if (!download.suggestedFilename().endsWith('.xlsx')) throw new Error(`Export gave ${download.suggestedFilename()}`);
  await page.getByRole('link', { name: 'Results' }).first().click();
  await page.getByText(ready.candidate.name).first().waitFor();
}

if (process.argv.includes('--serve')) await serve();
else await main();
