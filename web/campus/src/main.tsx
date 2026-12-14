import { StrictMode, Suspense, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import '../../src/index.css';
import { getToken, setSessionKey, setToken, useApi } from '../../src/lib/api.ts';
import { lazyPage as page, loadPages } from '../../src/lib/lazyPage.ts';
import { fileFor, portal, practice, publicPages, testday } from './pageFiles.ts';
import { Backdrop, cx, ErrorNote, HistoryNav, Icon, IconButton, Loading, ThemeToggle, ToastProvider, Wordmark } from '../../src/ui/kit.tsx';
import { PageError } from '../../src/ui/PageError.tsx';
import { initUxMotion, onIntent } from '../../src/lib/uxMotion.ts';

const DrivePage = page(publicPages, 'DrivePage');
const Register = page(publicPages, 'Register');
const Registered = page(publicPages, 'Registered');
const SignIn = page(publicPages, 'SignIn');
const Verify = page(publicPages, 'Verify');
const Home = page(portal, 'Home');
const Profile = page(portal, 'Profile');
const AdmitCard = page(portal, 'AdmitCard');
const SystemCheck = page(portal, 'SystemCheck');
const Interviews = page(portal, 'Interviews');
const Offer = page(portal, 'Offer');
const Notifications = page(portal, 'Notifications');
const PracticeList = page(practice, 'PracticeList');
const PracticeReview = page(practice, 'PracticeReview');
const PracticeRun = page(practice, 'PracticeRun');
const TestSignIn = page(testday, 'TestSignIn');
const Instructions = page(testday, 'Instructions');
const TestRun = page(testday, 'TestRun');
const Submitted = page(testday, 'Submitted');

setSessionKey('campus');

function Portal() {
  const nav = useNavigate();
  const signedIn = !!getToken('campus');
  const notes = useApi<any[]>(signedIn ? '/campus/me/notifications' : null);
  const loc = useLocation();
  useEffect(() => {
    const out = () => { setToken(null, 'campus'); nav('/sign-in'); };
    window.addEventListener('session-expired', out);
    return () => window.removeEventListener('session-expired', out);
  }, [nav]);
  if (!signedIn) return <Navigate to="/sign-in" replace />;
  const unread = notes.data?.filter((n) => !n.read_at).length ?? 0;
  const signOut = () => { setToken(null, 'campus'); nav('/sign-in'); };
  const iconLink = ({ isActive }: { isActive: boolean }) => cx('relative inline-flex size-10 items-center justify-center rounded-full transition-colors duration-200', isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-soft hover:bg-sunken');
  return (
    <div className="min-h-full pb-24 lg:pb-0">
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-3 py-2 sm:px-5">
          <Link to="/home" className="mr-2 shrink-0"><Wordmark app="Campus" className="h-9" /></Link>
          <HistoryNav className="mr-1" />
          <nav className="hidden flex-1 items-center gap-1 lg:flex">
            {TABS.map((t) => (
              <NavLink key={t.to} to={t.to} data-prefetch={t.to} className={({ isActive }) => cx('flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors duration-200', isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-soft hover:bg-sunken')}>
                {({ isActive }) => <><Icon name={t.icon} fill={isActive} className="text-[20px]" />{t.label}</>}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <NavLink to="/notifications" aria-label={`Messages${unread ? `, ${unread} unread` : ''}`} title="Messages" className={iconLink}>
              <Icon name="notifications" className="text-[22px]" />
              {unread > 0 && <span className="absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold leading-4 text-navy">{unread}</span>}
            </NavLink>
            <NavLink to="/profile" aria-label="Profile" title="Profile" className={iconLink}><Icon name="account_circle" className="text-[22px]" /></NavLink>
            <ThemeToggle />
            <IconButton icon="logout" label="Sign out" onClick={signOut} />
          </div>
        </div>
      </header>
      <main key={loc.pathname} className="mx-auto max-w-6xl animate-fade-up px-4 py-6 sm:px-5 sm:py-8"><PageError><Suspense fallback={<Loading />}><Outlet context={{ reloadNotes: notes.reload }} /></Suspense></PageError></main>
      {/* Android-style navigation bar on phones and tablets */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-elev-3 lg:hidden" aria-label="Main">
        <div className="mx-auto grid max-w-xl grid-cols-5">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} data-prefetch={t.to} className="group flex flex-col items-center gap-1 pb-3 pt-2.5 text-[11px] font-medium">
              {({ isActive }) => (
                <>
                  <span className={cx('flex h-8 w-16 items-center justify-center rounded-full transition-all duration-300 ease-[var(--ease-emphasized)]', isActive ? 'bg-brand-100 text-brand-700' : 'w-10 text-ink-soft group-hover:bg-sunken')}>
                    <Icon name={t.icon} fill={isActive} className="text-[22px]" />
                  </span>
                  <span className={isActive ? 'font-semibold text-ink' : 'text-muted'}>{t.short}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}

const TABS = [
  { to: '/home', icon: 'home', label: 'Home', short: 'Home' },
  { to: '/admit-card', icon: 'badge', label: 'Admit card', short: 'Admit' },
  { to: '/practice', icon: 'quiz', label: 'Practice', short: 'Practice' },
  { to: '/interviews', icon: 'co_present', label: 'Interviews', short: 'Interviews' },
  { to: '/offer', icon: 'workspace_premium', label: 'Offer', short: 'Offer' },
];

function NotFound() {
  return <div className="mx-auto max-w-md animate-fade-up p-10"><ErrorNote error="That page doesn’t exist." /><Link to="/home" className="mt-4 block font-medium text-brand-700">Go home</Link></div>;
}

// The motion layer the apps share (ux-motion.css): a toggle pulses as it turns on, an icon that changes crossfades, a
// tab strip dragged past its end springs back. A tab's page file starts downloading when a finger or pointer reaches
// for it, so the tap opens it whole.
initUxMotion({ icons: '.icon' });
for (const t of TABS) onIntent(t.to, () => loadPages(fileFor(t.to, true)));
// Real visitors' Core Web Vitals (lib/webVitals.ts), only from a real build: its own small chunk, loaded after the first
// render so it never delays it. The library reads the browser's buffered timings, so nothing is missed by waiting.
if (import.meta.env.PROD) void import('../../src/lib/webVitals.ts').then((v) => v.reportWebVitals('/api/vitals'));

// The page for the address the app opens on is loaded before the first render (pageFiles.ts).
loadPages(fileFor(location.pathname, !!getToken('campus'))).then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Backdrop />
    <ToastProvider>
      <BrowserRouter basename="/campus">
        {/* The pages outside the portal (registration, test day) have no header to keep, so they share this one. */}
        <PageError>
        <Suspense fallback={<Loading />}>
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
        </Suspense>
        </PageError>
      </BrowserRouter>
    </ToastProvider>
  </StrictMode>,
));
