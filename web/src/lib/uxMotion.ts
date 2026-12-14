/**
 * The script half of the Scored motion layer (ux-motion.css): pulse to confirm, icon crossfades, the rubber band,
 * mask reveals and prefetch on intent. One call at startup, initUxMotion(); everything else is found by attributes, so
 * a kit marks an element once and every screen gets the behaviour. Under prefers-reduced-motion nothing moves; only
 * prefetching, which is not motion, still runs.
 */
const PULSE_TARGETS =
  '[data-ux-pulse], [aria-pressed], input[type=checkbox], input[type=radio], [role=switch], [role=checkbox], [role=radio], [role=menuitemcheckbox], [role=menuitemradio]';
const BIND_TARGETS = '[data-reveal]:not(.is-revealed), [data-ux-rubber]:not([data-ux-rubber-bound])';
const DEFAULT_ICONS = '.material-symbols-outlined, .material-symbols-rounded, .material-icons, [data-ux-icon]';

const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function restart(el: Element, className: string): void {
  if (reducedMotion()) return;
  el.classList.remove(className);
  el.getBoundingClientRect(); // a fresh start for the animation (an svg icon has no offsetWidth)
  el.classList.add(className);
  el.addEventListener('animationend', () => el.classList.remove(className), { once: true });
}

/** 1. The confirm pulse on one element: call it when an action has succeeded (saved, sent, marked). */
export function pulse(el: Element | null | undefined): void {
  if (el) restart(el, 'ux-pulse');
}

const isOn = (el: Element): boolean =>
  ['aria-pressed', 'aria-checked', 'aria-selected'].some((name) => el.getAttribute(name) === 'true') ||
  (el instanceof HTMLInputElement && el.checked) ||
  ['on', 'checked', 'active'].includes(el.getAttribute('data-state') ?? '');

/** A hidden native input (drawn by a styled sibling) pulses through its label instead. */
function pulseTarget(el: Element): Element {
  if (!(el instanceof HTMLInputElement) || el.getBoundingClientRect().width > 4) return el;
  return el.closest('label') ?? el.parentElement ?? el;
}

function inView(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.top < (window.innerHeight || document.documentElement.clientHeight) && r.bottom > 0;
}

/** 4. Rubber band: a horizontal strip dragged past its end follows the finger with resistance, then springs back. */
export function attachRubberBand(strip: HTMLElement): () => void {
  let originX = 0;
  let originY = 0;
  let edgeX: number | null = null;
  let tracking = false;
  let offset = 0;
  // The translate property, not transform, so a child's own transform or scale (a pressed button shrinking) is kept.
  const place = (x: number) => {
    for (const child of strip.children) (child as HTMLElement).style.translate = x ? `${x}px` : '';
  };
  const start = (e: TouchEvent) => {
    const t = e.touches[0];
    if (!t || reducedMotion()) return;
    originX = t.clientX;
    originY = t.clientY;
    edgeX = null;
    tracking = true;
    strip.classList.remove('ux-rubber-release');
  };
  const move = (e: TouchEvent) => {
    const t = e.touches[0];
    if (!tracking || !t) return;
    const dx = t.clientX - originX;
    if (Math.abs(t.clientY - originY) > Math.abs(dx)) return; // a vertical gesture is the page's
    const max = strip.scrollWidth - strip.clientWidth;
    const pastStart = strip.scrollLeft <= 0 && dx > 0;
    const pastEnd = strip.scrollLeft >= max - 1 && dx < 0;
    if (!pastStart && !pastEnd) {
      edgeX = null;
      return;
    }
    edgeX ??= t.clientX;
    const pull = t.clientX - edgeX;
    // The further past the edge, the less it gives: never more than 56 px.
    offset = Math.sign(pull) * Math.min(56, Math.abs(pull) * 0.35);
    place(offset);
  };
  const end = () => {
    tracking = false;
    if (!offset) return;
    offset = 0;
    strip.classList.add('ux-rubber-release');
    place(0);
  };
  const opts: AddEventListenerOptions = { passive: true };
  strip.addEventListener('touchstart', start, opts);
  strip.addEventListener('touchmove', move, opts);
  strip.addEventListener('touchend', end, opts);
  strip.addEventListener('touchcancel', end, opts);
  return () => {
    strip.removeEventListener('touchstart', start);
    strip.removeEventListener('touchmove', move);
    strip.removeEventListener('touchend', end);
    strip.removeEventListener('touchcancel', end);
  };
}

const prefetchers = new Map<string, () => unknown>();
const prefetched = new Set<string>();

/** 9. Doherty threshold: what [data-prefetch="<key>"] loads the moment a pointer, a finger or the focus reaches it. */
export function onIntent(key: string, load: () => unknown): void {
  prefetchers.set(key, load);
}

let started = false;

export function initUxMotion(options: { icons?: string } = {}): void {
  if (started || typeof document === 'undefined') return;
  started = true;
  const icons = options.icons ?? DEFAULT_ICONS;
  const root = document.documentElement;

  // 1. Pulse to confirm: after the click has been handled and the new state drawn.
  document.addEventListener(
    'click',
    (e) => {
      const el = (e.target as Element | null)?.closest?.(PULSE_TARGETS);
      if (!el || el.getAttribute('data-ux-pulse') === 'off') return;
      requestAnimationFrame(() => requestAnimationFrame(() => el.isConnected && isOn(el) && pulse(pulseTarget(el))));
    },
    true,
  );

  // 5. Reveal with masks: what is on screen now is shown as it is; what is below the fold wipes in when reached.
  const reveal =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              entry.target.classList.add('is-revealed');
              reveal?.unobserve(entry.target);
            }
          },
          { rootMargin: '0px 0px -8% 0px' },
        )
      : null;
  const bindOne = (el: HTMLElement) => {
    if (el.hasAttribute('data-ux-rubber')) {
      el.setAttribute('data-ux-rubber-bound', '');
      attachRubberBand(el);
    }
    if (el.hasAttribute('data-reveal') && !el.classList.contains('is-revealed')) {
      if (!reveal || inView(el)) el.classList.add('is-revealed');
      else reveal.observe(el);
    }
  };
  const bind = (scope: Element | Document) => {
    if (scope instanceof HTMLElement && scope.matches(BIND_TARGETS)) bindOne(scope);
    for (const el of scope.querySelectorAll<HTMLElement>(BIND_TARGETS)) bindOne(el);
  };
  bind(document);
  root.classList.add('ux-reveal-armed');

  // 3. Crossfade icons with blur: only an icon that changes, never one drawn for the first time.
  const swaps = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') {
        const icon = record.target.parentElement;
        if (icon?.matches(icons)) restart(icon, 'ux-swap-in');
        continue;
      }
      if (record.type === 'attributes') {
        const el = record.target as Element;
        if (el.matches(icons) && (record.oldValue ?? '') !== el.getAttribute('class')) {
          const was = (record.oldValue ?? '').split(/\s+/).filter((c) => c !== 'ux-swap-in').sort().join(' ');
          const now = [...el.classList].filter((c) => c !== 'ux-swap-in').sort().join(' ');
          if (was !== now) restart(el, 'ux-swap-in');
        }
        continue;
      }
      const host = record.target as Element;
      if (host.nodeType === 1 && host.matches(icons) && record.removedNodes.length) {
        restart(host, 'ux-swap-in'); // the icon's text replaced whole
        continue;
      }
      const replacedIcon = [...record.removedNodes].some((n) => n instanceof Element && n.matches(icons));
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (replacedIcon && node.matches(icons)) restart(node, 'ux-swap-in');
        bind(node);
      }
    }
  });
  swaps.observe(document.body ?? root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class'],
    attributeOldValue: true,
  });

  // 9. Prefetch on intent.
  const intent = (e: Event) => {
    const key = (e.target as Element | null)?.closest?.('[data-prefetch]')?.getAttribute('data-prefetch');
    if (!key || prefetched.has(key)) return;
    const load = prefetchers.get(key);
    if (!load) return;
    prefetched.add(key);
    void Promise.resolve()
      .then(load)
      .catch(() => prefetched.delete(key));
  };
  document.addEventListener('pointerover', intent, { passive: true });
  document.addEventListener('touchstart', intent, { passive: true });
  document.addEventListener('focusin', intent);
}
