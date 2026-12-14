import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type KeyboardEvent as KeyEvent, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { downloadRows, type ApiError } from '../lib/api.ts';
import { TIDE_HTML, DOODLES, type Doodle as DoodleName } from './art.ts';
import type { Tone } from '../lib/format.ts';
import { useTheme } from './theme.ts';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ---------- brand ----------
/** A Material Symbols glyph. Only names in src/fonts/material-symbols-icons.json are in the font. */
export const Icon = ({ name, fill, className }: { name: string; fill?: boolean; className?: string }) => (
  <span aria-hidden className={cx('icon', fill && 'icon-fill', className)}>{name}</span>
);

/**
 * The Scored wordmark as the brand kit draws it, never typeset, with TECHNOLOGIES set under the word in the artwork (the
 * company's name, Scored Technologies; 406 x 149, so a height is a third more than the word alone). `on="auto"` draws both cuts and index.css shows the one
 * that suits the theme; `on="dark"` is for the navy menu and hero, which stay navy in both themes. `app` names the
 * product beside the logo, as a label and not as part of it; phones drop it, as the bar has no room for it beside the
 * back and forward arrows.
 */
export function Wordmark({ on = 'auto', app, className = 'h-9' }: { on?: 'light' | 'dark' | 'auto'; app?: string; className?: string }) {
  const cut = (c: 'light' | 'dark') => (
    <span className="items-center gap-2" data-wordmark={c}>
      <img src={c === 'dark' ? '/brand/scored-wordmark-reversed.png' : '/brand/scored-wordmark.png'} alt={app ? `Scored Technologies ${app}` : 'Scored Technologies'} className={cx('w-auto max-w-none', className)} />
      {app && <span aria-hidden className={cx('hidden pb-[0.6em] text-[0.68rem] sm:inline font-semibold uppercase tracking-[0.18em]', c === 'dark' ? 'text-on-navy-soft' : 'text-muted')}>{app}</span>}
    </span>
  );
  return on === 'auto' ? <span className="inline-flex" data-wordmark-pair>{cut('light')}{cut('dark')}</span>
    : <span className="inline-flex" data-wordmark-only={on}>{cut(on)}</span>;
}

export function IconButton({ icon, label, className, badge, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: string; label: string; badge?: number }) {
  return (
    // 40 px drawn, 44 px to a finger (data-ux-hit, ux-motion.css): Fitts's law without a bigger button.
    <button type="button" aria-label={label} title={label} data-ux-hit="" {...rest}
      className={cx('relative inline-flex size-10 items-center justify-center rounded-full text-ink-soft transition-[background-color,transform] duration-200 hover:bg-sunken active:scale-90', className)}>
      <Icon name={icon} className="text-[22px]" />
      {!!badge && <span className="absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold leading-4 text-navy">{badge}</span>}
    </button>
  );
}

export function ThemeToggle({ className }: { className?: string }) {
  const t = useTheme();
  return <IconButton icon={t.dark ? 'light_mode' : 'dark_mode'} label={t.dark ? 'Light theme' : 'Dark theme'} onClick={t.toggle} className={className} />;
}

export const Avatar = ({ name, className }: { name: string; className?: string }) => (
  <span aria-hidden className={cx('inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-gradient text-sm font-semibold text-white', className)}>
    {name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')}
  </span>
);

// ---------- controls ----------
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'tonal';
const VARIANT: Record<Variant, string> = {
  // Disabled is Material's quiet grey, so its label stays readable and it never looks like a pressed primary.
  primary: 'bg-brand-600 text-white shadow-elev-1 hover:bg-brand-strong hover:shadow-glow disabled:bg-sunken disabled:text-faint disabled:shadow-none',
  tonal: 'bg-brand-50 text-brand-700 hover:bg-brand-100 disabled:text-faint',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-sunken hover:border-brand-400 disabled:text-faint',
  ghost: 'text-brand-700 hover:bg-brand-50 disabled:text-faint',
  danger: 'bg-status-red text-surface hover:opacity-90 disabled:bg-sunken disabled:text-faint',
};
/** Excel first (what placement offices open), CSV beside it for other tools. */
export function ExportButtons({ name, rows, label = 'Export', disabled }: { name: string; rows: () => Record<string, unknown>[]; label?: string; disabled?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Button variant="secondary" icon="download" disabled={disabled} onClick={() => downloadRows(name, rows(), 'xlsx')}>{label}</Button>
      <Button variant="ghost" size="sm" disabled={disabled} title="Download as CSV" onClick={() => downloadRows(name, rows(), 'csv')}>CSV</Button>
    </span>
  );
}

export function Button({ variant = 'primary', size = 'md', busy, icon, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; busy?: boolean; icon?: string }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={cx('inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium tracking-[0.01em] transition-[background-color,box-shadow,transform,border-color] duration-200 ease-out active:scale-[0.97] disabled:cursor-not-allowed disabled:active:scale-100',
        size === 'sm' ? 'h-8 px-3.5 text-[13px]' : size === 'lg' ? 'h-12 px-7 text-base' : 'h-10 px-5 text-sm', VARIANT[variant], className)}
    >
      {busy ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden /> : icon && <Icon name={icon} className="text-[1.15em]" />}
      {children}
    </button>
  );
}

export const Card = ({ title, actions, children, className, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) => (
  <section className={cx('animate-fade-up overflow-hidden rounded-2xl border border-line bg-surface shadow-elev-1 transition-shadow duration-300 hover:shadow-elev-2', className)}>
    {(title || actions) && (
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
        <h2 className="text-[15px] font-semibold">{title}</h2>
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
const control = 'rounded-xl border border-line-strong bg-surface px-3.5 text-sm text-ink placeholder:text-faint transition-[border-color,box-shadow] duration-200 hover:border-brand-400 focus:border-brand-500 focus:shadow-[0_0_0_3px_var(--color-brand-100)] focus:outline-none disabled:bg-sunken';
// A caller's own w-* class wins over the default full width.
const width = (c?: string) => (/(^|\s)w-/.test(c ?? '') ? '' : 'w-full');
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(control, width(className), 'h-11', className)} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(control, width(className), 'min-h-24 py-2.5', className)} />;
export const Select = ({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...p} className={cx(control, width(className), 'h-11 cursor-pointer', className)}>{children}</select>
);
export const Checkbox = ({ label, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) => (
  <label className="flex cursor-pointer items-start gap-2.5 text-sm text-ink-soft">
    <input type="checkbox" {...p} className="mt-0.5 size-[18px] shrink-0 cursor-pointer accent-brand-600" />
    <span>{label}</span>
  </label>
);

// ---------- display ----------
const TONE: Record<Tone, string> = {
  green: 'bg-status-green-soft text-status-green', red: 'bg-status-red-soft text-status-red', amber: 'bg-status-amber-soft text-status-amber',
  violet: 'bg-status-violet-soft text-status-violet', blue: 'bg-status-blue-soft text-status-blue', grey: 'bg-status-grey-soft text-status-grey', brand: 'bg-brand-50 text-brand-700',
};
export const Tag = ({ tone = 'grey', children }: { tone?: Tone; children: ReactNode }) => (
  <span className={cx('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium', TONE[tone])}>{children}</span>
);

export const StatTile = ({ label, value, sub, tone, icon }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; icon?: string }) => (
  <div className="group relative animate-fade-up overflow-hidden rounded-2xl border border-line bg-surface p-4 shadow-elev-1 transition-[transform,box-shadow] duration-300 hover:-translate-y-0.5 hover:shadow-elev-3">
    <span aria-hidden className="absolute inset-x-0 top-0 h-1 origin-left scale-x-0 bg-brand-gradient transition-transform duration-500 group-hover:scale-x-100" />
    <div className="flex items-center justify-between gap-2">
      <div className="text-xs font-medium uppercase tracking-wider text-muted">{label}</div>
      {icon && <span className={cx('flex size-8 items-center justify-center rounded-full', TONE[tone ?? 'brand'])}><Icon name={icon} className="text-lg" /></span>}
    </div>
    <div className={cx('mt-1.5 text-[28px] font-semibold leading-tight tabular-nums', tone && TONE[tone].split(' ')[1])}>{value}</div>
    {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
  </div>
);

/** The page backdrop: blue tint, amber glow, thin waves and particles. Render once per app, behind everything. */
export const Backdrop = () => <div className="app-backdrop" aria-hidden dangerouslySetInnerHTML={{ __html: TIDE_HTML }} />;

/** A line-art illustration from art.ts. */
export const Doodle = ({ name, className }: { name: DoodleName; className?: string }) => (
  <span className={cx('doodle inline-block', className)} aria-hidden dangerouslySetInnerHTML={{ __html: DOODLES[name] }} />
);

const LOADING_LINES = ['Getting things ready ☕', 'Fetching the latest numbers 📊', 'Lining everything up ✨', 'Almost there 🚀'];
export const Loading = ({ label }: { label?: string }) => {
  const [line] = useState(() => label ?? LOADING_LINES[Math.floor(Math.random() * LOADING_LINES.length)]);
  // It fades in only after 300 ms, so a page that arrives quickly never flashes a placeholder first.
  return (
  <div className="flex animate-fade-in flex-col gap-3 p-6 [animation-delay:300ms]" role="status" aria-label={line}>
    <div className="flex items-center gap-3 text-sm text-muted">
      <Doodle name="loading" className="h-12 w-16" />
      {line}
    </div>
    <div className="skeleton h-4 w-2/3 rounded-full" />
    <div className="skeleton h-4 w-1/2 rounded-full" />
    <div className="skeleton h-24 w-full rounded-2xl" />
  </div>
  );
};
export const Empty = ({ title, children, art = 'empty' }: { title: string; children?: ReactNode; art?: DoodleName }) => (
  <div className="flex animate-fade-in flex-col items-center gap-2 rounded-3xl border border-dashed border-line-strong bg-surface/60 p-10 text-center backdrop-blur-sm">
    <Doodle name={art} className="mb-2 h-28 w-36" />
    <p className="font-medium">{title}</p>
    {children && <div className="text-sm text-muted">{children}</div>}
  </div>
);
export const ErrorNote = ({ error, retry }: { error: ApiError | Error | string | null | undefined; retry?: () => void }) =>
  error ? (
    <div role="alert" className="flex animate-fade-in items-center justify-between gap-3 rounded-xl border border-status-red/30 bg-status-red-soft px-4 py-3 text-sm text-status-red">
      <span className="flex items-center gap-2"><Icon name="error" />{typeof error === 'string' ? error : error.message}</span>
      {retry && <Button size="sm" variant="secondary" onClick={retry}>Try again</Button>}
    </div>
  ) : null;
export const Notice = ({ tone = 'blue', children }: { tone?: Tone; children: ReactNode }) => (
  <div className={cx('animate-fade-in rounded-xl px-4 py-3 text-sm', TONE[tone])}>{children}</div>
);

/** Back and forward through the pages visited in this app, like the browser's own buttons. */
export function HistoryNav({ className }: { className?: string }) {
  // React Router keeps the position in history.state.idx; 0 means there is nothing to go back to.
  const first = (window.history.state?.idx ?? 0) === 0;
  return (
    <div className={cx('flex items-center', className)}>
      <IconButton icon="arrow_back" label="Previous page" disabled={first} onClick={() => window.history.back()} className="disabled:opacity-35" />
      <IconButton icon="arrow_forward" label="Next page" onClick={() => window.history.forward()} />
    </div>
  );
}

/** Enter in a single-line field presses the last enabled button in `footer`, the dialog's main action. */
function enterSubmits(e: KeyEvent, footer: HTMLElement | null) {
  const t = e.target as HTMLElement;
  if (e.key !== 'Enter' || e.shiftKey || t.tagName !== 'INPUT' || ['checkbox', 'radio', 'file', 'button', 'submit'].includes((t as HTMLInputElement).type)) return;
  const buttons = [...(footer?.querySelectorAll('button') ?? [])].filter((b) => !b.disabled);
  const main = buttons[buttons.length - 1];
  if (main) { e.preventDefault(); main.click(); }
}

/** Tab and Shift+Tab stay inside an open dialog or drawer instead of wandering into the page behind it. */
function trapTab(e: KeyEvent, box: HTMLElement | null) {
  if (e.key !== 'Tab' || !box || !box.contains(e.target as Node)) return;
  const f = [...box.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
  if (!f.length) return;
  const [first, last] = [f[0], f[f.length - 1]];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

export function Dialog({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  const foot = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  if (!open) return null;
  // Portalled to <body>: an animated (transformed) page would otherwise become the box that `fixed`
  // is measured against, and the overlay would stop part-way down the screen.
  return createPortal(
    <div onKeyDown={(e) => { trapTab(e, box.current); enterSubmits(e, foot.current); }} className="fixed inset-0 z-50 flex animate-fade-in items-end justify-center bg-overlay p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} role="dialog" aria-modal className={cx('flex max-h-[92vh] w-full animate-slide-up flex-col rounded-t-3xl bg-surface shadow-elev-3 sm:animate-scale-in sm:rounded-3xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <header className="flex items-center justify-between px-6 pb-2 pt-5">
          <h2 className="text-lg font-semibold">{title}</h2>
          <IconButton icon="close" label="Close" onClick={onClose} className="-mr-2" />
        </header>
        <div className="overflow-y-auto overscroll-contain px-6 py-3">{children}</div>
        {footer && <footer ref={foot} className="flex justify-end gap-2 px-6 pb-5 pt-3">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div onKeyDown={(e) => trapTab(e, box.current)} className="fixed inset-0 z-40 flex animate-fade-in justify-end bg-overlay backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside ref={box} data-drawer role="dialog" aria-modal className="flex h-full w-full max-w-2xl animate-slide-in-right flex-col bg-canvas shadow-elev-3 sm:rounded-l-3xl">
        <header className="flex items-center justify-between border-b border-line bg-surface px-5 py-3 sm:rounded-tl-3xl">
          <h2 className="text-lg font-semibold">{title}</h2>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </header>
        <div className="flex-1 overflow-y-auto overscroll-contain p-5">{children}</div>
        {footer && <footer className="flex flex-col gap-2 border-t border-line bg-surface px-5 py-3 sm:rounded-bl-3xl">{footer}</footer>}
      </aside>
    </div>,
    document.body,
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-line" role="tablist" data-ux-rubber="">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} onClick={() => onChange(t.id)}
          className={cx('relative whitespace-nowrap rounded-t-lg px-4 py-2.5 text-sm font-medium transition-colors', t.id === value ? 'text-brand-700' : 'text-muted hover:bg-sunken hover:text-ink')}>
          {t.label}
          <span aria-hidden className={cx('absolute inset-x-3 bottom-0 h-[3px] rounded-t-full bg-brand-600 transition-transform duration-300 ease-[var(--ease-emphasized)]', t.id === value ? 'scale-x-100' : 'scale-x-0')} />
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
        <thead className="border-b border-line bg-sunken/70 text-xs uppercase tracking-wider text-muted">
          <tr>
            {onSelect && (
              <th className="w-10 px-3 py-2.5">
                <input type="checkbox" aria-label="Select all" className="size-4 accent-brand-600" checked={allOn} onChange={() => onSelect(new Set(allOn ? [] : rows.map(rowKey)))} />
              </th>
            )}
            {columns.map((c) => (
              <th key={c.key} className={cx('px-3 py-2.5 font-semibold', c.className)}>
                {c.sort ? (
                  <button className="inline-flex items-center gap-0.5 uppercase tracking-wider hover:text-ink" onClick={() => setSort((s) => ({ key: c.key, dir: s?.key === c.key && s.dir === 1 ? -1 : 1 }))}>
                    {c.label}{sort?.key === c.key && <Icon name={sort.dir === 1 ? 'arrow_upward' : 'arrow_downward'} className="text-sm" />}
                  </button>
                ) : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.length === 0 && (
            <tr><td colSpan={columns.length + (onSelect ? 1 : 0)} className="px-3 py-12 text-center text-muted">
              <Doodle name="empty" className="mx-auto mb-2 block h-20 w-28" />{empty}
            </td></tr>
          )}
          {sorted.map((r) => {
            const k = rowKey(r);
            return (
              <tr key={k} onClick={onRow ? () => onRow(r) : undefined}
                className={cx('border-b border-line transition-colors last:border-0', selected?.has(k) && 'bg-brand-50/60', onRow && 'cursor-pointer hover:bg-brand-50/50')}>
                {onSelect && (
                  <td className="px-3 py-2.5 align-top" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label="Select row" className="size-4 accent-brand-600" checked={selected!.has(k)}
                      onChange={() => { const s = new Set(selected); s.has(k) ? s.delete(k) : s.add(k); onSelect(s); }} />
                  </td>
                )}
                {columns.map((c) => <td key={c.key} className={cx('px-3 py-2.5 align-top', c.className)}>{c.render ? c.render(r) : String((r as any)[c.key] ?? '—')}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------- toasts (Material snackbars) ----------
type Toast = { id: number; text: string; tone: Tone };
const TOAST_ICON: Partial<Record<Tone, string>> = { green: 'check_circle', red: 'error', amber: 'warning' };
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
      <div className="pointer-events-none fixed inset-x-4 bottom-20 z-[60] flex flex-col items-center gap-2 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:items-end lg:bottom-6" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className="flex animate-slide-up items-center gap-2.5 rounded-xl bg-inverse px-4 py-3 text-sm text-on-inverse shadow-elev-3">
            <Icon name={TOAST_ICON[t.tone] ?? 'info'} className={cx('text-lg', t.tone === 'red' ? 'text-status-red-soft' : 'text-gold')} />
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const PageHeader = ({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) => (
  <div className="mb-6 flex animate-fade-up flex-wrap items-end justify-between gap-3">
    <div>
      <h1 className="text-[28px] font-semibold leading-tight tracking-tight">{title}</h1>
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
