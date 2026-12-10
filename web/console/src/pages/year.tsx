import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, useAction, useApi } from '../../../src/lib/api.ts';
import { DRIVE_STATUS_LABEL, fmtDate } from '../../../src/lib/format.ts';
import { Button, Card, Checkbox, cx, DataTable, Dialog, Drawer, ErrorNote, Field, Icon, Input, Loading, Notice, PageHeader, Tabs, Tag, Textarea, useToast } from '../../../src/ui/kit.tsx';
import { useConsole, type Year } from '../ctx.tsx';

const STATUS: Record<Year['status'], { label: string; tone: 'blue' | 'green' | 'grey' }> = {
  planning: { label: 'Planning', tone: 'blue' }, active: { label: 'Active', tone: 'green' }, archived: { label: 'Archived', tone: 'grey' },
};
type Counts = { colleges: number; drives: number; publishedDrives: number; questions: number; papers: number; sessions: number; rounds: number; offerTemplates: number; proctors: number; interviewers: number; registrations: number; shortlistRuns: number; offers: number; accepted: number };
type Form = { name: string; startsOn: string; endsOn: string; targetHires: string; notes: string };
const yearErrs = (f: Form) => ({
  name: f.name.trim().length < 3 ? 'Name the year, such as Campus Hiring 2028' : null,
  startsOn: f.startsOn ? null : 'Choose the first day',
  endsOn: !f.endsOn ? 'Choose the last day' : f.startsOn && f.endsOn <= f.startsOn ? 'The year must end after it starts' : null,
  targetHires: f.targetHires && !(Number(f.targetHires) >= 1) ? 'A whole number above 0' : null,
});
const bad = (o: Record<string, string | null>) => Object.values(o).some(Boolean);
const body = (f: Form) => ({ name: f.name.trim(), startsOn: f.startsOn, endsOn: f.endsOn, targetHires: f.targetHires ? Number(f.targetHires) : null, notes: f.notes.trim() || null });

export function HiringYear() {
  const { years, year, setYearId, reloadYears, reloadDrives, allDrives } = useConsole();
  const [tab, setTab] = useState<'setup' | 'modules' | 'years'>('setup');
  const [wizard, setWizard] = useState(false);
  const [edit, setEdit] = useState<Form | null>(null);
  const toast = useToast();
  const setup = useApi<{ year: Year; counts: Counts }>(year ? `/campus/years/${year.id}/setup` : null, [year?.id, year?.drives]);
  const refresh = () => { reloadYears(); reloadDrives(); setup.reload(); };
  const switchTo = useAction(async (id: string) => { await api(`/campus/years/${id}/switch`, { body: {} }); toast('Now the current hiring year ✅'); refresh(); });
  const archive = useAction(async (id: string, archived: boolean) => { await api(`/campus/years/${id}/archive`, { body: { archived } }); toast(archived ? 'Year archived 🗄️' : 'Year reopened'); refresh(); });
  const save = useAction(async () => { await api(`/campus/years/${year!.id}`, { method: 'PATCH', body: body(edit!) }); toast('Saved ✅'); setEdit(null); refresh(); });

  if (!years.length) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Hiring year" sub="A hiring year groups the season's drives, from the first college invite to the last offer." />
        <Card><div className="flex flex-col items-center gap-3 py-8 text-center"><span className="text-4xl">🗓️</span><p className="font-medium">No hiring year yet</p><Button icon="add" onClick={() => setWizard(true)}>Start a hiring year</Button></div></Card>
        {wizard && <NewYear onClose={() => setWizard(false)} onDone={(id) => { setWizard(false); setYearId(id); refresh(); }} />}
      </div>
    );
  }
  const y = setup.data?.year ?? year!;
  const c = setup.data?.counts;
  const pct = y.targetHires ? Math.min(100, Math.round((y.accepted / y.targetHires) * 100)) : null;
  const days = Math.round((new Date(y.endsOn).getTime() - Date.now()) / 86400_000);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Hiring year" sub="Set up the season once, run it module by module, then close it and bring the next one forward."
        actions={<Button icon="add" onClick={() => setWizard(true)}>New hiring year</Button>} />

      <section className="relative overflow-hidden rounded-[28px] bg-navy-gradient p-6 text-on-navy shadow-elev-2">
        <div className="grid-dots absolute inset-0 opacity-60" aria-hidden />
        <div className="relative flex flex-wrap items-start gap-6">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-medium text-white">{STATUS[y.status].label}</span>
              {y.isCurrent && <span className="rounded-full bg-gold/25 px-2.5 py-0.5 text-xs font-medium text-white">⭐ Current year</span>}
            </div>
            <h2 className="mt-2 text-2xl font-semibold text-white">{y.name}</h2>
            <p className="text-sm text-on-navy-soft">{fmtDate(y.startsOn)} to {fmtDate(y.endsOn)}{y.status !== 'archived' && days > 0 ? ` · ${days} days left` : ''}</p>
            {y.notes && <p className="mt-2 max-w-xl text-sm text-on-navy-soft">{y.notes}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" icon="edit" onClick={() => setEdit({ name: y.name, startsOn: y.startsOn, endsOn: y.endsOn, targetHires: y.targetHires ? String(y.targetHires) : '', notes: y.notes ?? '' })}>Edit</Button>
              {!y.isCurrent && y.status !== 'archived' && <Button size="sm" variant="secondary" icon="swap_horiz" busy={switchTo.busy} onClick={() => switchTo.run(y.id)}>Make current</Button>}
              {y.status === 'archived'
                ? <Button size="sm" variant="secondary" icon="restart_alt" busy={archive.busy} onClick={() => archive.run(y.id, false)}>Reopen</Button>
                : !y.isCurrent && <Button size="sm" variant="secondary" icon="archive" busy={archive.busy} onClick={() => archive.run(y.id, true)}>Archive</Button>}
            </div>
            <div className="mt-2"><ErrorNote error={switchTo.error ?? archive.error} /></div>
          </div>
          <div className="grid w-full grid-cols-2 gap-2 sm:w-auto sm:grid-cols-4">
            {[['🚀', 'Drives', y.drives], ['🧑‍🎓', 'Registered', y.registrations], ['✉️', 'Offers', y.offers], ['🤝', 'Accepted', y.accepted]].map(([e, l, v]) => (
              <div key={l as string} className="rounded-2xl bg-white/10 px-4 py-3 backdrop-blur-sm"><div className="text-lg">{e}</div><div className="text-2xl font-semibold tabular-nums text-white">{v}</div><div className="text-xs text-on-navy-soft">{l}</div></div>
            ))}
          </div>
        </div>
        {pct !== null && (
          <div className="relative mt-5">
            <div className="flex justify-between text-xs text-on-navy-soft"><span>Hiring target</span><span><b className="text-white">{y.accepted}</b> of {y.targetHires} hires · {pct}%</span></div>
            <div className="mt-1.5 h-2 rounded-full bg-white/15"><div className="h-full rounded-full bg-gradient-to-r from-teal via-sky to-gold transition-[width] duration-700" style={{ width: `${pct}%` }} /></div>
          </div>
        )}
      </section>

      <Tabs tabs={[{ id: 'setup', label: 'Setup and SOP' }, { id: 'modules', label: 'Modules' }, { id: 'years', label: `All years (${years.length})` }]} value={tab} onChange={setTab} />
      {tab === 'setup' && (setup.loading && !c ? <Loading /> : setup.error ? <ErrorNote error={setup.error} retry={setup.reload} /> : <Setup c={c!} y={y} />)}
      {tab === 'modules' && <Modules c={c} />}
      {tab === 'years' && (
        <Card pad={false}>
          <DataTable rows={years} rowKey={(r) => r.id} onRow={(r) => { setYearId(r.id); setTab('setup'); }}
            columns={[
              { key: 'name', label: 'Year', render: (r) => <div><div className="font-medium">{r.name} {r.isCurrent && '⭐'}</div><div className="text-xs text-muted">{fmtDate(r.startsOn)} to {fmtDate(r.endsOn)}</div></div> },
              { key: 'status', label: 'Status', render: (r) => <Tag tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Tag> },
              { key: 'drives', label: 'Drives', render: (r) => `${r.drives}${r.openDrives ? ` (${r.openDrives} open)` : ''}` },
              { key: 'registrations', label: 'Registered' },
              { key: 'accepted', label: 'Hires', render: (r) => `${r.accepted}${r.targetHires ? ` / ${r.targetHires}` : ''}` },
              { key: 'x', label: '', render: (r) => r.id === y.id ? <Tag tone="brand">Viewing</Tag> : <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setYearId(r.id); setTab('setup'); }}>Open</Button> },
            ]} />
          <p className="border-t border-line px-4 py-2 text-xs text-muted">Opening a year switches every console page to its drives. Making a year current sets where new drives and the public site start.</p>
        </Card>
      )}

      {wizard && <NewYear from={y} drives={allDrives.filter((d) => d.yearId === y.id)} onClose={() => setWizard(false)} onDone={(id) => { setWizard(false); setYearId(id); refresh(); }} />}
      <Dialog open={!!edit} onClose={() => setEdit(null)} title={`Edit ${y.name}`} footer={<Button busy={save.busy} disabled={!edit || bad(yearErrs(edit))} onClick={() => save.run()}>Save</Button>}>
        {edit && <YearFields f={edit} set={setEdit} error={save.error} />}
      </Dialog>
    </div>
  );
}

function YearFields({ f, set, error }: { f: Form; set: (f: Form) => void; error?: unknown }) {
  const e = yearErrs(f);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Name" className="sm:col-span-2" error={e.name}>{(id) => <Input id={id} autoFocus value={f.name} onChange={(x) => set({ ...f, name: x.target.value })} />}</Field>
      <Field label="Starts on" error={e.startsOn}>{(id) => <Input id={id} type="date" value={f.startsOn} onChange={(x) => set({ ...f, startsOn: x.target.value })} />}</Field>
      <Field label="Ends on" error={e.endsOn}>{(id) => <Input id={id} type="date" value={f.endsOn} onChange={(x) => set({ ...f, endsOn: x.target.value })} />}</Field>
      <Field label="Hiring target" hint="Accepted offers you aim for; optional" error={e.targetHires}>{(id) => <Input id={id} inputMode="numeric" value={f.targetHires} onChange={(x) => set({ ...f, targetHires: x.target.value.replace(/\D/g, '') })} />}</Field>
      <Field label="Notes" className="sm:col-span-2" hint="The plan for the season, for everyone who opens this page">{(id) => <Textarea id={id} value={f.notes} maxLength={2000} onChange={(x) => set({ ...f, notes: x.target.value })} />}</Field>
      <div className="sm:col-span-2"><ErrorNote error={error as any} /></div>
    </div>
  );
}

/** The new-year wizard: details, what to bring forward from the year being viewed, then review. */
function NewYear({ from, drives = [], onClose, onDone }: { from?: Year; drives?: any[]; onClose: () => void; onDone: (id: string) => void }) {
  const next = (iso: string | undefined, add: number) => { const d = iso ? new Date(iso) : new Date(); d.setDate(d.getDate() + add); return d.toISOString().slice(0, 10); };
  const startsOn = from ? next(from.endsOn, 1) : `${new Date().getFullYear()}-06-01`;
  const endYear = Number(startsOn.slice(0, 4)) + 1;
  const [f, setF] = useState<Form>({ name: `Campus Hiring ${endYear}`, startsOn, endsOn: `${endYear}-05-31`, targetHires: from?.targetHires ? String(from.targetHires) : '', notes: '' });
  const [copy, setCopy] = useState<Set<string>>(new Set(drives.map((d) => d.id)));
  const [current, setCurrent] = useState(true);
  const [step, setStep] = useState(0);
  const toast = useToast();
  const create = useAction(async () => {
    const y = await api<Year>('/campus/years', { body: { ...body(f), copyDriveIds: [...copy], makeCurrent: current } });
    toast(`${y.name} is ready 🎉`);
    onDone(y.id);
  });
  const STEPS = ['Details', 'Bring forward', 'Review'];
  const errs = yearErrs(f);
  return (
    <Drawer open onClose={onClose} title="New hiring year 🗓️"
      footer={
        <div className="flex items-center gap-2">
          <ErrorNote error={create.error} />
          <Button variant="ghost" icon="arrow_back" disabled={step === 0} onClick={() => setStep(step - 1)}>Previous</Button>
          <span className="ml-auto text-xs text-muted">Step {step + 1} of {STEPS.length}</span>
          {step < STEPS.length - 1
            ? <Button icon="arrow_forward" disabled={step === 0 && bad(errs)} onClick={() => setStep(step + 1)}>Next</Button>
            : <Button icon="check" busy={create.busy} onClick={() => create.run()}>Create year</Button>}
        </div>
      }>
      <ol className="mb-5 flex gap-2">
        {STEPS.map((s, i) => (
          <li key={s} className={cx('flex flex-1 items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium', i === step ? 'border-brand-600 bg-brand-600 text-white' : i < step ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line text-muted')}>
            <span className="flex size-5 items-center justify-center rounded-full bg-white/20">{i < step ? '✓' : i + 1}</span>{s}
          </li>
        ))}
      </ol>
      {step === 0 && <Card title="The season"><form onSubmit={(e) => { e.preventDefault(); if (!bad(errs)) setStep(1); }}><YearFields f={f} set={setF} /><button hidden /></form></Card>}
      {step === 1 && (
        <Card title={from ? `Bring forward from ${from.name}` : 'Bring forward'}>
          {!drives.length ? <p className="text-sm text-muted">No drives to bring forward. You'll add drives under Drives once the year exists.</p> : (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-ink-soft">Each ticked drive is copied into the new year as a <b>draft</b>, renamed for {f.endsOn.slice(0, 4)}, with:</p>
              <ul className="grid gap-1 text-sm sm:grid-cols-2">
                {['✅ Colleges invited', '✅ Eligibility and tracks', '✅ Test settings and channels', '✅ Interview rounds and rubrics', '✅ Offer templates and letters', '⛔ Not registrations, papers, sessions or results'].map((x) => <li key={x}>{x}</li>)}
              </ul>
              <div className="flex flex-col gap-2 rounded-2xl border border-line p-3">
                {drives.map((d) => <Checkbox key={d.id} label={`${d.name} · ${DRIVE_STATUS_LABEL[d.status]}`} checked={copy.has(d.id)} onChange={(e) => { const n = new Set(copy); e.target.checked ? n.add(d.id) : n.delete(d.id); setCopy(n); }} />)}
              </div>
              <Notice tone="blue">Key dates and registration windows are left empty, so nothing opens by accident. Set them on each drive, then publish.</Notice>
            </div>
          )}
        </Card>
      )}
      {step === 2 && (
        <Card title="Review">
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted">Name</dt><dd className="font-medium">{f.name}</dd>
            <dt className="text-muted">Season</dt><dd>{fmtDate(f.startsOn)} to {fmtDate(f.endsOn)}</dd>
            <dt className="text-muted">Target</dt><dd>{f.targetHires ? `${f.targetHires} hires` : 'None set'}</dd>
            <dt className="text-muted">Drives</dt><dd>{copy.size ? `${copy.size} drive${copy.size === 1 ? '' : 's'} brought forward as draft${copy.size === 1 ? '' : 's'}` : 'Starts empty'}</dd>
          </dl>
          <div className="mt-4 rounded-2xl bg-sunken p-3"><Checkbox label="Make it the current year (new drives go here; the old year stays open until you archive it)" checked={current} onChange={(e) => setCurrent(e.target.checked)} /></div>
        </Card>
      )}
    </Drawer>
  );
}

type Step = { title: string; detail: string; done: boolean; to: string; action: string };
function Setup({ c, y }: { c: Counts; y: Year }) {
  const nav = useNavigate();
  const steps: Step[] = [
    { title: 'Hiring year dates and target', detail: `${fmtDate(y.startsOn)} to ${fmtDate(y.endsOn)}${y.targetHires ? ` · ${y.targetHires} hires` : ''}`, done: !!y.targetHires, to: '/year', action: 'Edit above' },
    { title: 'Colleges invited', detail: `${c.colleges} college${c.colleges === 1 ? '' : 's'} on this year's drives`, done: c.colleges > 0, to: '/colleges', action: 'Open colleges' },
    { title: 'Drives created and published', detail: `${c.drives} drive${c.drives === 1 ? '' : 's'}, ${c.publishedDrives} published`, done: c.publishedDrives > 0, to: '/drives', action: 'Open drives' },
    { title: 'Question bank ready', detail: `${c.questions} approved questions`, done: c.questions >= 70, to: '/questions', action: 'Open questions' },
    { title: 'Papers generated and approved', detail: `${c.papers} approved paper${c.papers === 1 ? '' : 's'}`, done: c.papers > 0, to: '/papers', action: 'Open papers' },
    { title: 'Test sessions scheduled', detail: `${c.sessions} session${c.sessions === 1 ? '' : 's'}`, done: c.sessions > 0, to: '/sessions', action: 'Open sessions' },
    { title: 'Proctors and interviewers on the team', detail: `${c.proctors} proctor${c.proctors === 1 ? '' : 's'}, ${c.interviewers} interviewer${c.interviewers === 1 ? '' : 's'}`, done: c.proctors > 0 && c.interviewers > 0, to: '/staff', action: 'Open staff' },
    { title: 'Interview rounds and rubrics', detail: `${c.rounds} round${c.rounds === 1 ? '' : 's'}`, done: c.rounds > 0, to: '/interviews', action: 'Open interview setup' },
    { title: 'Offer templates and letters', detail: `${c.offerTemplates} template${c.offerTemplates === 1 ? '' : 's'}`, done: c.offerTemplates > 0, to: '/offers', action: 'Open offers' },
  ];
  const done = steps.filter((s) => s.done).length;
  const b = (x: string) => <b className="text-ink">{x}</b>;
  const sop: { title: string; emoji: string; steps: ReactNode[] }[] = [
    { title: 'Before the season opens', emoji: '🧭', steps: [
      <>The super admin starts the year under {b('Hiring year')} with {b('New hiring year')}, bringing last year's drives forward as drafts, and sets the hiring target.</>,
      <>The coordinator checks each college's placement officer under {b('Colleges')} and adds new colleges with {b('Add college')}.</>,
      <>Each drive is opened under {b('Drives')}: roles, eligibility, tracks, key dates and the registration window, then its status is set to {b('Registration open')}.</>,
      <>The question reviewer approves at least 70 questions per pattern under {b('Question bank')}; keys reach the system only through the import.</>,
    ] },
    { title: 'While registration is open', emoji: '📝', steps: [
      <>Candidates register from the drive's public link and verify their mobile; the coordinator watches numbers under {b('Overview')} and {b('Candidates')}.</>,
      <>Papers are generated and approved under {b('Papers')}; a paper locks when its first session starts.</>,
      <>Test sessions are scheduled under {b('Sessions')}, with a proctor named for each lab, and admit cards go out.</>,
    ] },
    { title: 'Test day', emoji: '🛡️', steps: [
      <>Proctors open {b('Live monitor')}, read out the session code and watch for violations; a third violation submits the attempt.</>,
      <>When the window ends, open attempts submit on their own; the coordinator checks {b('Results')} the same day.</>,
    ] },
    { title: 'Shortlisting and interviews', emoji: '🤝', steps: [
      <>The coordinator previews a rule under {b('Shortlist')} (the ✨ Recommended preset is a good start), fixes edge cases by hand, applies, and publishes to candidates.</>,
      <>Slots and panels are set under {b('Interview setup')}; interviewers score under {b('My interviews')} against the rubric.</>,
      <>Decisions are made under {b('Decisions')} once every panel has scored.</>,
    ] },
    { title: 'Offers', emoji: '✉️', steps: [
      <>The offer letter is designed once per template with {b('Design letter')} under {b('Offers')}, then issued to selected candidates.</>,
      <>Accepted offers count toward the hiring target above; expired offers can be reissued.</>,
    ] },
    { title: 'Closing the year', emoji: '🗄️', steps: [
      <>Each drive is set to {b('Closed')} under {b('Drives')} once offers are settled; {b('Reports')} keeps the funnel and college results for the record.</>,
      <>The next year is started with {b('New hiring year')} and made current; this year is then {b('Archive')}d from the banner above.</>,
    ] },
  ];
  return (
    <div className="flex flex-col gap-4">
      <Card title="Before you start ✅" actions={<Tag tone={done === steps.length ? 'green' : 'amber'}>{`${done} of ${steps.length} done`}</Tag>}>
        <ol className="stagger grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {steps.map((s, i) => (
            <li key={s.title} className="flex items-start justify-between gap-3 rounded-2xl border border-line bg-canvas/60 p-3">
              <span className="min-w-0">
                <span className="text-[11px] font-bold tracking-wider text-accent-ink">STEP {i + 1}</span>
                <span className="block font-semibold">{s.title}</span>
                <span className="block text-xs text-muted">{s.detail}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1.5">
                <Tag tone={s.done ? 'green' : 'amber'}>{s.done ? 'Done' : 'To do'}</Tag>
                {s.to !== '/year' && <Button size="sm" variant="tonal" onClick={() => nav(s.to)}>{s.action}</Button>}
              </span>
            </li>
          ))}
        </ol>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        {sop.map((sec) => (
          <Card key={sec.title} title={<span>{sec.emoji} {sec.title}</span>}>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-soft marker:font-semibold marker:text-brand-600">{sec.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
          </Card>
        ))}
      </div>
    </div>
  );
}

function Modules({ c }: { c?: Counts }) {
  const nav = useNavigate();
  const { can } = useConsole();
  const n = (v?: number) => (v === undefined ? '…' : v);
  const mods = [
    { to: '/colleges', icon: 'school', emoji: '🏫', title: 'Colleges', text: 'Invited colleges and their placement officers', stat: `${n(c?.colleges)} invited`, perm: 'campus:manage' },
    { to: '/drives', icon: 'route', emoji: '🚀', title: 'Drives', text: 'Roles, eligibility, windows and the public page', stat: `${n(c?.drives)} drive${c?.drives === 1 ? '' : 's'}`, perm: 'campus:manage' },
    { to: '/candidates', icon: 'groups', emoji: '🧑‍🎓', title: 'Candidates', text: 'Everyone registered, their stage and documents', stat: `${n(c?.registrations)} registered`, perm: 'campus-candidate:read' },
    { to: '/questions', icon: 'quiz', emoji: '📚', title: 'Question bank', text: 'Reviewed questions by pattern and section', stat: `${n(c?.questions)} approved`, perm: 'question:read' },
    { to: '/papers', icon: 'description', emoji: '📄', title: 'Papers', text: 'Generated and approved test papers', stat: `${n(c?.papers)} approved`, perm: 'paper:generate' },
    { to: '/sessions', icon: 'schedule', emoji: '🗓️', title: 'Sessions', text: 'Lab slots, proctors and admit cards', stat: `${n(c?.sessions)} scheduled`, perm: 'campus:manage' },
    { to: '/monitor', icon: 'monitoring', emoji: '🛰️', title: 'Live monitor', text: 'Test day: every screen, warning and submit', stat: 'Test day', perm: 'campus-test:proctor' },
    { to: '/results', icon: 'grade', emoji: '🏅', title: 'Results', text: 'Scores, ranks and every answer paper', stat: 'After the test', perm: 'campus-result:read' },
    { to: '/shortlist', icon: 'checklist', emoji: '✨', title: 'Shortlist', text: 'Presets, tiers and hand picks', stat: `${n(c?.shortlistRuns)} runs`, perm: 'campus-shortlist:manage' },
    { to: '/interviews', icon: 'co_present', emoji: '🤝', title: 'Interviews', text: 'Rounds, rubrics, slots and panels', stat: `${n(c?.rounds)} rounds`, perm: 'campus-interview:manage' },
    { to: '/offers', icon: 'workspace_premium', emoji: '✉️', title: 'Offers', text: 'Templates, letters and responses', stat: `${n(c?.offers)} issued · ${n(c?.accepted)} accepted`, perm: 'campus-offer:issue' },
    { to: '/reports', icon: 'insights', emoji: '📊', title: 'Reports', text: 'Funnel, colleges and score distributions', stat: 'Any time', perm: 'campus-result:read' },
  ].filter((m) => can(m.perm));
  return (
    <div className="stagger grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {mods.map((m) => (
        <button key={m.to} type="button" onClick={() => nav(m.to)}
          className="group flex items-start gap-3 rounded-[24px] border border-line bg-surface p-4 text-left shadow-elev-1 transition-all duration-300 hover:-translate-y-0.5 hover:border-brand-400 hover:shadow-elev-2">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-white shadow-glow transition-transform group-hover:scale-110"><Icon name={m.icon} /></span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 font-semibold">{m.title} <span aria-hidden>{m.emoji}</span></span>
            <span className="block text-xs text-muted">{m.text}</span>
            <span className="mt-2 inline-block rounded-full bg-sunken px-2.5 py-0.5 text-xs font-medium text-ink-soft">{m.stat}</span>
          </span>
          <Icon name="chevron_right" className="self-center text-muted transition-transform group-hover:translate-x-1" />
        </button>
      ))}
    </div>
  );
}
