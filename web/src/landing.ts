import './index.css';
import { BACKDROP_HTML } from './ui/art.ts';
import { initUxMotion } from './lib/uxMotion.ts';

// The same drifting backdrop as the apps.
const bd = document.createElement('div');
bd.className = 'app-backdrop';
bd.setAttribute('aria-hidden', 'true');
bd.innerHTML = BACKDROP_HTML;
document.body.prepend(bd);

// The landing page is plain HTML: this wires its theme switch and the scroll reveal.
const KEY = 'scored-theme';
const btn = document.getElementById('theme');
const sync = () => {
  const dark = document.documentElement.dataset.theme === 'dark';
  if (btn) btn.firstElementChild!.textContent = dark ? 'light_mode' : 'dark_mode';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#081a36' : '#fcf7ec');
};
btn?.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem(KEY, next);
  document.documentElement.dataset.theme = next;
  sync();
});
sync();

// The motion layer the apps share: [data-reveal] sections wipe in through a mask as they scroll into view (what is on
// screen at load is shown at once, so nothing waits blank), the theme icon crossfades, and nothing moves for visitors
// who ask for reduced motion.
initUxMotion({ icons: '.icon' });

// Real visitors' Core Web Vitals (lib/webVitals.ts), only from a real build: its own small chunk, loaded after the first
// render so it never delays it. The library reads the browser's buffered timings, so nothing is missed by waiting.
if (import.meta.env.PROD) void import('./lib/webVitals.ts').then((v) => v.reportWebVitals('/api/vitals'));
