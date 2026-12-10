import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public detail: Record<string, any> = {}) {
    super(message);
  }
}

/** Each app keeps its own session: the candidate portal, the test-day token and the console never share one. */
export type SessionKey = 'campus' | 'campus-test' | 'console';
let currentKey: SessionKey = 'campus';
export const setSessionKey = (k: SessionKey) => (currentKey = k);
export const getToken = (k: SessionKey = currentKey) => (k === 'campus-test' ? sessionStorage : localStorage).getItem(`token:${k}`);
export const setToken = (token: string | null, k: SessionKey = currentKey) => {
  const store = k === 'campus-test' ? sessionStorage : localStorage;
  if (token) store.setItem(`token:${k}`, token);
  else store.removeItem(`token:${k}`);
};

export interface CallOpts { method?: string; body?: unknown; headers?: Record<string, string>; key?: SessionKey; signal?: AbortSignal }

export async function api<T = any>(path: string, opts: CallOpts = {}): Promise<T> {
  const token = getToken(opts.key);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers: { ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...opts.headers },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError(0, 'offline', 'Can’t reach the server. Check your connection.');
  }
  const text = await res.text();
  const data = text ? safeJson(text) : null;
  if (!res.ok) {
    const err = data?.error ?? {};
    if (res.status === 401 && (opts.key ?? currentKey) !== 'campus-test') window.dispatchEvent(new CustomEvent('session-expired'));
    throw new ApiError(res.status, err.code ?? 'error', err.message ?? `Request failed (${res.status})`, err);
  }
  return data as T;
}
const safeJson = (t: string) => {
  try { return JSON.parse(t); } catch { return { raw: t }; }
};

/** Opens a PDF (or any file) that needs the bearer token. */
export async function openFile(path: string, filename?: string) {
  const token = getToken();
  const res = await fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new ApiError(res.status, 'error', 'Could not open the file');
  const url = URL.createObjectURL(await res.blob());
  if (filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  } else window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function useApi<T = any>(path: string | null, deps: unknown[] = [], key?: SessionKey) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!path);
  // The path the data came from: after the path changes (a new tab or filter), the old data is the wrong
  // shape for the new view, so it is hidden until the new answer arrives.
  const [from, setFrom] = useState<string | null>(null);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(path, { key });
      if (n === seq.current) { setData(d); setFrom(path); setError(null); }
    } catch (e: any) {
      if (n === seq.current) setError(e);
    } finally {
      if (n === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => { load(); }, [load]);
  const stale = !!path && from !== path;
  return { data: stale ? null : data, error: stale && loading ? null : error, loading: loading || (stale && !error), reload: load, setData };
}

/** For buttons: runs an action, tracks busy state and the last error. */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const run = useCallback(async (...args: A): Promise<R | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn(...args);
    } catch (e: any) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'error', e?.message ?? 'Something went wrong'));
      return undefined;
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fn]);
  return { run, busy, error, setError };
}

export const fileToUpload = (file: File) =>
  new Promise<{ filename: string; mime: string; dataBase64: string }>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve({ filename: file.name, mime: file.type, dataBase64: String(r.result).split(',')[1] ?? '' });
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/** CSV and XLSX exports of the console's tables. */
export function downloadRows(name: string, rows: Record<string, unknown>[], format: 'csv' | 'xlsx' = 'xlsx') {
  if (!rows.length) return;
  const base = name.replace(/\.(csv|xlsx)$/, '');
  if (format === 'xlsx') {
    void import('../../../shared/xlsx.ts').then(({ toXlsx }) =>
      save(new Blob([toXlsx(rows, base) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${base}.xlsx`));
    return;
  }
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    let s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    // A candidate's name or answer that starts with = + - @ would run as a formula when the CSV is opened in Excel.
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // The byte-order mark makes Excel read the file as UTF-8, so Tamil and Hindi names survive.
  save(new Blob(['\ufeff' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${base}.csv`);
}
export const downloadCsv = (name: string, rows: Record<string, unknown>[]) => downloadRows(name, rows, 'csv');

function save(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
