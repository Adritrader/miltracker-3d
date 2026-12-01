// Admin only (shown in the account panel when the server says isAdmin): paying
// Stripe subscribers and whether their LiveWar3D account has Pro. Customers
// with no account here signed up in the previous Supabase project: they need to
// register again with the same email, and Pro is restored on login.
import { useState } from 'react';
import { authFetch } from '../utils/authFetch.js';
import { BACKEND } from '../utils/config.js';

function statusOf(r) {
  if (!r.hasAccount) return { text: 'No account — must sign up again with this email', cls: 'text-amber-300' };
  if (!r.emailVerified) return { text: 'Account, email not verified', cls: 'text-amber-300' };
  if (r.profilePro) return { text: 'Pro active', cls: 'text-emerald-300' };
  return { text: 'Account without Pro — restored at next login', cls: 'text-amber-300' };
}

export default function AdminSubscribers() {
  const [state, setState] = useState({ loading: false, data: null, error: '' });
  const load = async () => {
    setState({ loading: true, data: null, error: '' });
    try {
      const r = await authFetch(`${BACKEND}/api/admin/subscribers`);
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
      setState({ loading: false, data: body, error: '' });
    } catch (err) {
      setState({ loading: false, data: null, error: err.message });
    }
  };
  const { loading, data, error } = state;
  return (
    <div className="mt-5 pt-4 border-t border-hud-border/20">
      <div className="text-[11px] font-sans tracking-widest text-hud-muted uppercase mb-2">Admin · paying subscribers</div>
      <button
        onClick={load}
        disabled={loading}
        className="w-full px-3 py-2 rounded-lg border border-white/15 bg-white/5 text-[12px] font-sans text-slate-200 hover:bg-white/10 disabled:opacity-60"
      >
        {loading ? 'Checking Stripe…' : data ? 'Check again' : 'Check subscribers against accounts'}
      </button>
      {error && <p className="text-red-400 text-[11px] font-sans mt-2">{error}</p>}
      {data && (
        <div className="mt-3 space-y-2">
          <p className="text-[12px] font-sans text-slate-300">
            {data.paidSubscriptions} paying · {data.withPro} with Pro · {data.withoutAccount} without an account
          </p>
          <ul className="space-y-1.5 max-h-64 overflow-y-auto">
            {data.rows.map((r, i) => {
              const s = statusOf(r);
              return (
                <li key={i} className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5">
                  <div className="text-[12px] font-sans text-slate-100 truncate">{r.email || '(no email)'}</div>
                  <div className="text-[11px] font-sans text-slate-400">
                    {r.interval === 'year' ? 'Annual' : r.interval === 'month' ? 'Monthly' : r.interval} · {r.status}
                    {r.periodEnd && ` · renews ${r.periodEnd.slice(0, 10)}`}{r.cancelAtPeriodEnd && ' · cancels at period end'}
                  </div>
                  <div className={`text-[11px] font-sans ${s.cls}`}>{s.text}</div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
