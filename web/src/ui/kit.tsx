import { createContext, useCallback, useContext, useEffect, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import type { ApiError } from '../lib/api.ts';
import type { Tone } from '../lib/format.ts';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-200',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-sunken disabled:text-faint',
  ghost: 'text-brand-700 hover:bg-brand-50 disabled:text-faint',
  danger: 'bg-status-red text-white hover:opacity-90 disabled:opacity-50',
};
export function Button({ variant = 'primary', size = 'md', busy, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; busy?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={cx('inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed', size === 'sm' ? 'h-8 px-3 text-sm' : size === 'lg' ? 'h-12 px-6 text-base' : 'h-10 px-4 text-sm', VARIANT[variant], className)}
    >
      {busy && <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
}

export const Card = ({ title, actions, children, className, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) => (
  <section className={cx('rounded-xl border border-line bg-surface', className)}>
    {(title || actions) && (
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <h2 className="text-base font-semibold">{title}</h2>
        <div className="flex flex-wrap gap-2">{actions}</div>
      </header>
    )}
    <div className={pad ? 'p-5' : ''}>{children}</div>
  </section>
);

export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: string | null; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium text-ink-soft">{label}</label>
      {children(id)}
      {error ? <p className="text-sm text-status-red">{error}</p> : hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}
const control = 'rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-faint focus:border-brand-500 focus:outline-none disabled:bg-sunken';
// A caller's own w-* class wins over the default full width.
const width = (c?: string) => (/(^|\s)w-/.test(c ?? '') ? '' : 'w-full');
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(control, width(className), 'h-10', className)} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(control, width(className), 'min-h-24 py-2', className)} />;
export const Select = ({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...p} className={cx(control, width(className), 'h-10', className)}>{children}</select>
);
export const Checkbox = ({ label, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) => (
  <label className="flex items-start gap-2 text-sm text-ink-soft">
    <input type="checkbox" {...p} className="mt-0.5 size-4 accent-brand-600" />
    <span>{label}</span>
  </label>
);

const TONE: Record<Tone, string> = {
  green: 'bg-status-green-soft text-status-green', red: 'bg-status-red-soft text-status-red', amber: 'bg-status-amber-soft text-status-amber',
  violet: 'bg-status-violet-soft text-status-violet', blue: 'bg-status-blue-soft text-status-blue', grey: 'bg-status-grey-soft text-status-grey', brand: 'bg-brand-50 text-brand-700',
};
export const Tag = ({ tone = 'grey', children }: { tone?: Tone; children: ReactNode }) => (
  <span className={cx('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium', TONE[tone])}>{children}</span>
);

export const StatTile = ({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone }) => (
  <div className="rounded-xl border border-line bg-surface p-4">
    <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
    <div className={cx('mt-1 text-2xl font-semibold tabular-nums', tone && TONE[tone].split(' ')[1])}>{value}</div>
    {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
  </div>
);

export const Loading = ({ label = 'Loading…' }: { label?: string }) => (
  <div className="flex items-center gap-3 p-8 text-sm text-muted" role="status">
    <span className="size-5 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" aria-hidden />
    {label}
  </div>
);
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line-strong p-10 text-center">
    <p className="font-medium">{title}</p>
    {children && <div className="text-sm text-muted">{children}</div>}
  </div>
);
export const ErrorNote = ({ error, retry }: { error: ApiError | Error | string | null | undefined; retry?: () => void }) =>
  error ? (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-status-red/30 bg-status-red-soft px-4 py-3 text-sm text-status-red">
      <span>{typeof error === 'string' ? error : error.message}</span>
      {retry && <Button size="sm" variant="secondary" onClick={retry}>Try again</Button>}
    </div>
  ) : null;
export const Notice = ({ tone = 'blue', children }: { tone?: Tone; children: ReactNode }) => (
  <div className={cx('rounded-lg px-4 py-3 text-sm', TONE[tone])}>{children}</div>
);

export function Dialog({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal className={cx('flex max-h-[90vh] w-full flex-col rounded-xl bg-surface shadow-xl', wide ? 'max-w-3xl' : 'max-w-lg')}>
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded p-1 text-muted hover:bg-sunken" aria-label="Close">✕</button>
        </header>
        <div className="overflow-y-auto p-5">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

export function Drawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="flex h-full w-full max-w-2xl flex-col bg-canvas shadow-xl">
        <header className="flex items-center justify-between border-b border-line bg-surface px-5 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded p-1 text-muted hover:bg-sunken" aria-label="Close">✕</button>
        </header>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </aside>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-line" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} onClick={() => onChange(t.id)}
          className={cx('whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium', t.id === value ? 'border-brand-600 text-brand-700' : 'border-transparent text-muted hover:text-ink')}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export interface Column<R> { key: string; label: ReactNode; render?: (r: R) => ReactNode; className?: string; sort?: (r: R) => string | number }
export function DataTable<R>({ rows, columns, rowKey, onRow, empty = 'Nothing here yet', selected, onSelect }: {
  rows: R[]; columns: Column<R>[]; rowKey: (r: R) => string; onRow?: (r: R) => void; empty?: string; selected?: Set<string>; onSelect?: (s: Set<string>) => void;
}) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const col = sort && columns.find((c) => c.key === sort.key);
  const sorted = col?.sort ? [...rows].sort((a, b) => (col.sort!(a) > col.sort!(b) ? 1 : col.sort!(a) < col.sort!(b) ? -1 : 0) * sort!.dir) : rows;
  const allOn = !!selected && rows.length > 0 && rows.every((r) => selected.has(rowKey(r)));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-line bg-sunken text-xs uppercase tracking-wide text-muted">
          <tr>
            {onSelect && (
              <th className="w-10 px-3 py-2">
                <input type="checkbox" aria-label="Select all" className="accent-brand-600" checked={allOn} onChange={() => onSelect(new Set(allOn ? [] : rows.map(rowKey)))} />
              </th>
            )}
            {columns.map((c) => (
              <th key={c.key} className={cx('px-3 py-2 font-medium', c.className)}>
                {c.sort ? (
                  <button className="inline-flex items-center gap-1 uppercase" onClick={() => setSort((s) => ({ key: c.key, dir: s?.key === c.key && s.dir === 1 ? -1 : 1 }))}>
                    {c.label}{sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                  </button>
                ) : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.length === 0 && (
            <tr><td colSpan={columns.length + (onSelect ? 1 : 0)} className="px-3 py-10 text-center text-muted">{empty}</td></tr>
          )}
          {sorted.map((r) => {
            const k = rowKey(r);
            return (
              <tr key={k} onClick={onRow ? () => onRow(r) : undefined} className={cx('border-b border-line last:border-0', onRow && 'cursor-pointer hover:bg-brand-50/50')}>
                {onSelect && (
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label="Select row" className="accent-brand-600" checked={selected!.has(k)}
                      onChange={() => { const s = new Set(selected); s.has(k) ? s.delete(k) : s.add(k); onSelect(s); }} />
                  </td>
                )}
                {columns.map((c) => <td key={c.key} className={cx('px-3 py-2 align-top', c.className)}>{c.render ? c.render(r) : String((r as any)[c.key] ?? '—')}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------- toasts ----------
type Toast = { id: number; text: string; tone: Tone };
const ToastCtx = createContext<(text: string, tone?: Tone) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Tone = 'green') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2" aria-live="polite">
        {items.map((t) => <div key={t.id} className={cx('rounded-lg px-4 py-3 text-sm shadow-lg', TONE[t.tone])}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

export const PageHeader = ({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 className="text-2xl font-semibold">{title}</h1>
      {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
    </div>
    {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
  </div>
);

export const KV = ({ items }: { items: [ReactNode, ReactNode][] }) => (
  <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
    {items.map(([k, v], i) => (
      <div key={i} className="contents"><dt className="text-muted">{k}</dt><dd className="font-medium">{v ?? '—'}</dd></div>
    ))}
  </dl>
);
