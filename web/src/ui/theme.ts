import { useEffect, useState } from 'react';

// Light, dark, or follow the device. The choice is kept per browser; the inline script in each index.html applies it
// before the first paint so a dark-mode user never sees a white flash.
export type ThemeChoice = 'light' | 'dark' | 'system';
const KEY = 'scored-theme';
const media = () => window.matchMedia('(prefers-color-scheme: dark)');

export const getThemeChoice = (): ThemeChoice => (localStorage.getItem(KEY) as ThemeChoice | null) ?? 'system';
const resolve = (c: ThemeChoice) => (c === 'system' ? (media().matches ? 'dark' : 'light') : c);
const apply = (c: ThemeChoice) => {
  const t = resolve(c);
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#081a36' : '#fcf7ec');
};

export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(getThemeChoice);
  useEffect(() => {
    apply(choice);
    if (choice !== 'system') return;
    const m = media();
    const on = () => apply('system');
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [choice]);
  const set = (c: ThemeChoice) => { localStorage.setItem(KEY, c); setChoice(c); };
  const dark = resolve(choice) === 'dark';
  return { choice, dark, set, toggle: () => set(dark ? 'light' : 'dark') };
}
