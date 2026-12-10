import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, NavLink, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import '../../src/index.css';
import { getToken, setSessionKey, setToken, useApi } from '../../src/lib/api.ts';
import { cx, ErrorNote, ToastProvider } from '../../src/ui/kit.tsx';
import { DrivePage, Register, Registered, SignIn, Verify } from './pages/public.tsx';
import { AdmitCard, Home, Interviews, Notifications, Offer, Profile, SystemCheck } from './pages/portal.tsx';
import { PracticeList, PracticeReview, PracticeRun } from './pages/practice.tsx';
import { Instructions, Submitted, TestRun, TestSignIn } from './pages/testday.tsx';

setSessionKey('campus');

function Portal() {
  const nav = useNavigate();
  const signedIn = !!getToken('campus');
  const notes = useApi<any[]>(signedIn ? '/campus/me/notifications' : null);
  useEffect(() => {
    const out = () => { setToken(null, 'campus'); nav('/sign-in'); };
    window.addEventListener('session-expired', out);
    return () => window.removeEventListener('session-expired', out);
  }, [nav]);
  if (!signedIn) return <Navigate to="/sign-in" replace />;
  const unread = notes.data?.filter((n) => !n.read_at).length ?? 0;
  const link = ({ isActive }: { isActive: boolean }) => cx('rounded-lg px-3 py-1.5 text-sm font-medium', isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-soft hover:bg-sunken');
  return (
    <div className="min-h-full">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <Link to="/home" className="font-semibold">Scored <span className="text-muted">Campus</span></Link>
          <nav className="flex flex-wrap gap-1">
            <NavLink to="/home" className={link}>Home</NavLink>
            <NavLink to="/admit-card" className={link}>Admit card</NavLink>
            <NavLink to="/practice" className={link}>Practice</NavLink>
            <NavLink to="/interviews" className={link}>Interviews</NavLink>
            <NavLink to="/offer" className={link}>Offer</NavLink>
            <NavLink to="/notifications" className={link}>Messages{unread > 0 && <span className="ml-1 rounded-full bg-brand-600 px-1.5 text-xs text-white">{unread}</span>}</NavLink>
            <NavLink to="/profile" className={link}>Profile</NavLink>
            <button className="rounded-lg px-3 py-1.5 text-sm text-muted hover:bg-sunken" onClick={() => { setToken(null, 'campus'); nav('/sign-in'); }}>Sign out</button>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8"><Outlet context={{ reloadNotes: notes.reload }} /></main>
    </div>
  );
}

function NotFound() {
  return <div className="mx-auto max-w-md p-10"><ErrorNote error="That page doesn’t exist." /><Link to="/home" className="mt-4 block text-brand-700 underline">Go home</Link></div>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <BrowserRouter basename="/campus">
        <Routes>
          <Route path="/" element={<Navigate to={getToken('campus') ? '/home' : '/sign-in'} replace />} />
          <Route path="/d/:slug" element={<DrivePage />} />
          <Route path="/d/:slug/register" element={<Register />} />
          <Route path="/registered" element={<Registered />} />
          <Route path="/sign-in" element={<SignIn />} />
          <Route path="/verify/:token" element={<Verify />} />
          <Route path="/test" element={<TestSignIn />} />
          <Route path="/test/instructions" element={<Instructions />} />
          <Route path="/test/run" element={<TestRun />} />
          <Route path="/test/submitted" element={<Submitted />} />
          <Route path="/practice/run" element={<PracticeRun />} />
          <Route element={<Portal />}>
            <Route path="/home" element={<Home />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/admit-card" element={<AdmitCard />} />
            <Route path="/system-check" element={<SystemCheck />} />
            <Route path="/practice" element={<PracticeList />} />
            <Route path="/practice/:id/review" element={<PracticeReview />} />
            <Route path="/interviews" element={<Interviews />} />
            <Route path="/offer" element={<Offer />} />
            <Route path="/notifications" element={<Notifications />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  </StrictMode>,
);
