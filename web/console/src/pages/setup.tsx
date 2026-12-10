import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fileToUpload, useAction, useApi } from '../../../src/lib/api.ts';
import { DRIVE_STATUS_LABEL, fmtDateTime, fromLocalInput, STAGE_LABEL, toLocalInput } from '../../../src/lib/format.ts';
import { Button, Card, Checkbox, DataTable, Dialog, Drawer, ErrorNote, Field, Input, Loading, Notice, PageHeader, Select, StatTile, Tag, Textarea, useToast } from '../../../src/ui/kit.tsx';
import { check } from '../../../../shared/validate.ts';

/** A message only once something is typed, so empty forms don't open in red. */
const typed = (v: unknown, c: (s: string) => string | null) => (String(v ?? '') ? c(String(v)) : null);
const collegeErrs = (e: any) => ({
  code: /^[A-Z0-9]{3}$/.test(String(e.code ?? '').toUpperCase()) ? null : 'Three letters or digits',
  name: String(e.name ?? '').trim().length >= 3 ? null : 'Enter the college name',
  tpoEmail: typed(e.tpoEmail, check.email), tpoPhone: typed(e.tpoPhone, check.mobile),
});
const deptErrs = (e: any) => ({ code: /^\d{2}$/.test(String(e.code ?? '')) ? null : 'Two digits, like 01', name: String(e.name ?? '').trim().length >= 2 ? null : 'Enter the department name' });
const staffErrs = (e: any) => ({
  name: e.id ? null : check.name(e.name ?? ''), email: e.id ? null : check.email(e.email ?? ''),
  password: !e.id || e.password ? (String(e.password ?? '').length >= 8 ? null : 'At least 8 characters') : null,
  roles: e.roles?.length ? null : 'Choose at least one role',
});
const bad = (o: Record<string, string | null>) => Object.values(o).some(Boolean);
import { useConsole } from '../ctx.tsx';

export function Overview() {
  const { drive } = useConsole();
  const { data, error, loading, reload } = useApi<any>(drive ? `/campus/drives/${drive.id}/overview` : null);
  if (!drive) return <Notice>Create a drive to get started.</Notice>;
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const s = data.stages as Record<string, number>;
  const total = Object.values(s).reduce((a, b) => a + b, 0);
  const tiles: [string, number, string][] = [['Registered', total, 'how_to_reg'], ['Eligible', s.eligible ?? 0, 'verified'], ['Scheduled', s.scheduled ?? 0, 'event_available'], ['Tested', s.tested ?? 0, 'quiz'], ['Shortlisted', (s.shortlisted ?? 0) + (s.interviewing ?? 0), 'checklist'], ['Selected', s.selected ?? 0, 'task_alt'], ['Offered', s.offered ?? 0, 'send'], ['Accepted', s.accepted ?? 0, 'workspace_premium']];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={drive.name} sub={<>{DRIVE_STATUS_LABEL[drive.status]} · <a className="text-brand-700" href={`/campus/d/${drive.slug}`} target="_blank" rel="noreferrer">Public page</a></>} actions={<Button variant="secondary" onClick={reload}>Refresh</Button>} />
      {data.alerts.length > 0 && <div className="flex flex-col gap-2">{data.alerts.map((a: any, i: number) => <Notice key={i} tone={a.tone}>{a.text}</Notice>)}</div>}
      <div className="stagger grid grid-cols-2 gap-4 md:grid-cols-4">{tiles.map(([l, v, i]) => <StatTile key={l} label={l} value={v} icon={i} tone={l === 'Accepted' && v > 0 ? 'green' : undefined} />)}</div>
      <Card title="All stages" pad={false}>
        <div className="flex flex-wrap gap-2 p-4">{Object.entries(s).map(([k, v]) => <Tag key={k}>{STAGE_LABEL[k] ?? k}: {v}</Tag>)}</div>
      </Card>
      <Card title="Sessions today and tomorrow" pad={false}>
        <DataTable rows={data.sessions} rowKey={(r: any) => r.id} empty="No sessions in the next 36 hours"
          columns={[
            { key: 'name', label: 'Session' }, { key: 'window_start', label: 'Window', render: (r: any) => `${fmtDateTime(r.window_start)} – ${fmtDateTime(r.window_end)}` },
            { key: 'venue', label: 'Venue' }, { key: 'assigned', label: 'Assigned' }, { key: 'in_progress', label: 'In progress' }, { key: 'submitted', label: 'Submitted' },
            { key: 'proctors', label: 'Proctors', render: (r: any) => (r.proctors ? r.proctors : <Tag tone="red">None</Tag>) },
            { key: 'x', label: '', render: () => <Link to="/monitor" className="text-brand-700">Monitor</Link> },
          ]} />
      </Card>
    </div>
  );
}

// ---------- drives ----------
const progText = (ps: { degree: string; departments?: string[] }[]) => ps.map((p) => (p.departments?.length ? `${p.degree} | ${p.departments.join(',')}` : p.degree)).join('\n');
const progParse = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
  const [degree, deps] = l.split('|').map((x) => x.trim());
  return deps ? { degree, departments: deps.split(',').map((d) => d.trim()).filter(Boolean) } : { degree };
});

function DriveEditor({ drive, onClose, onSaved }: { drive: any | null; onClose: () => void; onSaved: () => void }) {
  const colleges = useApi<any[]>('/campus/colleges');
  const d = drive ?? {
    name: '', slug: '', description: '', roles: [{ title: 'Graduate Engineer Trainee', track: 'technical' }], ctcBand: '', locations: [], keyDates: [], registrationOpensAt: null, registrationClosesAt: null,
    eligibility: { passingYears: [new Date().getFullYear() + 1], programmes: { technical: [{ degree: 'B.E.' }, { degree: 'B.Tech' }], marketing: [{ degree: 'MBA' }] }, minPercent: 60, minCgpa: 6, maxActiveBacklogs: 0 },
    tracks: { technical: { enabled: true, languages: ['python', 'java'] }, marketing: { enabled: true } }, durationMinutes: 90, maxWarnings: 2, lateStartPolicy: 'full_time', practiceEnabled: true, rescheduleCutoffHours: 12,
    channels: { email: true, sms: false, whatsapp: false }, collegeIds: [],
  };
  const [f, setF] = useState({
    ...d, locationsText: (d.locations ?? []).join(', '), passingYearsText: d.eligibility.passingYears.join(', '), techProg: progText(d.eligibility.programmes.technical), mktProg: progText(d.eligibility.programmes.marketing),
    rolesText: (d.roles ?? []).map((r: any) => `${r.title}${r.track ? ` | ${r.track}` : ''}`).join('\n'), datesText: (d.keyDates ?? []).map((k: any) => `${k.label} | ${k.date}`).join('\n'),
  });
  const [logo, setLogo] = useState<File>();
  const toast = useToast();
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const save = useAction(async () => {
    const body = {
      name: f.name, slug: f.slug, description: f.description || null, ctcBand: f.ctcBand || null,
      roles: f.rolesText.split('\n').map((l: string) => l.trim()).filter(Boolean).map((l: string) => { const [title, track] = l.split('|').map((x) => x.trim()); return track ? { title, track } : { title }; }),
      locations: f.locationsText.split(',').map((x: string) => x.trim()).filter(Boolean),
      keyDates: f.datesText.split('\n').map((l: string) => l.trim()).filter(Boolean).map((l: string) => { const [label, date] = l.split('|').map((x) => x.trim()); return { label, date }; }),
      registrationOpensAt: f.registrationOpensAt ? new Date(f.registrationOpensAt).toISOString() : null, registrationClosesAt: f.registrationClosesAt ? new Date(f.registrationClosesAt).toISOString() : null,
      eligibility: { passingYears: f.passingYearsText.split(',').map((x: string) => Number(x.trim())).filter(Boolean), programmes: { technical: progParse(f.techProg), marketing: progParse(f.mktProg) }, minPercent: Number(f.eligibility.minPercent), minCgpa: Number(f.eligibility.minCgpa), maxActiveBacklogs: Number(f.eligibility.maxActiveBacklogs) },
      tracks: f.tracks, durationMinutes: Number(f.durationMinutes), maxWarnings: Number(f.maxWarnings), lateStartPolicy: f.lateStartPolicy, practiceEnabled: f.practiceEnabled, rescheduleCutoffHours: Number(f.rescheduleCutoffHours),
      channels: f.channels, collegeIds: f.collegeIds, ...(logo ? { logo: await fileToUpload(logo) } : {}),
    };
    await api(drive ? `/campus/drives/${drive.id}` : '/campus/drives', { method: drive ? 'PATCH' : 'POST', body });
    toast('Drive saved');
    onSaved();
  });
  const elig = f.eligibility;
  return (
    <Drawer open onClose={onClose} title={drive ? `Edit ${drive.name}` : 'New drive'}>
      <div className="flex flex-col gap-5">
        <Card title="Basics">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">{(id) => <Input id={id} value={f.name} onChange={(e) => set('name', e.target.value)} />}</Field>
            <Field label="Slug" hint="Used in the public link.">{(id) => <Input id={id} value={f.slug} onChange={(e) => set('slug', e.target.value.toLowerCase())} />}</Field>
            <Field label="Description" className="sm:col-span-2">{(id) => <Textarea id={id} value={f.description ?? ''} onChange={(e) => set('description', e.target.value)} />}</Field>
            <Field label="Roles" hint="One per line: Title | technical or marketing">{(id) => <Textarea id={id} value={f.rolesText} onChange={(e) => set('rolesText', e.target.value)} />}</Field>
            <Field label="Key dates" hint="One per line: Label | YYYY-MM-DD">{(id) => <Textarea id={id} value={f.datesText} onChange={(e) => set('datesText', e.target.value)} />}</Field>
            <Field label="CTC band">{(id) => <Input id={id} value={f.ctcBand ?? ''} onChange={(e) => set('ctcBand', e.target.value)} />}</Field>
            <Field label="Locations" hint="Comma separated">{(id) => <Input id={id} value={f.locationsText} onChange={(e) => set('locationsText', e.target.value)} />}</Field>
            <Field label="Registration opens">{(id) => <Input id={id} type="datetime-local" value={toLocalInput(f.registrationOpensAt)} onChange={(e) => set('registrationOpensAt', fromLocalInput(e.target.value))} />}</Field>
            <Field label="Registration closes">{(id) => <Input id={id} type="datetime-local" value={toLocalInput(f.registrationClosesAt)} onChange={(e) => set('registrationClosesAt', fromLocalInput(e.target.value))} />}</Field>
            <Field label="Logo (optional)">{(id) => <Input id={id} type="file" accept="image/png,image/jpeg" className="pt-2" onChange={(e) => setLogo(e.target.files?.[0])} />}</Field>
          </div>
        </Card>
        <Card title="Eligibility">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Passing years" hint="Comma separated">{(id) => <Input id={id} value={f.passingYearsText} onChange={(e) => set('passingYearsText', e.target.value)} />}</Field>
            <Field label="Max active backlogs">{(id) => <Input id={id} type="number" value={elig.maxActiveBacklogs} onChange={(e) => set('eligibility', { ...elig, maxActiveBacklogs: e.target.value })} />}</Field>
            <Field label="Minimum %">{(id) => <Input id={id} type="number" value={elig.minPercent} onChange={(e) => set('eligibility', { ...elig, minPercent: e.target.value })} />}</Field>
            <Field label="Minimum CGPA">{(id) => <Input id={id} type="number" step="0.1" value={elig.minCgpa} onChange={(e) => set('eligibility', { ...elig, minCgpa: e.target.value })} />}</Field>
            <Field label="Technical programmes" hint="One per line: Degree | department codes (optional)">{(id) => <Textarea id={id} value={f.techProg} onChange={(e) => set('techProg', e.target.value)} />}</Field>
            <Field label="Marketing programmes">{(id) => <Textarea id={id} value={f.mktProg} onChange={(e) => set('mktProg', e.target.value)} />}</Field>
          </div>
        </Card>
        <Card title="Tracks and test">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Checkbox label="Technical track" checked={f.tracks.technical.enabled} onChange={(e) => set('tracks', { ...f.tracks, technical: { ...f.tracks.technical, enabled: e.target.checked } })} />
              {(['python', 'java'] as const).map((l) => (
                <Checkbox key={l} label={l === 'python' ? 'Python' : 'Java'} checked={f.tracks.technical.languages.includes(l)}
                  onChange={(e) => set('tracks', { ...f.tracks, technical: { ...f.tracks.technical, languages: e.target.checked ? [...f.tracks.technical.languages, l] : f.tracks.technical.languages.filter((x: string) => x !== l) } })} />
              ))}
              <Checkbox label="Marketing track" checked={f.tracks.marketing.enabled} onChange={(e) => set('tracks', { ...f.tracks, marketing: { enabled: e.target.checked } })} />
              <Checkbox label="Practice test" checked={f.practiceEnabled} onChange={(e) => set('practiceEnabled', e.target.checked)} />
            </div>
            <div className="grid gap-3">
              <Field label="Duration (minutes)">{(id) => <Input id={id} type="number" value={f.durationMinutes} onChange={(e) => set('durationMinutes', e.target.value)} />}</Field>
              <Field label="Warnings before auto-submit">{(id) => <Input id={id} type="number" value={f.maxWarnings} onChange={(e) => set('maxWarnings', e.target.value)} />}</Field>
              <Field label="Late start">{(id) => <Select id={id} value={f.lateStartPolicy} onChange={(e) => set('lateStartPolicy', e.target.value)}><option value="full_time">Full time while the start is in the window</option><option value="window_end">Ends at the window end</option></Select>}</Field>
              <Field label="Reschedule cut-off (hours)">{(id) => <Input id={id} type="number" value={f.rescheduleCutoffHours} onChange={(e) => set('rescheduleCutoffHours', e.target.value)} />}</Field>
            </div>
            <div className="flex gap-4 sm:col-span-2">
              {(['email', 'sms', 'whatsapp'] as const).map((c) => <Checkbox key={c} label={c === 'sms' ? 'SMS' : c === 'whatsapp' ? 'WhatsApp' : 'Email'} checked={f.channels[c]} onChange={(e) => set('channels', { ...f.channels, [c]: e.target.checked })} />)}
            </div>
          </div>
        </Card>
        <Card title="Colleges">
          {colleges.loading ? <Loading /> : (
            <div className="grid gap-2 sm:grid-cols-2">
              {colleges.data?.filter((c) => c.active).map((c) => (
                <Checkbox key={c.id} label={`${c.name} (${c.code})`} checked={f.collegeIds.includes(c.id)} onChange={(e) => set('collegeIds', e.target.checked ? [...f.collegeIds, c.id] : f.collegeIds.filter((x: string) => x !== c.id))} />
              ))}
            </div>
          )}
        </Card>
        <ErrorNote error={save.error} />
        <div className="flex gap-2"><Button busy={save.busy} onClick={() => save.run()}>Save drive</Button><Button variant="secondary" onClick={onClose}>Cancel</Button></div>
      </div>
    </Drawer>
  );
}

export function Drives() {
  const { reloadDrives, setDriveId } = useConsole();
  const { data, error, loading, reload } = useApi<any[]>('/campus/drives');
  const [edit, setEdit] = useState<any | null | undefined>(undefined);
  const toast = useToast();
  const status = useAction(async (id: string, s: string) => { await api(`/campus/drives/${id}/status`, { body: { status: s } }); toast(`Status: ${DRIVE_STATUS_LABEL[s]}`); reload(); reloadDrives(); });
  const open = async (id: string) => setEdit(await api(`/campus/drives/${id}`));
  if (loading && !data) return <Loading />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Drives" actions={<Button onClick={() => setEdit(null)}>New drive</Button>} />
      <ErrorNote error={error ?? status.error} />
      <Card pad={false}>
        <DataTable rows={data ?? []} rowKey={(r) => r.id}
          columns={[
            { key: 'name', label: 'Drive', render: (r) => <button className="text-left font-medium text-brand-700" onClick={() => open(r.id)}>{r.name}</button> },
            { key: 'slug', label: 'Public link', render: (r) => <a className="text-brand-700" href={`/campus/d/${r.slug}`} target="_blank" rel="noreferrer">/d/{r.slug}</a> },
            { key: 'registrations', label: 'Registrations' },
            { key: 'registrationClosesAt', label: 'Closes', render: (r) => fmtDateTime(r.registrationClosesAt) },
            { key: 'status', label: 'Status', render: (r) => (
              <Select aria-label="Status" className="h-8 w-48" value={r.status} onChange={(e) => status.run(r.id, e.target.value)}>
                {Object.entries(DRIVE_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            ) },
            { key: 'x', label: '', render: (r) => <Button size="sm" variant="ghost" onClick={() => setDriveId(r.id)}>Switch to</Button> },
          ]} />
      </Card>
      {edit !== undefined && <DriveEditor drive={edit} onClose={() => setEdit(undefined)} onSaved={() => { setEdit(undefined); reload(); reloadDrives(); }} />}
    </div>
  );
}

// ---------- colleges ----------
const blankCollege = { code: '', name: '', city: '', state: '', tpoName: '', tpoEmail: '', tpoPhone: '', active: true };
export function Colleges() {
  const colleges = useApi<any[]>('/campus/colleges');
  const depts = useApi<any[]>('/campus/departments');
  const [edit, setEdit] = useState<any>(null);
  const [dept, setDept] = useState<any>(null);
  const [imp, setImp] = useState<{ csv: string; result?: any } | null>(null);
  const toast = useToast();
  const save = useAction(async () => {
    const { id, ...body } = edit;
    await api(id ? `/campus/colleges/${id}` : '/campus/colleges', { method: id ? 'PATCH' : 'POST', body });
    toast('College saved'); setEdit(null); colleges.reload();
  });
  const saveDept = useAction(async () => {
    await api(dept.id ? `/campus/departments/${dept.id}` : '/campus/departments', { method: dept.id ? 'PATCH' : 'POST', body: { code: dept.code, name: dept.name } });
    setDept(null); depts.reload();
  });
  const runImport = useAction(async (dryRun: boolean) => {
    const result = await api('/campus/colleges/import', { body: { csv: imp!.csv, dryRun } });
    if (!dryRun && !result.errors.length) { toast(`${result.created} colleges added`); setImp(null); colleges.reload(); } else setImp({ ...imp!, result });
  });
  const set = (k: string) => (e: { target: { value: string } }) => setEdit((x: any) => ({ ...x, [k]: e.target.value }));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Colleges and departments" actions={<><Button variant="secondary" onClick={() => setImp({ csv: 'code,name,city,state,tpo_name,tpo_email,tpo_phone\n' })}>Import CSV</Button><Button onClick={() => setEdit({ ...blankCollege })}>Add college</Button></>} />
      <Card pad={false}>
        {colleges.loading ? <Loading /> : (
          <DataTable rows={colleges.data ?? []} rowKey={(r) => r.id} onRow={(r) => setEdit({ ...r })}
            columns={[
              { key: 'code', label: 'Code', render: (r) => <span className="font-mono">{r.code}</span> }, { key: 'name', label: 'Name' }, { key: 'city', label: 'City' },
              { key: 'tpoName', label: 'Placement officer', render: (r) => <>{r.tpoName ?? '—'}<div className="text-xs text-muted">{r.tpoEmail}</div></> },
              { key: 'active', label: 'Status', render: (r) => <Tag tone={r.active ? 'green' : 'grey'}>{r.active ? 'Active' : 'Inactive'}</Tag> },
            ]} />
        )}
      </Card>
      <Card title="Departments" actions={<Button size="sm" variant="secondary" onClick={() => setDept({ code: '', name: '' })}>Add department</Button>} pad={false}>
        <DataTable rows={depts.data ?? []} rowKey={(r) => r.id} onRow={(r) => setDept({ ...r })} columns={[{ key: 'code', label: 'Code', render: (r) => <span className="font-mono">{r.code}</span> }, { key: 'name', label: 'Name' }]} />
      </Card>
      <Dialog open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit college' : 'Add college'} footer={<Button busy={save.busy} disabled={!edit || bad(collegeErrs(edit))} onClick={() => save.run()}>Save</Button>}>
        {edit && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Code" hint="Three characters; starts every Candidate ID." error={edit.code && collegeErrs(edit).code}>{(id) => <Input id={id} maxLength={3} className="font-mono uppercase" value={edit.code} onChange={set('code')} />}</Field>
            <Field label="Name">{(id) => <Input id={id} value={edit.name} onChange={set('name')} />}</Field>
            <Field label="City">{(id) => <Input id={id} value={edit.city ?? ''} onChange={set('city')} />}</Field>
            <Field label="State">{(id) => <Input id={id} value={edit.state ?? ''} onChange={set('state')} />}</Field>
            <Field label="Placement officer">{(id) => <Input id={id} value={edit.tpoName ?? ''} onChange={set('tpoName')} />}</Field>
            <Field label="Officer email" error={collegeErrs(edit).tpoEmail}>{(id) => <Input id={id} value={edit.tpoEmail ?? ''} onChange={set('tpoEmail')} />}</Field>
            <Field label="Officer phone" error={collegeErrs(edit).tpoPhone}>{(id) => <Input id={id} value={edit.tpoPhone ?? ''} onChange={set('tpoPhone')} />}</Field>
            <div className="flex items-end"><Checkbox label="Active" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /></div>
            <div className="sm:col-span-2"><ErrorNote error={save.error} /></div>
          </div>
        )}
      </Dialog>
      <Dialog open={!!dept} onClose={() => setDept(null)} title={dept?.id ? 'Edit department' : 'Add department'} footer={<Button busy={saveDept.busy} disabled={!dept || bad(deptErrs(dept))} onClick={() => saveDept.run()}>Save</Button>}>
        {dept && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Code" hint="Two digits" error={dept.code && deptErrs(dept).code}>{(id) => <Input id={id} inputMode="numeric" maxLength={2} value={dept.code} onChange={(e) => setDept({ ...dept, code: e.target.value.replace(/\D/g, '') })} />}</Field>
            <Field label="Name">{(id) => <Input id={id} value={dept.name} onChange={(e) => setDept({ ...dept, name: e.target.value })} />}</Field>
            <div className="sm:col-span-2"><ErrorNote error={saveDept.error} /></div>
          </div>
        )}
      </Dialog>
      <Dialog open={!!imp} onClose={() => setImp(null)} title="Import colleges" wide
        footer={<><Button variant="secondary" busy={runImport.busy} onClick={() => runImport.run(true)}>Check</Button><Button busy={runImport.busy} disabled={!imp?.result || imp.result.errors.length > 0} onClick={() => runImport.run(false)}>Import {imp?.result?.valid ?? ''}</Button></>}>
        {imp && (
          <div className="flex flex-col gap-3">
            <Input type="file" accept=".csv,text/csv" className="pt-2" onChange={async (e) => { const file = e.target.files?.[0]; if (file) setImp({ csv: await file.text() }); }} />
            <Textarea className="min-h-48 font-mono text-xs" value={imp.csv} onChange={(e) => setImp({ csv: e.target.value })} />
            {imp.result && (imp.result.errors.length ? (
              <Notice tone="red"><b>{imp.result.errors.length} rows have problems.</b><ul className="mt-1 list-disc pl-5">{imp.result.errors.slice(0, 20).map((x: any) => <li key={x.row}>Row {x.row}: {x.message}</li>)}</ul></Notice>
            ) : <Notice tone="green">{imp.result.valid} rows are ready to import.</Notice>)}
            <ErrorNote error={runImport.error} />
          </div>
        )}
      </Dialog>
    </div>
  );
}

// ---------- staff ----------
const ROLE_LABEL: Record<string, string> = { campus_admin: 'Recruitment admin', campus_coordinator: 'Drive coordinator', campus_proctor: 'Proctor', campus_interviewer: 'Interviewer', examiner: 'Question reviewer' };
export function Staff() {
  const { data, loading, reload } = useApi<any[]>('/campus/staff');
  const [edit, setEdit] = useState<any>(null);
  const toast = useToast();
  const save = useAction(async () => {
    const body = { roles: edit.roles, extraPermissions: edit.keyRead ? ['campus-key:read'] : [], ...(edit.password ? { password: edit.password } : {}) };
    if (edit.id) await api(`/campus/staff/${edit.id}`, { method: 'PATCH', body: { ...body, active: edit.active } });
    else await api('/campus/staff', { body: { ...body, name: edit.name, email: edit.email, password: edit.password } });
    toast('Saved'); setEdit(null); reload();
  });
  if (loading && !data) return <Loading />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Staff" sub="Answer keys are visible only to people with the confidential key permission." actions={<Button onClick={() => setEdit({ name: '', email: '', password: '', roles: [], keyRead: false, active: true })}>Add staff</Button>} />
      <Card pad={false}>
        <DataTable rows={data ?? []} rowKey={(r) => r.id} onRow={(r) => setEdit({ ...r, keyRead: r.extra_permissions.includes('campus-key:read'), password: '' })}
          columns={[
            { key: 'name', label: 'Name' }, { key: 'email', label: 'Email' },
            { key: 'roles', label: 'Roles', render: (r) => <div className="flex flex-wrap gap-1">{r.roles.map((x: string) => <Tag key={x} tone="brand">{ROLE_LABEL[x] ?? x}</Tag>)}{r.extra_permissions.includes('campus-key:read') && <Tag tone="violet">Key access</Tag>}</div> },
            { key: 'active', label: 'Status', render: (r) => <Tag tone={r.active ? 'green' : 'grey'}>{r.active ? 'Active' : 'Disabled'}</Tag> },
          ]} />
      </Card>
      <Dialog open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? edit.name : 'Add staff'} footer={<Button busy={save.busy} disabled={!edit || bad(staffErrs(edit))} onClick={() => save.run()}>Save</Button>}>
        {edit && (
          <div className="flex flex-col gap-4">
            {!edit.id && <>
              <Field label="Name" error={edit.name && staffErrs(edit).name}>{(id) => <Input id={id} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
              <Field label="Email" error={edit.email && staffErrs(edit).email}>{(id) => <Input id={id} type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} />}</Field>
            </>}
            <Field label={edit.id ? 'New password (optional)' : 'Password'} hint="At least 8 characters" error={edit.password && staffErrs(edit).password}>{(id) => <Input id={id} type="password" value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} />}</Field>
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-ink-soft">Roles</span>
              {Object.entries(ROLE_LABEL).map(([k, v]) => <Checkbox key={k} label={v} checked={edit.roles.includes(k)} onChange={(e) => setEdit({ ...edit, roles: e.target.checked ? [...edit.roles, k] : edit.roles.filter((x: string) => x !== k) })} />)}
            </div>
            <Checkbox label="Confidential answer-key access (campus-key:read)" checked={edit.keyRead} onChange={(e) => setEdit({ ...edit, keyRead: e.target.checked })} />
            {edit.id && <Checkbox label="Active" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />}
            <ErrorNote error={save.error} />
          </div>
        )}
      </Dialog>
    </div>
  );
}

export function Audit() {
  const [action, setAction] = useState('');
  const [offset, setOffset] = useState(0);
  const { data, loading } = useApi<any[]>(`/campus/audit?limit=100&offset=${offset}${action ? `&action=${encodeURIComponent(action)}` : ''}`);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Audit log" actions={<Input aria-label="Filter by action" placeholder="Action starts with… e.g. paper." className="w-64" value={action} onChange={(e) => { setAction(e.target.value); setOffset(0); }} />} />
      <Card pad={false}>
        {loading && !data ? <Loading /> : (
          <DataTable rows={data ?? []} rowKey={(r) => r.id}
            columns={[
              { key: 'at', label: 'When', render: (r) => <span className="whitespace-nowrap">{fmtDateTime(r.at)}</span> }, { key: 'actor', label: 'Who' },
              { key: 'action', label: 'Action', render: (r) => <span className="font-mono text-xs">{r.action}</span> }, { key: 'entity', label: 'On' },
              { key: 'detail', label: 'Detail', render: (r) => (r.detail && Object.keys(r.detail).length ? <span className="font-mono text-xs text-muted">{JSON.stringify(r.detail)}</span> : <span className="text-faint">—</span>) },
            ]} />
        )}
      </Card>
      <div className="flex gap-2">
        <Button variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 100))}>Newer</Button>
        <Button variant="secondary" disabled={(data?.length ?? 0) < 100} onClick={() => setOffset(offset + 100)}>Older</Button>
      </div>
    </div>
  );
}
