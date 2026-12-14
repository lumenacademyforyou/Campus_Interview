import { MyProfile, ROLE_LABEL } from './pages/profile.tsx';
import { StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import '../../src/index.css';
import { api, getToken, setSessionKey, setToken, useAction, useApi } from '../../src/lib/api.ts';
import { lazyPage as page, loadPages } from '../../src/lib/lazyPage.ts';
import { DRIVE_STATUS_LABEL } from '../../src/lib/format.ts';
import { Backdrop, Avatar, Button, cx, ErrorNote, Field, HistoryNav, Icon, IconButton, Input, Loading, Notice, Select, ThemeToggle, ToastProvider, Wordmark } from '../../src/ui/kit.tsx';
import { check } from '../../../shared/validate.ts';
import { PageError } from '../../src/ui/PageError.tsx';
import { initUxMotion, onIntent } from '../../src/lib/uxMotion.ts';
import type { PageFile } from '../../src/lib/lazyPage.ts';
import { ConsoleCtx, useDriveId, useYearId, type Drive, type Me, type Year } from './ctx.tsx';

// Each page file is downloaded the first time one of its pages opens, not with the console: an interviewer never loads
// the question bank or the hiring-year setup. A file's pages share one download (setup.tsx holds five).
const setup = () => import('./pages/setup.tsx');
const testing = () => import('./pages/testing.tsx');
const results = () => import('./pages/results.tsx');
const interviews = () => import('./pages/interviews.tsx');
const candidates = () => import('./pages/candidates.tsx');
const reports = () => import('./pages/reports.tsx');
const year = () => import('./pages/year.tsx');
const Overview = page(setup, 'Overview');
const Drives = page(setup, 'Drives');
const Colleges = page(setup, 'Colleges');
const Staff = page(setup, 'Staff');
const Audit = page(setup, 'Audit');
const Candidates = page(candidates, 'Candidates');
const Questions = page(testing, 'Questions');
const Papers = page(testing, 'Papers');
const Sessions = page(testing, 'Sessions');
const Monitor = page(testing, 'Monitor');
const Results = page(results, 'Results');
const Shortlist = page(results, 'Shortlist');
const InterviewSetup = page(interviews, 'InterviewSetup');
const MyInterviews = page(interviews, 'MyInterviews');
const Decisions = page(interviews, 'Decisions');
const Offers = page(interviews, 'Offers');
const Reports = page(reports, 'Reports');
const HiringYear = page(year, 'HiringYear');

setSessionKey('console');
document.documentElement.classList.add('dense');
// Signed-in staff land on the overview: load its file now, while the console asks who they are, so it opens whole.
if (getToken()) void loadPages(setup);

const NAV: { to: string; icon: string; label: string; perms: string[]; el: React.ReactNode; group: string }[] = [
  { to: 'overview', icon: 'dashboard', label: 'Overview', perms: ['campus:manage', 'campus-result:read'], el: <Overview />, group: 'Drive' },
  { to: 'drives', icon: 'route', label: 'Drives', perms: ['campus:manage'], el: <Drives />, group: 'Drive' },
  { to: 'colleges', icon: 'school', label: 'Colleges', perms: ['campus:manage'], el: <Colleges />, group: 'Drive' },
  { to: 'candidates', icon: 'groups', label: 'Candidates', perms: ['campus-candidate:read'], el: <Candidates />, group: 'Drive' },
  { to: 'questions', icon: 'quiz', label: 'Question bank', perms: ['question:read'], el: <Questions />, group: 'Test' },
  { to: 'papers', icon: 'description', label: 'Papers', perms: ['paper:generate', 'paper:approve'], el: <Papers />, group: 'Test' },
  { to: 'sessions', icon: 'schedule', label: 'Sessions', perms: ['campus:manage', 'campus-test:proctor'], el: <Sessions />, group: 'Test' },
  { to: 'monitor', icon: 'monitoring', label: 'Live monitor', perms: ['campus-test:proctor'], el: <Monitor />, group: 'Test' },
  { to: 'results', icon: 'grade', label: 'Results', perms: ['campus-result:read'], el: <Results />, group: 'Test' },
  { to: 'shortlist', icon: 'checklist', label: 'Shortlist', perms: ['campus-shortlist:manage'], el: <Shortlist />, group: 'Test' },
  { to: 'interviews', icon: 'co_present', label: 'Interview setup', perms: ['campus-interview:manage'], el: <InterviewSetup />, group: 'Interviews' },
  { to: 'my-interviews', icon: 'rate_review', label: 'My interviews', perms: ['campus-interview:score'], el: <MyInterviews />, group: 'Interviews' },
  { to: 'decisions', icon: 'gavel', label: 'Decisions', perms: ['campus-decision:make'], el: <Decisions />, group: 'Interviews' },
  { to: 'offers', icon: 'workspace_premium', label: 'Offers', perms: ['campus-offer:issue'], el: <Offers />, group: 'Interviews' },
  { to: 'reports', icon: 'insights', label: 'Reports', perms: ['campus-result:read'], el: <Reports />, group: 'Insight' },
  { to: 'year', icon: 'calendar_month', label: 'Hiring year', perms: ['campus:manage'], el: <HiringYear />, group: 'Admin' },
  { to: 'staff', icon: 'manage_accounts', label: 'Staff', perms: ['staff:manage'], el: <Staff />, group: 'Admin' },
  { to: 'audit', icon: 'history', label: 'Audit log', perms: ['audit:read'], el: <Audit />, group: 'Admin' },
  { to: 'profile', icon: 'badge', label: 'My profile', perms: [], el: <MyProfile />, group: 'Me' },
];

function Login() {
  const nav = useNavigate();
  const [f, setF] = useState({ email: '', password: '' });
  const [tried, setTried] = useState(false);
  const errs = { email: check.email(f.email), password: check.password(f.password) };
  const login = useAction(async () => {
    const r = await api<{ accessToken: string }>('/auth/login', { body: f });
    setToken(r.accessToken);
    nav('/');
  });
  return (
    <main className="grid min-h-full lg:grid-cols-[1.1fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-navy-gradient p-12 text-on-navy lg:flex lg:flex-col lg:justify-between">
        <div aria-hidden className="grid-dots absolute inset-0" />
        <div aria-hidden className="absolute -left-24 -top-24 size-96 animate-float text-teal/25 soft-glow" />
        <div aria-hidden className="absolute -bottom-32 right-0 size-[28rem] animate-float text-brand-600/30 soft-glow [animation-delay:-4s]" />
        <div className="relative animate-fade-up"><Wordmark on="dark" app="Campus" className="h-13" /></div>
        <div className="relative max-w-md animate-fade-up [animation-delay:120ms]">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight">Hire the right graduates, <span className="text-gold">fairly and fast.</span></h1>
          <p className="mt-4 text-on-navy-soft">Drives, proctored tests, interviews and offers in one console, from the first registration to the last signed letter.</p>
          <ul className="mt-8 grid gap-3 text-sm text-on-navy-soft">
            {[['verified_user', 'Proctored NTA-style tests with a live monitor'], ['insights', 'Merit lists, shortlists and reports in real time'], ['workspace_premium', 'Rubric interviews, decisions and offer letters']].map(([i, t]) => (
              <li key={i} className="flex items-center gap-3"><span className="flex size-8 items-center justify-center rounded-full bg-white/10 text-gold"><Icon name={i!} /></span>{t}</li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-on-navy-soft">Writing history in edtech</p>
      </aside>
      <div className="relative flex items-center justify-center p-6">
        <div className="absolute right-4 top-4"><ThemeToggle /></div>
        <div className="w-full max-w-sm animate-fade-up">
          <div className="mb-8 lg:hidden"><Wordmark app="Campus" className="h-12" /></div>
          <h2 className="text-3xl font-semibold tracking-tight">Welcome back</h2>
          <p className="mt-1 text-sm text-muted">Sign in to the recruitment console.</p>
          <form className="mt-8 flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); setTried(true); if (!errs.email && !errs.password) login.run(); }} noValidate>
            <Field label="Email" error={tried ? errs.email : null}>{(id) => <Input id={id} type="email" autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoFocus />}</Field>
            <Field label="Password" error={tried ? errs.password : null}>{(id) => <Input id={id} type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />}</Field>
            <ErrorNote error={login.error} />
            <Button type="submit" size="lg" busy={login.busy} icon="login" className="mt-2">Sign in</Button>
          </form>
          <p className="mt-6 text-center text-sm text-muted">A candidate? <a href="/campus/sign-in" className="font-medium text-brand-700">Candidate sign-in</a></p>
          {import.meta.env.DEV && <p className="mt-6 rounded-xl bg-sunken px-3 py-2 text-center text-xs text-muted">Demo: admin@scored.test / Campus@2027</p>}
        </div>
      </div>
    </main>
  );
}

function Shell() {
  const nav = useNavigate();
  const me = useApi<Me>(getToken() ? '/auth/me' : null);
  const drives = useApi<Drive[]>(me.data ? '/campus/drives' : null, [me.data]);
  const years = useApi<Year[]>(me.data ? '/campus/years' : null, [me.data]);
  const [driveId, setDriveId] = useDriveId();
  const [yearId, setYearId] = useYearId();
  const loc = useLocation();
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => {
    const out = () => { setToken(null); nav('/login'); };
    window.addEventListener('session-expired', out);
    return () => window.removeEventListener('session-expired', out);
  }, [nav]);
  if (!getToken()) return <Navigate to="/login" replace />;
  if (me.error) return <div className="p-10"><ErrorNote error={me.error} /></div>;
  if (!me.data || (drives.loading && !drives.data) || (years.loading && !years.data)) return <Loading />;
  const perms = new Set(me.data.permissions);
  const can = (...p: string[]) => p.some((x) => perms.has(x));
  const yearList = years.data ?? [];
  const year = yearList.find((y) => y.id === yearId) ?? yearList.find((y) => y.isCurrent) ?? yearList[0] ?? null;
  const allDrives = drives.data ?? [];
  const list = year ? allDrives.filter((d) => d.yearId === year.id) : allDrives;
  const drive = list.find((d) => d.id === driveId) ?? list[0] ?? null;
  const items = NAV.filter((n) => !n.perms.length || can(...n.perms));
  const groups = [...new Set(items.map((n) => n.group))];
  const signOut = () => { setToken(null); nav('/login'); };
  const current = items.find((n) => loc.pathname.startsWith(`/${n.to}`));
  const menu = (
    <>
      <div className="flex items-center justify-between px-5 pb-3 pt-4">
        <div className="min-w-0">
          <Wordmark on="dark" app="Campus" className="h-9" />
          <div className="mt-1 truncate text-xs text-on-navy-soft">{me.data.tenant.name} · Recruitment console</div>
        </div>
        <IconButton icon="close" label="Close menu" onClick={() => setNavOpen(false)} className="text-on-navy hover:bg-white/10 lg:hidden" />
      </div>
      <nav className="flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
        {groups.map((g) => (
          <div key={g} className="mb-1.5">
            <div className="px-3 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-gold/80">{g}</div>
            {items.filter((n) => n.group === g).map((n) => (
              <NavLink key={n.to} to={`/${n.to}`} data-prefetch={n.to} onClick={() => setNavOpen(false)}
                className={({ isActive }) => cx('group flex items-center gap-3 rounded-full px-3 py-1.5 text-sm transition-all duration-200',
                  isActive ? 'bg-white/15 font-semibold text-white' : 'text-on-navy-soft hover:bg-white/8 hover:text-white')}>
                {({ isActive }) => <><Icon name={n.icon} fill={isActive} className="text-[20px] transition-transform duration-200 group-hover:scale-110" />{n.label}</>}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="m-2 flex items-center gap-3 rounded-[20px] bg-white/5 px-3 py-2.5">
        <NavLink to="/profile" onClick={() => setNavOpen(false)} title="My profile" className="rounded-full ring-gold/60 transition hover:ring-2"><Avatar name={me.data.name} /></NavLink>
        <div className="min-w-0 flex-1">
          <NavLink to="/profile" onClick={() => setNavOpen(false)} className="block truncate text-sm font-medium text-on-navy hover:text-gold">{me.data.name}</NavLink>
          <div className="truncate text-[11px] text-on-navy-soft">{me.data.roles.map((r: string) => ROLE_LABEL[r] ?? r).join(' · ')}</div>
          <button className="text-xs text-on-navy-soft hover:text-gold" onClick={signOut}>Sign out</button>
        </div>
      </div>
    </>
  );
  return (
    <ConsoleCtx.Provider value={{ me: me.data, can, drives: list, allDrives, drive, setDriveId, reloadDrives: drives.reload, years: yearList, year, setYearId, reloadYears: years.reload }}>
      <div className="flex min-h-full">
        <aside className="sticky top-3 m-3 mr-0 hidden h-[calc(100dvh-1.5rem)] w-64 shrink-0 flex-col overflow-hidden rounded-[28px] bg-navy-gradient shadow-elev-2 lg:flex">{menu}</aside>
        {navOpen && (
          <div className="fixed inset-0 z-50 flex animate-fade-in bg-overlay lg:hidden" onMouseDown={(e) => e.target === e.currentTarget && setNavOpen(false)}>
            <aside className="m-2 flex h-[calc(100%-1rem)] w-72 animate-slide-in-left flex-col overflow-hidden rounded-[28px] bg-navy-gradient shadow-elev-3">{menu}</aside>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-canvas/80 px-3 py-2 backdrop-blur-xl sm:px-6">
            <IconButton icon="menu" label="Open menu" onClick={() => setNavOpen(true)} className="lg:hidden" />
            <HistoryNav className="hidden sm:flex" />
            <div className="hidden min-w-0 items-center gap-2 text-sm md:flex">
              <span className="text-muted">Console</span><Icon name="chevron_right" className="text-muted" /><span className="truncate font-medium">{current?.label ?? 'Home'}</span>
            </div>
            <div className="ml-auto flex min-w-0 items-center gap-2">
              {yearList.length > 0 && (
                <Select aria-label="Hiring year" className="hidden h-10 w-auto rounded-full md:block" value={year?.id ?? ''} onChange={(e) => setYearId(e.target.value)}>
                  {yearList.map((y) => <option key={y.id} value={y.id}>{y.name}{y.isCurrent ? ' · current' : y.status === 'archived' ? ' · archived' : ''}</option>)}
                </Select>
              )}
              <Icon name="route" className="hidden text-muted sm:inline-block" />
              <Select aria-label="Drive" className="h-10 w-auto min-w-0 max-w-[60vw] rounded-full sm:min-w-64" value={drive?.id ?? ''} onChange={(e) => setDriveId(e.target.value)}>
                {list.map((d) => <option key={d.id} value={d.id}>{d.name} · {DRIVE_STATUS_LABEL[d.status]}</option>)}
              </Select>
              <ThemeToggle />
              <IconButton icon="logout" label="Sign out" onClick={signOut} className="hidden sm:inline-flex" />
            </div>
          </header>
          <main key={loc.pathname} className="mx-auto max-w-[1400px] animate-fade-up p-4 sm:p-6 lg:p-8">
            {!drive && !can('campus:manage', 'question:read') ? <Notice>No drives yet.</Notice> : <Outlet />}
          </main>
        </div>
      </div>
    </ConsoleCtx.Provider>
  );
}

function Home() {
  const permsOk = NAV;
  const me = useApi<Me>('/auth/me');
  if (!me.data) return <Loading />;
  const first = permsOk.find((n) => n.perms.some((p) => me.data!.permissions.includes(p)));
  return <Navigate to={first ? `/${first.to}` : '/login'} replace />;
}

// The motion layer the apps share (ux-motion.css), and each menu entry's page file downloading as the pointer reaches
// for it, so the click opens the page whole.
initUxMotion({ icons: '.icon' });
const FILE_OF: Record<string, PageFile> = {
  overview: setup, drives: setup, colleges: setup, staff: setup, audit: setup, candidates,
  questions: testing, papers: testing, sessions: testing, monitor: testing, results, shortlist: results,
  interviews, 'my-interviews': interviews, decisions: interviews, offers: interviews, reports, year,
};
for (const [to, file] of Object.entries(FILE_OF)) onIntent(to, () => loadPages(file));
// Real visitors' Core Web Vitals (lib/webVitals.ts), only from a real build: its own small chunk, loaded after the first
// render so it never delays it. The library reads the browser's buffered timings, so nothing is missed by waiting.
if (import.meta.env.PROD) void import('../../src/lib/webVitals.ts').then((v) => v.reportWebVitals('/api/vitals'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Backdrop />
    <ToastProvider>
      <BrowserRouter basename="/console">
        {/* Each page has its own boundary inside the shell; this one catches the shell and the sign-in page. */}
        <PageError>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<Shell />}>
            <Route index element={<Home />} />
            {NAV.map((n) => <Route key={n.to} path={`/${n.to}`} element={<PageError key={n.to}><Suspense fallback={<Loading />}>{n.el}</Suspense></PageError>} />)}
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </PageError>
      </BrowserRouter>
    </ToastProvider>
  </StrictMode>,
);
