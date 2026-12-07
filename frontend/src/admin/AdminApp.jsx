// /admin — the owner's panel: money (finance, accounting, projections,
// subscriptions), audience (accounts, analytics, traffic), messages (email,
// newsletter, feedback, announcements) and the server. Rendered instead of
// the map (main.jsx), loaded only on this path. The server checks every call
// (ADMIN_EMAILS + verified email); this page only decides what to show.
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../utils/supabaseClient.js';
import { adminGet } from './adminApi.js';
import OverviewTab from './OverviewTab.jsx';
import UsersTab from './UsersTab.jsx';
import SubscribersTab from './SubscribersTab.jsx';
import FinanceTab from './FinanceTab.jsx';
import AccountingTab from './AccountingTab.jsx';
import ProjectionsTab from './ProjectionsTab.jsx';
import AnalyticsTab from './AnalyticsTab.jsx';
import TrafficTab from './TrafficTab.jsx';
import EmailTab from './EmailTab.jsx';
import NewsletterTab from './NewsletterTab.jsx';
import FeedbackTab from './FeedbackTab.jsx';
import SystemTab from './SystemTab.jsx';
import AnnouncementsTab from './AnnouncementsTab.jsx';

const GROUPS = [
  { label: null, tabs: [
    { id: 'overview', label: 'Overview', desc: 'What needs a look, the key figures and the latest activity', Component: OverviewTab },
  ] },
  { label: 'Money', tabs: [
    { id: 'finance', label: 'Finance', desc: 'Money in per day, week or month — and the total billed', Component: FinanceTab },
    { id: 'accounting', label: 'Accounting', desc: 'Income, expenses and profit; invoices and exports for your accountant', Component: AccountingTab },
    { id: 'projections', label: 'Projections', desc: 'Where subscriptions and revenue are heading, with your own assumptions', Component: ProjectionsTab },
    { id: 'subscribers', label: 'Subscriptions', desc: 'Every Stripe subscription and whether its account has Pro', Component: SubscribersTab },
  ] },
  { label: 'Audience', tabs: [
    { id: 'users', label: 'Users', desc: 'Accounts: search, give or remove Pro, write to someone', Component: UsersTab },
    { id: 'analytics', label: 'Analytics', desc: 'Sign-ups, logins, conversion to paying, cohorts and cancellations', Component: AnalyticsTab },
    { id: 'traffic', label: 'Traffic', desc: 'Website visits from Google Analytics', Component: TrafficTab },
  ] },
  { label: 'Messages', tabs: [
    { id: 'email', label: 'Email users', desc: 'Write to registered accounts, all or a segment', Component: EmailTab },
    { id: 'newsletter', label: 'Newsletter', desc: 'Subscribers, growth and sending the briefing', Component: NewsletterTab },
    { id: 'feedback', label: 'Feedback', desc: 'What visitors tell you from the live map', Component: FeedbackTab },
    { id: 'announcements', label: 'Announcements', desc: 'The banner on the live map and posts to X', Component: AnnouncementsTab },
  ] },
  { label: 'Server', tabs: [
    { id: 'system', label: 'System', desc: 'Process health and which services are configured', Component: SystemTab },
  ] },
];
const TABS = GROUPS.flatMap(g => g.tabs);

const tabFromHash = () => {
  const id = window.location.hash.replace('#', '');
  return TABS.some(t => t.id === id) ? id : 'overview';
};

function Centered({ children }) {
  return (
    <div className="min-h-screen bg-[#050810] text-slate-200 font-sans flex items-center justify-center p-6">
      <div className="max-w-md text-center space-y-3">{children}</div>
    </div>
  );
}

export default function AdminApp() {
  const [auth, setAuth] = useState({ state: 'loading', email: '' });   // loading | signed-out | not-admin | admin | error
  const [tab, setTab] = useState(tabFromHash);
  const navRef = useRef(null);

  // Keep the chosen tab in view in the sideways-scrolling row; back to the top on a new tab
  useEffect(() => {
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    window.scrollTo({ top: 0 });
  }, [tab, auth.state]);

  useEffect(() => {
    document.title = 'Admin · LiveWar3D';
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => { window.removeEventListener('hashchange', onHash); meta.remove(); };
  }, []);

  useEffect(() => {
    if (!supabase) { setAuth({ state: 'error', email: '', message: 'Supabase is not configured in this build.' }); return undefined; }
    let stop = false;
    const check = async (session) => {
      if (!session) { if (!stop) setAuth({ state: 'signed-out', email: '' }); return; }
      try {
        const p = await adminGet('/api/profile');
        if (!stop) setAuth({ state: p.isAdmin ? 'admin' : 'not-admin', email: session.user?.email || '' });
      } catch (err) {
        if (!stop) setAuth({ state: err.status === 401 ? 'signed-out' : 'error', email: '', message: err.message });
      }
    };
    supabase.auth.getSession().then(({ data }) => check(data?.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => { check(session); });
    return () => { stop = true; sub?.subscription?.unsubscribe(); };
  }, []);

  if (auth.state === 'loading') return <Centered><p className="text-slate-400">Checking your account…</p></Centered>;
  if (auth.state === 'signed-out') {
    return (
      <Centered>
        <h1 className="text-lg font-semibold">LiveWar3D admin</h1>
        <p className="text-slate-400 text-sm">Log in on the live map with your admin account, then come back to this page.</p>
        <a href="/" className="inline-block mt-2 px-4 py-2 rounded-md bg-sky-500/20 border border-sky-400/40 text-sky-100 text-sm">Go to the live map</a>
      </Centered>
    );
  }
  if (auth.state === 'not-admin') {
    return (
      <Centered>
        <h1 className="text-lg font-semibold">Not an admin account</h1>
        <p className="text-slate-400 text-sm">{auth.email} is not in the server's admin list, or its email is not verified.</p>
        <a href="/" className="inline-block mt-2 text-sky-300 text-sm underline">Back to the live map</a>
      </Centered>
    );
  }
  if (auth.state === 'error') {
    return <Centered><h1 className="text-lg font-semibold">Admin unavailable</h1><p className="text-slate-400 text-sm">{auth.message}</p></Centered>;
  }

  const active = TABS.find(t => t.id === tab) || TABS[0];
  const Active = active.Component;
  const link = (t, extra) => (
    <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? 'page' : undefined}
      className={`${extra} rounded-md text-[13px] whitespace-nowrap ${tab === t.id ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-100 hover:bg-white/5'}`}>
      {t.label}
    </a>
  );
  return (
    <div className="min-h-screen bg-[#050810] text-slate-200 font-sans">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0a0e1a]/95 backdrop-blur">
        <div className="px-3 sm:px-4 lg:px-5">
          <div className="flex items-center gap-x-6 h-12">
            <a href="/" className="font-mono text-[15px] tracking-wider text-[#00e5ff] whitespace-nowrap">LiveWar3D <span className="text-slate-400">admin</span></a>
            <div className="ml-auto flex items-center gap-3 sm:gap-4 text-[12px] text-slate-400">
              <a href="https://dashboard.stripe.com" target="_blank" rel="noopener noreferrer" className="hover:text-slate-100 py-2">Stripe ↗</a>
              <a href="https://supabase.com/dashboard" target="_blank" rel="noopener noreferrer" className="hover:text-slate-100 py-2">Supabase ↗</a>
              <a href="https://resend.com/emails" target="_blank" rel="noopener noreferrer" className="hidden sm:inline hover:text-slate-100 py-2">Resend ↗</a>
              <span className="hidden xl:inline">{auth.email}</span>
            </div>
          </div>
          {/* Phone and tablet: one row of sections that scrolls sideways */}
          <nav ref={navRef} className="lg:hidden -mx-3 sm:-mx-4 px-3 sm:px-4 pb-2 flex gap-1 overflow-x-auto" style={{ scrollbarWidth: 'none' }} aria-label="Admin sections">
            {GROUPS.map((g, i) => (
              <div key={g.label || 'top'} className={`flex gap-1 shrink-0 ${i ? 'pl-2 ml-1 border-l border-white/10' : ''}`}>
                {g.tabs.map(t => link(t, 'shrink-0 px-3 py-1.5'))}
              </div>
            ))}
          </nav>
        </div>
      </header>
      <div className="lg:flex">
        {/* Desktop: sections in a sidebar, grouped */}
        <aside className="hidden lg:block w-52 shrink-0 border-r border-white/10">
          <nav className="sticky top-12 max-h-[calc(100vh-3rem)] overflow-y-auto px-3 py-4 space-y-4" aria-label="Admin sections">
            {GROUPS.map(g => (
              <div key={g.label || 'top'}>
                {g.label && <div className="px-2.5 pb-1 text-[11px] uppercase tracking-wider text-slate-500">{g.label}</div>}
                <div className="flex flex-col gap-0.5">{g.tabs.map(t => link(t, 'block px-2.5 py-1.5'))}</div>
              </div>
            ))}
          </nav>
        </aside>
        <main className="min-w-0 flex-1">
          <div className="max-w-6xl mx-auto px-3 sm:px-4 lg:px-6 py-4 sm:py-5">
            <div className="mb-4">
              <h1 className="text-[17px] font-semibold text-slate-100">{active.label}</h1>
              <p className="text-[12px] text-slate-400">{active.desc}</p>
            </div>
            <Active />
          </div>
        </main>
      </div>
    </div>
  );
}
