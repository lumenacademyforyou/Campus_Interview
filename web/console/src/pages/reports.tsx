import { useState } from 'react';
import { downloadCsv, useApi } from '../../../src/lib/api.ts';
import { REASON_LABEL, SECTION_SHORT, STAGE_LABEL, TYPE_SHORT } from '../../../src/lib/format.ts';
import { Button, Card, DataTable, ErrorNote, Loading, Notice, PageHeader, Select, StatTile, Tabs, Tag } from '../../../src/ui/kit.tsx';
import { Bars, histData, useConsole } from '../ctx.tsx';

type R = 'funnel' | 'college' | 'distributions' | 'questions' | 'proctoring' | 'calibration' | 'time_to_offer';
const LABEL: Record<R, string> = { funnel: 'Funnel', college: 'Colleges', distributions: 'Score distributions', questions: 'Question analysis', proctoring: 'Proctoring', calibration: 'Interviewer calibration', time_to_offer: 'Time to offer' };
const FUNNEL = ['registered', 'eligible', 'scheduled', 'tested', 'shortlisted', 'interviewing', 'selected', 'offered', 'accepted'];

export function Reports() {
  const { drive, can } = useConsole();
  const [report, setReport] = useState<R>('funnel');
  const [track, setTrack] = useState('');
  const [college, setCollege] = useState('');
  const colleges = useApi<any[]>('/campus/colleges');
  const qs = new URLSearchParams(Object.entries({ track: report === 'distributions' ? track || 'technical' : track, college }).filter(([, v]) => v)).toString();
  const { data, error, loading, reload } = useApi<any>(drive ? `/campus/drives/${drive.id}/reports/${report}?${qs}` : null);
  if (!drive) return <Notice>Choose a drive.</Notice>;
  const tabs = (Object.keys(LABEL) as R[]).filter((r) => r !== 'questions' || can('campus-key:read')).map((id) => ({ id, label: LABEL[id] }));
  const rows: any[] | null = Array.isArray(data) ? data : null;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Reports" actions={<>
        <Select aria-label="Track" className="w-40" value={track} onChange={(e) => setTrack(e.target.value)}><option value="">{report === 'distributions' ? 'Technical' : 'Both tracks'}</option>{report !== 'distributions' && <option value="technical">Technical</option>}<option value="marketing">Marketing</option></Select>
        <Select aria-label="College" className="w-56" value={college} onChange={(e) => setCollege(e.target.value)}><option value="">All colleges</option>{colleges.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <Button variant="secondary" disabled={!rows?.length} onClick={() => downloadCsv(`${drive.slug}-${report}`, rows!)}>Export CSV</Button>
      </>} />
      <Tabs tabs={tabs} value={report} onChange={setReport} />
      {report === 'questions' && <Notice tone="amber">Question analysis shows keys and is recorded in the audit log.</Notice>}
      {loading && !data ? <Loading /> : error ? <ErrorNote error={error} retry={reload} /> : data && (
        <>
          {report === 'funnel' && (
            <>
              <Card title="Candidates reaching each stage">
                <Bars label="Candidates reaching each stage" height={180} data={data.overall.map((s: any) => ({ label: STAGE_LABEL[s.stage] ?? s.stage, value: s.count, hint: `${STAGE_LABEL[s.stage]}${s.conversion != null ? ` (${s.conversion}% of previous)` : ''}` }))} />
              </Card>
              <Card pad={false}><DataTable rows={data.overall} rowKey={(s: any) => s.stage} columns={[{ key: 'stage', label: 'Stage', render: (s: any) => STAGE_LABEL[s.stage] }, { key: 'count', label: 'Candidates' }, { key: 'conversion', label: 'From previous', render: (s: any) => (s.conversion == null ? '—' : `${s.conversion}%`) }]} /></Card>
              <Card title="Interviewed per round" pad={false}><DataTable rows={data.interviewed} rowKey={(r: any) => r.track + r.position} columns={[{ key: 'track', label: 'Track' }, { key: 'name', label: 'Round' }, { key: 'n', label: 'Attended' }]} /></Card>
            </>
          )}
          {report === 'college' && (
            <Card pad={false}><DataTable rows={data} rowKey={(r: any) => r.collegeId} columns={[
              { key: 'college', label: 'College' }, ...FUNNEL.map((s) => ({ key: s, label: STAGE_LABEL[s], sort: (r: any) => r[s] })),
              { key: 'avg', label: 'Avg score', sort: (r: any) => r.avg }, { key: 'median', label: 'Median' }, { key: 'highest', label: 'Top' },
            ]} /></Card>
          )}
          {report === 'distributions' && (
            data.n === 0 ? <Notice tone="grey">No results yet.</Notice> : (
              <>
                <div className="grid grid-cols-2 gap-4 md:grid-cols-4"><StatTile label="Candidates" value={data.n} /><StatTile label="Mean" value={data.total.mean} /><StatTile label="Median" value={data.total.median} /><StatTile label="Std. deviation" value={data.total.sd} /></div>
                <Card title={`Total score${data.cutoff != null ? ` (cut-off ${data.cutoff}; bars below it are faded)` : ''}`}><Bars label="Candidates by total score" height={180} data={histData(data.total.histogram)} marker={data.cutoff} /></Card>
                <div className="grid gap-4 md:grid-cols-2">
                  {data.sections.map((s: any) => (
                    <Card key={s.id} title={`${SECTION_SHORT[s.id] ?? s.id} · mean ${s.mean}/${s.max}`}><Bars label={`${s.id} distribution`} data={histData(s.histogram)} marker={s.cutoff} /></Card>
                  ))}
                </div>
              </>
            )
          )}
          {report === 'questions' && (
            <Card pad={false}><DataTable rows={data} rowKey={(r: any) => r.id} columns={[
              { key: 'stem', label: 'Question', render: (r: any) => <div className="max-w-md"><div className="line-clamp-2">{r.stem}</div><div className="text-xs text-muted">{SECTION_SHORT[r.section]} · {TYPE_SHORT[r.type]} · {r.topic}</div></div> },
              { key: 'seen', label: 'Seen', sort: (r: any) => r.seen }, { key: 'correctShare', label: '% correct', sort: (r: any) => r.correctShare, render: (r: any) => `${Math.round(r.correctShare * 100)}%` },
              { key: 'discrimination', label: 'Discr.', sort: (r: any) => r.discrimination }, { key: 'unattemptedShare', label: '% skipped', render: (r: any) => `${Math.round(r.unattemptedShare * 100)}%` },
              { key: 'medianTimeSec', label: 'Median s', sort: (r: any) => r.medianTimeSec }, { key: 'key', label: 'Key', render: (r: any) => <span className="font-mono">{r.key}</span> },
              { key: 'choices', label: 'Choices', render: (r: any) => <span className="font-mono text-xs">{Object.entries(r.choices).map(([k, v]) => `${k}:${v}`).join(' ')}</span> },
              { key: 'flags', label: 'Flags', sort: (r: any) => -r.flags.length, render: (r: any) => <div className="flex flex-col gap-1">{r.flags.map((f: string) => <Tag key={f} tone="amber">{f}</Tag>)}</div> },
            ]} /></Card>
          )}
          {report === 'proctoring' && (
            <Card pad={false}><DataTable rows={data} rowKey={(r: any) => r.id} columns={[
              { key: 'session', label: 'Session' }, { key: 'candidate_code', label: 'Candidate', render: (r: any) => <><span className="font-mono">{r.candidate_code}</span> {r.full_name}</> },
              { key: 'violations', label: 'Warnings', sort: (r: any) => r.violations }, { key: 'submit_reason', label: 'Submitted', render: (r: any) => (r.submit_reason ? <Tag tone={r.submit_reason === 'violations' ? 'red' : 'grey'}>{REASON_LABEL[r.submit_reason]}</Tag> : r.status) },
              { key: 'offlineMinutes', label: 'Offline min', sort: (r: any) => r.offlineMinutes }, { key: 'secondClient', label: '2nd computer', sort: (r: any) => r.secondClient },
              { key: 'kinds', label: 'Events', render: (r: any) => <span className="text-xs">{Object.entries(r.kinds ?? {}).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ')}</span> },
              { key: 'actions', label: 'Proctor actions', render: (r: any) => <span className="text-xs">{(r.actions ?? []).map((a: any) => `${a.kind.replace(/_/g, ' ')} by ${a.by}: ${a.reason}`).join('; ')}</span> },
            ]} /></Card>
          )}
          {report === 'calibration' && (
            <Card title="Each interviewer against their panels" pad={false}><DataTable rows={data} rowKey={(r: any) => r.interviewerId} empty="No scorecards yet" columns={[
              { key: 'name', label: 'Interviewer' }, { key: 'scored', label: 'Scored' }, { key: 'mean', label: 'Their mean' }, { key: 'panelMean', label: 'Panel mean' },
              { key: 'offset', label: 'Offset', sort: (r: any) => Math.abs(r.offset), render: (r: any) => <Tag tone={r.flag ? 'amber' : 'grey'}>{r.offset > 0 ? '+' : ''}{r.offset}</Tag> }, { key: 'spread', label: 'Spread (SD)' },
            ]} /></Card>
          )}
          {report === 'time_to_offer' && (
            <>
              <div className="grid grid-cols-3 gap-4"><StatTile label="Registration to offer" value={`${data.registrationToOffer.medianDays} days`} sub={`median of ${data.registrationToOffer.n}; mean ${data.registrationToOffer.meanDays}`} /></div>
              <Card pad={false}><DataTable rows={data.steps} rowKey={(r: any) => r.to} columns={[{ key: 'from', label: 'From', render: (r: any) => STAGE_LABEL[r.from] }, { key: 'to', label: 'To', render: (r: any) => STAGE_LABEL[r.to] }, { key: 'n', label: 'Candidates' }, { key: 'medianDays', label: 'Median days' }, { key: 'meanDays', label: 'Mean days' }]} /></Card>
            </>
          )}
        </>
      )}
    </div>
  );
}
