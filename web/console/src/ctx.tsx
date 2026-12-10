import { createContext, useContext, useState } from 'react';
import { cx } from '../../src/ui/kit.tsx';

export interface Me { userId: string; name: string; roles: string[]; permissions: string[]; tenant: { slug: string; name: string; features: string[] } }
export interface Drive { id: string; name: string; slug: string; status: string; registrations: number; [k: string]: any }
export interface Ctx { me: Me; can: (...perms: string[]) => boolean; drives: Drive[]; drive: Drive | null; setDriveId: (id: string) => void; reloadDrives: () => void }

export const ConsoleCtx = createContext<Ctx>(null as any);
export const useConsole = () => useContext(ConsoleCtx);

export function useDriveId() {
  const [id, set] = useState(() => localStorage.getItem('console-drive') ?? '');
  return [id, (v: string) => { localStorage.setItem('console-drive', v); set(v); }] as const;
}

/** Single-series bar chart for histograms and funnels: one hue, rounded data ends, a hover tooltip per bar. */
export function Bars({ data, label, height = 140, marker }: { data: { label: string; value: number; hint?: string }[]; label: string; height?: number; marker?: number | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <figure aria-label={label} className="relative">
      <div className="flex items-end gap-0.5 border-b border-line-strong" style={{ height }}>
        {data.map((d, i) => (
          <div key={i} className="relative flex h-full flex-1 items-end" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <div className={cx('w-full rounded-t', hover === i ? 'bg-brand-700' : 'bg-brand-500', marker != null && Number(d.label.split('–')[0]) < marker && 'opacity-50')}
              style={{ height: `${(d.value / max) * 100}%`, minHeight: d.value ? 2 : 0 }} />
            {hover === i && (
              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded bg-ink px-2 py-1 text-xs text-surface shadow">
                {d.hint ?? d.label}: <b>{d.value}</b>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-0.5 text-[10px] text-muted">
        {data.map((d, i) => <span key={i} className="flex-1 truncate text-center">{i % Math.ceil(data.length / 8) === 0 ? d.label : ''}</span>)}
      </div>
      <figcaption className="sr-only">{label}</figcaption>
    </figure>
  );
}

export const histData = (h: { from: number; to: number; count: number }[]) => h.map((b) => ({ label: String(b.from), value: b.count, hint: `${b.from} to ${b.to} marks` }));
