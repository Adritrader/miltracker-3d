// Stripe subscriptions: who pays, since when, how much in total, and whether
// their LiveWar3D account has Pro. Customers with no account here signed up in
// the previous Supabase project: they need to register again with the same
// email, and Pro is restored on login.
import { useCallback, useEffect, useState } from 'react';
import { adminGet, money, day } from './adminApi.js';
import { Button, DataTable, Notice, Panel, Segmented, StatusChip } from './ui.jsx';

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
        <span className="ml-auto"><Button onClick={load} disabled={loading}>{loading ? 'Checking…' : 'Check again'}</Button></span>
      </div>
      {error && <Notice level="critical">{error}</Notice>}
      {data?.withoutAccount > 0 && (
        <Notice level="warning">
          Customers without an account pay but cannot use Pro. Ask them to sign up at livewar3d.com with the same email they paid with — Pro is restored when they log in.
        </Notice>
      )}
      {data && (
        <Panel flush>
          <DataTable
            rows={rows}
            empty="None."
            columns={[
              { key: 'email', label: 'Customer', render: r => r.email || '(no email)', td: 'text-slate-100 break-all' },
              { key: 'plan', label: 'Plan', td: 'whitespace-nowrap', aside: true,
                render: r => `${r.interval === 'year' ? 'Annual' : r.interval === 'month' ? 'Monthly' : r.interval} · ${money(r.amount, r.currency || 'usd')}` },
              { key: 'status', label: 'Status',
                render: r => `${STATUS_TEXT[r.status] || r.status}${r.paying && r.cancelAtPeriodEnd ? ` · ends ${day(r.periodEnd)}` : ''}` },
              { key: 'created', label: 'Started', render: r => day(r.created), td: 'tabular-nums whitespace-nowrap' },
              { key: 'next', label: filter === 'ended' ? 'Ended' : 'Next renewal', td: 'tabular-nums whitespace-nowrap',
                render: r => (r.status === 'canceled' ? day(r.endedAt) : r.paying && !r.cancelAtPeriodEnd ? day(r.periodEnd) : '—') },
              { key: 'totalPaid', label: 'Paid in total', align: 'right', td: 'whitespace-nowrap', render: r => money(r.totalPaid || 0, r.currency || 'usd') },
              { key: 'account', label: 'Account', wide: true, render: r => { const st = statusOf(r); return <StatusChip level={st.level} label={st.text} />; } },
            ]}
            footer={rows.length > 1
              ? <span>{rows.length} subscriptions · <b className="text-slate-100 font-semibold">{money(totalPaid, cur)}</b> paid in total</span>
              : null}
          />
        </Panel>
      )}
    </div>
  );
}
