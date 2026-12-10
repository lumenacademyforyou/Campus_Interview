import { useCallback, useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { api, ApiError, getToken, setToken, useAction, useApi } from '../../../src/lib/api.ts';
import { fmtDateTime, fmtTime } from '../../../src/lib/format.ts';
import { check } from '../../../../shared/validate.ts';
import { Button, Card, Checkbox, ErrorNote, Field, Input, Loading, Notice, ThemeToggle, Wordmark } from '../../../src/ui/kit.tsx';
import { deviceId, enterFullscreen, screenSize } from '../test/proctorGuard.ts';
import { TestScreen } from '../test/TestScreen.tsx';
import type { Payload } from '../test/attemptModel.ts';

const KEY = 'campus-test' as const;
const Frame = ({ children }: { children: React.ReactNode }) => (
  <div className="relative flex min-h-full flex-col items-center justify-center overflow-hidden p-4 sm:p-6">
    <div aria-hidden className="pointer-events-none absolute -left-40 -top-40 size-[28rem] rounded-full bg-teal/10 blur-3xl" />
    <div className="relative w-full max-w-2xl animate-fade-up">
      <div className="mb-6 flex items-center justify-between"><Wordmark app="Test day" className="h-8" /><ThemeToggle /></div>
      {children}
    </div>
  </div>
);

export function TestSignIn() {
  const nav = useNavigate();
  const [f, setF] = useState({ candidateId: '', dateOfBirth: '', sessionCode: '' });
  const [tried, setTried] = useState(false);
  const errs = { candidateId: check.candidateId(f.candidateId), dateOfBirth: check.dateOfBirth()(f.dateOfBirth), sessionCode: check.sessionCode(f.sessionCode) };
  const show = (k: keyof typeof errs, typed: boolean) => (tried || typed ? errs[k] : null);
  const signIn = useAction(async () => {
    const r = await api<{ accessToken: string }>('/campus/test/sign-in', { body: { tenantSlug: 'scored', ...f }, key: KEY });
    setToken(r.accessToken, KEY);
    nav('/test/instructions');
  });
  const err = signIn.error;
  const msg = err?.code === 'locked' ? `Too many wrong tries. Try again after ${fmtTime(err.detail?.until)}, or ask the proctor.`
    : err?.code === 'session_not_open' ? `The session opens at ${fmtTime(err.detail?.opensAt)}.` : err?.message;
  return (
    <Frame>
      <Card title="Test-day sign-in">
        <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (!Object.values(errs).some(Boolean)) signIn.run(); }}>
          <Field label="Candidate ID" hint="9 characters, on your admit card. For example SRM010042." error={show('candidateId', f.candidateId.length === 9)}>{(id) => <Input id={id} value={f.candidateId} maxLength={9} autoComplete="off" className="font-mono uppercase" onChange={(e) => setF({ ...f, candidateId: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} autoFocus />}</Field>
          <Field label="Date of birth" error={show('dateOfBirth', false)}>{(id) => <Input id={id} type="date" value={f.dateOfBirth} onChange={(e) => setF({ ...f, dateOfBirth: e.target.value })} />}</Field>
          <Field label="Session code" hint="The proctor reads it out at the start time." error={show('sessionCode', f.sessionCode.length === 6)}>{(id) => <Input id={id} value={f.sessionCode} maxLength={6} autoComplete="off" className="font-mono uppercase tracking-widest" onChange={(e) => setF({ ...f, sessionCode: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} />}</Field>
          <ErrorNote error={msg} />
          <Button type="submit" size="lg" busy={signIn.busy}>Sign in</Button>
        </form>
      </Card>
    </Frame>
  );
}

export function Instructions() {
  const nav = useNavigate();
  const has = !!getToken(KEY);
  const { data, error, loading } = useApi<any>(has ? '/campus/test/session' : null, [], KEY);
  const [ok, setOk] = useState(false);
  if (!has) return <Navigate to="/test" replace />;
  if (loading) return <Frame><Loading /></Frame>;
  if (error) return <Frame><ErrorNote error={error} /><Button className="mt-4" variant="secondary" onClick={() => { setToken(null, KEY); nav('/test'); }}>Sign in again</Button></Frame>;
  if (data.attempt?.status === 'submitted') return <Navigate to="/test/submitted" replace />;
  return (
    <Frame>
      <Card title={data.pattern.name}>
        <div className="flex flex-col gap-5">
          <div className="flex items-center gap-4">
            {data.candidate.photoUrl && <img src={data.candidate.photoUrl} alt="" className="h-24 w-20 rounded border border-line object-cover" />}
            <div>
              <div className="text-lg font-semibold">{data.candidate.name}</div>
              <div className="font-mono">{data.candidate.candidateId}</div>
              <div className="text-sm text-muted">{data.drive} · {data.session.name} · {fmtDateTime(data.session.windowStart)}</div>
            </div>
          </div>
          <Notice tone="grey">Not you? Tell the proctor now.</Notice>
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted"><tr><th className="py-1">Section</th><th>Questions</th><th>Marks</th></tr></thead>
            <tbody>{data.pattern.sections.map((s: any) => <tr key={s.name} className="border-t border-line"><td className="py-1.5">{s.name}</td><td>{s.questions}</td><td>{s.marks}</td></tr>)}</tbody>
          </table>
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-soft">{data.instructions.map((x: string, i: number) => <li key={i}>{x}</li>)}</ol>
          <Checkbox checked={ok} onChange={(e) => setOk(e.target.checked)} label="I have read the instructions. I will not leave fullscreen, switch windows or use any other device." />
          <Button size="lg" disabled={!ok} onClick={async () => { await enterFullscreen(); nav('/test/run'); }}>{data.attempt ? 'Resume the test' : 'Start the test'}</Button>
        </div>
      </Card>
    </Frame>
  );
}

export function TestRun() {
  const nav = useNavigate();
  const has = !!getToken(KEY);
  const [payload, setPayload] = useState<Payload | null>(null);
  const [cand, setCand] = useState<{ name: string; candidateId: string } | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [closed, setClosed] = useState<string | null>(null);
  useEffect(() => {
    if (!has) return;
    let ignore = false;
    // Starting again resumes the same attempt with a fresh client id; the old window stops saving.
    Promise.all([api('/campus/test/session', { key: KEY }), api<Payload>('/campus/attempts/start', { body: { deviceId: deviceId(), screen: screenSize() }, key: KEY })])
      .then(([s, p]) => {
        if (ignore) return;
        if (p.status === 'submitted') return nav('/test/submitted', { replace: true });
        setCand({ name: s.candidate.name, candidateId: s.candidate.candidateId });
        setPayload(p);
      })
      .catch((e) => !ignore && setErr(e));
    return () => { ignore = true; };
  }, [has, nav]);
  const onSubmitted = useCallback(() => nav('/test/submitted', { replace: true }), [nav]);
  const onClosed = useCallback((why: string, msg: string) => setClosed(why === 'superseded' ? 'This test was opened on another computer. Continue there, or ask the proctor for help.' : msg), []);
  if (!has) return <Navigate to="/test" replace />;
  if (closed) return <Frame><Notice tone="amber">{closed}</Notice></Frame>;
  if (err) return <Frame><ErrorNote error={err.code === 'paper_not_ready' || err.code === 'session_closed' ? err.message : err} /><Button className="mt-4" variant="secondary" onClick={() => nav('/test/instructions')}>Back</Button></Frame>;
  if (!payload || !cand) return <Frame><Loading label="Opening your test…" /></Frame>;
  return <div className="h-screen"><TestScreen payload={payload} sessionKey={KEY} candidate={cand} onSubmitted={onSubmitted} onClosed={onClosed} /></div>;
}

export function Submitted() {
  useEffect(() => { setToken(null, KEY); }, []);
  return (
    <Frame>
      <Card>
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <span className="flex size-14 items-center justify-center rounded-full bg-status-green-soft text-2xl text-status-green">✓</span>
          <h1 className="text-2xl font-semibold">Submitted</h1>
          <p className="text-ink-soft">Your test has been submitted. Results are shared after evaluation. You may leave the lab quietly.</p>
        </div>
      </Card>
    </Frame>
  );
}
