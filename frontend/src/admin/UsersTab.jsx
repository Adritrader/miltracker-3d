// Accounts: search, plan, and the hand-run actions (give / remove Pro,
// re-send the confirmation email). Paying users are managed in Stripe.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminGet, adminSend, ago, day } from './adminApi.js';
import { Button, Notice, Panel } from './ui.jsx';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'pro', label: 'Pro' },
  { id: 'paying', label: 'Paying' },
  { id: 'manual', label: 'Pro by hand' },
  { id: 'unverified', label: 'Email not verified' },
];

const GRANTS = [
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '1 year' },
  { days: null, label: 'No end date' },
];

function PlanCell({ u }) {
  if (u.admin) return <span className="text-slate-100">Pro <span className="text-slate-400">· admin</span></span>;
  if (u.source === 'stripe') return <span className="text-slate-100">Pro <span className="text-slate-400">· paying</span></span>;
  if (u.source === 'manual') {
    return (
      <span className="text-slate-100">
        Pro <span className="text-slate-400">· by hand{u.expiresAt ? ` until ${day(u.expiresAt)}` : ''}</span>
      </span>
    );
  }
  return <span className="text-slate-400">Free</span>;
}

export default function UsersTab() {
  const [state, setState] = useState({ loading: true, rows: [], total: 0, error: '' });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(null);       // user id with an action running
  const [flash, setFlash] = useState(null);     // { level, text }

  const load = useCallback(async () => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const data = await adminGet('/api/admin/users');
      setState({ loading: false, rows: data.rows, total: data.total, error: '' });
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.rows.filter(u => {
      if (q && !(u.email || '').toLowerCase().includes(q)) return false;
      if (filter === 'pro') return u.plan === 'pro';
      if (filter === 'paying') return u.source === 'stripe';
      if (filter === 'manual') return u.source === 'manual';
      if (filter === 'unverified') return !u.verified;
      return true;
    });
  }, [state.rows, query, filter]);

  async function run(u, label, fn) {
    setBusy(u.id);
    setFlash(null);
    try {
      await fn();
      setFlash({ level: 'good', text: `${label}: ${u.email}` });
      await load();
    } catch (err) {
      setFlash({ level: 'critical', text: `${label} failed for ${u.email}: ${err.message}` });
    } finally {
      setBusy(null);
    }
  }

  const grant = (u, g) => {
    const when = g.days ? `for ${g.label} from today` : 'with no end date';
    if (!window.confirm(`Give Pro to ${u.email} ${when}?`)) return;
    run(u, `Pro given (${g.label.toLowerCase()})`, () => adminSend(`/api/admin/users/${u.id}/pro`, 'POST', { action: 'grant', days: g.days }));
  };
  const revoke = (u) => {
    if (!window.confirm(`Remove the Pro given by hand to ${u.email}?`)) return;
    run(u, 'Pro removed', () => adminSend(`/api/admin/users/${u.id}/pro`, 'POST', { action: 'revoke' }));
  };
  const resend = (u) => run(u, 'Confirmation email sent', () => adminSend(`/api/admin/users/${u.id}/resend-confirmation`, 'POST', {}));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by email"
          aria-label="Search by email"
          className="w-64 max-w-full rounded-md border border-white/15 bg-black/30 px-3 py-1.5 text-[13px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
        />
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filter">
          {FILTERS.map(f => (
            <button key={f.id} onClick={() => setFilter(f.id)} aria-pressed={filter === f.id}
              className={`px-2.5 py-1 rounded-full border text-[12px] ${filter === f.id ? 'border-sky-400/60 bg-sky-500/20 text-sky-100' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>
              {f.label}
            </button>
          ))}
        </div>
        <span className="ml-auto text-[12px] text-slate-400">
          {state.loading ? 'Loading…' : `${rows.length} of ${state.total} accounts`}
        </span>
        <Button onClick={load} disabled={state.loading}>Reload</Button>
      </div>

      {state.error && <Notice level="critical">{state.error}</Notice>}
      {flash && <Notice level={flash.level}>{flash.text}</Notice>}

      <Panel className="p-0 overflow-x-auto">
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-left text-slate-400 border-b border-white/10">
              <th className="font-normal px-4 py-2">Email</th>
              <th className="font-normal px-3 py-2">Signed up</th>
              <th className="font-normal px-3 py-2">Last login</th>
              <th className="font-normal px-3 py-2">Email check</th>
              <th className="font-normal px-3 py-2">Plan</th>
              <th className="font-normal px-3 py-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(u => (
              <tr key={u.id} className="border-t border-white/5 align-top">
                <td className="px-4 py-2 text-slate-100">
                  <div className="break-all">{u.email || '(no email)'}</div>
                  <div className="text-[11px] text-slate-500">
                    {[u.admin && 'admin', u.provider && u.provider !== 'email' && `via ${u.provider}`].filter(Boolean).join(' · ')}
                  </div>
                </td>
                <td className="px-3 py-2 text-slate-300 tabular-nums whitespace-nowrap">{day(u.createdAt)}</td>
                <td className="px-3 py-2 text-slate-300 whitespace-nowrap">{u.lastSignInAt ? ago(u.lastSignInAt) : 'never'}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {u.verified ? <span className="text-slate-300">Verified</span> : (
                    <div className="space-y-1">
                      <div className="text-amber-200">Not verified</div>
                      <Button onClick={() => resend(u)} disabled={busy === u.id}>Re-send email</Button>
                    </div>
                  )}
                </td>
                <td className="px-3 py-2 whitespace-nowrap"><PlanCell u={u} /></td>
                <td className="px-3 py-2">
                  {u.source === 'stripe' ? (
                    <span className="text-slate-500">Managed in Stripe</span>
                  ) : u.admin ? (
                    <span className="text-slate-500">Always Pro</span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        value="" disabled={busy === u.id}
                        aria-label={u.source === 'manual' ? `Change the Pro end date of ${u.email}` : `Give Pro to ${u.email}`}
                        onChange={e => { const g = GRANTS[Number(e.target.value)]; if (g) grant(u, g); }}
                        className="rounded-md border border-white/15 bg-black/30 px-2 py-1 text-[12px] text-slate-200 disabled:opacity-50"
                      >
                        <option value="" disabled>{u.source === 'manual' ? 'Change end date…' : 'Give Pro…'}</option>
                        {GRANTS.map((g, i) => <option key={g.label} value={i}>{g.days ? `for ${g.label}` : g.label.toLowerCase()}</option>)}
                      </select>
                      {u.source === 'manual' && <Button kind="danger" onClick={() => revoke(u)} disabled={busy === u.id}>Remove Pro</Button>}
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {!state.loading && rows.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-400">No accounts match.</td></tr>
            )}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}
