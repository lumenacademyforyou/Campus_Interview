import { useEffect, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { api, fileToUpload, openFile, useAction, useApi } from '../../../src/lib/api.ts';
import { fmtDate, fmtDateTime, fmtTime, inr, STAGE_LABEL, STAGE_TONE, trackLabel } from '../../../src/lib/format.ts';
import { Button, Card, cx, Dialog, Empty, ErrorNote, Field, Input, KV, Loading, Notice, PageHeader, Select, Tag, Textarea, useToast } from '../../../src/ui/kit.tsx';
import { TIMELINE } from '../../../../shared/types.ts';
import { check } from '../../../../shared/validate.ts';
import { enterFullscreen } from '../test/proctorGuard.ts';

const NEXT_LINK: Record<string, string> = { offer: '/offer', book_interview: '/interviews', interview: '/interviews', admit_card: '/admit-card', practice: '/practice', system_check: '/system-check' };
const OFF_PATH = ['ineligible', 'withdrawn', 'absent', 'not_shortlisted', 'rejected', 'waitlisted', 'declined', 'expired'];

export function Home() {
  const { data: me, error, loading, reload } = useApi<any>('/campus/me');
  const [withdraw, setWithdraw] = useState(false);
  const doWithdraw = useAction(async () => { await api('/campus/me/withdraw', { body: {} }); setWithdraw(false); reload(); });
  if (loading && !me) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const stage = me.registration.stage as string;
  const reached = new Set<string>(me.history.map((h: any) => h.to_stage));
  const next = me.nextAction;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={`Hello, ${me.candidate.name.split(' ')[0]}`} sub={<>{me.drive.name} · {trackLabel(me.registration.track, me.registration.language)}</>}
        actions={<div className="rounded-2xl border border-line bg-surface px-4 py-2 shadow-elev-1 sm:text-right"><div className="text-xs text-muted">Candidate ID</div><div className="font-mono text-xl font-semibold">{me.candidate.candidateId}</div></div>} />
      {next && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-accent-ink">Next step</div>
              <div className="mt-1 text-lg font-semibold">{next.label}</div>
              {next.detail && <div className="text-sm text-muted">{next.kind === 'interview' ? fmtDateTime(next.detail) : next.detail}</div>}
            </div>
            <Link to={NEXT_LINK[next.kind] ?? '/home'}><Button>Open</Button></Link>
          </div>
        </Card>
      )}
      <Card title="Your progress" actions={<Tag tone={STAGE_TONE[stage]}>{STAGE_LABEL[stage] ?? stage}</Tag>}>
        <ol className="flex flex-col gap-0 md:flex-row md:gap-0">
          {TIMELINE.map((t, i) => {
            const done = reached.has(t.stage) || (t.stage === 'interviewing' && reached.has('selected'));
            const current = t.stage === stage;
            return (
              <li key={t.stage} className="relative flex flex-1 items-center gap-3 py-1 md:flex-col md:items-start md:gap-2 md:py-0">
                {i < TIMELINE.length - 1 && <span aria-hidden className={cx('absolute left-[13px] top-8 h-[calc(100%-20px)] w-0.5 md:hidden', done ? 'bg-status-green' : 'bg-line')} />}
                <div className="flex items-center md:w-full">
                  <span className={cx('relative flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors', current ? 'bg-brand-600 text-white ring-4 ring-brand-100' : done ? 'bg-status-green text-surface' : 'bg-sunken text-muted')}>{done && !current ? '✓' : i + 1}</span>
                  {i < TIMELINE.length - 1 && <span className={cx('mx-1 hidden h-0.5 flex-1 md:block', done ? 'bg-status-green' : 'bg-line')} />}
                </div>
                <span className={cx('text-sm md:mt-1 md:text-xs', current ? 'font-semibold' : 'text-muted')}>{t.label}</span>
              </li>
            );
          })}
        </ol>
        {OFF_PATH.includes(stage) && <div className="mt-4"><Notice tone={stage === 'waitlisted' ? 'amber' : 'grey'}>{me.history.at(-1)?.reason ?? STAGE_LABEL[stage]}</Notice></div>}
        {stage === 'ineligible' && (
          <ul className="mt-3 list-disc pl-5 text-sm text-ink-soft">{(me.registration.eligibility ?? []).filter((r: any) => !r.pass).map((r: any) => <li key={r.rule}>{r.message}</li>)}</ul>
        )}
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Key dates">
          <ul className="flex flex-col gap-2 text-sm">{(me.drive.keyDates ?? []).map((k: any, i: number) => <li key={i} className="flex justify-between"><span>{k.label}</span><span className="font-medium">{fmtDate(k.date)}</span></li>)}</ul>
        </Card>
        <Card title="History">
          <ul className="flex flex-col gap-2 text-sm">
            {me.history.slice().reverse().map((h: any, i: number) => (
              <li key={i} className="flex justify-between gap-3"><span><Tag tone={STAGE_TONE[h.to_stage]}>{STAGE_LABEL[h.to_stage] ?? h.to_stage}</Tag> <span className="text-muted">{h.reason}</span></span><span className="whitespace-nowrap text-xs text-muted">{fmtDate(h.at)}</span></li>
            ))}
          </ul>
        </Card>
      </div>
      {!['withdrawn', 'accepted', 'declined', 'expired', 'rejected'].includes(stage) && (
        <div><Button variant="ghost" onClick={() => setWithdraw(true)}>Withdraw from this drive</Button></div>
      )}
      <Dialog open={withdraw} onClose={() => setWithdraw(false)} title="Withdraw from the drive?"
        footer={<><Button variant="secondary" onClick={() => setWithdraw(false)}>Keep my registration</Button><Button variant="danger" busy={doWithdraw.busy} onClick={() => doWithdraw.run()}>Withdraw</Button></>}>
        <p className="text-sm">You won’t be able to take the test or attend interviews in {me.drive.name}. Any interview bookings are cancelled. This can’t be undone.</p>
        <ErrorNote error={doWithdraw.error} />
      </Dialog>
    </div>
  );
}

export function Profile() {
  const me = useApi<any>('/campus/me');
  const drive = useApi<any>(me.data ? `/public/campus/drives/${me.data.drive.slug}` : null);
  const toast = useToast();
  const [edit, setEdit] = useState<any>(null);
  const [photo, setPhoto] = useState<File>();
  const [resume, setResume] = useState<File>();
  const errs = edit && {
    degree: check.required('Degree')(String(edit.degree ?? '')), passingYear: check.year(String(edit.passingYear ?? '')),
    aggregateValue: check.aggregate(edit.aggregateScale)(String(edit.aggregateValue ?? '')), activeBacklogs: check.backlogs(String(edit.activeBacklogs ?? '')),
    language: edit.track === 'technical' && !edit.language ? 'Choose a language' : null,
    photo: photo && (!['image/jpeg', 'image/png'].includes(photo.type) ? 'Upload a JPG or PNG' : photo.size > 500 * 1024 ? 'The photo must be 500 KB or smaller' : null),
    resume: resume && (resume.type !== 'application/pdf' ? 'Upload a PDF' : resume.size > 2 * 1024 * 1024 ? 'The resume must be 2 MB or smaller' : null),
  } as Record<string, string | null | undefined>;
  const save = useAction(async () => {
    const body = { ...edit, passingYear: Number(edit.passingYear), aggregateValue: Number(edit.aggregateValue), activeBacklogs: Number(edit.activeBacklogs), language: edit.track === 'technical' ? edit.language : null,
      ...(photo ? { photo: await fileToUpload(photo) } : {}), ...(resume ? { resume: await fileToUpload(resume) } : {}) };
    const r = await api<any>('/campus/me', { method: 'PATCH', body });
    toast(r.eligible ? 'Saved. You meet the criteria.' : 'Saved. With these details you are not eligible.', r.eligible ? 'green' : 'amber');
    setEdit(null);
    me.reload();
  });
  if (me.loading && !me.data) return <Loading />;
  if (me.error) return <ErrorNote error={me.error} retry={me.reload} />;
  const c = me.data.candidate, reg = me.data.registration, d = drive.data;
  const college = d?.colleges.find((x: any) => x.id === c.collegeId)?.name, dept = d?.departments.find((x: any) => x.id === c.departmentId)?.name;
  const set = (k: string) => (e: { target: { value: string } }) => setEdit((x: any) => ({ ...x, [k]: e.target.value }));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Profile" actions={me.data.editable && !edit && (
        <Button variant="secondary" onClick={() => setEdit({ collegeId: c.collegeId, departmentId: c.departmentId, degree: c.degree, passingYear: c.passingYear, aggregateValue: c.aggregateValue, aggregateScale: c.aggregateScale, activeBacklogs: c.activeBacklogs, track: reg.track, language: reg.language ?? '' })}>Edit details</Button>
      )} />
      {!me.data.editable && <Notice tone="grey">Your details are locked because registration has closed or your application has moved on. Contact your placement office to correct anything.</Notice>}
      <Card>
        <div className="flex flex-col gap-6 md:flex-row">
          {c.photoUrl && <img src={c.photoUrl} alt="" className="h-40 w-32 rounded-lg border border-line object-cover" />}
          {!edit ? (
            <KV items={[
              ['Candidate ID', <span className="font-mono">{c.candidateId}</span>], ['Name', c.name], ['Email', c.email], ['Mobile', c.mobile], ['Date of birth', fmtDate(c.dateOfBirth)],
              ['College', college], ['Department', dept], ['Degree', `${c.degree}, ${c.passingYear}`], ['Aggregate', `${c.aggregateValue}${c.aggregateScale === 'percent' ? '%' : ' CGPA'}`],
              ['Active backlogs', c.activeBacklogs], ['Track', trackLabel(reg.track, reg.language)], ['Resume', c.resumeUrl ? <a href={c.resumeUrl} target="_blank" rel="noreferrer" className="text-brand-700 underline">Open</a> : '—'],
            ]} />
          ) : d && (
            <form noValidate className="grid flex-1 gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!Object.values(errs).some(Boolean)) save.run(); }}>
              <Field label="College">{(id) => <Select id={id} value={edit.collegeId} onChange={set('collegeId')}>{d.colleges.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
              <Field label="Department">{(id) => <Select id={id} value={edit.departmentId} onChange={set('departmentId')}>{d.departments.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
              <Field label="Degree" error={errs?.degree}>{(id) => <Input id={id} value={edit.degree} onChange={set('degree')} />}</Field>
              <Field label="Year of passing" error={errs?.passingYear}>{(id) => <Input id={id} inputMode="numeric" maxLength={4} value={edit.passingYear} onChange={set('passingYear')} />}</Field>
              <Field label="Aggregate" error={errs?.aggregateValue}>{(id) => <Input id={id} inputMode="decimal" maxLength={6} value={edit.aggregateValue} onChange={set('aggregateValue')} />}</Field>
              <Field label="Scale">{(id) => <Select id={id} value={edit.aggregateScale} onChange={set('aggregateScale')}><option value="percent">Percentage</option><option value="cgpa10">CGPA (out of 10)</option></Select>}</Field>
              <Field label="Active backlogs" error={errs?.activeBacklogs}>{(id) => <Input id={id} inputMode="numeric" maxLength={2} value={edit.activeBacklogs} onChange={set('activeBacklogs')} />}</Field>
              <Field label="Track">{(id) => <Select id={id} value={edit.track} onChange={set('track')}>{d.tracks.map((t: any) => <option key={t.track} value={t.track}>{t.track === 'technical' ? 'Technical' : 'Marketing'}</option>)}</Select>}</Field>
              {edit.track === 'technical' && <Field label="Language" error={errs?.language}>{(id) => <Select id={id} value={edit.language} onChange={set('language')}><option value="">Choose…</option><option value="python">Python</option><option value="java">Java</option></Select>}</Field>}
              <Field label="New photo (optional)" error={errs?.photo}>{(id) => <Input id={id} type="file" accept="image/jpeg,image/png" className="pt-2" onChange={(e) => setPhoto(e.target.files?.[0])} />}</Field>
              <Field label="New resume (optional)" error={errs?.resume}>{(id) => <Input id={id} type="file" accept="application/pdf" className="pt-2" onChange={(e) => setResume(e.target.files?.[0])} />}</Field>
              <div className="flex items-end gap-2 sm:col-span-2">
                <Button type="submit" busy={save.busy} disabled={Object.values(errs).some(Boolean)}>Save</Button><Button type="button" variant="secondary" onClick={() => setEdit(null)}>Cancel</Button>
              </div>
              <div className="sm:col-span-2"><ErrorNote error={save.error} /></div>
            </form>
          )}
        </div>
      </Card>
    </div>
  );
}

export function AdmitCard() {
  const { data, error, loading, reload } = useApi<any>('/campus/me/admit-card');
  const dl = useAction(() => openFile('/campus/me/admit-card.pdf', 'admit-card.pdf'));
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  if (!data.issued) return <><PageHeader title="Admit card" /><Empty art="calendar" title="Your admit card isn’t ready yet 🎫">We’ll send it by email and SMS once your test session is scheduled.</Empty></>;
  const c = data.card;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Admit card" actions={<Button busy={dl.busy} onClick={() => dl.run()}>Download PDF</Button>} />
      <ErrorNote error={dl.error} />
      <Card>
        <div className="flex flex-col gap-6 md:flex-row">
          {data.photoUrl && <img src={data.photoUrl} alt="" className="h-40 w-32 rounded-lg border border-line object-cover" />}
          <div className="flex-1">
            <div className="text-sm text-muted">{c.tenantName} · {c.drive}</div>
            <div className="mt-1 text-xl font-semibold">{c.candidateName}</div>
            <div className="font-mono text-lg">{c.candidateCode}</div>
            <div className="mt-4"><KV items={[['Track', trackLabel(c.track, c.language)], ['Session', c.sessionName], ['Date', fmtDate(c.windowStart)], ['Report by', fmtTime(c.reportingAt)], ['Test window', `${fmtTime(c.windowStart)} – ${fmtTime(c.windowEnd)}`], ['Venue', c.venue], ['Card no.', c.serial]]} /></div>
          </div>
          <img src={data.qr} alt="Verification QR code" className="size-40 self-start" />
        </div>
      </Card>
      <Card title="On the day">
        <ul className="list-disc space-y-1 pl-5 text-sm">{c.instructions.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
        <p className="mt-4 text-sm">At the lab, sign in at <Link to="/test" className="text-brand-700 underline">{location.host}/campus/test</Link> with your Candidate ID, date of birth and the code the proctor reads out.</p>
      </Card>
    </div>
  );
}

export function SystemCheck() {
  const [res, setRes] = useState<{ label: string; ok: boolean | null; detail: string }[]>([]);
  const run = async () => {
    const out: typeof res = [];
    out.push({ label: 'Fullscreen supported', ok: !!document.documentElement.requestFullscreen, detail: 'The test runs in fullscreen.' });
    out.push({ label: 'Screen size', ok: screen.width >= 1280 && screen.height >= 720, detail: `${screen.width} × ${screen.height}. 1280 × 720 or larger is recommended.` });
    let storage = false;
    try { localStorage.setItem('x', '1'); localStorage.removeItem('x'); storage = true; } catch { /* blocked */ }
    out.push({ label: 'Local storage', ok: storage, detail: 'Keeps your answers safe if the connection drops.' });
    try {
      const t0 = performance.now();
      const h = await api<{ serverTime: number }>('/health');
      const ms = Math.round(performance.now() - t0);
      const skew = Math.round((h.serverTime - Date.now()) / 1000);
      out.push({ label: 'Connection', ok: ms < 1500, detail: `Server replied in ${ms} ms.` });
      out.push({ label: 'Clock', ok: Math.abs(skew) < 120, detail: Math.abs(skew) < 2 ? 'This computer’s clock matches the server.' : `This computer’s clock is ${Math.abs(skew)} s ${skew > 0 ? 'behind' : 'ahead'}. The test uses the server’s clock.` });
    } catch {
      out.push({ label: 'Connection', ok: false, detail: 'Could not reach the server.' });
    }
    out.push({ label: 'Browser', ok: /Chrome|Edg|Firefox/.test(navigator.userAgent), detail: 'Use a recent Chrome, Edge or Firefox.' });
    setRes(out);
  };
  useEffect(() => { run(); }, []);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="System check" sub="Run this on the computer you’ll use, if you can. Lab computers are checked by your college." actions={<Button variant="secondary" onClick={run}>Run again</Button>} />
      <Card>
        <ul className="flex flex-col gap-3">
          {res.map((r) => (
            <li key={r.label} className="flex items-start gap-3">
              <span className={cx('mt-0.5 flex size-5 items-center justify-center rounded-full text-xs text-surface', r.ok ? 'bg-status-green' : 'bg-status-red')}>{r.ok ? '✓' : '!'}</span>
              <div><div className="font-medium">{r.label}</div><div className="text-sm text-muted">{r.detail}</div></div>
            </li>
          ))}
        </ul>
        <div className="mt-6 flex gap-2">
          <Button variant="secondary" onClick={async () => { if (await enterFullscreen()) setTimeout(() => document.exitFullscreen().catch(() => {}), 2000); }}>Try fullscreen</Button>
          <Link to="/practice"><Button>Take the practice test</Button></Link>
        </div>
      </Card>
    </div>
  );
}

export function Notifications() {
  const { data, error, loading, reload } = useApi<any[]>('/campus/me/notifications');
  const ctx = useOutletContext<{ reloadNotes: () => void } | undefined>();
  useEffect(() => {
    if (data?.some((n) => !n.read_at)) api('/campus/me/notifications/read', { body: {} }).then(() => ctx?.reloadNotes());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Messages" />
      {!data?.length ? <Empty title="No messages yet 📭">You’re all caught up.</Empty> : data.map((n) => (
        <Card key={n.id} className={cx(!n.read_at && 'border-brand-200')}>
          <div className="flex justify-between gap-4"><div className="font-medium">{n.subject}</div><span className="whitespace-nowrap text-xs text-muted">{fmtDateTime(n.created_at)}</span></div>
          <p className="mt-1 whitespace-pre-wrap text-sm text-ink-soft">{n.body}</p>
          {n.link && <Link to={n.link.replace(/^\/campus/, '')} className="mt-2 inline-block text-sm text-brand-700">Open</Link>}
        </Card>
      ))}
    </div>
  );
}

export function Interviews() {
  const { data, error, loading, reload } = useApi<any>('/campus/me/interviews');
  const [round, setRound] = useState<any>(null);
  const toast = useToast();
  const slots = useApi<any[]>(round ? `/campus/me/interviews/${round.id}/slots` : null);
  const book = useAction(async (slotId: string) => { await api('/campus/me/bookings', { body: { slotId } }); toast('Booked. Check your messages for details.'); setRound(null); reload(); });
  const cancel = useAction(async (id: string) => { await api(`/campus/me/bookings/${id}`, { method: 'DELETE' }); toast('Booking cancelled', 'amber'); reload(); });
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  if (!data.rounds.length || !['shortlisted', 'interviewing', 'selected', 'rejected', 'waitlisted', 'offered', 'accepted', 'declined', 'expired'].includes(data.stage)) {
    return <><PageHeader title="Interviews" /><Empty art="people" title="No interviews yet 🤝">If you’re shortlisted after the test, you’ll book your interview slots here.</Empty></>;
  }
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Interviews" sub={`You can change a booking up to ${data.cutoffHours} hours before it starts.`} />
      <ErrorNote error={cancel.error} />
      {data.rounds.map((r: any) => (
        <Card key={r.id} title={r.name} actions={r.outcome ? <Tag tone={r.outcome === 'pass' ? 'green' : 'red'}>{r.outcome === 'pass' ? 'Cleared' : 'Not cleared'}</Tag> : r.booking ? <Tag tone={r.booking.status === 'no_show' ? 'amber' : 'blue'}>{r.booking.status === 'no_show' ? 'Missed' : r.booking.status === 'attended' ? 'Attended' : 'Booked'}</Tag> : null}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="text-sm">
              {r.booking && r.booking.status !== 'no_show' ? (
                <>
                  <div className="font-medium">{fmtDateTime(r.booking.startsAt)} – {fmtTime(r.booking.endsAt)}</div>
                  <div className="text-muted">{r.booking.mode === 'online' ? 'Online' : `In person${r.booking.room ? `, ${r.booking.room}` : ''}`} · {r.durationMinutes} min</div>
                  {r.booking.meetingUrl && <a href={r.booking.meetingUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-brand-700 underline">Join the meeting</a>}
                  {r.booking.mode === 'online' && !r.booking.meetingUrl && <div className="text-xs text-muted">The meeting link appears here 10 minutes before the start.</div>}
                </>
              ) : <span className="text-muted">{r.canBook ? 'Choose a time that suits you.' : r.outcome ? '' : 'Opens after the previous round.'}</span>}
            </div>
            <div className="flex gap-2">
              {r.booking?.status === 'booked' && <Button variant="secondary" size="sm" onClick={() => openFile(`/campus/me/bookings/${r.booking.id}.ics`, 'interview.ics')}>Add to calendar</Button>}
              {r.canReschedule && <Button variant="secondary" size="sm" onClick={() => setRound(r)}>Reschedule</Button>}
              {r.canReschedule && <Button variant="ghost" size="sm" busy={cancel.busy} onClick={() => cancel.run(r.booking.id)}>Cancel</Button>}
              {r.canBook && <Button size="sm" onClick={() => setRound(r)}>Book a slot</Button>}
            </div>
          </div>
        </Card>
      ))}
      <Dialog open={!!round} onClose={() => setRound(null)} title={`Choose a slot: ${round?.name ?? ''}`}>
        {slots.loading ? <Loading /> : !slots.data?.length ? <Empty art="calendar" title="No open slots right now 📅">New slots are added regularly. Check back soon.</Empty> : (
          <div className="grid gap-2 sm:grid-cols-2">
            {slots.data.map((s) => (
              <button key={s.id} disabled={book.busy} onClick={() => book.run(s.id)} className="rounded-lg border border-line p-3 text-left hover:border-brand-500">
                <div className="font-medium">{fmtDate(s.starts_at)}</div>
                <div className="text-sm text-muted">{fmtTime(s.starts_at)} – {fmtTime(s.ends_at)} · {s.mode === 'online' ? 'Online' : s.room ?? 'In person'}</div>
              </button>
            ))}
          </div>
        )}
        <div className="mt-3"><ErrorNote error={book.error} /></div>
      </Dialog>
    </div>
  );
}

export function Offer() {
  const { data, error, loading, reload } = useApi<any>('/campus/me/offer');
  const me = useApi<any>('/campus/me');
  const nav = useNavigate();
  const [accept, setAccept] = useState(false);
  const [decline, setDecline] = useState(false);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const doAccept = useAction(async () => { await api('/campus/me/offer/accept', { body: { typedName: typed, accept: true } }); setAccept(false); reload(); });
  const doDecline = useAction(async () => { await api('/campus/me/offer/decline', { body: { reason: reason || undefined } }); setDecline(false); reload(); });
  const pdf = useAction(() => openFile('/campus/me/offer.pdf', 'offer-letter.pdf'));
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const o = data.offer;
  if (!o) return <><PageHeader title="Offer" /><Empty art="search" title="No offer yet ✉️">If you’re selected, your offer letter will appear here.</Empty></>;
  const s = o.snapshot;
  const open = o.status === 'issued' && new Date(o.deadlineAt) > new Date();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={s.roleTitle} sub={`${s.company} · Offer ${s.number}${o.version > 1 ? ` (version ${o.version})` : ''}`}
        actions={o.status !== 'withdrawn' && <Button variant="secondary" busy={pdf.busy} onClick={() => pdf.run()}>Download letter</Button>} />
      {o.status === 'accepted' && <Notice tone="green">You accepted this offer on {fmtDateTime(o.respondedAt)}. Welcome aboard.</Notice>}
      {o.status === 'declined' && <Notice tone="grey">You declined this offer on {fmtDateTime(o.respondedAt)}.</Notice>}
      {o.status === 'withdrawn' && <Notice tone="red">This offer was withdrawn. {o.withdrawReason}</Notice>}
      {(o.status === 'expired' || (o.status === 'issued' && !open)) && <Notice tone="amber">The deadline to respond has passed.</Notice>}
      {open && <Notice tone="blue">Respond by {fmtDateTime(o.deadlineAt)}.</Notice>}
      <Card>
        <KV items={[['Candidate', `${s.candidateName} (${s.candidateCode})`], ['Annual CTC', inr(s.ctcAnnualPaise)], ['Location', s.location], ['Joining date', s.joiningDate ? fmtDate(s.joiningDate) : 'To be confirmed'], ['Probation', `${s.probationMonths} months`], ['Signed by', `${s.signatoryName}${s.signatoryTitle ? `, ${s.signatoryTitle}` : ''}`]]} />
        {s.breakup?.length > 0 && (
          <table className="mt-6 w-full max-w-md text-sm">
            <thead className="text-left text-xs uppercase text-muted"><tr><th className="py-1">Component</th><th className="text-right">Annual</th></tr></thead>
            <tbody>{s.breakup.map((b: any) => <tr key={b.component} className="border-t border-line"><td className="py-1.5">{b.component}</td><td className="text-right tabular-nums">{inr(b.annualPaise)}</td></tr>)}</tbody>
          </table>
        )}
        {s.terms && <p className="mt-6 whitespace-pre-wrap text-sm text-ink-soft">{s.terms}</p>}
      </Card>
      {open && (
        <div className="flex gap-2">
          <Button onClick={() => setAccept(true)}>Accept offer</Button>
          <Button variant="secondary" onClick={() => setDecline(true)}>Decline</Button>
        </div>
      )}
      <Dialog open={accept} onClose={() => setAccept(false)} title="Accept the offer"
        footer={<><Button variant="secondary" onClick={() => setAccept(false)}>Cancel</Button><Button busy={doAccept.busy} disabled={!typed.trim()} onClick={() => doAccept.run()}>Accept</Button></>}>
        <p className="mb-4 text-sm">Type your full name as registered ({me.data?.candidate.name}) to sign.</p>
        <Field label="Full name">{(id) => <Input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />}</Field>
        <div className="mt-3"><ErrorNote error={doAccept.error} /></div>
      </Dialog>
      <Dialog open={decline} onClose={() => setDecline(false)} title="Decline the offer"
        footer={<><Button variant="secondary" onClick={() => setDecline(false)}>Cancel</Button><Button variant="danger" busy={doDecline.busy} onClick={() => doDecline.run().then(() => nav('/offer'))}>Decline</Button></>}>
        <Field label="Reason (optional)">{(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <div className="mt-3"><ErrorNote error={doDecline.error} /></div>
      </Dialog>
    </div>
  );
}
