import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import '../../src/index.css';
import { api, getToken, setSessionKey, setToken, useAction, useApi } from '../../src/lib/api.ts';
import { DRIVE_STATUS_LABEL } from '../../src/lib/format.ts';
import { Button, Card, cx, ErrorNote, Field, Input, Loading, Notice, Select, ToastProvider } from '../../src/ui/kit.tsx';
import { ConsoleCtx, useDriveId, type Drive, type Me } from './ctx.tsx';
import { Audit, Colleges, Drives, Overview, Staff } from './pages/setup.tsx';
import { Candidates } from './pages/candidates.tsx';
import { Monitor, Papers, Questions, Sessions } from './pages/testing.tsx';
import { Results, Shortlist } from './pages/results.tsx';
import { Decisions, InterviewSetup, MyInterviews, Offers } from './pages/interviews.tsx';
import { Reports } from './pages/reports.tsx';

setSessionKey('console');

const NAV: { to: string; label: string; perms: string[]; el: React.ReactNode; group: string }[] = [
  { to: 'overview', label: 'Overview', perms: ['campus:manage', 'campus-result:read'], el: <Overview />, group: 'Drive' },
  { to: 'drives', label: 'Drives', perms: ['campus:manage'], el: <Drives />, group: 'Drive' },
  { to: 'colleges', label: 'Colleges', perms: ['campus:manage'], el: <Colleges />, group: 'Drive' },
  { to: 'candidates', label: 'Candidates', perms: ['campus-candidate:read'], el: <Candidates />, group: 'Drive' },
  { to: 'questions', label: 'Question bank', perms: ['question:read'], el: <Questions />, group: 'Test' },
  { to: 'papers', label: 'Papers', perms: ['paper:generate', 'paper:approve'], el: <Papers />, group: 'Test' },
  { to: 'sessions', label: 'Sessions', perms: ['campus:manage', 'campus-test:proctor'], el: <Sessions />, group: 'Test' },
  { to: 'monitor', label: 'Live monitor', perms: ['campus-test:proctor'], el: <Monitor />, group: 'Test' },
  { to: 'results', label: 'Results', perms: ['campus-result:read'], el: <Results />, group: 'Test' },
  { to: 'shortlist', label: 'Shortlist', perms: ['campus-shortlist:manage'], el: <Shortlist />, group: 'Test' },
  { to: 'interviews', label: 'Interview setup', perms: ['campus-interview:manage'], el: <InterviewSetup />, group: 'Interviews' },
  { to: 'my-interviews', label: 'My interviews', perms: ['campus-interview:score'], el: <MyInterviews />, group: 'Interviews' },
  { to: 'decisions', label: 'Decisions', perms: ['campus-decision:make'], el: <Decisions />, group: 'Interviews' },
  { to: 'offers', label: 'Offers', perms: ['campus-offer:issue'], el: <Offers />, group: 'Interviews' },
  { to: 'reports', label: 'Reports', perms: ['campus-result:read'], el: <Reports />, group: 'Insight' },
  { to: 'staff', label: 'Staff', perms: ['staff:manage'], el: <Staff />, group: 'Admin' },
  { to: 'audit', label: 'Audit log', perms: ['audit:read'], el: <Audit />, group: 'Admin' },
];

function Login() {
  const nav = useNavigate();
  const [f, setF] = useState({ email: '', password: '' });
  const login = useAction(async () => {
    const r = await api<{ accessToken: string }>('/auth/login', { body: f });
    setToken(r.accessToken);
    nav('/');
  });
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <p className="mb-4 text-center text-sm font-semibold uppercase tracking-wide text-brand-600">Scored · Recruitment console</p>
        <Card title="Sign in">
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); login.run(); }}>
            <Field label="Email">{(id) => <Input id={id} type="email" autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoFocus />}</Field>
            <Field label="Password">{(id) => <Input id={id} type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />}</Field>
            <ErrorNote error={login.error} />
            <Button type="submit" busy={login.busy}>Sign in</Button>
          </form>
        </Card>
        {import.meta.env.DEV && <p className="mt-4 text-center text-xs text-muted">Demo: admin@scored.test / Campus@2027</p>}
      </div>
    </div>
  );
}

function Shell() {
  const nav = useNavigate();
  const me = useApi<Me>(getToken() ? '/auth/me' : null);
  const drives = useApi<Drive[]>(me.data ? '/campus/drives' : null, [me.data]);
  const [driveId, setDriveId] = useDriveId();
  useEffect(() => {
    const out = () => { setToken(null); nav('/login'); };
    window.addEventListener('session-expired', out);
    return () => window.removeEventListener('session-expired', out);
  }, [nav]);
  if (!getToken()) return <Navigate to="/login" replace />;
  if (me.error) return <div className="p-10"><ErrorNote error={me.error} /></div>;
  if (!me.data || (drives.loading && !drives.data)) return <Loading />;
  const perms = new Set(me.data.permissions);
  const can = (...p: string[]) => p.some((x) => perms.has(x));
  const list = drives.data ?? [];
  const drive = list.find((d) => d.id === driveId) ?? list[0] ?? null;
  const items = NAV.filter((n) => can(...n.perms));
  const groups = [...new Set(items.map((n) => n.group))];
  return (
    <ConsoleCtx.Provider value={{ me: me.data, can, drives: list, drive, setDriveId, reloadDrives: drives.reload }}>
      <div className="flex min-h-full">
        <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col border-r border-line bg-surface">
          <div className="border-b border-line p-4">
            <div className="text-sm font-semibold">{me.data.tenant.name}</div>
            <div className="text-xs text-muted">Recruitment console</div>
          </div>
          <nav className="flex-1 overflow-y-auto p-3">
            {groups.map((g) => (
              <div key={g} className="mb-4">
                <div className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-faint">{g}</div>
                {items.filter((n) => n.group === g).map((n) => (
                  <NavLink key={n.to} to={`/${n.to}`} className={({ isActive }) => cx('block rounded-lg px-3 py-1.5 text-sm', isActive ? 'bg-brand-50 font-medium text-brand-700' : 'text-ink-soft hover:bg-sunken')}>{n.label}</NavLink>
                ))}
              </div>
            ))}
          </nav>
          <div className="border-t border-line p-4 text-sm">
            <div className="font-medium">{me.data.name}</div>
            <button className="text-xs text-brand-700" onClick={() => { setToken(null); nav('/login'); }}>Sign out</button>
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-surface/95 px-6 py-2 backdrop-blur">
            <span className="text-sm text-muted">Drive</span>
            <Select aria-label="Drive" className="h-9 w-auto min-w-64" value={drive?.id ?? ''} onChange={(e) => setDriveId(e.target.value)}>
              {list.map((d) => <option key={d.id} value={d.id}>{d.name} · {DRIVE_STATUS_LABEL[d.status]}</option>)}
            </Select>
          </header>
          <main className="p-6">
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <BrowserRouter basename="/console">
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<Shell />}>
            <Route index element={<Home />} />
            {NAV.map((n) => <Route key={n.to} path={`/${n.to}`} element={n.el} />)}
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  </StrictMode>,
);
