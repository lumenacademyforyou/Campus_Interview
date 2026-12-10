import { useState } from 'react';
import { api, fileToUpload, openFile, useAction, useApi } from '../../../src/lib/api.ts';
import { fmtDate, fmtDateTime, fmtTime, inr, SECTION_SHORT, STAGE_LABEL, STAGE_TONE, trackLabel } from '../../../src/lib/format.ts';
import { Button, Card, Checkbox, cx, DataTable, Dialog, Drawer, Empty, ErrorNote, Field, Input, KV, Loading, Notice, PageHeader, Select, Tabs, Tag, Textarea, useToast } from '../../../src/ui/kit.tsx';
import { RECOMMENDATION_LABEL, SCALE_ANCHORS, type Criterion } from '../../../../shared/rubric.ts';
import { LetterStudio } from './letter.tsx';
import { useConsole } from '../ctx.tsx';

type Track = 'technical' | 'marketing';
const TRACK_TABS = [{ id: 'technical' as const, label: 'Technical' }, { id: 'marketing' as const, label: 'Marketing' }];
const KINDS = ['technical', 'domain', 'hr', 'managerial', 'group_discussion'];
const REC_TONE: Record<string, any> = { strong_hire: 'green', hire: 'green', hold: 'amber', no_hire: 'red' };

// ---------- setup: rounds, slots, board ----------
export function InterviewSetup() {
  const { drive } = useConsole();
  const [track, setTrack] = useState<Track>('technical');
  const rounds = useApi<any[]>(drive ? `/campus/drives/${drive.id}/rounds` : null);
  const [rid, setRid] = useState('');
  const [newRound, setNewRound] = useState(false);
  const toast = useToast();
  const add = useAction(async () => {
    await api(`/campus/drives/${drive!.id}/rounds`, { body: { track, name: 'New round', kind: 'hr', durationMinutes: 30, rubric: [{ id: 'overall', name: 'Overall', weight: 100 }] } });
    toast('Round added'); setNewRound(false); rounds.reload();
  });
  if (!drive) return <Notice>Choose a drive.</Notice>;
  const list = (rounds.data ?? []).filter((r) => r.track === track);
  const round = list.find((r) => r.id === rid) ?? list[0];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Interview setup" actions={<Button variant="secondary" onClick={() => setNewRound(true)}>Add round</Button>} />
      <Tabs tabs={TRACK_TABS} value={track} onChange={(t) => { setTrack(t); setRid(''); }} />
      {rounds.loading && !rounds.data ? <Loading /> : !list.length ? <Empty art="people" title="No rounds for this track yet 🗂️">Add a round to start scheduling interviews.</Empty> : (
        <>
          <div className="flex flex-wrap gap-2">
            {list.map((r) => (
              <button key={r.id} onClick={() => setRid(r.id)} className={cx('rounded-lg border px-4 py-2 text-left text-sm', r.id === round?.id ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface')}>
                <div className="font-medium">{r.position}. {r.name}</div><div className="text-xs text-muted">{r.slots} slots · {r.bookings} booked{r.self_booking_open ? ' · booking open' : ''}</div>
              </button>
            ))}
          </div>
          {round && <RoundDetail key={round.id} round={round} onChanged={rounds.reload} />}
        </>
      )}
      <Dialog open={newRound} onClose={() => setNewRound(false)} title="Add a round" footer={<Button busy={add.busy} onClick={() => add.run()}>Add</Button>}>
        <p className="text-sm">Adds a round at the end of the {track} track. Edit its name, rubric and settings after.</p><ErrorNote error={add.error} />
      </Dialog>
    </div>
  );
}

function RoundDetail({ round, onChanged }: { round: any; onChanged: () => void }) {
  const [tab, setTab] = useState<'settings' | 'slots' | 'board' | 'progress'>('settings');
  return (
    <div className="flex flex-col gap-4">
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'settings', label: 'Settings & rubric' }, { id: 'slots', label: 'Slots' }, { id: 'board', label: 'Bookings board' }, { id: 'progress', label: 'Scoring progress' }]} />
      {tab === 'settings' && <RoundSettings round={round} onChanged={onChanged} />}
      {tab === 'slots' && <Slots round={round} />}
      {tab === 'board' && <Board round={round} />}
      {tab === 'progress' && <Progress round={round} />}
    </div>
  );
}

function RoundSettings({ round, onChanged }: { round: any; onChanged: () => void }) {
  const [f, setF] = useState({ name: round.name, kind: round.kind, durationMinutes: round.duration_minutes, mode: round.mode, passMark: round.pass_mark, minPanel: round.min_panel, selfBookingOpen: round.self_booking_open, rubric: round.rubric as Criterion[] });
  const toast = useToast();
  const sum = f.rubric.reduce((s, c) => s + Number(c.weight || 0), 0);
  const save = useAction(async () => {
    await api(`/campus/rounds/${round.id}`, { method: 'PATCH', body: { name: f.name, kind: f.kind, durationMinutes: Number(f.durationMinutes), mode: f.mode, passMark: Number(f.passMark), minPanel: Number(f.minPanel), selfBookingOpen: f.selfBookingOpen, ...(round.rubric_locked_at ? {} : { rubric: f.rubric.map((c) => ({ ...c, weight: Number(c.weight) })) }) } });
    toast('Round saved'); onChanged();
  });
  const del = useAction(async () => { await api(`/campus/rounds/${round.id}`, { method: 'DELETE' }); toast('Round deleted'); onChanged(); });
  const locked = !!round.rubric_locked_at;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Settings">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Kind">{(id) => <Select id={id} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{KINDS.map((k) => <option key={k} value={k}>{k.replace('_', ' ')}</option>)}</Select>}</Field>
          <Field label="Duration (minutes)">{(id) => <Input id={id} type="number" value={f.durationMinutes} onChange={(e) => setF({ ...f, durationMinutes: e.target.value })} />}</Field>
          <Field label="Mode">{(id) => <Select id={id} value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="in_person">In person</option><option value="online">Online</option></Select>}</Field>
          <Field label="Pass mark (weighted, out of 100)">{(id) => <Input id={id} type="number" value={f.passMark} onChange={(e) => setF({ ...f, passMark: e.target.value })} />}</Field>
          <Field label="Minimum panelists">{(id) => <Input id={id} type="number" value={f.minPanel} onChange={(e) => setF({ ...f, minPanel: e.target.value })} />}</Field>
          <div className="sm:col-span-2"><Checkbox label="Candidates can book and reschedule their own slots" checked={f.selfBookingOpen} onChange={(e) => setF({ ...f, selfBookingOpen: e.target.checked })} /></div>
        </div>
      </Card>
      <Card title="Rubric" actions={<Tag tone={sum === 100 ? 'green' : 'red'}>Weights {sum}/100</Tag>}>
        {locked && <div className="mb-3"><Notice tone="grey">Locked since the first scorecard ({fmtDateTime(round.rubric_locked_at)}).</Notice></div>}
        <div className="flex flex-col gap-2">
          {f.rubric.map((c, i) => (
            <div key={i} className="flex gap-2">
              <Input aria-label="Criterion" disabled={locked} value={c.name} onChange={(e) => setF({ ...f, rubric: f.rubric.map((x, j) => (j === i ? { ...x, name: e.target.value, id: e.target.value.toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '') || `c${i}` } : x)) })} />
              <Input aria-label="Weight" disabled={locked} type="number" className="w-24" value={c.weight} onChange={(e) => setF({ ...f, rubric: f.rubric.map((x, j) => (j === i ? { ...x, weight: e.target.value as any } : x)) })} />
              {!locked && <Button variant="ghost" aria-label="Remove" onClick={() => setF({ ...f, rubric: f.rubric.filter((_, j) => j !== i) })}>✕</Button>}
            </div>
          ))}
          {!locked && <Button variant="secondary" size="sm" onClick={() => setF({ ...f, rubric: [...f.rubric, { id: `c${f.rubric.length}`, name: '', weight: 0 }] })}>Add criterion</Button>}
          <p className="text-xs text-muted">Each criterion is scored 1–5. Weighted score = Σ score ÷ 5 × weight.</p>
        </div>
      </Card>
      <div className="flex gap-2 lg:col-span-2">
        <Button busy={save.busy} disabled={!locked && sum !== 100} onClick={() => save.run()}>Save round</Button>
        {round.slots === 0 && <Button variant="ghost" busy={del.busy} onClick={() => del.run()}>Delete round</Button>}
        <ErrorNote error={save.error ?? del.error} />
      </div>
    </div>
  );
}

function Slots({ round }: { round: any }) {
  const slots = useApi<any[]>(`/campus/rounds/${round.id}/slots`);
  const staff = useApi<any[]>('/campus/staff');
  const [bulk, setBulk] = useState<any>(null);
  const toast = useToast();
  const create = useAction(async () => {
    const r = await api<any>(`/campus/rounds/${round.id}/slots/bulk`, { body: { date: bulk.date, startTime: bulk.startTime, endTime: bulk.endTime, slotMinutes: Number(bulk.slotMinutes), mode: bulk.mode, panels: bulk.panels.map((p: any) => ({ panelistIds: p.panelistIds, room: p.room || null, meetingUrl: p.meetingUrl || null })) } });
    toast(`${r.created} slots created`); setBulk(null); slots.reload();
  });
  const del = useAction(async (id: string) => { await api(`/campus/slots/${id}`, { method: 'DELETE' }); slots.reload(); });
  const people = (staff.data ?? []).filter((u) => u.active && u.roles.some((r: string) => ['campus_interviewer', 'campus_coordinator', 'campus_admin'].includes(r)));
  const newPanel = () => ({ panelistIds: [], room: '', meetingUrl: '' });
  return (
    <Card title="Slots" actions={<Button size="sm" onClick={() => setBulk({ date: new Date(Date.now() + 86400_000).toISOString().slice(0, 10), startTime: '10:00', endTime: '13:00', slotMinutes: round.duration_minutes, mode: round.mode, panels: [newPanel()] })}>Create slots</Button>} pad={false}>
      <ErrorNote error={del.error} />
      {slots.loading && !slots.data ? <Loading /> : (
        <DataTable rows={slots.data ?? []} rowKey={(s) => s.id} empty="No slots yet" columns={[
          { key: 'starts_at', label: 'When', render: (s) => <>{fmtDate(s.starts_at)} <span className="text-muted">{fmtTime(s.starts_at)}–{fmtTime(s.ends_at)}</span></> },
          { key: 'panel_no', label: 'Panel', render: (s) => `#${s.panel_no} · ${s.mode === 'online' ? 'Online' : s.room ?? 'In person'}` },
          { key: 'panelists', label: 'Panelists', render: (s) => (s.panelists ?? []).map((p: any) => p.name).join(', ') || <Tag tone="red">None</Tag> },
          { key: 'booking', label: 'Candidate', render: (s) => (s.booking ? <><span className="font-mono">{s.booking.candidateId}</span> {s.booking.name} <Tag tone={s.booking.status === 'attended' ? 'green' : s.booking.status === 'no_show' ? 'amber' : 'blue'}>{s.booking.status}</Tag></> : <span className="text-muted">Free</span>) },
          { key: 'x', label: '', render: (s) => (!s.booking ? <Button size="sm" variant="ghost" onClick={() => del.run(s.id)}>Delete</Button> : null) },
        ]} />
      )}
      <Dialog open={!!bulk} onClose={() => setBulk(null)} title="Create slots" wide footer={<Button busy={create.busy} disabled={!bulk?.panels.every((p: any) => p.panelistIds.length)} onClick={() => create.run()}>Create</Button>}>
        {bulk && (
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-5">
              <Field label="Date">{(id) => <Input id={id} type="date" value={bulk.date} onChange={(e) => setBulk({ ...bulk, date: e.target.value })} />}</Field>
              <Field label="From">{(id) => <Input id={id} type="time" value={bulk.startTime} onChange={(e) => setBulk({ ...bulk, startTime: e.target.value })} />}</Field>
              <Field label="To">{(id) => <Input id={id} type="time" value={bulk.endTime} onChange={(e) => setBulk({ ...bulk, endTime: e.target.value })} />}</Field>
              <Field label="Minutes each">{(id) => <Input id={id} type="number" value={bulk.slotMinutes} onChange={(e) => setBulk({ ...bulk, slotMinutes: e.target.value })} />}</Field>
              <Field label="Mode">{(id) => <Select id={id} value={bulk.mode} onChange={(e) => setBulk({ ...bulk, mode: e.target.value })}><option value="in_person">In person</option><option value="online">Online</option></Select>}</Field>
            </div>
            <p className="text-xs text-muted">Times are India Standard Time. Each panel gets one slot per interval.</p>
            {bulk.panels.map((p: any, i: number) => (
              <Card key={i} title={`Panel ${i + 1}`} actions={bulk.panels.length > 1 && <Button size="sm" variant="ghost" onClick={() => setBulk({ ...bulk, panels: bulk.panels.filter((_: any, j: number) => j !== i) })}>Remove</Button>}>
                <div className="grid gap-3 sm:grid-cols-2">
                  {bulk.mode === 'online'
                    ? <Field label="Meeting link">{(id) => <Input id={id} value={p.meetingUrl} onChange={(e) => setBulk({ ...bulk, panels: bulk.panels.map((x: any, j: number) => (j === i ? { ...x, meetingUrl: e.target.value } : x)) })} />}</Field>
                    : <Field label="Room">{(id) => <Input id={id} value={p.room} onChange={(e) => setBulk({ ...bulk, panels: bulk.panels.map((x: any, j: number) => (j === i ? { ...x, room: e.target.value } : x)) })} />}</Field>}
                  <div className="flex flex-col gap-1.5">
                    <span className="text-sm font-medium text-ink-soft">Panelists</span>
                    {people.map((u) => <Checkbox key={u.id} label={u.name} checked={p.panelistIds.includes(u.id)} onChange={(e) => setBulk({ ...bulk, panels: bulk.panels.map((x: any, j: number) => (j === i ? { ...x, panelistIds: e.target.checked ? [...x.panelistIds, u.id] : x.panelistIds.filter((y: string) => y !== u.id) } : x)) })} />)}
                  </div>
                </div>
              </Card>
            ))}
            <Button variant="secondary" size="sm" onClick={() => setBulk({ ...bulk, panels: [...bulk.panels, newPanel()] })}>Add panel</Button>
            <ErrorNote error={create.error} />
          </div>
        )}
      </Dialog>
    </Card>
  );
}

function Board({ round }: { round: any }) {
  const board = useApi<any>(`/campus/rounds/${round.id}/board`);
  const slots = useApi<any[]>(`/campus/rounds/${round.id}/slots`);
  const [pick, setPick] = useState<any>(null);
  const toast = useToast();
  const reload = () => { board.reload(); slots.reload(); };
  const autofill = useAction(async () => { const r = await api<any>(`/campus/rounds/${round.id}/autofill`, { body: {} }); toast(`${r.booked} booked; ${r.waiting} still waiting for a slot`, r.waiting ? 'amber' : 'green'); reload(); });
  const book = useAction(async (slotId: string) => { await api(`/campus/slots/${slotId}/bookings`, { body: { registrationId: pick.id } }); toast('Booked'); setPick(null); reload(); });
  const cancel = useAction(async (id: string) => { await api(`/campus/bookings/${id}`, { method: 'DELETE' }); toast('Booking cancelled', 'amber'); reload(); });
  const free = (slots.data ?? []).filter((s) => !s.booking && new Date(s.starts_at) > new Date());
  const booked = (slots.data ?? []).filter((s) => s.booking?.status === 'booked');
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={`Waiting to be booked (${board.data?.unbooked.length ?? 0})`} actions={<Button size="sm" busy={autofill.busy} onClick={() => autofill.run()}>Auto-fill in rank order</Button>} pad={false}>
        <ErrorNote error={autofill.error ?? cancel.error} />
        <DataTable rows={board.data?.unbooked ?? []} rowKey={(r: any) => r.id} empty="Everyone eligible is booked" columns={[
          { key: 'rank', label: 'Rank', render: (r: any) => r.rank ?? '—' }, { key: 'candidate_code', label: 'Candidate', render: (r: any) => <><span className="font-mono">{r.candidate_code}</span> {r.full_name}</> },
          { key: 'college', label: 'College' }, { key: 'x', label: '', render: (r: any) => <Button size="sm" variant="ghost" disabled={!free.length} onClick={() => setPick(r)}>Book</Button> },
        ]} />
      </Card>
      <Card title={`Booked (${booked.length}) · ${free.length} free slots`} pad={false}>
        <DataTable rows={booked} rowKey={(s: any) => s.id} empty="No bookings yet" columns={[
          { key: 'starts_at', label: 'When', render: (s: any) => fmtDateTime(s.starts_at) }, { key: 'panel_no', label: 'Panel', render: (s: any) => `#${s.panel_no}` },
          { key: 'b', label: 'Candidate', render: (s: any) => <><span className="font-mono">{s.booking.candidateId}</span> {s.booking.name}</> },
          { key: 'x', label: '', render: (s: any) => <Button size="sm" variant="ghost" onClick={() => cancel.run(s.booking.id)}>Cancel</Button> },
        ]} />
      </Card>
      <Dialog open={!!pick} onClose={() => setPick(null)} title={`Book ${pick?.full_name ?? ''}`}>
        <div className="grid gap-2 sm:grid-cols-2">
          {free.map((s) => <button key={s.id} disabled={book.busy} onClick={() => book.run(s.id)} className="rounded-lg border border-line p-3 text-left text-sm hover:border-brand-500"><div className="font-medium">{fmtDateTime(s.starts_at)}</div><div className="text-muted">Panel #{s.panel_no} · {(s.panelists ?? []).map((p: any) => p.name).join(', ')}</div></button>)}
        </div>
        <div className="mt-3"><ErrorNote error={book.error} /></div>
      </Dialog>
    </div>
  );
}

function Progress({ round }: { round: any }) {
  const { data, loading } = useApi<any[]>(`/campus/rounds/${round.id}/progress`);
  return (
    <Card title="Scorecards by panel" pad={false}>
      {loading ? <Loading /> : <DataTable rows={data ?? []} rowKey={(r) => String(r.panel_no)} columns={[
        { key: 'panel_no', label: 'Panel', render: (r) => `#${r.panel_no}` }, { key: 'bookings', label: 'Bookings' }, { key: 'attended', label: 'Attended' },
        { key: 'submitted', label: 'Scorecards', render: (r) => <Tag tone={r.submitted >= r.expected ? 'green' : 'amber'}>{r.submitted} / {r.expected}</Tag> },
      ]} />}
    </Card>
  );
}

// ---------- my interviews ----------
export function MyInterviews() {
  const { data, loading, reload } = useApi<any[]>('/campus/my-interviews');
  const [open, setOpen] = useState<string | null>(null);
  const upcoming = (data ?? []).filter((x) => new Date(x.ends_at) > new Date(Date.now() - 2 * 3600_000));
  const past = (data ?? []).filter((x) => !upcoming.includes(x));
  const cols = [
    { key: 'starts_at', label: 'When', render: (r: any) => <>{fmtDate(r.starts_at)} <span className="text-muted">{fmtTime(r.starts_at)}–{fmtTime(r.ends_at)}</span></> },
    { key: 'round', label: 'Round' }, { key: 'full_name', label: 'Candidate', render: (r: any) => <><span className="font-mono">{r.candidate_code}</span> {r.full_name}<div className="text-xs text-muted">{trackLabel(r.track, r.language)}</div></> },
    { key: 'where', label: 'Where', render: (r: any) => (r.mode === 'online' ? (r.meeting_url ? <a className="text-brand-700" href={r.meeting_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Join</a> : 'Online') : r.room ?? 'In person') },
    { key: 'my', label: 'My scorecard', render: (r: any) => (r.status === 'no_show' ? <Tag tone="amber">No-show</Tag> : r.my_submitted_at ? <Tag tone="green">Submitted</Tag> : <Tag tone="grey">To do</Tag>) },
  ];
  if (loading && !data) return <Loading />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="My interviews" sub="Open an interview for the candidate brief and your scorecard. You see other panelists’ scores only after you submit." />
      <Card title="Upcoming and today" pad={false}><DataTable rows={upcoming} rowKey={(r) => r.id} onRow={(r) => setOpen(r.id)} columns={cols} empty="Nothing scheduled" /></Card>
      {past.length > 0 && <Card title="Earlier" pad={false}><DataTable rows={past} rowKey={(r) => r.id} onRow={(r) => setOpen(r.id)} columns={cols} /></Card>}
      {open && <InterviewDrawer bookingId={open} onClose={() => { setOpen(null); reload(); }} />}
    </div>
  );
}

function InterviewDrawer({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const brief = useApi<any>(`/campus/bookings/${bookingId}/brief`);
  const sc = useApi<any>(`/campus/bookings/${bookingId}/scorecard`);
  const [tab, setTab] = useState<'brief' | 'score' | 'panel'>('brief');
  const [form, setForm] = useState<{ scores: Record<string, number>; recommendation: string; comments: string } | null>(null);
  const panel = useApi<any>(tab === 'panel' ? `/campus/bookings/${bookingId}/panel` : null);
  const [noShow, setNoShow] = useState(false);
  const toast = useToast();
  const f = form ?? (sc.data ? { scores: sc.data.card?.scores ?? {}, recommendation: sc.data.card?.recommendation ?? '', comments: sc.data.card?.comments ?? '' } : null);
  const save = useAction(async () => { const r = await api<any>(`/campus/bookings/${bookingId}/scorecard`, { method: 'PUT', body: f }); toast(`Scorecard submitted: ${r.weighted}/100`); setForm(null); sc.reload(); setTab('panel'); });
  const markNoShow = useAction(async () => { await api(`/campus/bookings/${bookingId}/no-show`, { body: {} }); toast('Marked as no-show', 'amber'); setNoShow(false); onClose(); });
  const b = brief.data;
  const rubric: Criterion[] = sc.data?.rubric ?? [];
  const live = rubric.reduce((s, c) => s + ((f?.scores[c.id] ?? 0) / 5) * c.weight, 0);
  return (
    <Drawer open onClose={onClose} title={b ? `${b.candidate.name} · ${b.booking.round}` : 'Interview'}>
      {brief.loading ? <Loading /> : brief.error ? <ErrorNote error={brief.error} /> : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{fmtDateTime(b.booking.startsAt)} · {b.booking.mode === 'online' ? (b.booking.meetingUrl ? <a className="text-brand-700 underline" href={b.booking.meetingUrl} target="_blank" rel="noreferrer">Join meeting</a> : 'Online') : b.booking.room ?? 'In person'}</span>
            {b.booking.status === 'booked' && <Button size="sm" variant="ghost" onClick={() => setNoShow(true)}>Mark no-show</Button>}
          </div>
          <Tabs value={tab} onChange={setTab} tabs={[{ id: 'brief', label: 'Brief' }, { id: 'score', label: 'My scorecard' }, { id: 'panel', label: 'Panel' }]} />
          {tab === 'brief' && (
            <>
              <Card>
                <div className="flex gap-5">
                  {b.candidate.photoUrl && <img src={b.candidate.photoUrl} alt="" className="h-28 w-22 rounded border border-line object-cover" />}
                  <KV items={[['Candidate ID', <span className="font-mono">{b.candidate.candidateId}</span>], ['College', b.candidate.college], ['Department', b.candidate.department], ['Degree', `${b.candidate.degree}, ${b.candidate.passingYear}`], ['Aggregate', `${b.candidate.aggregate}${b.candidate.scale === 'percent' ? '%' : ' CGPA'}`], ['Track', trackLabel(b.candidate.track, b.candidate.language)], ['Resume', b.candidate.resumeUrl ? <a className="text-brand-700 underline" href={b.candidate.resumeUrl} target="_blank" rel="noreferrer">Open</a> : '—']]} />
                </div>
              </Card>
              {b.test && <Card title={`Test: rank ${b.test.rank}, ${b.test.total}/120 (percentile ${b.test.percentile})`}><div className="flex flex-wrap gap-2">{Object.entries(b.test.sections).map(([k, v]: any) => <Tag key={k} tone="violet">{SECTION_SHORT[k] ?? k}: {v.score}/{v.max}</Tag>)}</div></Card>}
              {b.earlierRounds.length > 0 && <Card title="Earlier rounds"><ul className="text-sm">{b.earlierRounds.map((r: any) => <li key={r.name}>{r.name}: <Tag tone={r.outcome === 'pass' ? 'green' : 'red'}>{r.outcome}</Tag> (panel mean {r.panel_mean})</li>)}</ul></Card>}
              {b.myNotes.length > 0 && <Card title="Your notes from earlier rounds"><ul className="text-sm">{b.myNotes.map((n: any, i: number) => <li key={i}><b>{n.round}</b> · {RECOMMENDATION_LABEL[n.recommendation as keyof typeof RECOMMENDATION_LABEL]}: {n.comments}</li>)}</ul></Card>}
            </>
          )}
          {tab === 'score' && f && (
            <Card title="Scorecard" actions={<Tag tone="violet">Weighted {Math.round(live * 100) / 100}/100</Tag>}>
              {!sc.data.editable && <div className="mb-3"><Notice tone="grey">This scorecard can’t be changed (decision recorded, no-show or you’re not on the panel).</Notice></div>}
              <div className="flex flex-col gap-4">
                {rubric.map((c) => (
                  <div key={c.id}>
                    <div className="mb-1 flex justify-between text-sm"><span className="font-medium">{c.name}</span><span className="text-muted">weight {c.weight}</span></div>
                    <div className="flex gap-1" role="radiogroup" aria-label={c.name}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button key={n} role="radio" aria-checked={f.scores[c.id] === n} disabled={!sc.data.editable} title={SCALE_ANCHORS[n]} onClick={() => setForm({ ...f, scores: { ...f.scores, [c.id]: n } })}
                          className={cx('h-9 flex-1 rounded border text-sm', f.scores[c.id] === n ? 'border-brand-600 bg-brand-600 text-white' : 'border-line-strong bg-surface hover:bg-sunken')}>{n}</button>
                      ))}
                    </div>
                    <div className="mt-0.5 text-xs text-muted">{SCALE_ANCHORS[f.scores[c.id] ?? 0]}</div>
                  </div>
                ))}
                <Field label="Recommendation">{(id) => (
                  <Select id={id} disabled={!sc.data.editable} value={f.recommendation} onChange={(e) => setForm({ ...f, recommendation: e.target.value })}>
                    <option value="">Choose…</option>{Object.entries(RECOMMENDATION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </Select>
                )}</Field>
                <Field label="Comments" hint="Required for Hold and No hire.">{(id) => <Textarea id={id} disabled={!sc.data.editable} value={f.comments} onChange={(e) => setForm({ ...f, comments: e.target.value })} />}</Field>
                <ErrorNote error={save.error} />
                {sc.data.editable && <Button busy={save.busy} onClick={() => save.run()}>{sc.data.card ? 'Update scorecard' : 'Submit scorecard'}</Button>}
                {sc.data.card && <p className="text-xs text-muted">Version {sc.data.card.version}, submitted {fmtDateTime(sc.data.card.submitted_at)}. Earlier versions are kept.</p>}
              </div>
            </Card>
          )}
          {tab === 'panel' && (panel.loading ? <Loading /> : panel.error ? <Notice tone="grey">{panel.error.message}</Notice> : panel.data && (
            <>
              <Card title={`Panel: mean ${panel.data.panel.mean} · suggests ${panel.data.panel.suggested}`}>
                <div className="flex gap-2">{Object.entries(panel.data.panel.counts).map(([k, v]: any) => <Tag key={k} tone={REC_TONE[k]}>{RECOMMENDATION_LABEL[k as keyof typeof RECOMMENDATION_LABEL]}: {v}</Tag>)}</div>
              </Card>
              {panel.data.cards.map((c: any) => <Card key={c.name} title={`${c.name}: ${c.weighted}/100`} actions={<Tag tone={REC_TONE[c.recommendation]}>{RECOMMENDATION_LABEL[c.recommendation as keyof typeof RECOMMENDATION_LABEL]}</Tag>}><p className="text-sm">{c.comments || <span className="text-muted">No comments</span>}</p></Card>)}
            </>
          ))}
        </div>
      )}
      <Dialog open={noShow} onClose={() => setNoShow(false)} title="Mark as no-show?" footer={<Button variant="danger" busy={markNoShow.busy} onClick={() => markNoShow.run()}>Mark no-show</Button>}>
        <p className="text-sm">The candidate may rebook if the drive allows it; a second no-show fails the round.</p><ErrorNote error={markNoShow.error} />
      </Dialog>
    </Drawer>
  );
}

// ---------- decisions ----------
export function Decisions() {
  const { drive } = useConsole();
  const [tab, setTab] = useState<'rounds' | 'final'>('rounds');
  if (!drive) return <Notice>Choose a drive.</Notice>;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Decisions" />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'rounds', label: 'Round decisions' }, { id: 'final', label: 'Final selection' }]} />
      {tab === 'rounds' ? <RoundDecisions driveId={drive.id} /> : <FinalDecisions driveId={drive.id} />}
    </div>
  );
}

function RoundDecisions({ driveId }: { driveId: string }) {
  const rounds = useApi<any[]>(`/campus/drives/${driveId}/rounds`);
  const [rid, setRid] = useState('');
  const round = (rounds.data ?? []).find((r) => r.id === rid) ?? rounds.data?.[0];
  const rows = useApi<any[]>(round ? `/campus/rounds/${round.id}/decisions` : null);
  const [pending, setPending] = useState<Record<string, { outcome: string; reason: string }>>({});
  const toast = useToast();
  const save = useAction(async () => {
    const items = Object.entries(pending).map(([registrationId, v]) => ({ registrationId, outcome: v.outcome, reason: v.reason || null }));
    await api(`/campus/rounds/${round.id}/decisions`, { body: { items } });
    toast(`${items.length} decisions recorded`); setPending({}); rows.reload();
  });
  const acceptAll = () => setPending(Object.fromEntries((rows.data ?? []).filter((r) => !r.outcome && r.n > 0).map((r) => [r.registration_id, { outcome: r.suggested, reason: '' }])));
  if (rounds.loading && !rounds.data) return <Loading />;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Round" className="w-72" value={round?.id ?? ''} onChange={(e) => { setRid(e.target.value); setPending({}); }}>{rounds.data?.map((r) => <option key={r.id} value={r.id}>{r.track === 'technical' ? 'Technical' : 'Marketing'} · {r.position}. {r.name}</option>)}</Select>
        <Button variant="secondary" onClick={acceptAll}>Accept all suggestions</Button>
        <Button disabled={!Object.keys(pending).length} busy={save.busy} onClick={() => save.run()}>Record {Object.keys(pending).length || ''} decisions</Button>
      </div>
      <ErrorNote error={save.error} />
      <Card pad={false}>
        <DataTable rows={rows.data ?? []} rowKey={(r) => r.registration_id} empty="No candidates in this round yet" columns={[
          { key: 'candidate_code', label: 'Candidate', render: (r) => <><span className="font-mono">{r.candidate_code}</span> {r.full_name}</> },
          { key: 'booking_status', label: 'Booking', render: (r) => <Tag tone={r.booking_status === 'attended' ? 'green' : r.booking_status === 'no_show' ? 'amber' : 'blue'}>{r.booking_status}</Tag> },
          { key: 'mean', label: 'Panel', render: (r) => (r.n ? <>{r.mean} <span className="text-xs text-muted">({r.n} cards · {r.counts.strong_hire + r.counts.hire} positive)</span></> : '—') },
          { key: 'suggested', label: 'Suggests', render: (r) => (r.n ? <Tag tone={r.suggested === 'pass' ? 'green' : 'red'}>{r.suggested}</Tag> : '—') },
          { key: 'outcome', label: 'Decision', render: (r) => r.outcome ? <Tag tone={r.outcome === 'pass' ? 'green' : r.outcome === 'fail' ? 'red' : 'amber'}>{r.outcome}</Tag> : (
            <div className="flex flex-col gap-1">
              <Select aria-label="Decision" className="h-8 w-28" value={pending[r.registration_id]?.outcome ?? ''} onChange={(e) => setPending({ ...pending, [r.registration_id]: { outcome: e.target.value, reason: pending[r.registration_id]?.reason ?? '' } })}>
                <option value="">—</option><option value="pass">Pass</option><option value="fail">Fail</option><option value="hold">Hold</option>
              </Select>
              {pending[r.registration_id] && pending[r.registration_id].outcome !== r.suggested && pending[r.registration_id].outcome !== 'hold' && (
                <Input aria-label="Reason" className="h-8" placeholder="Reason (overrides the panel)" value={pending[r.registration_id].reason} onChange={(e) => setPending({ ...pending, [r.registration_id]: { ...pending[r.registration_id], reason: e.target.value } })} />
              )}
            </div>
          ) },
        ]} />
      </Card>
    </div>
  );
}

function FinalDecisions({ driveId }: { driveId: string }) {
  const rows = useApi<any[]>(`/campus/drives/${driveId}/final`);
  const [pending, setPending] = useState<Record<string, { decision: string; reason: string }>>({});
  const toast = useToast();
  const save = useAction(async () => {
    const items = Object.entries(pending).map(([registrationId, v]) => ({ registrationId, decision: v.decision, reason: v.reason || null }));
    await api(`/campus/drives/${driveId}/final-decisions`, { body: { items } });
    toast(`${items.length} final decisions recorded`); setPending({}); rows.reload();
  });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-2"><Button disabled={!Object.keys(pending).length} busy={save.busy} onClick={() => save.run()}>Record {Object.keys(pending).length || ''} decisions</Button></div>
      <ErrorNote error={save.error} />
      <Card pad={false}>
        {rows.loading && !rows.data ? <Loading /> : (
          <DataTable rows={rows.data ?? []} rowKey={(r) => r.registration_id} empty="Nobody has finished interviews yet" columns={[
            { key: 'candidate_code', label: 'Candidate', render: (r) => <><span className="font-mono">{r.candidate_code}</span> {r.full_name}<div className="text-xs text-muted">{r.track}</div></> },
            { key: 'rounds', label: 'Rounds', render: (r) => <div className="flex flex-wrap gap-1">{(r.rounds ?? []).map((x: any) => <Tag key={x.round} tone={x.outcome === 'pass' ? 'green' : x.outcome === 'fail' ? 'red' : 'amber'}>{x.round}: {x.outcome}</Tag>)}</div> },
            { key: 'stage', label: 'Stage', render: (r) => <Tag tone={STAGE_TONE[r.stage]}>{STAGE_LABEL[r.stage]}</Tag> },
            { key: 'd', label: 'Decision', render: (r) => r.stage !== 'interviewing' && r.stage !== 'waitlisted' ? null : (
              <div className="flex flex-col gap-1">
                <Select aria-label="Decision" className="h-8 w-36" value={pending[r.registration_id]?.decision ?? ''} onChange={(e) => setPending({ ...pending, [r.registration_id]: { decision: e.target.value, reason: '' } })}>
                  <option value="">{r.allPassed ? 'Panel: select' : 'Panel: reject'}</option><option value="selected">Select</option><option value="waitlisted">Waitlist</option><option value="rejected">Reject</option>
                </Select>
                {pending[r.registration_id] && pending[r.registration_id].decision !== (r.allPassed ? 'selected' : 'rejected') && pending[r.registration_id].decision !== 'waitlisted' && (
                  <Input aria-label="Reason" className="h-8" placeholder="Reason (goes against the panel)" value={pending[r.registration_id].reason} onChange={(e) => setPending({ ...pending, [r.registration_id]: { ...pending[r.registration_id], reason: e.target.value } })} />
                )}
              </div>
            ) },
          ]} />
        )}
      </Card>
    </div>
  );
}

// ---------- offers ----------
const blankTpl = { roleTitle: '', ctcAnnualRupees: 600000, ctcBreakup: [{ component: 'Basic', annualRupees: 300000 }, { component: 'HRA', annualRupees: 150000 }, { component: 'Special allowance', annualRupees: 150000 }], location: '', joiningDate: '', probationMonths: 6, terms: '', deadlineDays: 7, signatoryName: '', signatoryTitle: '' };
export function Offers() {
  const { drive } = useConsole();
  const tpls = useApi<any[]>(drive ? `/campus/drives/${drive.id}/offer-templates` : null);
  const offers = useApi<any[]>(drive ? `/campus/drives/${drive.id}/offers` : null);
  const selected = useApi<any[]>(drive ? `/campus/drives/${drive.id}/selected` : null);
  const [edit, setEdit] = useState<any>(null);
  const [sig, setSig] = useState<File>();
  const [issue, setIssue] = useState<{ templateId: string; ids: Set<string> } | null>(null);
  const [withdraw, setWithdraw] = useState<{ id: string; reason: string } | null>(null);
  const [studio, setStudio] = useState<any>(null);
  const { me } = useConsole();
  const toast = useToast();
  const saveTpl = useAction(async () => {
    const { id, driveId, hasSignature, ...rest } = edit;
    const body = { ...rest, ctcAnnualRupees: Number(rest.ctcAnnualRupees), probationMonths: Number(rest.probationMonths), deadlineDays: Number(rest.deadlineDays), joiningDate: rest.joiningDate || null, signatoryTitle: rest.signatoryTitle || null, ctcBreakup: rest.ctcBreakup.map((b: any) => ({ component: b.component, annualRupees: Number(b.annualRupees) })), ...(sig ? { signature: await fileToUpload(sig) } : {}) };
    await api(id ? `/campus/offer-templates/${id}` : `/campus/drives/${drive!.id}/offer-templates`, { method: id ? 'PATCH' : 'POST', body });
    toast('Template saved'); setEdit(null); setSig(undefined); tpls.reload();
  });
  const doIssue = useAction(async () => { const r = await api<any>('/campus/offers/issue', { body: { templateId: issue!.templateId, registrationIds: [...issue!.ids] } }); toast(`Issued ${r.issued.join(', ')}`); setIssue(null); offers.reload(); selected.reload(); });
  const doWithdraw = useAction(async () => { await api(`/campus/offers/${withdraw!.id}/withdraw`, { body: { reason: withdraw!.reason } }); toast('Offer withdrawn', 'amber'); setWithdraw(null); offers.reload(); });
  const reissue = useAction(async (id: string) => { const r = await api<any>(`/campus/offers/${id}/reissue`, { body: {} }); toast(`Reissued ${r.number} as version ${r.version}`); offers.reload(); });
  if (!drive) return <Notice>Choose a drive.</Notice>;
  const sum = edit ? edit.ctcBreakup.reduce((s: number, b: any) => s + Number(b.annualRupees || 0), 0) : 0;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Offers" actions={<><Button variant="secondary" onClick={() => setEdit({ ...blankTpl })}>New template</Button><Button disabled={!tpls.data?.length || !selected.data?.length} onClick={() => setIssue({ templateId: tpls.data![0].id, ids: new Set() })}>Issue offers ({selected.data?.length ?? 0} selected)</Button></>} />
      <ErrorNote error={reissue.error} />
      <Card title="Templates" pad={false}>
        <DataTable rows={tpls.data ?? []} rowKey={(r) => r.id} empty="Create a template before issuing offers" columns={[
          { key: 'roleTitle', label: 'Role' }, { key: 'ctcAnnualRupees', label: 'CTC', render: (r) => inr(r.ctcAnnualRupees * 100) }, { key: 'location', label: 'Location' },
          { key: 'deadlineDays', label: 'Respond within', render: (r) => `${r.deadlineDays} days` },
          { key: 'x', label: '', render: (r) => <div className="flex gap-1"><Button size="sm" variant="tonal" icon="edit_note" onClick={() => setStudio(r)}>Design letter</Button><Button size="sm" variant="ghost" onClick={() => setEdit({ ...r, joiningDate: r.joiningDate ? String(r.joiningDate).slice(0, 10) : '', signatoryTitle: r.signatoryTitle ?? '' })}>Edit</Button><Button size="sm" variant="ghost" onClick={() => openFile(`/campus/offer-templates/${r.id}/preview.pdf`)}>Preview PDF</Button></div> },
        ]} />
      </Card>
      {studio && <LetterStudio template={studio} company={me.tenant.name} candidates={(selected.data ?? []).map((c: any) => ({ id: c.registration_id, full_name: c.full_name, candidate_code: c.candidate_code }))} onClose={() => setStudio(null)} onSaved={() => { setStudio(null); tpls.reload(); }} />}
      <Card title="Issued offers" pad={false}>
        <DataTable rows={offers.data ?? []} rowKey={(r) => r.id} empty="No offers yet" columns={[
          { key: 'number', label: 'Offer', render: (r) => <><span className="font-mono">{r.number}</span>{r.version > 1 && <span className="text-xs text-muted"> v{r.version}</span>}</> },
          { key: 'full_name', label: 'Candidate', render: (r) => <><span className="font-mono">{r.candidate_code}</span> {r.full_name}</> }, { key: 'role', label: 'Role' },
          { key: 'status', label: 'Status', render: (r) => <Tag tone={{ issued: 'blue', accepted: 'green', declined: 'grey', expired: 'amber', withdrawn: 'red' }[r.status as string] as any}>{r.status}</Tag> },
          { key: 'deadline_at', label: 'Deadline', render: (r) => fmtDateTime(r.deadline_at) }, { key: 'responded_at', label: 'Responded', render: (r) => fmtDateTime(r.responded_at) },
          { key: 'x', label: '', render: (r) => (
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => openFile(`/campus/offers/${r.id}/pdf`)}>PDF</Button>
              {r.status === 'issued' && <Button size="sm" variant="ghost" onClick={() => reissue.run(r.id)}>Reissue</Button>}
              {['issued', 'accepted'].includes(r.status) && <Button size="sm" variant="ghost" onClick={() => setWithdraw({ id: r.id, reason: '' })}>Withdraw</Button>}
            </div>
          ) },
        ]} />
      </Card>
      <Dialog open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit template' : 'New offer template'} wide footer={<Button busy={saveTpl.busy} onClick={() => saveTpl.run()}>Save</Button>}>
        {edit && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Role title">{(id) => <Input id={id} value={edit.roleTitle} onChange={(e) => setEdit({ ...edit, roleTitle: e.target.value })} />}</Field>
            <Field label="Annual CTC (₹)">{(id) => <Input id={id} type="number" value={edit.ctcAnnualRupees} onChange={(e) => setEdit({ ...edit, ctcAnnualRupees: e.target.value })} />}</Field>
            <Field label="Location">{(id) => <Input id={id} value={edit.location} onChange={(e) => setEdit({ ...edit, location: e.target.value })} />}</Field>
            <Field label="Joining date">{(id) => <Input id={id} type="date" value={edit.joiningDate} onChange={(e) => setEdit({ ...edit, joiningDate: e.target.value })} />}</Field>
            <Field label="Probation (months)">{(id) => <Input id={id} type="number" value={edit.probationMonths} onChange={(e) => setEdit({ ...edit, probationMonths: e.target.value })} />}</Field>
            <Field label="Days to respond">{(id) => <Input id={id} type="number" value={edit.deadlineDays} onChange={(e) => setEdit({ ...edit, deadlineDays: e.target.value })} />}</Field>
            <div className="flex flex-col gap-2 sm:col-span-2">
              <div className="flex justify-between text-sm font-medium text-ink-soft"><span>CTC breakup</span><span className={sum === Number(edit.ctcAnnualRupees) ? 'text-status-green' : 'text-status-amber'}>Total {inr(sum * 100)}</span></div>
              {edit.ctcBreakup.map((b: any, i: number) => (
                <div key={i} className="flex gap-2">
                  <Input aria-label="Component" value={b.component} onChange={(e) => setEdit({ ...edit, ctcBreakup: edit.ctcBreakup.map((x: any, j: number) => (j === i ? { ...x, component: e.target.value } : x)) })} />
                  <Input aria-label="Annual amount" type="number" className="w-40" value={b.annualRupees} onChange={(e) => setEdit({ ...edit, ctcBreakup: edit.ctcBreakup.map((x: any, j: number) => (j === i ? { ...x, annualRupees: e.target.value } : x)) })} />
                  <Button variant="ghost" aria-label="Remove" onClick={() => setEdit({ ...edit, ctcBreakup: edit.ctcBreakup.filter((_: any, j: number) => j !== i) })}>✕</Button>
                </div>
              ))}
              <Button size="sm" variant="secondary" className="self-start" onClick={() => setEdit({ ...edit, ctcBreakup: [...edit.ctcBreakup, { component: '', annualRupees: 0 }] })}>Add component</Button>
            </div>
            <Field label="Terms" className="sm:col-span-2">{(id) => <Textarea id={id} value={edit.terms} onChange={(e) => setEdit({ ...edit, terms: e.target.value })} />}</Field>
            <Field label="Signatory name">{(id) => <Input id={id} value={edit.signatoryName} onChange={(e) => setEdit({ ...edit, signatoryName: e.target.value })} />}</Field>
            <Field label="Signatory title">{(id) => <Input id={id} value={edit.signatoryTitle} onChange={(e) => setEdit({ ...edit, signatoryTitle: e.target.value })} />}</Field>
            <Field label={edit.hasSignature ? 'Replace signature image' : 'Signature image (PNG)'}>{(id) => <Input id={id} type="file" accept="image/png,image/jpeg" className="pt-2" onChange={(e) => setSig(e.target.files?.[0])} />}</Field>
            <div className="sm:col-span-2"><ErrorNote error={saveTpl.error} /></div>
          </div>
        )}
      </Dialog>
      <Dialog open={!!issue} onClose={() => setIssue(null)} title="Issue offers" wide footer={<Button busy={doIssue.busy} disabled={!issue?.ids.size} onClick={() => doIssue.run()}>Issue {issue?.ids.size || ''} offers</Button>}>
        {issue && (
          <div className="flex flex-col gap-4">
            <Field label="Template">{(id) => <Select id={id} value={issue.templateId} onChange={(e) => setIssue({ ...issue, templateId: e.target.value })}>{tpls.data?.map((t) => <option key={t.id} value={t.id}>{t.roleTitle} · {inr(t.ctcAnnualRupees * 100)}</option>)}</Select>}</Field>
            <DataTable rows={selected.data ?? []} rowKey={(r) => r.registration_id} selected={issue.ids} onSelect={(ids) => setIssue({ ...issue, ids })} columns={[{ key: 'candidate_code', label: 'Candidate', render: (r) => <><span className="font-mono">{r.candidate_code}</span> {r.full_name}</> }, { key: 'track', label: 'Track' }]} />
            <p className="text-xs text-muted">Each candidate gets a numbered letter and a message. The letter is fixed when issued; changes need a reissue.</p>
            <ErrorNote error={doIssue.error} />
          </div>
        )}
      </Dialog>
      <Dialog open={!!withdraw} onClose={() => setWithdraw(null)} title="Withdraw offer" footer={<Button variant="danger" busy={doWithdraw.busy} disabled={(withdraw?.reason.length ?? 0) < 3} onClick={() => doWithdraw.run()}>Withdraw</Button>}>
        {withdraw && <div className="flex flex-col gap-3"><Field label="Reason" hint="The candidate sees this reason.">{(id) => <Textarea id={id} value={withdraw.reason} onChange={(e) => setWithdraw({ ...withdraw, reason: e.target.value })} />}</Field><ErrorNote error={doWithdraw.error} /></div>}
      </Dialog>
    </div>
  );
}
