// Accounts: search, plan, and the hand-run actions (give / remove Pro,
// re-send the confirmation email, write an email). Paying users are managed
// in Stripe.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminGet, adminSend, ago, day } from './adminApi.js';
import { Composer } from './Composer.jsx';
import { downloadCsv } from './csv.js';
import { Button, DataTable, Dialog, Notice, Panel } from './ui.jsx';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'pro', label: 'Pro' },
  { id: 'paying', label: 'Paying' },
  { id: 'manual', label: 'Pro by hand' },
  { id: 'unverified', label: 'Email not verified' },
];

const PAGE = 100;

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

function EmailUser({ user, onClose }) {
  const [mail, setMail] = useState(null);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  useEffect(() => {
    adminGet('/api/admin/email/status').then(setMail).catch(err => setError(err.message));
  }, []);
  return (
    <Dialog title={`Email ${user.email}`} onClose={onClose} wide>
      {error && <Notice level="critical">{error}</Notice>}
      {sent && <Notice level="good">Sent. It is in the history under Email users.</Notice>}
      {mail ? (
        <Composer kind="users" lockedEmails={user.email} mail={{ configured: mail.configured, adminEmail: mail.adminEmail }}
          onSent={() => setSent(true)} />
      ) : !error && <p className="text-[12px] text-slate-400">Loading…</p>}
    </Dialog>
  );
}

export default function UsersTab() {
  const [state, setState] = useState({ loading: true, rows: [], total: 0, error: '' });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(null);       // user id with an action running
  const [flash, setFlash] = useState(null);     // { level, text }
  const [shown, setShown] = useState(PAGE);
  const [emailing, setEmailing] = useState(null);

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
          type="search" value={query} onChange={e => { setQuery(e.target.value); setShown(PAGE); }} placeholder="Search by email"
          aria-label="Search by email"
          className="w-full sm:w-64 rounded-md border border-white/15 bg-black/30 px-3 py-1.5 text-[13px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
        />
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filter">
          {FILTERS.map(f => (
            <button key={f.id} onClick={() => { setFilter(f.id); setShown(PAGE); }} aria-pressed={filter === f.id}
              className={`px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-full border text-[12px] ${filter === f.id ? 'border-sky-400/60 bg-sky-500/20 text-sky-100' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>
              {f.label}
            </button>
          ))}
        </div>
        <span className="ml-auto text-[12px] text-slate-400">
          {state.loading ? 'Loading…' : `${rows.length} of ${state.total} accounts`}
        </span>
        <Button onClick={() => downloadCsv('livewar3d-accounts.csv', rows, [
          { label: 'email', value: u => u.email },
          { label: 'signed up', value: u => u.createdAt },
          { label: 'last login', value: u => u.lastSignInAt },
          { label: 'email verified', value: u => (u.verified ? 'yes' : 'no') },
          { label: 'plan', value: u => u.plan },
          { label: 'pro source', value: u => u.source },
          { label: 'pro until', value: u => u.expiresAt },
          { label: 'sign-in method', value: u => u.provider },
        ])} disabled={!rows.length}>CSV</Button>
        <Button onClick={load} disabled={state.loading}>Reload</Button>
      </div>

      {state.error && <Notice level="critical">{state.error}</Notice>}
      {flash && <Notice level={flash.level}>{flash.text}</Notice>}

      <Panel flush>
        <DataTable
          rows={rows.slice(0, shown)}
          rowKey={u => u.id}
          empty={state.loading ? 'Loading…' : 'No accounts match.'}
          columns={[
            { key: 'email', label: 'Email', td: 'text-slate-100', render: u => (
              <>
                <div className="break-all">{u.email || '(no email)'}</div>
                {(u.admin || (u.provider && u.provider !== 'email')) && (
                  <div className="text-[11px] text-slate-500">
                    {[u.admin && 'admin', u.provider && u.provider !== 'email' && `via ${u.provider}`].filter(Boolean).join(' · ')}
                  </div>
                )}
              </>
            ) },
            { key: 'createdAt', label: 'Signed up', td: 'tabular-nums whitespace-nowrap text-slate-300', render: u => day(u.createdAt) },
            { key: 'lastSignInAt', label: 'Last login', td: 'whitespace-nowrap text-slate-300', render: u => (u.lastSignInAt ? ago(u.lastSignInAt) : 'never') },
            { key: 'plan', label: 'Plan', td: 'whitespace-nowrap', render: u => <PlanCell u={u} /> },
            { key: 'verified', label: 'Email check', td: 'whitespace-nowrap', render: u => (u.verified ? <span className="text-slate-300">Verified</span> : (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-amber-200">Not verified</span>
                <Button onClick={() => resend(u)} disabled={busy === u.id}>Re-send email</Button>
              </div>
            )) },
            { key: 'actions', label: 'Actions', wide: true, render: u => (
              <div className="flex flex-wrap items-center gap-1.5">
                {u.email && <Button onClick={() => setEmailing(u)}>Email</Button>}
                {u.source === 'stripe' ? <span className="text-slate-500">Pro managed in Stripe</span>
                : u.admin ? <span className="text-slate-500">Always Pro</span>
                  : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        value="" disabled={busy === u.id}
                        aria-label={u.source === 'manual' ? `Change the Pro end date of ${u.email}` : `Give Pro to ${u.email}`}
                        onChange={e => { const g = GRANTS[Number(e.target.value)]; if (g) grant(u, g); }}
                        className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 sm:py-1 text-[12px] text-slate-200 disabled:opacity-50"
                      >
                        <option value="" disabled>{u.source === 'manual' ? 'Change end date…' : 'Give Pro…'}</option>
                        {GRANTS.map((g, i) => <option key={g.label} value={i}>{g.days ? `for ${g.label}` : g.label.toLowerCase()}</option>)}
                      </select>
                      {u.source === 'manual' && <Button kind="danger" onClick={() => revoke(u)} disabled={busy === u.id}>Remove Pro</Button>}
                    </div>
                  )}
              </div>
            ) },
          ]}
          footer={rows.length > shown ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-400">Showing {shown} of {rows.length}</span>
              <Button onClick={() => setShown(v => v + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</Button>
            </div>
          ) : null}
        />
      </Panel>
      {emailing && <EmailUser user={emailing} onClose={() => setEmailing(null)} />}
    </div>
  );
}
