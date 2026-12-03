// /admin — the owner's panel: revenue, accounts, paying subscribers, system
// health and announcements. Rendered instead of the map (main.jsx), loaded
// only on this path. The server checks every call (ADMIN_EMAILS + verified
// email); this page only decides what to show.
import { useEffect, useState } from 'react';
import { supabase } from '../utils/supabaseClient.js';
import { adminGet } from './adminApi.js';
import OverviewTab from './OverviewTab.jsx';
import UsersTab from './UsersTab.jsx';
import SubscribersTab from './SubscribersTab.jsx';
import FinanceTab from './FinanceTab.jsx';
import TrafficTab from './TrafficTab.jsx';
import SystemTab from './SystemTab.jsx';
import AnnouncementsTab from './AnnouncementsTab.jsx';

const TABS = [
  { id: 'overview', label: 'Overview', Component: OverviewTab },
  { id: 'finance', label: 'Finance', Component: FinanceTab },
  { id: 'subscribers', label: 'Subscriptions', Component: SubscribersTab },
  { id: 'users', label: 'Users', Component: UsersTab },
  { id: 'traffic', label: 'Traffic', Component: TrafficTab },
  { id: 'system', label: 'System', Component: SystemTab },
  { id: 'announcements', label: 'Announcements', Component: AnnouncementsTab },
];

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

  const Active = (TABS.find(t => t.id === tab) || TABS[0]).Component;
  return (
    <div className="min-h-screen bg-[#050810] text-slate-200 font-sans">
      <header className="border-b border-white/10 bg-[#0a0e1a]">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2">
          <a href="/" className="font-mono text-[15px] tracking-wider text-[#00e5ff]">LiveWar3D <span className="text-slate-400">admin</span></a>
          <nav className="flex flex-wrap gap-1" aria-label="Admin sections">
            {TABS.map(t => (
              <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? 'page' : undefined}
                className={`px-3 py-1.5 rounded-md text-[13px] ${tab === t.id ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-100 hover:bg-white/5'}`}>
                {t.label}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-4 text-[12px] text-slate-400">
            <a href="https://dashboard.stripe.com" target="_blank" rel="noopener noreferrer" className="hover:text-slate-100">Stripe ↗</a>
            <a href="https://supabase.com/dashboard" target="_blank" rel="noopener noreferrer" className="hover:text-slate-100">Supabase ↗</a>
            <span className="hidden sm:inline">{auth.email}</span>
          </div>
        </div>
      </header>
      <main className="max-w-6xl mx-auto px-4 py-5">
        <Active />
      </main>
    </div>
  );
}
