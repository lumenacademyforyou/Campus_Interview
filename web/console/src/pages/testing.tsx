import { useEffect, useState } from 'react';
import { api, getToken, openFile, useAction, useApi } from '../../../src/lib/api.ts';
import { fmtClock, fmtDateTime, fromLocalInput, REASON_LABEL, SECTION_SHORT, toLocalInput, trackLabel, TYPE_SHORT } from '../../../src/lib/format.ts';
import { Button, Card, Checkbox, cx, DataTable, Dialog, Drawer, Empty, ErrorNote, Field, Input, KV, Loading, Notice, PageHeader, Select, StatTile, Tag, Textarea, useToast } from '../../../src/ui/kit.tsx';
import { useConsole } from '../ctx.tsx';

const PATTERNS = [['CAMPUS_TECH_PY', 'Technical · Python'], ['CAMPUS_TECH_JAVA', 'Technical · Java'], ['CAMPUS_MKT', 'Marketing']] as const;
const STATUS_TONE: Record<string, any> = { approved: 'green', in_review: 'amber', retired: 'grey', draft: 'amber', locked: 'violet' };
const CSV_HEADER = 'ref,exam_targets,section_id,subject,topic,type,stem,option_a,option_b,option_c,option_d,option_e,answer,unit,solution,tags,fixed_option_order,passage_ref,passage_title,passage_body';

// ---------- question bank ----------
export function Questions() {
  const { can } = useConsole();
  const [f, setF] = useState({ section: '', type: '', status: '', bank: 'live', q: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const list = useApi<any[]>(`/campus/questions?${qs}`);
  const cov = useApi<any[]>('/campus/questions/coverage');
  const [imp, setImp] = useState<{ csv: string; approve: boolean; sample: boolean; result?: any } | null>(null);
  const [ver, setVer] = useState<any>(null);
  const toast = useToast();
  const status = useAction(async (id: string, s: string) => { await api(`/campus/questions/${id}/status`, { body: { status: s } }); list.reload(); cov.reload(); });
  const runImport = useAction(async (dryRun: boolean) => {
    const result = await api('/campus/questions/import', { body: { csv: imp!.csv, dryRun, approve: imp!.approve, sample: imp!.sample } });
    if (!dryRun && !result.errors.length) { toast(`${result.created} questions imported`); setImp(null); list.reload(); cov.reload(); } else setImp({ ...imp!, result });
  });
  const saveVer = useAction(async () => {
    await api(`/campus/questions/${ver.id}/versions`, { body: { stem: ver.stem, options: ver.options, correct: ver.correctText.split(/[,\s]+/).filter(Boolean).map((x: string) => x.toUpperCase()), min: ver.min === '' ? null : Number(ver.min), max: ver.max === '' ? null : Number(ver.max), unit: ver.unit || null, solution: ver.solution || null, note: ver.note } });
    toast('New version published. Run Re-mark on the Results page to apply it.'); setVer(null); list.reload();
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const withKey = can('campus-key:read');
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Question bank" sub={withKey ? 'You can see answer keys. Keys are confidential.' : 'Answer keys are hidden for your role.'}
        actions={can('question:author') && <Button onClick={() => setImp({ csv: `${CSV_HEADER}\n`, approve: false, sample: false })}>Import CSV</Button>} />
      <Card title="Coverage (live bank, approved)" pad={false}>
        <DataTable rows={cov.data ?? []} rowKey={(r) => r.sectionId + r.type} columns={[
          { key: 'sectionId', label: 'Section', render: (r) => SECTION_SHORT[r.sectionId] ?? r.sectionId }, { key: 'type', label: 'Type', render: (r) => TYPE_SHORT[r.type] },
          { key: 'need', label: 'Per paper' }, { key: 'target', label: 'Target (3×)' },
          { key: 'have', label: 'Approved', render: (r) => <Tag tone={r.have >= r.target ? 'green' : r.have >= r.need ? 'amber' : 'red'}>{r.have}</Tag> },
        ]} />
      </Card>
      <div className="filters flex flex-wrap gap-2">
        <Input aria-label="Search" placeholder="Search stems" className="w-56" value={f.q} onChange={set('q')} />
        <Select aria-label="Section" className="w-48" value={f.section} onChange={set('section')}><option value="">All sections</option>{Object.entries(SECTION_SHORT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="Type" className="w-32" value={f.type} onChange={set('type')}><option value="">All types</option><option value="single_correct">MCQ</option><option value="msq">MSQ</option><option value="numeric">NUM</option></Select>
        <Select aria-label="Status" className="w-36" value={f.status} onChange={set('status')}><option value="">Any status</option><option value="approved">Approved</option><option value="in_review">In review</option><option value="retired">Retired</option></Select>
        <Select aria-label="Bank" className="w-40" value={f.bank} onChange={set('bank')}><option value="live">Live bank</option><option value="sample">Sample (practice)</option><option value="">Both</option></Select>
      </div>
      <ErrorNote error={status.error} />
      <Card pad={false}>
        {list.loading && !list.data ? <Loading /> : (
          <DataTable rows={list.data ?? []} rowKey={(r) => r.id} columns={[
            { key: 'stem', label: 'Question', render: (r) => <div className="max-w-xl"><div className="line-clamp-2">{r.stem}</div><div className="mt-1 text-xs text-muted">{r.topic} · v{r.current_version}{r.tags?.length ? ` · ${r.tags.join(', ')}` : ''}</div></div> },
            { key: 'section_id', label: 'Section', render: (r) => SECTION_SHORT[r.section_id] ?? r.section_id }, { key: 'type', label: 'Type', render: (r) => TYPE_SHORT[r.type] },
            ...(withKey ? [{ key: 'correct', label: 'Key', render: (r: any) => <span className="font-mono">{r.type === 'numeric' ? `${r.min}–${r.max}` : r.correct?.join(',')}</span> }] : []),
            { key: 'status', label: 'Status', render: (r) => <Tag tone={STATUS_TONE[r.status]}>{r.status.replace('_', ' ')}</Tag> },
            { key: 'x', label: '', render: (r) => (
              <div className="flex gap-1">
                {can('question:review') && r.status !== 'approved' && <Button size="sm" variant="ghost" onClick={() => status.run(r.id, 'approved')}>Approve</Button>}
                {can('question:review') && r.status !== 'retired' && <Button size="sm" variant="ghost" onClick={() => status.run(r.id, 'retired')}>Retire</Button>}
                {can('question:review') && withKey && <Button size="sm" variant="ghost" onClick={() => setVer({ id: r.id, type: r.type, stem: r.stem, options: r.options, correctText: (r.correct ?? []).join(','), min: r.min ?? '', max: r.max ?? '', unit: r.unit ?? '', solution: r.solution ?? '', note: '' })}>New version</Button>}
              </div>
            ) },
          ]} />
        )}
      </Card>
      <Dialog open={!!imp} onClose={() => setImp(null)} title="Import questions" wide
        footer={<><Button variant="secondary" busy={runImport.busy} onClick={() => runImport.run(true)}>Check</Button><Button busy={runImport.busy} disabled={!imp?.result || imp.result.errors.length > 0} onClick={() => runImport.run(false)}>Import {imp?.result?.valid ?? ''}</Button></>}>
        {imp && (
          <div className="flex flex-col gap-3">
            <Notice tone="amber">Keys imported here are confidential: only people with key access can see them. Never commit answer keys to source control or share the file.</Notice>
            <Input type="file" accept=".csv,text/csv" className="pt-2" onChange={async (e) => { const file = e.target.files?.[0]; if (file) setImp({ ...imp, csv: await file.text(), result: undefined }); }} />
            <Textarea className="min-h-48 font-mono text-xs" value={imp.csv} onChange={(e) => setImp({ ...imp, csv: e.target.value, result: undefined })} />
            <p className="text-xs text-muted">type is MCQ, MSQ or NUM; answer is option letters (A or A,C) or a number or range (3.4-3.6); exam_targets is CAMPUS_TECH and/or CAMPUS_MKT separated by ;</p>
            <div className="flex gap-4">
              {can('question:review') && <Checkbox label="Approve on import" checked={imp.approve} onChange={(e) => setImp({ ...imp, approve: e.target.checked })} />}
              <Checkbox label="Sample bank (practice only)" checked={imp.sample} onChange={(e) => setImp({ ...imp, sample: e.target.checked })} />
            </div>
            {imp.result && (imp.result.errors.length ? (
              <Notice tone="red"><b>{imp.result.errors.length} rows have problems.</b><ul className="mt-1 list-disc pl-5">{imp.result.errors.slice(0, 20).map((x: any) => <li key={x.row}>Row {x.row}: {x.message}</li>)}</ul></Notice>
            ) : <Notice tone="green">{imp.result.valid} questions are ready to import.</Notice>)}
            <ErrorNote error={runImport.error} />
          </div>
        )}
      </Dialog>
      <Dialog open={!!ver} onClose={() => setVer(null)} title="Publish a new version" wide footer={<Button busy={saveVer.busy} disabled={(ver?.note ?? '').length < 3} onClick={() => saveVer.run()}>Publish</Button>}>
        {ver && (
          <div className="flex flex-col gap-3">
            <Field label="Stem">{(id) => <Textarea id={id} value={ver.stem} onChange={(e) => setVer({ ...ver, stem: e.target.value })} />}</Field>
            {ver.type !== 'numeric' && ver.options.map((o: any, i: number) => (
              <Field key={o.label} label={`Option ${o.label}`}>{(id) => <Input id={id} value={o.text} onChange={(e) => setVer({ ...ver, options: ver.options.map((x: any, j: number) => (j === i ? { ...x, text: e.target.value } : x)) })} />}</Field>
            ))}
            {ver.type === 'numeric' ? (
              <div className="grid grid-cols-3 gap-3">
                <Field label="Min">{(id) => <Input id={id} value={ver.min} onChange={(e) => setVer({ ...ver, min: e.target.value })} />}</Field>
                <Field label="Max">{(id) => <Input id={id} value={ver.max} onChange={(e) => setVer({ ...ver, max: e.target.value })} />}</Field>
                <Field label="Unit">{(id) => <Input id={id} value={ver.unit} onChange={(e) => setVer({ ...ver, unit: e.target.value })} />}</Field>
              </div>
            ) : <Field label="Correct option(s)">{(id) => <Input id={id} value={ver.correctText} onChange={(e) => setVer({ ...ver, correctText: e.target.value })} />}</Field>}
            <Field label="Solution">{(id) => <Textarea id={id} value={ver.solution} onChange={(e) => setVer({ ...ver, solution: e.target.value })} />}</Field>
            <Field label="Why (audit note)">{(id) => <Input id={id} value={ver.note} onChange={(e) => setVer({ ...ver, note: e.target.value })} />}</Field>
            <ErrorNote error={saveVer.error} />
          </div>
        )}
      </Dialog>
    </div>
  );
}

// ---------- papers ----------
export function Papers() {
  const { drive, can } = useConsole();
  const list = useApi<any[]>(drive ? `/campus/drives/${drive.id}/papers` : null);
  const [gen, setGen] = useState<{ patternCode: string; label: string; practice: boolean } | null>(null);
  const [view, setView] = useState<{ id: string; key: boolean } | null>(null);
  const toast = useToast();
  const generate = useAction(async () => { await api(`/campus/drives/${drive!.id}/papers`, { body: gen }); toast('Paper generated'); setGen(null); list.reload(); });
  const act = useAction(async (id: string, a: 'approve' | 'lock' | 'delete') => {
    if (a === 'delete') await api(`/campus/papers/${id}`, { method: 'DELETE' });
    else await api(`/campus/papers/${id}/${a}`, { body: {} });
    toast(a === 'lock' ? 'Paper locked. Its questions can no longer change.' : a === 'approve' ? 'Paper approved' : 'Paper deleted'); list.reload();
  });
  if (!drive) return <Notice>Choose a drive.</Notice>;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Papers" sub="Generate from the approved bank, review, approve, then lock before attaching to a session." actions={can('paper:generate') && <Button onClick={() => setGen({ patternCode: 'CAMPUS_TECH_PY', label: '', practice: false })}>Generate paper</Button>} />
      <ErrorNote error={act.error} />
      <Card pad={false}>
        {list.loading && !list.data ? <Loading /> : (
          <DataTable rows={list.data ?? []} rowKey={(r) => r.id} columns={[
            { key: 'label', label: 'Paper', render: (r) => <>{r.label}{r.is_practice && <span className="ml-2"><Tag tone="brand">Practice</Tag></span>}</> },
            { key: 'pattern_code', label: 'Pattern', render: (r) => PATTERNS.find((p) => p[0] === r.pattern_code)?.[1] ?? r.pattern_code },
            { key: 'questions', label: 'Questions' },
            { key: 'status', label: 'Status', render: (r) => <Tag tone={STATUS_TONE[r.status]}>{r.status}</Tag> },
            { key: 'approved_by_name', label: 'Approved by', render: (r) => r.approved_by_name ?? '—' },
            { key: 'x', label: '', render: (r) => (
              <div className="flex flex-wrap gap-1">
                <Button size="sm" variant="ghost" onClick={() => setView({ id: r.id, key: false })}>Preview</Button>
                {can('campus-key:read') && <Button size="sm" variant="ghost" onClick={() => setView({ id: r.id, key: true })}>Key</Button>}
                {can('paper:approve') && r.status === 'draft' && <Button size="sm" variant="ghost" onClick={() => act.run(r.id, 'approve')}>Approve</Button>}
                {can('paper:approve') && r.status === 'approved' && <Button size="sm" variant="ghost" onClick={() => act.run(r.id, 'lock')}>Lock</Button>}
                {can('paper:generate') && r.status === 'draft' && <Button size="sm" variant="ghost" onClick={() => act.run(r.id, 'delete')}>Delete</Button>}
              </div>
            ) },
          ]} />
        )}
      </Card>
      <Dialog open={!!gen} onClose={() => setGen(null)} title="Generate a paper" footer={<Button busy={generate.busy} disabled={!gen?.label} onClick={() => generate.run()}>Generate</Button>}>
        {gen && (
          <div className="flex flex-col gap-4">
            <Field label="Pattern">{(id) => <Select id={id} value={gen.patternCode} onChange={(e) => setGen({ ...gen, patternCode: e.target.value })}>{PATTERNS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
            <Field label="Label">{(id) => <Input id={id} placeholder="e.g. Set B, Session 2" value={gen.label} onChange={(e) => setGen({ ...gen, label: e.target.value })} />}</Field>
            <Checkbox label="Practice paper (uses the sample bank only)" checked={gen.practice} onChange={(e) => setGen({ ...gen, practice: e.target.checked })} />
            <ErrorNote error={generate.error} />
          </div>
        )}
      </Dialog>
      {view && <PaperView id={view.id} withKey={view.key} onClose={() => setView(null)} />}
    </div>
  );
}

function PaperView({ id, withKey, onClose }: { id: string; withKey: boolean; onClose: () => void }) {
  const paper = useApi<any>(`/campus/papers/${id}`);
  const key = useApi<any[]>(withKey ? `/campus/papers/${id}/key` : null);
  const keyed = new Map((key.data ?? []).map((q) => [q.id, q]));
  return (
    <Drawer open onClose={onClose} title={paper.data ? `${paper.data.paper.label} · ${paper.data.pattern.name}` : 'Paper'}>
      {paper.loading ? <Loading /> : paper.error ? <ErrorNote error={paper.error} /> : (
        <div className="flex flex-col gap-3">
          {withKey && <Notice tone="amber">Confidential: viewing this key is recorded in the audit log.</Notice>}
          {paper.data.pattern.sections.map((s: any) => (
            <div key={s.id} className="flex flex-col gap-3">
              <h3 className="mt-2 font-semibold">{s.name}</h3>
              {paper.data.questions.filter((q: any) => q.section_id === s.id).map((q: any) => {
                const k = keyed.get(q.id);
                return (
                  <Card key={q.id}>
                    <div className="mb-1 flex gap-2 text-xs text-muted"><span>#{q.position + 1}</span><Tag tone="blue">{TYPE_SHORT[q.type]}</Tag><span>{q.marks} marks · {q.topic} · v{q.version}{q.version !== q.current_version && ` (bank now v${q.current_version})`}</span></div>
                    {q.passage_body && <details className="mb-2 text-sm"><summary className="cursor-pointer text-muted">Passage{q.passage_title ? `: ${q.passage_title}` : ''}</summary><p className="mt-1 whitespace-pre-wrap">{q.passage_body}</p></details>}
                    <p className="whitespace-pre-wrap text-sm">{q.stem}</p>
                    <ul className="mt-2 text-sm">{(q.options ?? []).map((o: any) => <li key={o.label} className={cx('rounded px-2 py-0.5', k?.correct?.includes(o.label) && 'bg-status-green-soft font-medium')}><b>{o.label}.</b> {o.text}</li>)}</ul>
                    {k && q.type === 'numeric' && <p className="mt-2 text-sm font-medium text-status-green">Answer: {k.min}{k.max !== k.min ? ` to ${k.max}` : ''} {q.unit ?? ''}</p>}
                    {k?.solution && <p className="mt-2 rounded bg-sunken p-2 text-xs">{k.solution}</p>}
                  </Card>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </Drawer>
  );
}

// ---------- sessions ----------
export function Sessions() {
  const { drive, can } = useConsole();
  const list = useApi<any[]>(drive ? `/campus/drives/${drive.id}/sessions` : null);
  const papers = useApi<any[]>(drive && can('campus:manage') ? `/campus/drives/${drive.id}/papers` : null);
  const staff = useApi<any[]>(can('campus:manage') ? '/campus/staff' : null);
  const colleges = useApi<any[]>(can('campus:manage') ? '/campus/colleges' : null);
  const [edit, setEdit] = useState<any>(null);
  const [assign, setAssign] = useState<any>(null);
  const [code, setCode] = useState<{ name: string; code: string | null; revealAt: string } | null>(null);
  const [closing, setClosing] = useState<any>(null);
  const toast = useToast();
  const save = useAction(async () => {
    const body = { name: edit.name, windowStart: edit.windowStart, windowEnd: edit.windowEnd, venue: edit.venue || null, capacity: edit.capacity ? Number(edit.capacity) : null, proctorIds: edit.proctorIds, papers: Object.fromEntries(Object.entries(edit.papers).filter(([, v]) => v)) };
    await api(edit.id ? `/campus/sessions/${edit.id}` : `/campus/drives/${drive!.id}/sessions`, { method: edit.id ? 'PATCH' : 'POST', body });
    toast('Session saved'); setEdit(null); list.reload();
  });
  const doAssign = useAction(async () => {
    const r = await api<any>(`/campus/sessions/${assign.id}/candidates`, { body: { collegeId: assign.collegeId || undefined, track: assign.track || undefined } });
    toast(`${r.added} assigned and sent admit cards${r.skipped.length ? `; ${r.skipped.length} skipped` : ''}`, r.skipped.length ? 'amber' : 'green'); setAssign(null); list.reload();
  });
  const reveal = useAction(async (s: any) => setCode({ name: s.name, ...(await api<{ code: string | null; revealAt: string }>(`/campus/sessions/${s.id}/code`)) }));
  const regen = useAction(async (id: string) => { const r = await api<any>(`/campus/sessions/${id}/admit-cards`, { body: {} }); toast(`${r.regenerated} admit cards updated`); });
  const close = useAction(async () => { const r = await api<any>(`/campus/sessions/${closing.id}/close`, { body: {} }); toast(`Closed: ${r.submitted} submitted, ${r.absent} marked absent`); setClosing(null); list.reload(); });
  if (!drive) return <Notice>Choose a drive.</Notice>;
  const locked = (code: string) => (papers.data ?? []).filter((p) => p.pattern_code === code && p.status === 'locked' && !p.is_practice);
  const proctors = (staff.data ?? []).filter((u) => u.active && (u.roles.includes('campus_proctor') || u.roles.includes('campus_coordinator') || u.roles.includes('campus_admin')));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Test sessions" actions={can('campus:manage') && <Button onClick={() => setEdit({ name: '', windowStart: null, windowEnd: null, venue: '', capacity: '', proctorIds: [], papers: {} })}>New session</Button>} />
      <ErrorNote error={reveal.error ?? regen.error} />
      <Card pad={false}>
        {list.loading && !list.data ? <Loading /> : (
          <DataTable rows={list.data ?? []} rowKey={(r) => r.id} columns={[
            { key: 'name', label: 'Session', render: (r) => <>{r.name}<div className="text-xs text-muted">{r.venue}</div></> },
            { key: 'window_start', label: 'Window', render: (r) => <>{fmtDateTime(r.window_start)}<div className="text-xs text-muted">to {fmtDateTime(r.window_end)}{r.extension_minutes ? ` (+${r.extension_minutes} min)` : ''}</div></> },
            { key: 'assigned', label: 'Assigned', render: (r) => `${r.assigned}${r.capacity ? ` / ${r.capacity}` : ''}` }, { key: 'submitted', label: 'Submitted' },
            { key: 'proctors', label: 'Proctors', render: (r) => (r.proctors ?? []).map((p: any) => p.name).join(', ') || <Tag tone="red">None</Tag> },
            { key: 'papers', label: 'Papers', render: (r) => Object.keys(r.papers ?? {}).length ? Object.keys(r.papers).map((k) => <Tag key={k} tone="violet">{k.replace('CAMPUS_', '')}</Tag>) : <Tag tone="red">None</Tag> },
            { key: 'status', label: 'Status', render: (r) => <Tag tone={r.status === 'closed' ? 'grey' : 'blue'}>{r.status}</Tag> },
            { key: 'x', label: '', render: (r) => (
              <div className="flex flex-wrap gap-1">
                {can('campus-test:proctor') && <Button size="sm" variant="ghost" onClick={() => reveal.run(r)}>Code</Button>}
                {can('campus:manage') && r.status !== 'closed' && <>
                  <Button size="sm" variant="ghost" onClick={() => setEdit({ id: r.id, name: r.name, windowStart: r.window_start, windowEnd: r.window_end, venue: r.venue ?? '', capacity: r.capacity ?? '', proctorIds: (r.proctors ?? []).map((p: any) => p.id), papers: r.papers ?? {} })}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => setAssign({ id: r.id, name: r.name, collegeId: '', track: '' })}>Assign</Button>
                  <Button size="sm" variant="ghost" onClick={() => regen.run(r.id)}>Refresh cards</Button>
                </>}
                {can('campus:manage') && r.assigned > 0 && <Button size="sm" variant="ghost" onClick={() => openFile(`/campus/sessions/${r.id}/admit-cards.pdf`)}>Cards PDF</Button>}
                {can('campus:manage') && r.status !== 'closed' && <Button size="sm" variant="ghost" onClick={() => setClosing(r)}>Close</Button>}
              </div>
            ) },
          ]} />
        )}
      </Card>
      <Dialog open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit session' : 'New session'} wide footer={<Button busy={save.busy} onClick={() => save.run()}>Save</Button>}>
        {edit && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">{(id) => <Input id={id} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
            <Field label="Venue">{(id) => <Input id={id} value={edit.venue} onChange={(e) => setEdit({ ...edit, venue: e.target.value })} />}</Field>
            <Field label="Window opens" hint="Proctors see the session code 15 minutes before.">{(id) => <Input id={id} type="datetime-local" value={toLocalInput(edit.windowStart)} onChange={(e) => setEdit({ ...edit, windowStart: fromLocalInput(e.target.value) })} />}</Field>
            <Field label="Window closes">{(id) => <Input id={id} type="datetime-local" value={toLocalInput(edit.windowEnd)} onChange={(e) => setEdit({ ...edit, windowEnd: fromLocalInput(e.target.value) })} />}</Field>
            <Field label="Capacity">{(id) => <Input id={id} type="number" value={edit.capacity} onChange={(e) => setEdit({ ...edit, capacity: e.target.value })} />}</Field>
            <div />
            {PATTERNS.map(([k, v]) => (
              <Field key={k} label={`Paper: ${v}`} hint={locked(k).length ? undefined : 'No locked paper for this pattern yet'}>{(id) => (
                <Select id={id} value={edit.papers[k] ?? ''} onChange={(e) => setEdit({ ...edit, papers: { ...edit.papers, [k]: e.target.value } })}>
                  <option value="">None</option>{locked(k).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </Select>
              )}</Field>
            ))}
            <div className="flex flex-col gap-2 sm:col-span-2">
              <span className="text-sm font-medium text-ink-soft">Proctors</span>
              <div className="grid gap-2 sm:grid-cols-3">
                {proctors.map((u) => <Checkbox key={u.id} label={u.name} checked={edit.proctorIds.includes(u.id)} onChange={(e) => setEdit({ ...edit, proctorIds: e.target.checked ? [...edit.proctorIds, u.id] : edit.proctorIds.filter((x: string) => x !== u.id) })} />)}
              </div>
            </div>
            <div className="sm:col-span-2"><ErrorNote error={save.error} /></div>
          </div>
        )}
      </Dialog>
      <Dialog open={!!assign} onClose={() => setAssign(null)} title={`Assign eligible candidates to ${assign?.name ?? ''}`} footer={<Button busy={doAssign.busy} onClick={() => doAssign.run()}>Assign and send admit cards</Button>}>
        {assign && (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted">Assigns every eligible, unscheduled candidate who matches. To pick people one by one, use Candidates → Assign to session.</p>
            <Field label="College">{(id) => <Select id={id} value={assign.collegeId} onChange={(e) => setAssign({ ...assign, collegeId: e.target.value })}><option value="">All colleges</option>{colleges.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
            <Field label="Track">{(id) => <Select id={id} value={assign.track} onChange={(e) => setAssign({ ...assign, track: e.target.value })}><option value="">Both tracks</option><option value="technical">Technical</option><option value="marketing">Marketing</option></Select>}</Field>
            <ErrorNote error={doAssign.error} />
          </div>
        )}
      </Dialog>
      <Dialog open={!!code} onClose={() => setCode(null)} title={`Session code: ${code?.name ?? ''}`}>
        {code && (code.code ? (
          <div className="flex flex-col items-center gap-2 py-4"><div className="font-mono text-5xl font-semibold tracking-[0.3em]">{code.code}</div><p className="text-sm text-muted">Read it out at the start time. Viewing is logged.</p></div>
        ) : <Notice>The code appears at {fmtDateTime(code.revealAt)}.</Notice>)}
      </Dialog>
      <Dialog open={!!closing} onClose={() => setClosing(null)} title={`Close ${closing?.name ?? ''}?`} footer={<><Button variant="secondary" onClick={() => setClosing(null)}>Cancel</Button><Button variant="danger" busy={close.busy} onClick={() => close.run()}>Close session</Button></>}>
        <p className="text-sm">Attempts still in progress are submitted now. Assigned candidates who never started are marked absent.</p>
        <ErrorNote error={close.error} />
      </Dialog>
    </div>
  );
}

// ---------- live monitor ----------
export function Monitor() {
  const { drive, can } = useConsole();
  const sessions = useApi<any[]>(drive ? `/campus/drives/${drive.id}/sessions` : null);
  const [sid, setSid] = useState('');
  const current = sid || (sessions.data ?? []).find((s) => s.status !== 'closed' && new Date(s.window_start) <= new Date() && new Date(s.window_end) >= new Date())?.id || sessions.data?.[0]?.id || '';
  const mon = useApi<any>(current ? `/campus/sessions/${current}/monitor` : null);
  const [tile, setTile] = useState<any>(null);
  const [filter, setFilter] = useState<'all' | 'not_started' | 'in_progress' | 'submitted' | 'flagged'>('all');
  const [extendAll, setExtendAll] = useState<{ minutes: string; reason: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const toast = useToast();
  useEffect(() => {
    if (!current) return;
    const poll = setInterval(() => mon.reload(), 10_000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const es = new EventSource(`/api/events?token=${encodeURIComponent(getToken('console') ?? '')}`);
    // At most one reload every 2 s however many events arrive: a debounce would never fire while a lab of hundreds keeps
    // saving, and reloading on every event would multiply the server's work by the number of open monitors.
    let t: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    es.addEventListener('campus.session.changed', (e) => {
      if (JSON.parse((e as MessageEvent).data).sessionId !== current || t) return;
      t = setTimeout(() => { t = null; last = Date.now(); mon.reload(); }, Math.max(300, 2000 - (Date.now() - last)));
    });
    return () => { clearInterval(poll); clearInterval(tick); es.close(); if (t) clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);
  const extAll = useAction(async () => { const r = await api<any>(`/campus/sessions/${current}/extend`, { body: { minutes: Number(extendAll!.minutes), reason: extendAll!.reason } }); toast(`${r.extended} attempts extended`); setExtendAll(null); mon.reload(); });
  if (!drive) return <Notice>Choose a drive.</Notice>;
  if (sessions.loading && !sessions.data) return <Loading />;
  if (!sessions.data?.length) return <Empty art="calendar" title="No sessions you can monitor 🛰️">Sessions you’re assigned to show up here.</Empty>;
  const d = mon.data;
  const tiles = (d?.tiles ?? []).filter((x: any) => filter === 'all' || (filter === 'not_started' ? !x.attempt_id : filter === 'flagged' ? x.offline || x.second_client > 0 || x.warnings_used > 0 : x.status === filter));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Live monitor" sub={d && `${d.session.venue ?? ''} · ${fmtDateTime(d.session.window_start)} – ${fmtDateTime(d.session.window_end)}${d.session.extension_minutes ? ` (+${d.session.extension_minutes} min)` : ''}`}
        actions={<>
          <Select aria-label="Session" className="w-64" value={current} onChange={(e) => setSid(e.target.value)}>{sessions.data.map((s) => <option key={s.id} value={s.id}>{s.name} · {fmtDateTime(s.window_start)}</option>)}</Select>
          <Button variant="secondary" onClick={() => setExtendAll({ minutes: '10', reason: '' })}>Extend everyone</Button>
        </>} />
      <ErrorNote error={mon.error} />
      {d && (
        <>
          <div className="grid grid-cols-3 gap-3 md:grid-cols-6">
            <StatTile label="Assigned" value={d.counts.assigned} /><StatTile label="Not started" value={d.counts.notStarted} /><StatTile label="In progress" value={d.counts.inProgress} tone="blue" />
            <StatTile label="Submitted" value={d.counts.submitted} tone="green" /><StatTile label="Auto-submitted" value={d.counts.autoSubmitted} tone="red" /><StatTile label="Offline" value={d.counts.offline} tone="amber" />
          </div>
          <div className="flex flex-wrap gap-2">
            {(['all', 'not_started', 'in_progress', 'submitted', 'flagged'] as const).map((f) => <Button key={f} size="sm" variant={filter === f ? 'primary' : 'secondary'} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'not_started' ? 'Not started' : f === 'in_progress' ? 'In progress' : f === 'submitted' ? 'Submitted' : 'Needs attention'}</Button>)}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {tiles.map((x: any) => {
              const left = x.deadline_at ? new Date(x.deadline_at).getTime() - now : null;
              return (
                <button key={x.registration_id} disabled={!x.attempt_id} onClick={() => setTile(x)}
                  className={cx('rounded-xl border bg-surface p-3 text-left', x.offline || x.second_client ? 'border-status-amber' : x.submit_reason === 'violations' ? 'border-status-red' : 'border-line', x.attempt_id && 'hover:border-brand-500')}>
                  <div className="flex items-start justify-between gap-2">
                    <div><div className="font-medium">{x.full_name}</div><div className="font-mono text-xs text-muted">{x.candidate_code} · {trackLabel(x.track, x.language)}</div></div>
                    <Tag tone={!x.attempt_id ? 'grey' : x.status === 'submitted' ? (x.submit_reason === 'violations' ? 'red' : 'green') : 'blue'}>{!x.attempt_id ? 'Not started' : x.status === 'submitted' ? REASON_LABEL[x.submit_reason] ?? 'Submitted' : 'In progress'}</Tag>
                  </div>
                  {x.attempt_id && (
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-soft">
                      <span>{x.answered}/70 answered</span>
                      <span className={x.warnings_used ? 'font-semibold text-status-red' : ''}>Warnings {x.warnings_used}/{x.max_warnings}</span>
                      {x.status === 'in_progress' && left != null && <span className="font-mono">{fmtClock(left)} left</span>}
                      {x.offline && <span className="font-semibold text-status-amber">Offline</span>}
                      {x.second_client > 0 && <span className="font-semibold text-status-amber">Second computer</span>}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </>
      )}
      {tile && <AttemptPanel tile={tile} canReopen={can('campus-test:reopen')} onClose={() => setTile(null)} onChanged={() => mon.reload()} />}
      <Dialog open={!!extendAll} onClose={() => setExtendAll(null)} title="Extend every attempt in progress" footer={<Button busy={extAll.busy} disabled={(extendAll?.reason.length ?? 0) < 3} onClick={() => extAll.run()}>Extend</Button>}>
        {extendAll && <div className="flex flex-col gap-4">
          <Field label="Minutes">{(id) => <Input id={id} type="number" value={extendAll.minutes} onChange={(e) => setExtendAll({ ...extendAll, minutes: e.target.value })} />}</Field>
          <Field label="Reason">{(id) => <Input id={id} value={extendAll.reason} onChange={(e) => setExtendAll({ ...extendAll, reason: e.target.value })} placeholder="e.g. Power cut in Lab 2" />}</Field>
          <ErrorNote error={extAll.error} />
        </div>}
      </Dialog>
    </div>
  );
}

function AttemptPanel({ tile, canReopen, onClose, onChanged }: { tile: any; canReopen: boolean; onClose: () => void; onChanged: () => void }) {
  const tl = useApi<any>(`/campus/attempts/${tile.attempt_id}/timeline`);
  const [act, setAct] = useState<{ kind: 'extend' | 'allow-reentry' | 'force-submit' | 'reopen'; reason: string; minutes: string } | null>(null);
  const toast = useToast();
  const run = useAction(async () => {
    await api(`/campus/attempts/${tile.attempt_id}/${act!.kind}`, { body: { reason: act!.reason, ...(act!.kind === 'extend' ? { minutes: Number(act!.minutes) } : {}) } });
    toast('Done'); setAct(null); tl.reload(); onChanged();
  });
  const a = tl.data?.attempt;
  const LABEL = { extend: 'Give extra time', 'allow-reentry': 'Reset warnings', 'force-submit': 'Submit now', reopen: 'Reopen' } as const;
  return (
    <Drawer open onClose={onClose} title={`${tile.full_name} · ${tile.candidate_code}`}>
      {tl.loading && !tl.data ? <Loading /> : tl.error ? <ErrorNote error={tl.error} /> : (
        <div className="flex flex-col gap-4">
          <Card>
            <KV items={[['Status', a.status], ['Deadline', fmtDateTime(a.deadlineAt)], ['Warnings', `${a.warnings} / ${a.max}`], ['Screen', a.screen], ['Browser', <span className="text-xs">{a.userAgent}</span>]]} />
            <div className="mt-4 flex flex-wrap gap-2">
              {a.status === 'in_progress' && <>
                <Button size="sm" variant="secondary" onClick={() => setAct({ kind: 'extend', reason: '', minutes: '10' })}>Give extra time</Button>
                <Button size="sm" variant="secondary" onClick={() => setAct({ kind: 'allow-reentry', reason: '', minutes: '' })}>Reset warnings</Button>
                <Button size="sm" variant="danger" onClick={() => setAct({ kind: 'force-submit', reason: '', minutes: '' })}>Submit now</Button>
              </>}
              {a.status === 'submitted' && canReopen && <Button size="sm" variant="secondary" onClick={() => setAct({ kind: 'reopen', reason: '', minutes: '' })}>Reopen</Button>}
            </div>
          </Card>
          <Card title="Timeline" pad={false}>
            <DataTable rows={tl.data.events} rowKey={(e: any) => e.server_at + e.kind} columns={[
              { key: 'server_at', label: 'When', render: (e: any) => <span className="whitespace-nowrap">{fmtDateTime(e.server_at)}</span> },
              { key: 'kind', label: 'Event', render: (e: any) => <span className={e.counted ? 'font-semibold text-status-red' : ''}>{e.kind.replace(/_/g, ' ')}{e.counted ? ' (warning)' : ''}</span> },
              { key: 'by', label: 'By', render: (e: any) => (e.by ? `${e.by}: ${e.reason}` : '') },
            ]} />
          </Card>
        </div>
      )}
      <Dialog open={!!act} onClose={() => setAct(null)} title={act ? LABEL[act.kind] : ''} footer={<Button variant={act?.kind === 'force-submit' ? 'danger' : 'primary'} busy={run.busy} disabled={(act?.reason.length ?? 0) < 3} onClick={() => run.run()}>Confirm</Button>}>
        {act && <div className="flex flex-col gap-4">
          {act.kind === 'extend' && <Field label="Minutes">{(id) => <Input id={id} type="number" value={act.minutes} onChange={(e) => setAct({ ...act, minutes: e.target.value })} />}</Field>}
          <Field label="Reason" hint="Recorded on the candidate's timeline and in the audit log.">{(id) => <Input id={id} value={act.reason} onChange={(e) => setAct({ ...act, reason: e.target.value })} />}</Field>
          <ErrorNote error={run.error} />
        </div>}
      </Dialog>
    </Drawer>
  );
}
