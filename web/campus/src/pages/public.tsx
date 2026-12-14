import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, fileToUpload, setToken, useAction, useApi } from '../../../src/lib/api.ts';
import { fmtDate, fmtDateTime } from '../../../src/lib/format.ts';
import { check } from '../../../../shared/validate.ts';
import { Button, Card, Checkbox, cx, ErrorNote, Field, Input, KV, Loading, Notice, Select, Tag, ThemeToggle, Wordmark, Icon, HistoryNav } from '../../../src/ui/kit.tsx';

export const Shell = ({ children, narrow }: { children: React.ReactNode; narrow?: boolean }) => (
  <div className="relative min-h-full overflow-hidden">
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-brand-50 to-transparent" />
    <div aria-hidden className="pointer-events-none absolute -right-32 -top-32 size-96 animate-float text-teal/15 soft-glow" />
    <header className="sticky top-0 z-20 border-b border-line bg-canvas/75 backdrop-blur-xl">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-1">
          <a href="/" className="shrink-0"><Wordmark app="Campus" className="h-9" /></a>
          <HistoryNav className="ml-1" />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <a href="/console/login" className="hidden rounded-full px-3 py-1.5 text-sm text-ink-soft hover:bg-sunken sm:inline">Staff sign-in</a>
          <ThemeToggle />
          <Link to="/sign-in"><Button size="sm" variant="tonal" icon="login">Sign in</Button></Link>
        </div>
      </div>
    </header>
    <main className={cx('relative mx-auto animate-fade-up px-4 py-8 sm:py-12', narrow ? 'max-w-xl' : 'max-w-5xl')}>{children}</main>
  </div>
);

export function DrivePage() {
  const { slug } = useParams();
  const { data: d, error, loading, reload } = useApi<any>(`/public/campus/drives/${slug}`);
  if (loading) return <Shell><Loading /></Shell>;
  if (error || !d) return <Shell><ErrorNote error={error ?? 'Drive not found'} retry={reload} /></Shell>;
  return (
    <Shell>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold uppercase tracking-wider text-accent-ink">{d.tenant.name}</p>
            <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl"><span className="text-brand-gradient">{d.name}</span></h1>
            <p className="mt-2 max-w-2xl text-ink-soft">{d.description}</p>
          </div>
          <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-end">
            {d.registrationOpen ? <Link to="register"><Button size="lg" icon="how_to_reg" className="w-full">Register</Button></Link> : <Tag tone="amber">Registration is closed</Tag>}
            {d.registrationClosesAt && <span className="text-xs text-muted">Closes {fmtDateTime(d.registrationClosesAt)}</span>}
            <Link to="/sign-in" className="text-sm text-brand-700">Already registered? Sign in</Link>
          </div>
        </div>
        <div className="stagger grid gap-4 md:grid-cols-3">
          <Card title="Roles">
            <ul className="flex flex-col gap-2 text-sm">{(d.roles ?? []).map((r: any, i: number) => <li key={i}><span className="font-medium">{r.title}</span> <span className="text-muted">· {r.track}</span></li>)}</ul>
            <div className="mt-3 text-sm text-muted">{d.ctcBand} · {(d.locations ?? []).join(', ')}</div>
          </Card>
          <Card title="Key dates">
            <ul className="flex flex-col gap-2 text-sm">{(d.keyDates ?? []).map((k: any, i: number) => <li key={i} className="flex justify-between gap-2"><span>{k.label}</span><span className="font-medium">{fmtDate(k.date)}</span></li>)}</ul>
          </Card>
          <Card title="Who can apply">
            <ul className="flex flex-col gap-1.5 text-sm">
              <li>Passing year {d.eligibility.passingYears.join(' or ')}</li>
              <li>At least {d.eligibility.minPercent}% or CGPA {d.eligibility.minCgpa}</li>
              <li>{d.eligibility.maxActiveBacklogs === 0 ? 'No active backlogs' : `At most ${d.eligibility.maxActiveBacklogs} active backlogs`}</li>
              <li className="text-xs text-muted">{d.cgpaRule}</li>
            </ul>
          </Card>
        </div>
        <Card title="The online test">
          <p className="mb-4 text-sm text-ink-soft">{d.durationMinutes} minutes, 70 questions, 120 marks, no negative marking. Proctored in fullscreen at your college lab. {d.practiceEnabled && 'A practice test opens once you register.'}</p>
          <div className="grid gap-4 md:grid-cols-2">
            {d.tracks.flatMap((t: any) => t.patterns).map((p: any) => (
              <div key={p.code} className="rounded-lg border border-line p-4">
                <div className="mb-2 font-medium">{p.name}</div>
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted"><tr><th className="py-1 pr-3">Section</th><th className="pr-3 text-right">Questions</th><th className="text-right">Marks</th></tr></thead>
                  <tbody>{p.sections.map((s: any) => <tr key={s.id} className="border-t border-line"><td className="py-1 pr-3">{s.name}</td><td className="pr-3 text-right">{s.questions}</td><td className="text-right">{s.marks}</td></tr>)}</tbody>
                </table>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Participating colleges">
          <div className="flex flex-wrap gap-2">{d.colleges.map((c: any) => <Tag key={c.id}>{c.name}{c.city ? `, ${c.city}` : ''}</Tag>)}</div>
        </Card>
      </div>
    </Shell>
  );
}

// ---------- registration wizard ----------
const STEPS = ['Mobile', 'About you', 'Education', 'Track & documents', 'Review'];
type Draft = {
  mobile: string; otpToken: string; fullName: string; email: string; dateOfBirth: string; gender: string; collegeId: string; departmentId: string; degree: string;
  passingYear: string; aggregateValue: string; aggregateScale: 'percent' | 'cgpa10'; activeBacklogs: string; track: 'technical' | 'marketing' | ''; language: 'python' | 'java' | '';
  dataUse: boolean; communications: boolean;
};
const blank: Draft = { mobile: '', otpToken: '', fullName: '', email: '', dateOfBirth: '', gender: '', collegeId: '', departmentId: '', degree: '', passingYear: '', aggregateValue: '', aggregateScale: 'percent', activeBacklogs: '0', track: '', language: '', dataUse: false, communications: true };
type Problem = { code: string; message: string; field: string };
const fileErr = (file: File | undefined, kind: 'resume' | 'photo') => {
  if (!file) return kind === 'resume' ? 'Add your resume' : 'Add your photo';
  if (kind === 'resume') return file.type !== 'application/pdf' ? 'Upload a PDF' : file.size > 2 * 1024 * 1024 ? 'The resume must be 2 MB or smaller' : null;
  return !['image/jpeg', 'image/png'].includes(file.type) ? 'Upload a JPG or PNG' : file.size > 500 * 1024 ? 'The photo must be 500 KB or smaller' : null;
};
const STEP_OF: Record<string, number> = { mobile: 0, fullName: 1, email: 1, dateOfBirth: 1 };

export function Register() {
  const { slug } = useParams();
  const nav = useNavigate();
  const drive = useApi<any>(`/public/campus/drives/${slug}`);
  const draftKey = `campus-reg-draft:${slug}`;
  const [f, setF] = useState<Draft>(() => ({ ...blank, ...JSON.parse(sessionStorage.getItem(draftKey) ?? '{}') }));
  const [step, setStep] = useState(f.otpToken ? 1 : 0);
  const [files, setFiles] = useState<{ resume?: File; photo?: File }>({});
  const [otpSent, setOtpSent] = useState<{ devCode?: string } | null>(null);
  const [code, setCode] = useState('');
  const [tried, setTried] = useState<number | null>(null); // the step whose Continue was pressed with gaps
  const [problem, setProblem] = useState<Problem | null>(null); // the mobile or email can't be used
  const [elig, setElig] = useState<{ eligible: boolean; results: { rule: string; pass: boolean; message: string }[] } | null>(null);
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => {
    setF((x) => ({ ...x, [k]: e.target.value }));
    if (problem?.field === k) setProblem(null);
  };
  useEffect(() => sessionStorage.setItem(draftKey, JSON.stringify(f)), [f, draftKey]);

  const d = drive.data;
  const academic = useMemo(() => (f.collegeId && f.departmentId && f.degree && !check.year(f.passingYear) && !check.aggregate(f.aggregateScale)(f.aggregateValue) && f.track
    ? { driveSlug: slug, collegeId: f.collegeId, departmentId: f.departmentId, degree: f.degree, passingYear: Number(f.passingYear), aggregateValue: Number(f.aggregateValue), aggregateScale: f.aggregateScale, activeBacklogs: Number(f.activeBacklogs || 0), track: f.track, language: f.track === 'technical' ? f.language || null : null }
    : null), [f, slug]);
  useEffect(() => {
    if (!academic) return setElig(null);
    const t = setTimeout(() => api('/public/campus/eligibility', { body: academic }).then(setElig).catch(() => setElig(null)), 400);
    return () => clearTimeout(t);
  }, [academic]);

  const sendOtp = useAction(async () => { setProblem(null); setCode(''); setOtpSent(await api('/public/campus/registrations/otp', { body: { driveSlug: slug, mobile: f.mobile } })); });
  const verifyOtp = useAction(async () => {
    const r = await api<{ otpToken: string; problem: Problem | null }>('/public/campus/registrations/otp/verify', { body: { mobile: f.mobile, code, driveSlug: slug } });
    if (r.problem) return setProblem(r.problem);
    setF((x) => ({ ...x, otpToken: r.otpToken }));
    setStep(1);
  });
  const checkIdentity = useAction(async () => {
    const r = await api<{ problem: Problem | null }>('/public/campus/registrations/check', { body: { driveSlug: slug, otpToken: f.otpToken, email: f.email.trim() } });
    if (r.problem) return setProblem(r.problem);
    setStep(2);
  });
  const submit = useAction(async () => {
    const body = { ...academic, driveSlug: slug, otpToken: f.otpToken, fullName: f.fullName.trim(), email: f.email.trim(), mobile: f.mobile, dateOfBirth: f.dateOfBirth, gender: f.gender || null,
      resume: await fileToUpload(files.resume!), photo: await fileToUpload(files.photo!), consents: { dataUse: f.dataUse, communications: f.communications } };
    try {
      const r = await api<any>('/public/campus/registrations', { body });
      sessionStorage.removeItem(draftKey);
      nav('/registered', { state: { ...r, drive: d?.name } });
    } catch (e: any) {
      // Send the person back to the step with the field the server refused.
      const field = e?.detail?.field as string | undefined;
      if (field && field in STEP_OF) { setProblem({ code: e.code, message: e.message, field }); setStep(STEP_OF[field]); return; }
      if (e?.code === 'otp_required') { setF((x) => ({ ...x, otpToken: '' })); setOtpSent(null); setStep(0); }
      throw e;
    }
  });

  if (drive.loading) return <Shell narrow><Loading /></Shell>;
  if (!d) return <Shell narrow><ErrorNote error={drive.error ?? 'Drive not found'} /></Shell>;
  if (!d.registrationOpen) return <Shell narrow><Notice tone="amber">Registration for {d.name} is closed.</Notice></Shell>;

  const track = d.tracks.find((t: any) => t.track === f.track);
  const degrees: string[] = f.track ? (d.eligibility.programmes[f.track] ?? []).map((p: any) => p.degree) : [];
  const required = (v: string, what: string) => (v ? null : `Choose ${what}`);
  const errors: Record<string, string | null>[] = [
    { mobile: check.mobile(f.mobile), code: otpSent && !f.otpToken ? check.otp(code) : null },
    { fullName: check.name(f.fullName), email: check.email(f.email), dateOfBirth: check.dateOfBirth()(f.dateOfBirth) },
    { track: required(f.track, 'a track'), collegeId: required(f.collegeId, 'your college'), departmentId: required(f.departmentId, 'your department'), degree: required(f.degree, 'your degree'),
      passingYear: check.year(f.passingYear), aggregateValue: check.aggregate(f.aggregateScale)(f.aggregateValue), activeBacklogs: check.backlogs(f.activeBacklogs) },
    { language: f.track === 'technical' ? required(f.language, 'a language') : null, resume: fileErr(files.resume, 'resume'), photo: fileErr(files.photo, 'photo') },
    { dataUse: f.dataUse ? null : 'Tick this to register' },
  ];
  const valid = (i: number) => Object.values(errors[i]).every((x) => !x);
  /** A field's message: once Continue was pressed on this step, or as soon as something typed is wrong. */
  const err = (k: string, typed = '') => (tried === step || typed ? errors[step][k] : null); // a server-side `problem` shows once, below, with its link

  const primary = () => {
    if (!valid(step)) return setTried(step);
    setTried(null);
    if (step === 0) return f.otpToken ? setStep(1) : otpSent ? verifyOtp.run() : sendOtp.run();
    if (step === 1) return checkIdentity.run();
    if (step === 4) return submit.run();
    setStep(step + 1);
  };
  const busy = sendOtp.busy || verifyOtp.busy || checkIdentity.busy || submit.busy;
  const label = step === 0 ? (f.otpToken ? 'Continue' : otpSent ? 'Verify code' : 'Send code') : step === 4 ? 'Submit registration' : 'Continue';

  return (
    <Shell narrow>
      <h1 className="text-2xl font-semibold">Register for {d.name}</h1>
      <ol className="mt-4 mb-2 flex gap-1" aria-label="Steps">
        {STEPS.map((s, i) => <li key={s} className={cx('h-1.5 flex-1 rounded-full', i <= step ? 'bg-brand-600' : 'bg-line')} title={s} />)}
      </ol>
      <p className="mb-4 text-sm text-muted">Step {step + 1} of {STEPS.length}: {STEPS[step]} · Press Enter to continue</p>
      <form noValidate onSubmit={(e) => { e.preventDefault(); if (!busy) primary(); }}>
        <Card>
          <div className="flex flex-col gap-4">
            {step === 0 && (f.otpToken ? (
              <>
                <Notice tone="green">Mobile number {f.mobile} is verified.</Notice>
                <Button type="button" variant="ghost" className="self-start" onClick={() => { setF((x) => ({ ...x, otpToken: '' })); setOtpSent(null); }}>Use a different number</Button>
              </>
            ) : (
              <>
                <Field label="Mobile number" hint="10 digits, without +91. We’ll send a 6-digit code by SMS." error={err('mobile', f.mobile)}>{(id) => (
                  <Input id={id} inputMode="numeric" autoComplete="tel-national" maxLength={10} value={f.mobile} autoFocus placeholder="9876543210"
                    onChange={(e) => { set('mobile')({ target: { value: e.target.value.replace(/\D/g, '') } }); setOtpSent(null); }} />
                )}</Field>
                {otpSent && (
                  <>
                    {otpSent.devCode && <Notice>Demo mode: your code is <b className="font-mono">{otpSent.devCode}</b></Notice>}
                    <Field label="Code" error={err('code', code.length === 6 ? code : '')}>{(id) => <Input id={id} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} autoFocus onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />}</Field>
                    <Button type="button" variant="ghost" className="self-start" disabled={sendOtp.busy} onClick={() => sendOtp.run()}>Send the code again</Button>
                  </>
                )}
                <ErrorNote error={sendOtp.error ?? verifyOtp.error} />
              </>
            ))}
            {step === 1 && (
              <>
                <Field label="Full name" hint="As on your college records." error={err('fullName', f.fullName)}>{(id) => <Input id={id} value={f.fullName} onChange={set('fullName')} autoComplete="name" autoFocus maxLength={120} />}</Field>
                <Field label="Email" error={err('email', f.email.includes('@') && f.email.includes('.') ? f.email : '')}>{(id) => <Input id={id} type="email" value={f.email} onChange={set('email')} autoComplete="email" maxLength={254} />}</Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Date of birth" hint="You’ll need it to sign in on test day." error={err('dateOfBirth', f.dateOfBirth)}>{(id) => <Input id={id} type="date" value={f.dateOfBirth} max={new Date().toISOString().slice(0, 10)} onChange={set('dateOfBirth')} />}</Field>
                  <Field label="Gender (optional)">{(id) => <Select id={id} value={f.gender} onChange={set('gender')}><option value="">Prefer not to say</option><option>Female</option><option>Male</option><option>Non-binary</option></Select>}</Field>
                </div>
                <ErrorNote error={checkIdentity.error} />
              </>
            )}
            {step === 2 && (
              <>
                <Field label="Track" error={err('track')}>{(id) => (
                  <Select id={id} value={f.track} autoFocus onChange={(e) => setF((x) => ({ ...x, track: e.target.value as any, degree: '', language: '' }))}>
                    <option value="">Choose…</option>
                    {d.tracks.map((t: any) => <option key={t.track} value={t.track}>{t.track === 'technical' ? 'Technical' : 'Marketing'}</option>)}
                  </Select>
                )}</Field>
                <Field label="College" error={err('collegeId')}>{(id) => <Select id={id} value={f.collegeId} onChange={set('collegeId')}><option value="">Choose…</option>{d.colleges.map((c: any) => <option key={c.id} value={c.id}>{c.name}{c.city ? `, ${c.city}` : ''}</option>)}</Select>}</Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Department" error={err('departmentId')}>{(id) => <Select id={id} value={f.departmentId} onChange={set('departmentId')}><option value="">Choose…</option>{d.departments.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
                  <Field label="Degree" error={err('degree')}>{(id) => (
                    <Select id={id} value={f.degree} onChange={set('degree')} disabled={!f.track}>
                      <option value="">{f.track ? 'Choose…' : 'Choose a track first'}</option>
                      {degrees.map((g) => <option key={g}>{g}</option>)}<option value="Other">Other</option>
                    </Select>
                  )}</Field>
                  <Field label="Year of passing" hint={`For example ${d.eligibility.passingYears[0]}`} error={err('passingYear', f.passingYear.length >= 4 ? f.passingYear : '')}>{(id) => <Input id={id} inputMode="numeric" maxLength={4} value={f.passingYear} onChange={(e) => set('passingYear')({ target: { value: e.target.value.replace(/\D/g, '') } })} />}</Field>
                  <Field label="Active backlogs" hint="0 if none." error={err('activeBacklogs', f.activeBacklogs)}>{(id) => <Input id={id} inputMode="numeric" maxLength={2} value={f.activeBacklogs} onChange={set('activeBacklogs')} />}</Field>
                  <Field label="Aggregate" hint={f.aggregateScale === 'percent' ? 'Percentage, like 78.5' : 'CGPA out of 10, like 8.2'} error={err('aggregateValue', f.aggregateValue)}>{(id) => <Input id={id} inputMode="decimal" maxLength={6} value={f.aggregateValue} onChange={set('aggregateValue')} />}</Field>
                  <Field label="Scale">{(id) => <Select id={id} value={f.aggregateScale} onChange={set('aggregateScale')}><option value="percent">Percentage</option><option value="cgpa10">CGPA (out of 10)</option></Select>}</Field>
                </div>
                <p className="text-xs text-muted">{d.cgpaRule}</p>
                {elig && (
                  <div className={cx('rounded-lg p-4 text-sm', elig.eligible ? 'bg-status-green-soft' : 'bg-status-amber-soft')}>
                    <p className="font-medium">{elig.eligible ? 'You meet the criteria for this drive.' : 'Based on these details you won’t be eligible. You can still register.'}</p>
                    {!elig.eligible && <ul className="mt-2 list-disc pl-5">{elig.results.filter((r) => !r.pass).map((r) => <li key={r.rule}>{r.message}</li>)}</ul>}
                  </div>
                )}
              </>
            )}
            {step === 3 && (
              <>
                {f.track === 'technical' && (
                  <Field label="Programming language for the test" hint="Your test has a section in this language." error={err('language')}>{(id) => (
                    <Select id={id} value={f.language} onChange={set('language')} autoFocus>
                      <option value="">Choose…</option>
                      {track?.languages.map((l: string) => <option key={l} value={l}>{l === 'python' ? 'Python' : 'Java'}</option>)}
                    </Select>
                  )}</Field>
                )}
                <Field label="Resume (PDF, up to 2 MB)" error={err('resume', files.resume ? 'x' : '')}>{(id) => <Input id={id} type="file" accept="application/pdf" className="pt-2" onChange={(e) => setFiles((x) => ({ ...x, resume: e.target.files?.[0] }))} />}</Field>
                <Field label="Photo (JPG or PNG, up to 500 KB)" hint="A clear, recent passport-style photo. It goes on your admit card." error={err('photo', files.photo ? 'x' : '')}>{(id) => <Input id={id} type="file" accept="image/jpeg,image/png" className="pt-2" onChange={(e) => setFiles((x) => ({ ...x, photo: e.target.files?.[0] }))} />}</Field>
              </>
            )}
            {step === 4 && (
              <>
                <KV items={[
                  ['Mobile', f.mobile], ['Name', f.fullName], ['Email', f.email], ['Date of birth', fmtDate(f.dateOfBirth)],
                  ['College', d.colleges.find((c: any) => c.id === f.collegeId)?.name], ['Department', d.departments.find((x: any) => x.id === f.departmentId)?.name],
                  ['Degree', `${f.degree}, ${f.passingYear}`], ['Aggregate', `${f.aggregateValue}${f.aggregateScale === 'percent' ? '%' : ' CGPA'}`], ['Active backlogs', f.activeBacklogs],
                  ['Track', f.track === 'technical' ? `Technical (${f.language === 'java' ? 'Java' : 'Python'})` : 'Marketing'], ['Resume', files.resume?.name], ['Photo', files.photo?.name],
                ]} />
                <Checkbox checked={f.dataUse} onChange={(e) => setF((x) => ({ ...x, dataUse: e.target.checked }))} label={`I agree that ${d.tenant.name} may use my details to run ${d.name}.`} />
                {err('dataUse') && <p className="-mt-2 text-sm text-status-red">{err('dataUse')}</p>}
                <Checkbox checked={f.communications} onChange={(e) => setF((x) => ({ ...x, communications: e.target.checked }))} label="Send me messages about this drive by email, SMS and WhatsApp." />
                <ErrorNote error={submit.error} />
              </>
            )}
            {problem && (step === 0 || (problem.field === 'email' && step === 1)) && (
              <Notice tone="amber">
                {problem.message}
                {problem.code === 'already_registered' || problem.code === 'mobile_taken' || problem.code === 'identity_mismatch'
                  ? <> <Link to="/sign-in" className="font-semibold underline">Sign in</Link></> : null}
              </Notice>
            )}
            {tried === step && !valid(step) && <p className="text-sm text-status-red">Fix the highlighted fields to continue.</p>}
          </div>
        </Card>
        <div className="mt-4 flex justify-between gap-2">
          <Button type="button" variant="secondary" icon="arrow_back" disabled={step === 0 || busy} onClick={() => { setTried(null); setProblem(null); setStep((s) => s - 1); }}>Previous</Button>
          <Button type="submit" busy={busy}>{label}{step < 4 && <Icon name="arrow_forward" />}</Button>
        </div>
      </form>
    </Shell>
  );
}

export function Registered() {
  const s = useLocation().state as any;
  if (!s) return <Shell narrow><Notice>Your registration is saved. <Link to="/sign-in" className="underline">Sign in</Link> to see it.</Notice></Shell>;
  return (
    <Shell narrow>
      <Card>
        <div className="flex flex-col items-center gap-3 text-center">
          <Tag tone="green">Registration received</Tag>
          <p className="text-sm text-muted">Your Candidate ID</p>
          <p className="font-mono text-4xl font-semibold tracking-wider">{s.candidateId}</p>
          <p className="text-sm text-ink-soft">Write it down. You’ll use it with your date of birth to sign in on test day.</p>
          {s.eligible ? <Notice tone="green">You’re eligible for {s.drive}. We’ll send your admit card when your session is scheduled.</Notice> : (
            <Notice tone="amber">
              Based on your details you’re not eligible for this drive:
              <ul className="mt-1 list-disc pl-5 text-left">{s.eligibility.filter((r: any) => !r.pass).map((r: any) => <li key={r.rule}>{r.message}</li>)}</ul>
            </Notice>
          )}
          <Link to="/sign-in"><Button>Sign in to your portal</Button></Link>
        </div>
      </Card>
    </Shell>
  );
}

export function SignIn() {
  const nav = useNavigate();
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<{ devCode?: string } | null>(null);
  const [tried, setTried] = useState(false);
  const errs = { mobile: check.mobile(mobile), code: sent ? check.otp(code) : null };
  const request = useAction(async () => setSent(await api('/auth/otp/request', { body: { mobile } })));
  const verify = useAction(async () => {
    const r = await api<{ accessToken: string }>('/auth/otp/verify', { body: { mobile, code } });
    setToken(r.accessToken, 'campus');
    nav('/home');
  });
  return (
    <Shell narrow>
      <div className="mb-6 text-center">
        <span className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-brand-gradient text-white shadow-glow"><Icon name="smartphone" className="text-3xl" /></span>
        <h1 className="text-3xl font-semibold tracking-tight">Candidate sign-in</h1>
        <p className="mt-1 text-sm text-muted">Your admit card, practice tests, interviews and offer.</p>
      </div>
      <Card>
        <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (errs.mobile || errs.code) return; sent ? verify.run() : request.run(); }}>
          <Field label="Registered mobile number" hint="10 digits, without +91." error={tried || mobile.length === 10 ? errs.mobile : null}>{(id) => <Input id={id} inputMode="numeric" autoComplete="tel-national" maxLength={10} value={mobile} onChange={(e) => { setMobile(e.target.value.replace(/\D/g, '')); setSent(null); setCode(''); setTried(false); }} autoFocus />}</Field>
          {sent && (
            <>
              <Notice>{sent.devCode ? <>Demo mode: your code is <b className="font-mono">{sent.devCode}</b></> : 'If this number is registered, a code is on its way.'}</Notice>
              <Field label="Code" error={tried ? errs.code : null}>{(id) => <Input id={id} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus />}</Field>
            </>
          )}
          <ErrorNote error={request.error ?? verify.error} />
          <Button type="submit" size="lg" busy={request.busy || verify.busy}>{sent ? 'Sign in' : 'Send code'}</Button>
          <p className="text-center text-sm text-muted">Taking the test today? <Link to="/test" className="text-brand-700 underline underline-offset-2">Test-day sign-in</Link></p>
          <p className="text-center text-sm text-muted">New here? Register from your <Link to="/d/campus-2027" className="text-brand-700 underline underline-offset-2">drive page</Link> · Staff? <a href="/console/login" className="text-brand-700 underline underline-offset-2">Console sign-in</a></p>
        </form>
      </Card>
    </Shell>
  );
}

export function Verify() {
  const { token } = useParams();
  const { data, error, loading } = useApi<any>(`/public/campus/admit-cards/verify/${token}`);
  return (
    <Shell narrow>
      {loading ? <Loading /> : error ? <Notice tone="red">{error.message}</Notice> : (
        <Card title="Admit card check">
          <div className="flex flex-col gap-4">
            <Tag tone={data.current ? 'green' : 'red'}>{data.current ? 'Valid admit card' : `Not valid: ${data.reason}`}</Tag>
            <div className="flex gap-4">
              {data.photoUrl && <img src={data.photoUrl} alt="Candidate" className="h-32 w-24 rounded border border-line object-cover" />}
              <KV items={[['Name', data.card.candidateName], ['Candidate ID', <span className="font-mono">{data.card.candidateCode}</span>], ['Drive', data.card.drive], ['Session', data.card.sessionName], ['Starts', fmtDateTime(data.card.windowStart)], ['Venue', data.card.venue], ['Card no.', data.card.serial]]} />
            </div>
          </div>
        </Card>
      )}
    </Shell>
  );
}
