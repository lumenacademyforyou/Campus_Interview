// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initUxMotion, onIntent, pulse } from './uxMotion.ts';

// The motion layer is one document-wide listener and observer, so it starts once for the whole file. jsdom draws
// nothing: nothing is ever "in view" and there is no IntersectionObserver, so a stand-in records what is watched.
let intersect: ((entries: { target: Element; isIntersecting: boolean }[]) => void) | undefined;
const watched: Element[] = [];

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));

function touch(type: string, x: number, y = 0): Event {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] });
  return event;
}

beforeAll(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: typeof intersect) {
        intersect = callback;
      }
      observe(el: Element) {
        watched.push(el);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  initUxMotion();
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the Scored motion layer', () => {
  it('pulses a toggle as it turns on, and not as it turns off', async () => {
    const on = document.createElement('button');
    on.setAttribute('aria-pressed', 'false');
    on.addEventListener('click', () => on.setAttribute('aria-pressed', 'true'));
    const off = document.createElement('button');
    off.setAttribute('aria-pressed', 'true');
    off.addEventListener('click', () => off.setAttribute('aria-pressed', 'false'));
    document.body.append(on, off);

    on.click();
    off.click();
    await frames();

    expect(on.classList.contains('ux-pulse')).toBe(true);
    expect(off.classList.contains('ux-pulse')).toBe(false);
  });

  it('lets a screen opt a toggle out, and pulses on request', async () => {
    const quiet = document.createElement('button');
    quiet.setAttribute('aria-pressed', 'false');
    quiet.setAttribute('data-ux-pulse', 'off');
    quiet.addEventListener('click', () => quiet.setAttribute('aria-pressed', 'true'));
    document.body.append(quiet);

    quiet.click();
    await frames();
    expect(quiet.classList.contains('ux-pulse')).toBe(false);

    pulse(quiet);
    expect(quiet.classList.contains('ux-pulse')).toBe(true);
  });

  it('crossfades an icon whose name changes, never one drawn for the first time', async () => {
    const icon = document.createElement('span');
    icon.className = 'material-symbols-outlined';
    icon.textContent = 'visibility';
    document.body.append(icon);
    await settle();
    expect(icon.classList.contains('ux-swap-in')).toBe(false);

    icon.firstChild!.nodeValue = 'visibility_off';
    await settle();
    expect(icon.classList.contains('ux-swap-in')).toBe(true);

    const replaced = document.createElement('span');
    replaced.className = 'material-symbols-outlined';
    replaced.textContent = 'dark_mode';
    document.body.append(replaced);
    await settle();
    replaced.textContent = 'light_mode';
    await settle();
    expect(replaced.classList.contains('ux-swap-in')).toBe(true);
  });

  it('shows what is on screen at once and wipes in what is below the fold when it is reached', async () => {
    expect(document.documentElement.classList.contains('ux-reveal-armed')).toBe(true);

    const above = document.createElement('section');
    above.setAttribute('data-reveal', '');
    above.getBoundingClientRect = () => ({ top: 10, bottom: 200 }) as DOMRect;
    const below = document.createElement('section');
    below.setAttribute('data-reveal', '');
    document.body.append(above, below);
    await settle();

    expect(above.classList.contains('is-revealed')).toBe(true);
    expect(below.classList.contains('is-revealed')).toBe(false);
    expect(watched).toContain(below);

    intersect?.([{ target: below, isIntersecting: true }]);
    expect(below.classList.contains('is-revealed')).toBe(true);
  });

  it('fetches a screen once, as soon as a pointer, a finger or the focus reaches its button', async () => {
    const load = vi.fn(() => Promise.resolve());
    onIntent('analytics', load);
    const tab = document.createElement('button');
    tab.setAttribute('data-prefetch', 'analytics');
    tab.innerHTML = '<span>Analytics</span>';
    document.body.append(tab);

    tab.firstElementChild!.dispatchEvent(new Event('pointerover', { bubbles: true }));
    tab.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    tab.dispatchEvent(touch('touchstart', 0));
    await settle();

    expect(load).toHaveBeenCalledTimes(1);
  });

  it('stretches a strip dragged past its start, and springs it back on release', async () => {
    const strip = document.createElement('div');
    strip.setAttribute('data-ux-rubber', '');
    strip.innerHTML = '<button>One</button><button>Two</button>';
    document.body.append(strip);
    await settle();
    const [first, second] = [...strip.children] as HTMLElement[];

    strip.dispatchEvent(touch('touchstart', 100));
    strip.dispatchEvent(touch('touchmove', 120));
    strip.dispatchEvent(touch('touchmove', 220));
    expect(first!.style.translate).toBe('35px');
    expect(second!.style.translate).toBe('35px');

    strip.dispatchEvent(touch('touchmove', 2000));
    expect(first!.style.translate).toBe('56px');

    strip.dispatchEvent(touch('touchend', 0));
    expect(first!.style.translate).toBe('');
    expect(strip.classList.contains('ux-rubber-release')).toBe(true);
  });

  it('leaves a vertical swipe to the page', async () => {
    const strip = document.createElement('div');
    strip.setAttribute('data-ux-rubber', '');
    strip.innerHTML = '<button>One</button>';
    document.body.append(strip);
    await settle();

    strip.dispatchEvent(touch('touchstart', 100, 100));
    strip.dispatchEvent(touch('touchmove', 140, 300));
    strip.dispatchEvent(touch('touchmove', 180, 500));
    expect((strip.firstElementChild as HTMLElement).style.translate).toBe('');
  });
});
