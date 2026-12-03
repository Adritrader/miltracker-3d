// Stripe subscriptions: who pays, since when, how much in total, and whether
// their LiveWar3D account has Pro. Customers with no account here signed up in
// the previous Supabase project: they need to register again with the same
// email, and Pro is restored on login.
import { useCallback, useEffect, useState } from 'react';
import { adminGet, money, day } from './adminApi.js';
import { Button, Notice, Panel, Segmented, StatusChip } from './ui.jsx';

const STATUS_TEXT = {
  active: 'active', trialing: 'trial', past_due: 'payment failing (retrying)', canceled: 'ended',
  unpaid: 'unpaid', incomplete: 'checkout not completed', incomplete_expired: 'checkout abandoned', paused: 'paused',
};
const FILTERS = {
  active: (r) => r.paying,
  ending: (r) => r.paying && r.cancelAtPeriodEnd,
  ended: (r) => r.status === 'canceled',
  all: () => true,
};
const newestFirst = (a, b) => String(b.created || '').localeCompare(String(a.created || ''));

function statusOf(r) {
  if (!r.paying) return { level: 'info', text: r.hasAccount ? 'Has an account' : 'No account' };
  if (!r.hasAccount) return { level: 'warning', text: 'No account — must sign up again with this email' };
  if (!r.emailVerified) return { level: 'warning', text: 'Account, email not verified yet' };
  if (r.profilePro) return { level: 'good', text: 'Pro active' };
  return { level: 'warning', text: 'Account without Pro — restored at next login' };
}

export default function SubscribersTab() {
  const [filter, setFilter] = useState('active');
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  const load = useCallback(async () => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      setState({ loading: false, data: await adminGet('/api/admin/subscribers'), error: '' });
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  const { loading, data, error } = state;
  const all = data?.rows || [];
  const rows = all.filter(FILTERS[filter]).sort(newestFirst);
  const n = (f) => all.filter(FILTERS[f]).length;
  const totalPaid = rows.reduce((t, r) => t + (r.totalPaid || 0), 0);
  const cur = rows.find(r => r.currency)?.currency || 'usd';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Show" value={filter} onChange={setFilter} options={[
          { id: 'active', label: `Paying (${n('active')})` },
          { id: 'ending', label: `Ending (${n('ending')})` },
          { id: 'ended', label: `Ended (${n('ended')})` },
          { id: 'all', label: `All (${all.length})` },
        ]} />
        <p className="text-[12px] text-slate-400">
          {data ? `${data.paidSubscriptions} paying · ${data.withPro} with Pro · ${data.withoutAccount} without an account` : 'Checking Stripe…'}
        </p>
        <span className="ml-auto" />
        <Button onClick={load} disabled={loading}>{loading ? 'Checking…' : 'Check again'}</Button>
      </div>
      {error && <Notice level="critical">{error}</Notice>}
      {data?.withoutAccount > 0 && (
        <Notice level="warning">
          Customers without an account pay but cannot use Pro. Ask them to sign up at livewar3d.com with the same email they paid with — Pro is restored when they log in.
        </Notice>
      )}
      {data && (
        <Panel className="p-0 overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-left text-slate-400 border-b border-white/10">
                <th className="font-normal px-4 py-2">Customer</th>
                <th className="font-normal px-3 py-2">Plan</th>
                <th className="font-normal px-3 py-2">Status</th>
                <th className="font-normal px-3 py-2">Started</th>
                <th className="font-normal px-3 py-2">{filter === 'ended' ? 'Ended' : 'Next renewal'}</th>
                <th className="font-normal px-3 py-2 text-right">Paid in total</th>
                <th className="font-normal px-3 py-2">Account</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const s = statusOf(r);
                return (
                  <tr key={i} className="border-t border-white/5">
                    <td className="px-4 py-2 text-slate-100 break-all">{r.email || '(no email)'}</td>
                    <td className="px-3 py-2 text-slate-300 whitespace-nowrap">
                      {r.interval === 'year' ? 'Annual' : r.interval === 'month' ? 'Monthly' : r.interval} · {money(r.amount, r.currency || 'usd')}
                    </td>
                    <td className="px-3 py-2 text-slate-300">{STATUS_TEXT[r.status] || r.status}{r.paying && r.cancelAtPeriodEnd ? ` · ends ${day(r.periodEnd)}` : ''}</td>
                    <td className="px-3 py-2 text-slate-300 tabular-nums whitespace-nowrap">{day(r.created)}</td>
                    <td className="px-3 py-2 text-slate-300 tabular-nums whitespace-nowrap">{r.status === 'canceled' ? day(r.endedAt) : r.paying && !r.cancelAtPeriodEnd ? day(r.periodEnd) : '—'}</td>
                    <td className="px-3 py-2 text-slate-200 tabular-nums text-right whitespace-nowrap">{money(r.totalPaid || 0, r.currency || 'usd')}</td>
                    <td className="px-3 py-2"><StatusChip level={s.level} label={s.text} /></td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-400">None.</td></tr>
              )}
              {rows.length > 1 && (
                <tr className="border-t border-white/10">
                  <td colSpan={5} className="px-4 py-2 text-slate-400">{rows.length} subscriptions</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-100 font-semibold whitespace-nowrap">{money(totalPaid, cur)}</td>
                  <td />
                </tr>
              )}
            </tbody>
          </table>
        </Panel>
      )}
    </div>
  );
}
