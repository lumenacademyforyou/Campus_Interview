import { useState } from 'react';
import { api, downloadCsv, useAction, useApi } from '../../../src/lib/api.ts';
import { fmtDate, fmtDateTime, REASON_LABEL, STAGE_LABEL, STAGE_TONE, trackLabel } from '../../../src/lib/format.ts';
import { Button, Card, DataTable, Dialog, Drawer, ErrorNote, Field, Input, KV, Loading, Notice, PageHeader, Select, Tabs, Tag, Textarea, useToast } from '../../../src/ui/kit.tsx';
import { useConsole } from '../ctx.tsx';

type Bulk = 'eligible' | 'ineligible' | 'assign_session' | 'message' | 'clear_violations';
const BULK_LABEL: Record<Bulk, string> = { eligible: 'Mark eligible', ineligible: 'Mark not eligible', assign_session: 'Assign to session', message: 'Send message', clear_violations: 'Clear violations' };

export function Candidates() {
  const { drive, can } = useConsole();
  const [f, setF] = useState({ q: '', college: '', department: '', track: '', language: '', stage: '', session: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const list = useApi<any[]>(drive ? `/campus/drives/${drive.id}/candidates?${qs}` : null);
  const colleges = useApi<any[]>(can('campus:manage', 'campus-result:read') ? '/campus/colleges' : null);
  const depts = useApi<any[]>(can('campus:manage', 'campus-result:read') ? '/campus/departments' : null);
  const sessions = useApi<any[]>(drive ? `/campus/drives/${drive.id}/sessions` : null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<{ action: Bulk; reason: string; sessionId: string; subject: string; body: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const toast = useToast();
  const run = useAction(async () => {
    const b = bulk!;
    const body: any = { action: b.action, ids: [...sel] };
    if (b.action === 'assign_session') body.sessionId = b.sessionId;
    else if (b.action === 'message') Object.assign(body, { subject: b.subject, body: b.body });
    else body.reason = b.reason;
    const r = await api<any>('/campus/registrations/bulk', { body });
    toast(b.action === 'assign_session' ? `${r.added} assigned${r.skipped.length ? `, ${r.skipped.length} skipped` : ''}` : `${r.done} updated`, r.skipped?.length ? 'amber' : 'green');
    setBulk(null); setSel(new Set()); list.reload();
  });
  if (!drive) return <Notice>Choose a drive.</Notice>;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const manage = can('campus-candidate:manage');
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Candidates" sub={`${list.data?.length ?? 0} shown`} actions={<Button variant="secondary" onClick={() => downloadCsv(`${drive.slug}-candidates`, (list.data ?? []).map((r) => ({ candidate_id: r.candidate_code, name: r.full_name, email: r.email, mobile: r.mobile, college: r.college, department: r.department, degree: r.degree, passing_year: r.passing_year, aggregate: r.aggregate_value, scale: r.aggregate_scale, track: r.track, language: r.language, stage: r.stage, session: r.session_name })))}>Export CSV</Button>} />
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Search" placeholder="Name, ID or email" className="w-56" value={f.q} onChange={set('q')} />
        {colleges.data && <Select aria-label="College" className="w-48" value={f.college} onChange={set('college')}><option value="">All colleges</option>{colleges.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
        {depts.data && <Select aria-label="Department" className="w-44" value={f.department} onChange={set('department')}><option value="">All departments</option>{depts.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
        <Select aria-label="Track" className="w-36" value={f.track} onChange={set('track')}><option value="">All tracks</option><option value="technical">Technical</option><option value="marketing">Marketing</option></Select>
        <Select aria-label="Language" className="w-32" value={f.language} onChange={set('language')}><option value="">Any language</option><option value="python">Python</option><option value="java">Java</option></Select>
        <Select aria-label="Stage" className="w-40" value={f.stage} onChange={set('stage')}><option value="">All stages</option>{Object.entries(STAGE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="Session" className="w-44" value={f.session} onChange={set('session')}><option value="">Any session</option>{sessions.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
      </div>
      {manage && sel.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-brand-50 px-4 py-2 text-sm">
          <b>{sel.size} selected</b>
          {(Object.keys(BULK_LABEL) as Bulk[]).map((a) => <Button key={a} size="sm" variant="secondary" onClick={() => setBulk({ action: a, reason: '', sessionId: sessions.data?.find((s) => s.status !== 'closed')?.id ?? '', subject: '', body: '' })}>{BULK_LABEL[a]}</Button>)}
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Clear</Button>
        </div>
      )}
      <Card pad={false}>
        {list.loading && !list.data ? <Loading /> : (
          <DataTable rows={list.data ?? []} rowKey={(r) => r.id} onRow={(r) => setOpen(r.id)} selected={manage ? sel : undefined} onSelect={manage ? setSel : undefined}
            columns={[
              { key: 'candidate_code', label: 'ID', render: (r) => <span className="font-mono">{r.candidate_code}</span>, sort: (r) => r.candidate_code },
              { key: 'full_name', label: 'Name', sort: (r) => r.full_name, render: (r) => <>{r.full_name}<div className="text-xs text-muted">{r.email}</div></> },
              { key: 'college', label: 'College', sort: (r) => r.college, render: (r) => <>{r.college}<div className="text-xs text-muted">{r.department}</div></> },
              { key: 'aggregate_value', label: 'Aggregate', sort: (r) => r.aggregate_value, render: (r) => `${r.aggregate_value}${r.aggregate_scale === 'percent' ? '%' : ''}` },
              { key: 'track', label: 'Track', render: (r) => trackLabel(r.track, r.language) },
              { key: 'stage', label: 'Stage', sort: (r) => r.stage, render: (r) => <Tag tone={STAGE_TONE[r.stage]}>{STAGE_LABEL[r.stage] ?? r.stage}</Tag> },
              { key: 'session_name', label: 'Session', render: (r) => r.session_name ?? '—' },
            ]} />
        )}
      </Card>
      <Dialog open={!!bulk} onClose={() => setBulk(null)} title={bulk ? `${BULK_LABEL[bulk.action]}: ${sel.size} candidates` : ''}
        footer={<Button busy={run.busy} onClick={() => run.run()}>Apply</Button>}>
        {bulk && (
          <div className="flex flex-col gap-4">
            {bulk.action === 'assign_session' && (
              <Field label="Session" hint="Only eligible candidates are assigned; each gets an admit card.">{(id) => (
                <Select id={id} value={bulk.sessionId} onChange={(e) => setBulk({ ...bulk, sessionId: e.target.value })}>
                  {sessions.data?.filter((s) => s.status !== 'closed').map((s) => <option key={s.id} value={s.id}>{s.name} · {fmtDateTime(s.window_start)} · {s.assigned}{s.capacity ? `/${s.capacity}` : ''}</option>)}
                </Select>
              )}</Field>
            )}
            {bulk.action === 'message' && <>
              <Field label="Subject">{(id) => <Input id={id} value={bulk.subject} onChange={(e) => setBulk({ ...bulk, subject: e.target.value })} />}</Field>
              <Field label="Message">{(id) => <Textarea id={id} value={bulk.body} onChange={(e) => setBulk({ ...bulk, body: e.target.value })} />}</Field>
            </>}
            {['eligible', 'ineligible', 'clear_violations'].includes(bulk.action) && (
              <Field label="Reason" hint="Recorded in the audit log and shown in the candidate's history.">{(id) => <Textarea id={id} value={bulk.reason} onChange={(e) => setBulk({ ...bulk, reason: e.target.value })} />}</Field>
            )}
            <ErrorNote error={run.error} />
          </div>
        )}
      </Dialog>
      {open && <Registration360 id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function Registration360({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error, loading } = useApi<any>(`/campus/registrations/${id}`);
  const [tab, setTab] = useState<'profile' | 'history' | 'test' | 'interviews' | 'offers' | 'messages' | 'audit'>('profile');
  return (
    <Drawer open onClose={onClose} title={data ? `${data.candidate.name} · ${data.candidate.candidateId}` : 'Candidate'}>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3"><Tag tone={STAGE_TONE[data.registration.stage]}>{STAGE_LABEL[data.registration.stage]}</Tag><span className="text-sm text-muted">{data.registration.drive} · {trackLabel(data.registration.track, data.registration.language)}</span></div>
          <Tabs value={tab} onChange={setTab} tabs={[{ id: 'profile', label: 'Profile' }, { id: 'history', label: 'History' }, { id: 'test', label: 'Test' }, { id: 'interviews', label: 'Interviews' }, { id: 'offers', label: 'Offers' }, { id: 'messages', label: 'Messages' }, { id: 'audit', label: 'Audit' }]} />
          {tab === 'profile' && (
            <Card>
              <div className="flex gap-6">
                {data.candidate.photoUrl && <img src={data.candidate.photoUrl} alt="" className="h-32 w-24 rounded border border-line object-cover" />}
                <KV items={[
                  ['Email', data.candidate.email], ['Mobile', data.candidate.mobile], ['Date of birth', fmtDate(data.candidate.dob)], ['College', data.candidate.college], ['Department', data.candidate.department],
                  ['Degree', `${data.candidate.degree}, ${data.candidate.passingYear}`], ['Aggregate', `${data.candidate.aggregate}${data.candidate.scale === 'percent' ? '%' : ' CGPA'}`], ['Backlogs', data.candidate.backlogs],
                  ['Resume', data.candidate.resumeUrl ? <a className="text-brand-700 underline" href={data.candidate.resumeUrl} target="_blank" rel="noreferrer">Open</a> : '—'],
                  ['Eligibility', <ul>{(data.registration.eligibility ?? []).map((r: any) => <li key={r.rule} className={r.pass ? 'text-status-green' : 'text-status-red'}>{r.pass ? '✓' : '✕'} {r.rule.replace('_', ' ')}{!r.pass && `: ${r.message}`}</li>)}</ul>],
                  ['Override', data.registration.overrideReason], ['Violations cleared', data.registration.violationsCleared ? 'Yes' : 'No'],
                ]} />
              </div>
            </Card>
          )}
          {tab === 'history' && (
            <Card pad={false}><DataTable rows={data.history} rowKey={(r: any) => r.at + r.to_stage} columns={[
              { key: 'at', label: 'When', render: (r: any) => fmtDateTime(r.at) }, { key: 'to_stage', label: 'Stage', render: (r: any) => <Tag tone={STAGE_TONE[r.to_stage]}>{STAGE_LABEL[r.to_stage]}</Tag> },
              { key: 'reason', label: 'Reason' }, { key: 'by', label: 'By', render: (r: any) => r.by ?? 'System' },
            ]} /></Card>
          )}
          {tab === 'test' && (data.attempts.length ? data.attempts.map((a: any) => (
            <Card key={a.id} title={`${a.session} · ${a.status === 'submitted' ? `Submitted (${REASON_LABEL[a.submit_reason] ?? a.submit_reason})` : 'In progress'}`} actions={a.total != null && <Tag tone="violet">{a.total} / 120</Tag>}>
              <KV items={[['Started', fmtDateTime(a.started_at)], ['Submitted', fmtDateTime(a.submitted_at)], ['Warnings', `${a.warnings_used} / ${a.max_warnings}`], ['Device', `${a.screen ?? ''} ${a.user_agent ?? ''}`]]} />
              <ul className="mt-4 flex flex-col gap-1 text-xs">
                {a.events.map((e: any, i: number) => <li key={i} className="flex gap-3"><span className="w-36 shrink-0 text-muted">{fmtDateTime(e.server_at)}</span><span className={e.counted ? 'font-semibold text-status-red' : ''}>{e.kind.replace(/_/g, ' ')}</span>{e.by && <span className="text-muted">by {e.by}: {e.reason}</span>}</li>)}
              </ul>
            </Card>
          )) : <Notice tone="grey">No test attempt yet.</Notice>)}
          {tab === 'interviews' && (
            <>
              <Card title="Bookings" pad={false}><DataTable rows={data.bookings} rowKey={(r: any) => r.id} columns={[
                { key: 'round', label: 'Round' }, { key: 'starts_at', label: 'When', render: (r: any) => fmtDateTime(r.starts_at) }, { key: 'status', label: 'Status' },
                { key: 'scorecards', label: 'Scorecards', render: (r: any) => (r.scorecards ?? []).map((s: any, i: number) => <div key={i}>{s.interviewer}: {s.weighted} · {s.recommendation.replace('_', ' ')}</div>) },
              ]} /></Card>
              <Card title="Decisions" pad={false}><DataTable rows={data.decisions} rowKey={(r: any) => r.round} columns={[
                { key: 'round', label: 'Round' }, { key: 'outcome', label: 'Outcome', render: (r: any) => <Tag tone={r.outcome === 'pass' ? 'green' : r.outcome === 'fail' ? 'red' : 'amber'}>{r.outcome}</Tag> },
                { key: 'panel_mean', label: 'Panel mean' }, { key: 'suggested', label: 'Suggested' }, { key: 'reason', label: 'Reason' },
              ]} /></Card>
            </>
          )}
          {tab === 'offers' && <Card pad={false}><DataTable rows={data.offers} rowKey={(r: any) => r.id} columns={[{ key: 'number', label: 'Offer', render: (r: any) => `${r.number} v${r.version}` }, { key: 'status', label: 'Status' }, { key: 'issued_at', label: 'Issued', render: (r: any) => fmtDateTime(r.issued_at) }, { key: 'deadline_at', label: 'Deadline', render: (r: any) => fmtDateTime(r.deadline_at) }, { key: 'superseded_at', label: 'Superseded', render: (r: any) => (r.superseded_at ? fmtDate(r.superseded_at) : '—') }]} /></Card>}
          {tab === 'messages' && <Card pad={false}><DataTable rows={data.notifications} rowKey={(r: any) => r.created_at + r.channel + r.template} columns={[{ key: 'created_at', label: 'When', render: (r: any) => fmtDateTime(r.created_at) }, { key: 'channel', label: 'Channel' }, { key: 'subject', label: 'Subject' }, { key: 'status', label: 'Status' }]} /></Card>}
          {tab === 'audit' && <Card pad={false}><DataTable rows={data.audit} rowKey={(r: any) => r.at + r.action} columns={[{ key: 'at', label: 'When', render: (r: any) => fmtDateTime(r.at) }, { key: 'actor', label: 'Who' }, { key: 'action', label: 'Action' }, { key: 'detail', label: 'Detail', render: (r: any) => <span className="font-mono text-xs">{JSON.stringify(r.detail)}</span> }]} /></Card>}
        </div>
      )}
    </Drawer>
  );
}
