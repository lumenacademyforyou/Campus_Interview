/**
 * Line-art doodles and the animated page backdrop, as SVG strings so the React apps and the
 * plain-HTML landing page share them. Colours come from the `.d-*` classes in index.css,
 * so every doodle follows the light and dark themes.
 */

/** Behind the apps: a blue and amber gradient that rises and falls slowly, like a tide. */
export const TIDE_HTML = `<div class="bd-glow bd-glow-blue"></div><div class="bd-glow bd-glow-amber"></div><div class="bd-tide"></div>`;

/** Behind the landing page: the tide plus thin drifting wave lines and slow particles. */
export const BACKDROP_HTML = `<div class="bd-tide"></div>
<div class="bd-glow bd-glow-blue"></div><div class="bd-glow bd-glow-amber"></div>
<svg class="bd-waves" viewBox="0 0 1440 900" preserveAspectRatio="none" aria-hidden="true">
  <path class="bd-wave bd-w1" d="M-200 640 C 120 560, 360 720, 680 640 S 1240 560, 1640 650" />
  <path class="bd-wave bd-w2" d="M-200 700 C 160 620, 420 780, 760 700 S 1300 620, 1640 720" />
  <path class="bd-wave bd-w3" d="M-200 250 C 200 180, 460 320, 820 250 S 1320 170, 1640 260" />
</svg>
<div class="bd-particles">${Array.from({ length: 18 }, (_, i) => `<i style="--x:${(i * 53) % 100}%;--d:${14 + (i % 7) * 3}s;--s:${2 + (i % 3)}px;--o:${-(i * 1.7).toFixed(1)}s"></i>`).join('')}</div>`;

const svg = (body: string) => `<svg viewBox="0 0 160 120" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const sparkles = `<path class="d-amber" d="M132 22v8M128 26h8"/><path class="d-brand" d="M24 34v6M21 37h6"/><circle class="d-dot" cx="140" cy="58" r="2"/><circle class="d-dot" cx="18" cy="70" r="1.6"/>`;
const floor = `<path class="d-line" d="M22 104h116"/>`;

export const DOODLES = {
  /** An open box with a paper floating out: nothing here yet. */
  empty: svg(`${floor}${sparkles}
    <path class="d-fill-soft d-ink" d="M44 62l36-14 36 14v34l-36 12-36-12z"/>
    <path class="d-ink" d="M44 62l36 12 36-12M80 74v34"/>
    <path class="d-fill-brand d-ink" d="M44 62l-10 14 36 12 10-14zM116 62l10 14-36 12-10-14z"/>
    <g class="doodle-float"><rect class="d-fill-paper d-ink" x="66" y="16" width="28" height="34" rx="4"/><path class="d-brand" d="M72 26h16M72 33h12M72 40h9"/></g>`),
  /** A magnifier over a list: nothing matches the filters. */
  search: svg(`${floor}${sparkles}
    <rect class="d-fill-paper d-ink" x="34" y="30" width="64" height="70" rx="8"/>
    <path class="d-line" d="M46 46h40M46 58h32M46 70h36M46 82h24"/>
    <g class="doodle-float"><circle class="d-fill-soft d-ink" cx="104" cy="64" r="20"/><path class="d-ink" d="M118 78l16 16"/><path class="d-amber" d="M96 58a9 9 0 0 1 10-6"/></g>`),
  /** Bars and a rising line: a report with nothing to chart yet. */
  chart: svg(`${floor}${sparkles}
    <rect class="d-fill-brand d-ink" x="38" y="70" width="16" height="34" rx="3"/>
    <rect class="d-fill-soft d-ink" x="62" y="54" width="16" height="50" rx="3"/>
    <rect class="d-fill-brand d-ink" x="86" y="40" width="16" height="64" rx="3"/>
    <rect class="d-fill-soft d-ink" x="110" y="60" width="16" height="44" rx="3"/>
    <path class="d-amber doodle-draw" d="M34 52l28-16 24 10 30-24"/><circle class="d-fill-amber d-ink" cx="116" cy="22" r="4"/>`),
  /** Two people and a tick: candidates or staff. */
  people: svg(`${floor}${sparkles}
    <circle class="d-fill-soft d-ink" cx="62" cy="48" r="13"/><path class="d-fill-brand d-ink" d="M38 100c0-16 11-28 24-28s24 12 24 28z"/>
    <circle class="d-fill-paper d-ink" cx="100" cy="54" r="11"/><path class="d-fill-soft d-ink" d="M80 100c0-13 9-23 20-23s20 10 20 23z"/>
    <g class="doodle-float"><circle class="d-fill-amber d-ink" cx="122" cy="34" r="11"/><path class="d-ink" d="M117 34l4 4 7-8"/></g>`),
  /** A calendar page: sessions, slots and dates. */
  calendar: svg(`${floor}${sparkles}
    <rect class="d-fill-paper d-ink" x="40" y="30" width="80" height="70" rx="10"/>
    <path class="d-fill-brand d-ink" d="M40 50V40a10 10 0 0 1 10-10h60a10 10 0 0 1 10 10v10z"/>
    <path class="d-ink" d="M58 22v14M102 22v14"/>
    <circle class="d-dot" cx="60" cy="64" r="3"/><circle class="d-dot" cx="80" cy="64" r="3"/><circle class="d-dot" cx="100" cy="64" r="3"/><circle class="d-dot" cx="60" cy="82" r="3"/>
    <g class="doodle-float"><circle class="d-fill-amber d-ink" cx="100" cy="84" r="8"/><path class="d-ink" d="M96 84l3 3 5-6"/></g>`),
  /** A paper plane looping on a dotted trail: something is on its way. */
  loading: svg(`<path class="d-trail" d="M18 92c22-4 30-30 56-30s28 24 52 10"/>${sparkles}
    <g class="doodle-fly"><path class="d-fill-paper d-ink" d="M98 40l42-18-14 44-12-14-16 8z"/><path class="d-ink" d="M114 52l26-30"/><path class="d-fill-brand d-ink" d="M98 60l16-8-2 14z"/></g>`),
} as const;

export type Doodle = keyof typeof DOODLES;
