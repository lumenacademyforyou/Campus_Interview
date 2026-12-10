/** Browser-side proctoring for the test screen (§7.5). The server decides what counts as a warning. */
export type GuardEvent = { kind: string; at: number; detail?: Record<string, unknown> };

export interface KeyLike { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }

/** What a key press means during the test: null for keys the candidate may use. */
export function classifyKey(e: KeyLike): 'print_attempt' | 'devtools_key' | 'copy' | 'cut' | 'paste' | 'blocked' | null {
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (k === 'f12') return 'devtools_key';
  if (mod && e.shiftKey && ['i', 'j', 'c'].includes(k)) return 'devtools_key';
  if (mod && e.altKey && ['i', 'j'].includes(k)) return 'devtools_key';
  if (mod && k === 'u') return 'devtools_key';
  if (mod && k === 'p') return 'print_attempt';
  if (mod && k === 'c') return 'copy';
  if (mod && k === 'x') return 'cut';
  if (mod && k === 'v') return 'paste';
  if (mod && ['s', 'a', 'f', 'g'].includes(k)) return 'blocked';
  return null;
}

/** Violations close together are one event: a tab switch fires blur and hidden in the same moment. */
export function makeDeduper(windowMs = 2000) {
  let last = -Infinity;
  return (at: number) => {
    if (at - last < windowMs) return false;
    last = at;
    return true;
  };
}

export const isFullscreen = () => !!document.fullscreenElement;
export async function enterFullscreen() {
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Installs the listeners. `armed()` says whether a lapse should count (false before the candidate first enters fullscreen,
 * and while a dialog of ours legitimately takes focus).
 */
export function installGuard(opts: { armed: () => boolean; onEvent: (e: GuardEvent) => void; onViolation: (kind: string) => void; enforceFullscreen: boolean }) {
  const dedupe = makeDeduper();
  const violation = (kind: string, detail?: Record<string, unknown>) => {
    if (!opts.armed()) return;
    const at = Date.now();
    opts.onEvent({ kind, at, detail });
    if (dedupe(at)) opts.onViolation(kind);
  };
  const onFs = () => { if (opts.enforceFullscreen && !isFullscreen()) violation('fullscreen_exit'); };
  const onVis = () => { if (document.visibilityState === 'hidden') violation('tab_hidden'); };
  const onBlur = () => violation('window_blur');
  const block = (kind: string) => (e: Event) => { e.preventDefault(); opts.onEvent({ kind, at: Date.now() }); };
  const onCopy = block('copy'), onCut = block('cut'), onPaste = block('paste'), onCtx = block('context_menu');
  const onKey = (e: KeyboardEvent) => {
    const c = classifyKey(e);
    if (!c) return;
    e.preventDefault();
    if (c !== 'blocked' && c !== 'copy' && c !== 'cut' && c !== 'paste') opts.onEvent({ kind: c, at: Date.now() });
  };
  const onBeforePrint = () => opts.onEvent({ kind: 'print_attempt', at: Date.now() });
  const onOnline = () => opts.onEvent({ kind: 'online', at: Date.now() });
  const onOffline = () => opts.onEvent({ kind: 'offline', at: Date.now() });
  const pairs: [EventTarget, string, EventListener][] = [
    [document, 'fullscreenchange', onFs], [document, 'visibilitychange', onVis], [window, 'blur', onBlur], [document, 'copy', onCopy], [document, 'cut', onCut],
    [document, 'paste', onPaste], [document, 'contextmenu', onCtx], [window, 'keydown', onKey as EventListener], [window, 'beforeprint', onBeforePrint],
    [window, 'online', onOnline], [window, 'offline', onOffline],
  ];
  for (const [t, n, f] of pairs) t.addEventListener(n, f, n === 'keydown');
  return () => { for (const [t, n, f] of pairs) t.removeEventListener(n, f, n === 'keydown'); };
}

export function deviceId() {
  let id = localStorage.getItem('campus-device-id');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('campus-device-id', id);
  }
  return id;
}
export const screenSize = () => `${window.screen.width}x${window.screen.height}`;
