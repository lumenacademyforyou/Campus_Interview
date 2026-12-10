import { useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, useAction, useApi } from '../../../src/lib/api.ts';
import { fmtDateTime, TYPE_SHORT } from '../../../src/lib/format.ts';
import { Button, Card, cx, DataTable, Empty, ErrorNote, Loading, Notice, PageHeader, StatTile, Tag } from '../../../src/ui/kit.tsx';
import { deviceId, enterFullscreen, screenSize } from '../test/proctorGuard.ts';
import { TestScreen } from '../test/TestScreen.tsx';
import type { Payload } from '../test/attemptModel.ts';

export function PracticeList() {
  const { data, error, loading, reload } = useApi<any[]>('/campus/practice/attempts');
  const nav = useNavigate();
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const open = data?.find((a) => a.status === 'in_progress' && new Date(a.deadline_at) > new Date());
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Practice test" sub="Same screen, same timer and the same fullscreen rules as the real test, with public sample questions. You see your score and the answers afterwards." />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
            <li>Leaving fullscreen or switching tabs is recorded, so you can see how warnings work. Practice is never submitted for warnings.</li>
            <li>Your answers save automatically. If you close the window you can resume until the time runs out.</li>
            <li>Practice scores don’t count towards selection.</li>
          </ul>
          <Button size="lg" onClick={() => nav('/practice/run')}>{open ? 'Resume practice' : 'Start practice'}</Button>
        </div>
      </Card>
      <Card title="Your attempts" pad={false}>
        <DataTable rows={data ?? []} rowKey={(r) => r.id} empty="No practice attempts yet"
          columns={[
            { key: 'started_at', label: 'Started', render: (r) => fmtDateTime(r.started_at) },
            { key: 'status', label: 'Status', render: (r) => <Tag tone={r.status === 'submitted' ? 'green' : 'blue'}>{r.status === 'submitted' ? 'Submitted' : 'In progress'}</Tag> },
            { key: 'total', label: 'Score', render: (r) => (r.total == null ? '—' : `${r.total} / 120`) },
            { key: 'x', label: '', render: (r) => (r.status === 'submitted' ? <Link className="text-brand-700" to={`/practice/${r.id}/review`}>Review</Link> : null) },
          ]} />
      </Card>
    </div>
  );
}

export function PracticeRun() {
  const nav = useNavigate();
  const me = useApi<any>('/campus/me');
  const [payload, setPayload] = useState<Payload | null>(null);
  const [closed, setClosed] = useState<string | null>(null);
  const start = useAction(async () => {
    await enterFullscreen();
    setPayload(await api<Payload>('/campus/practice/attempts', { body: { deviceId: deviceId(), screen: screenSize() } }));
  });
  const onSubmitted = useCallback(() => nav(`/practice/${payload?.attemptId}/review`, { replace: true }), [nav, payload?.attemptId]);
  const onClosed = useCallback((_w: string, msg: string) => setClosed(msg), []);
  if (closed) return <div className="mx-auto max-w-md p-10"><Notice tone="amber">{closed}</Notice><Link to="/practice" className="mt-4 block text-brand-700">Back to practice</Link></div>;
  if (payload && me.data) {
    return <div className="h-screen"><TestScreen payload={payload} sessionKey="campus" candidate={{ name: me.data.candidate.name, candidateId: me.data.candidate.candidateId }} onSubmitted={onSubmitted} onClosed={onClosed} /></div>;
  }
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4 p-10">
      <Card title="Practice test">
        <p className="text-sm text-ink-soft">The test opens in fullscreen. Keep this window in front until you submit.</p>
        <div className="mt-4 flex gap-2">
          <Button busy={start.busy || me.loading} onClick={() => start.run()}>Enter fullscreen and start</Button>
          <Link to="/practice"><Button variant="secondary">Back</Button></Link>
        </div>
        <div className="mt-3"><ErrorNote error={start.error ?? me.error} /></div>
      </Card>
    </div>
  );
}

const fmtResp = (q: any, r: any) => {
  if (!r) return '—';
  if (q.type === 'numeric') return r.value ?? '—';
  return (r.selected ?? []).map((l: string) => q.options.find((o: any) => o.label === l)?.position ?? l).sort().join(', ') || '—';
};
const fmtKey = (q: any) => (q.type === 'numeric' ? (q.range.min === q.range.max ? `${q.range.min}` : `${q.range.min} to ${q.range.max}`) : q.correct.map((l: string) => q.options.find((o: any) => o.label === l)?.position ?? l).sort().join(', '));

export function PracticeReview() {
  const { id } = useParams();
  const { data, error, loading, reload } = useApi<any>(`/campus/practice/attempts/${id}/review`);
  const [filter, setFilter] = useState<'all' | 'incorrect' | 'unattempted'>('all');
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const qs = data.questions.filter((q: any) => filter === 'all' || q.outcome === filter);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Practice review" actions={<Link to="/practice"><Button variant="secondary">Back to practice</Button></Link>} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Score" value={`${data.total} / ${data.max}`} />
        {data.sections.map((s: any) => <StatTile key={s.id} label={s.name} value={`${s.score ?? 0} / ${s.max ?? 0}`} sub={`${s.correct ?? 0} correct · ${s.incorrect ?? 0} wrong · ${s.unattempted ?? 0} skipped`} />)}
      </div>
      <div className="flex gap-2">
        {(['all', 'incorrect', 'unattempted'] as const).map((f) => <Button key={f} size="sm" variant={filter === f ? 'primary' : 'secondary'} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'incorrect' ? 'Wrong' : 'Skipped'}</Button>)}
      </div>
      {!qs.length && <Empty title="Nothing to show" />}
      {qs.map((q: any) => (
        <Card key={q.number}>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">Q{q.number}</span><Tag tone="blue">{TYPE_SHORT[q.type]}</Tag><span className="text-muted">{q.marks} marks</span>
            <Tag tone={q.outcome === 'correct' ? 'green' : q.outcome === 'incorrect' ? 'red' : 'grey'}>{q.outcome === 'correct' ? 'Correct' : q.outcome === 'incorrect' ? 'Wrong' : 'Skipped'}</Tag>
          </div>
          {q.passage && <details className="mb-2 text-sm"><summary className="cursor-pointer text-muted">Passage</summary><p className="mt-2 whitespace-pre-wrap">{q.passage}</p></details>}
          <p className="whitespace-pre-wrap">{q.stem}</p>
          {q.type !== 'numeric' && (
            <ul className="mt-3 flex flex-col gap-1 text-sm">
              {q.options.map((o: any) => {
                const right = q.correct.includes(o.label), mine = !!q.response?.selected?.includes(o.label);
                return <li key={o.label} className={cx('rounded px-3 py-1.5', right ? 'bg-status-green-soft' : mine ? 'bg-status-red-soft' : '')}><b>{o.position}.</b> {o.text}{mine && <span className="ml-2 text-xs text-muted">(your answer)</span>}</li>;
              })}
            </ul>
          )}
          <p className="mt-3 text-sm"><span className="text-muted">Your answer:</span> {fmtResp(q, q.response)} · <span className="text-muted">Correct:</span> {fmtKey(q)}{q.unit ? ` ${q.unit}` : ''}</p>
          {q.solution && <p className="mt-2 rounded bg-sunken p-3 text-sm text-ink-soft">{q.solution}</p>}
        </Card>
      ))}
    </div>
  );
}
