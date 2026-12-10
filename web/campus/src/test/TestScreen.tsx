import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { api, type SessionKey } from '../../../src/lib/api.ts';
import { fmtClock, TYPE_SHORT } from '../../../src/lib/format.ts';
import { Button, cx, Dialog, Tag } from '../../../src/ui/kit.tsx';
import { counts, emptyResponse, init, nextIndex, pendingItems, prevIndex, reduce, statusOf, type Payload, type QStatus } from './attemptModel.ts';
import { enterFullscreen, installGuard, isFullscreen } from './proctorGuard.ts';
import { clearLocal, readLocal, SyncEngine, type Closed } from './sync.ts';

const STATUS_STYLE: Record<QStatus, string> = {
  not_visited: 'bg-sunken text-ink-soft border-line-strong',
  not_answered: 'bg-status-red text-surface border-status-red',
  answered: 'bg-status-green text-surface border-status-green',
  marked: 'bg-status-violet text-surface border-status-violet',
  answered_marked: 'bg-status-violet text-surface border-status-green ring-2 ring-status-green',
};
const STATUS_LABEL: Record<QStatus, string> = { not_visited: 'Not visited', not_answered: 'Not answered', answered: 'Answered', marked: 'Marked for review', answered_marked: 'Answered & marked (will be evaluated)' };
const POS = 'ABCDE';

const watermark = (text: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='320' height='160'><text x='10' y='90' transform='rotate(-20 160 80)' font-family='sans-serif' font-size='16' fill='black'>${text.replace(/[<&>]/g, '')}</text></svg>`)}")`;

export function TestScreen({ payload, sessionKey, candidate, onSubmitted, onClosed }: {
  payload: Payload; sessionKey: SessionKey; candidate: { name: string; candidateId: string };
  onSubmitted: (reason: string) => void; onClosed: (why: Closed, message: string) => void;
}) {
  const [state, dispatch] = useReducer(reduce, payload, (p) => init(p, readLocal(p.attemptId)));
  const [deadline, setDeadline] = useState(payload.deadlineAt);
  const skew = useRef(payload.serverTime - Date.now());
  const [now, setNow] = useState(Date.now());
  const [warnings, setWarnings] = useState(payload.warnings);
  const [online, setOnline] = useState(true);
  const [fs, setFs] = useState(isFullscreen());
  const [overlay, setOverlay] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const armed = useRef(isFullscreen());
  const done = useRef(false);
  const shown = useRef(new Set<number>());

  const finish = useCallback((reason: string) => {
    if (done.current) return;
    done.current = true;
    sync.current?.stop();
    clearLocal(payload.attemptId);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    onSubmitted(reason);
  }, [payload.attemptId, onSubmitted]);

  const sync = useRef<SyncEngine | null>(null);
  useEffect(() => {
    const s = new SyncEngine(payload.attemptId, payload.clientId ?? '', sessionKey, {
      onAck: (a) => {
        skew.current = a.serverTime - Date.now();
        setDeadline(a.deadlineAt);
        setWarnings(a.warnings);
        dispatch({ type: 'acked', savedSeq: a.savedSeq });
      },
      onWarnings: (w) => setWarnings(w),
      onNet: (on) => setOnline(on),
      onClosed: (why, msg) => {
        if (why === 'closed') finish('closed');
        else {
          done.current = true;
          if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
          onClosed(why, msg);
        }
      },
    });
    sync.current = s;
    return () => s.stop();
  }, [payload.attemptId, payload.clientId, sessionKey, finish, onClosed]);

  // Persist and send whatever the reducer marks as pending.
  useEffect(() => {
    sync.current?.setPending(pendingItems(state), { seq: state.seq, pending: state.pending, current: state.current });
  }, [state.pending, state.seq, state.current]);

  // Proctoring.
  useEffect(() => {
    const onFs = () => {
      const on = isFullscreen();
      setFs(on);
      if (on) armed.current = true;
    };
    document.addEventListener('fullscreenchange', onFs);
    const off = installGuard({
      armed: () => armed.current && !done.current,
      enforceFullscreen: true,
      onEvent: (e) => sync.current?.addEvent(e),
      onViolation: (kind) => setOverlay(kind),
    });
    return () => { off(); document.removeEventListener('fullscreenchange', onFs); };
  }, []);

  // Clock: the server's deadline, corrected for this computer's clock skew.
  const remaining = deadline - (now + skew.current);
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
      if (document.visibilityState === 'visible') dispatch({ type: 'tick', ms: 1000 });
    }, 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    for (const m of [10, 5, 1]) {
      if (remaining <= m * 60_000 && remaining > (m * 60_000) - 5000 && !shown.current.has(m)) {
        shown.current.add(m);
        setBanner(`${m} minute${m > 1 ? 's' : ''} left.`);
        setTimeout(() => setBanner(null), 8000);
      }
    }
    if (remaining <= 0 && !done.current && !submitting) submit('time_up');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining <= 0, Math.floor(remaining / 5000)]);

  const submit = async (reason: 'manual' | 'time_up') => {
    if (done.current) return;
    setSubmitting(true);
    await sync.current?.drain(reason === 'time_up' ? 5 : 3);
    try {
      await api(`/campus/attempts/${payload.attemptId}/submit`, { body: { reason }, key: sessionKey, headers: { 'X-Client-Id': payload.clientId ?? '' } });
      finish(reason);
    } catch (e: any) {
      if (e?.code === 'attempt_closed') finish('closed');
      else {
        setSubmitting(false);
        setBanner(e?.status === 0 ? 'Could not reach the server. Your answers are kept on this computer; trying again…' : e?.message ?? 'Could not submit');
        if (reason === 'time_up') setTimeout(() => submit('time_up'), 3000);
      }
    }
  };

  const q = state.questions[state.current];
  const a = q ? state.answers[q.id] : undefined;
  const section = q ? state.sections.find((s) => s.id === q.sectionId) : undefined;
  const sectionCounts = useMemo(() => (section ? counts(state, section.id) : null), [state, section]);

  const goNext = () => { const n = nextIndex(state); if (n != null) dispatch({ type: 'go', index: n }); };
  const goPrev = () => { const n = prevIndex(state); if (n != null) dispatch({ type: 'go', index: n }); };

  // Shortcuts: A–E or 1–5 choose, N next, P previous, M mark.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || confirm || overlay || !fs) return;
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const k = e.key.toUpperCase();
      const pos = POS.indexOf(k) >= 0 ? POS.indexOf(k) : '12345'.indexOf(k);
      if (q && q.type !== 'numeric' && pos >= 0 && q.options[pos]) dispatch({ type: 'choose', label: q.options[pos].label });
      else if (k === 'N' || e.key === 'ArrowRight') goNext();
      else if (k === 'P' || e.key === 'ArrowLeft') goPrev();
      else if (k === 'M') dispatch({ type: 'mark' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!q || !a) return null;
  const low = remaining < 5 * 60_000;
  const total = counts(state);
  const pending = Object.keys(state.pending).length;

  return (
    <div className="test-screen no-select relative flex h-full flex-col bg-canvas" onCopy={(e) => e.preventDefault()}>
      <div className="watermark" style={{ ['--wm' as any]: watermark(`${candidate.name} · ${candidate.candidateId}`) }} />
      <header className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2">
        <div>
          <div className="font-semibold">{payload.paperName}{payload.isPractice && <span className="ml-2"><Tag tone="brand">Practice</Tag></span>}</div>
          <div className="text-xs text-muted">{candidate.name} · {candidate.candidateId}</div>
        </div>
        <div className="flex items-center gap-4">
          <span className={cx('text-xs', online ? 'text-status-green' : 'text-status-amber')} aria-live="polite">
            {online ? (pending ? 'Saving…' : 'All answers saved') : `Offline · ${pending} answer${pending === 1 ? '' : 's'} kept on this computer`}
          </span>
          <span className="text-xs text-muted">Warnings {warnings.used}/{warnings.max}</span>
          <div className={cx('rounded-lg px-3 py-1 font-mono text-lg font-semibold tabular-nums', low ? 'bg-status-red-soft text-status-red' : 'bg-sunken')} role="timer" aria-label="Time left">
            {fmtClock(remaining)}
          </div>
        </div>
      </header>
      {banner && <div className="relative z-10 bg-status-amber-soft px-4 py-2 text-center text-sm font-medium text-status-amber" role="alert">{banner}</div>}

      <nav className="relative z-10 flex gap-1 overflow-x-auto border-b border-line bg-surface px-2">
        {state.sections.map((s) => {
          const c = counts(state, s.id);
          const first = state.questions.findIndex((x) => x.sectionId === s.id);
          return (
            <button key={s.id} onClick={() => dispatch({ type: 'go', index: first })}
              className={cx('whitespace-nowrap border-b-2 px-3 py-2 text-sm', s.id === q.sectionId ? 'border-brand-600 font-semibold text-brand-700' : 'border-transparent text-muted hover:text-ink')}>
              {s.name} <span className="text-xs">({c.answered + c.answered_marked}/{s.questionIds.length})</span>
            </button>
          );
        })}
      </nav>

      <div className="relative z-10 flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-line bg-surface px-5 py-2 text-sm">
            <span className="font-semibold">Question {q.number}</span>
            <span className="flex gap-2 text-muted"><Tag tone="blue">{TYPE_SHORT[q.type] ?? q.type}</Tag><span>{q.marks} mark{q.marks > 1 ? 's' : ''} · no negative marking</span></span>
          </div>
          <div className={cx('min-h-0 flex-1 overflow-y-auto', q.passage && 'grid md:grid-cols-2')}>
            {q.passage && (
              <article className="border-b border-line bg-surface p-5 md:border-b-0 md:border-r">
                {q.passage.title && <h3 className="mb-2 font-semibold">{q.passage.title}</h3>}
                <p className="whitespace-pre-wrap text-sm leading-relaxed">{q.passage.body}</p>
              </article>
            )}
            <div className="p-5">
              <p className="whitespace-pre-wrap text-base leading-relaxed">{q.stem}</p>
              {q.type === 'msq' && <p className="mt-2 text-xs text-muted">Choose all that apply. Marks only if your choice is exactly right.</p>}
              {q.type === 'numeric' ? (
                <div className="mt-5 flex items-center gap-2">
                  <input aria-label="Your answer" inputMode="decimal" autoComplete="off" value={a.response?.value ?? ''}
                    onChange={(e) => dispatch({ type: 'value', value: e.target.value.trim() })}
                    className="h-11 w-48 rounded-lg border border-line-strong bg-surface px-3 font-mono text-lg focus:border-brand-500 focus:outline-none" />
                  {q.unit && <span className="text-muted">{q.unit}</span>}
                </div>
              ) : (
                <div className="mt-5 flex flex-col gap-2" role={q.type === 'msq' ? 'group' : 'radiogroup'}>
                  {q.options.map((o, i) => {
                    const on = !!a.response?.selected?.includes(o.label);
                    return (
                      <button key={o.label} role={q.type === 'msq' ? 'checkbox' : 'radio'} aria-checked={on} onClick={() => dispatch({ type: 'choose', label: o.label })}
                        className={cx('flex items-start gap-3 rounded-lg border px-4 py-3 text-left transition-colors', on ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface hover:border-line-strong')}>
                        <span className={cx('flex size-6 shrink-0 items-center justify-center text-xs font-semibold', q.type === 'msq' ? 'rounded' : 'rounded-full', on ? 'bg-brand-600 text-white' : 'border border-line-strong text-muted')}>{POS[i]}</span>
                        <span className="whitespace-pre-wrap">{o.text}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-4 py-3">
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => { dispatch({ type: 'mark', on: true }); goNext(); }}>Mark for review &amp; next</Button>
              <Button variant="secondary" onClick={() => dispatch({ type: 'clear' })} disabled={emptyResponse(a.response)}>Clear response</Button>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={goPrev} disabled={state.current === 0}>Previous</Button>
              <Button onClick={() => { if (a.markedForReview) dispatch({ type: 'mark', on: false }); goNext(); }} disabled={nextIndex(state) == null}>Save &amp; next</Button>
            </div>
          </footer>
        </main>

        <aside className="hidden w-72 shrink-0 flex-col border-l border-line bg-surface lg:flex">
          <div className="border-b border-line p-4">
            <div className="mb-2 text-sm font-semibold">{section?.name}</div>
            <ul className="grid grid-cols-2 gap-1.5 text-xs">
              {(Object.keys(STATUS_LABEL) as QStatus[]).map((k) => (
                <li key={k} className={cx('flex items-center gap-1.5', k === 'answered_marked' && 'col-span-2')}>
                  <span className={cx('flex size-5 items-center justify-center rounded border text-[10px]', STATUS_STYLE[k])}>{sectionCounts?.[k]}</span>{STATUS_LABEL[k]}
                </li>
              ))}
            </ul>
          </div>
          <div className="grid flex-1 grid-cols-5 content-start gap-2 overflow-y-auto p-4">
            {state.questions.map((x, i) => x.sectionId === q.sectionId && (
              <button key={x.id} onClick={() => dispatch({ type: 'go', index: i })} aria-label={`Question ${x.number}, ${STATUS_LABEL[statusOf(state.answers[x.id])]}`}
                className={cx('h-9 rounded border text-sm font-medium', STATUS_STYLE[statusOf(state.answers[x.id])], i === state.current && 'outline-2 outline-offset-2 outline-brand-600')}>
                {x.number}
              </button>
            ))}
          </div>
          <div className="border-t border-line p-4">
            <Button className="w-full" onClick={() => setConfirm(true)}>Submit test</Button>
          </div>
        </aside>
      </div>
      <div className="relative z-10 border-t border-line bg-surface p-2 lg:hidden">
        <Button className="w-full" onClick={() => setConfirm(true)}>Submit test</Button>
      </div>

      <Dialog open={confirm} onClose={() => !submitting && setConfirm(false)} title="Submit your test?" wide
        footer={<><Button variant="secondary" onClick={() => setConfirm(false)} disabled={submitting}>Go back</Button><Button busy={submitting} onClick={() => submit('manual')}>Submit</Button></>}>
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-muted"><tr><th className="py-1">Section</th><th>Answered</th><th>Not answered</th><th>Marked</th><th>Not visited</th></tr></thead>
          <tbody>
            {state.sections.map((s) => {
              const c = counts(state, s.id);
              return <tr key={s.id} className="border-t border-line"><td className="py-1.5">{s.name}</td><td>{c.answered + c.answered_marked}</td><td>{c.not_answered}</td><td>{c.marked + c.answered_marked}</td><td>{c.not_visited}</td></tr>;
            })}
          </tbody>
        </table>
        <p className="mt-4 text-sm text-muted">{total.answered + total.answered_marked} of {state.questions.length} answered. You can’t change your answers after you submit. Time left: {fmtClock(remaining)}.</p>
      </Dialog>

      {(!fs || overlay) && !done.current && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-6">
          <div className="max-w-md rounded-xl bg-surface p-6 text-center shadow-xl">
            {overlay ? (
              <>
                <h2 className="text-lg font-semibold text-status-red">That was recorded</h2>
                <p className="mt-2 text-sm text-ink-soft">
                  {overlay === 'fullscreen_exit' ? 'You left fullscreen.' : overlay === 'tab_hidden' ? 'You switched tab or minimised the window.' : 'The test window lost focus.'}{' '}
                  {payload.isPractice ? 'In the real test this counts as a warning.' : `Warnings used: ${warnings.used} of ${warnings.max}. After the last warning your test is submitted.`}
                </p>
              </>
            ) : (
              <>
                <h2 className="text-lg font-semibold">The test runs in fullscreen</h2>
                <p className="mt-2 text-sm text-ink-soft">The clock keeps running. Return to fullscreen to continue.</p>
              </>
            )}
            <Button className="mt-5" size="lg" onClick={async () => { await enterFullscreen(); armed.current = true; setOverlay(null); }}>
              {fs ? 'Continue the test' : 'Return to fullscreen'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
