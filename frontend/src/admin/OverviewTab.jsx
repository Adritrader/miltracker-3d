// Overview: revenue (Stripe) and accounts (Supabase) at a glance.
import { useCallback, useEffect, useState } from 'react';
import { adminGet, money, day } from './adminApi.js';
import BarChart from './BarChart.jsx';
import { Notice, Panel, StatTile } from './ui.jsx';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthTick = (ym) => MONTHS[Number(ym.slice(5, 7)) - 1];
const monthLabel = (ym) => `${monthTick(ym)} ${ym.slice(0, 4)}`;
const weekTick = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function OverviewTab() {
  const [state, setState] = useState({ loading: true, data: null, error: '' });

  const load = useCallback(async (fresh = false) => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const data = await adminGet(`/api/admin/overview${fresh ? '?fresh=1' : ''}`);
      setState({ loading: false, data, error: '' });
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const { loading, data, error } = state;
  const rev = data?.revenue;
  const users = data?.users;
  const cur = rev?.currency || 'usd';
  const fmtMoney = (v, axis) => money(v, cur, axis ? 0 : 2);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12px] text-slate-400">
          {data ? `Updated ${new Date(data.generatedAt).toLocaleTimeString()}` : 'Loading…'}
        </p>
        <button onClick={() => load(true)} disabled={loading}
          className="px-3 py-1.5 rounded-md border border-white/15 bg-white/5 text-[12px] text-slate-200 hover:bg-white/10 disabled:opacity-60">
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      {error && <Notice level="critical">{error}</Notice>}
      {data?.revenueError && <Notice level="warning">Revenue unavailable: {data.revenueError}</Notice>}
      {data?.usersError && <Notice level="warning">Accounts unavailable: {data.usersError}</Notice>}

      {rev && (
        <div className="space-y-2">
          {rev.pastDue > 0 && (
            <Notice level="warning">{plural(rev.pastDue, 'renewal payment')} failing — Stripe is retrying. The customer keeps Pro meanwhile.</Notice>
          )}
          {rev.cancelling > 0 && (
            <Notice level="info">{plural(rev.cancelling, 'subscription')} will end at the close of the paid period (cancelled by the customer).</Notice>
          )}
          {rev.otherCurrencies?.length > 0 && (
            <Notice level="info">Amounts in {rev.otherCurrencies.join(', ').toUpperCase()} are not included in the totals.</Notice>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label="Monthly recurring revenue" value={rev ? money(rev.mrr, cur) : '—'}
          sub={rev ? `${money(rev.arr, cur, 0)} per year · list prices` : ''} />
        <StatTile label="Paying subscriptions" value={rev ? rev.activeSubscriptions : '—'}
          sub={rev ? `${rev.byInterval.month || 0} monthly · ${rev.byInterval.year || 0} annual` : ''} />
        <StatTile label="Charged, last 30 days" value={rev ? money(rev.last30dGross, cur) : '—'}
          sub={rev ? `${plural(rev.churned30d, 'cancellation')} in 30 days` : ''} />
        <StatTile label="Charged, last 12 months" value={rev ? money(rev.windowNet, cur) : '—'}
          sub={rev && rev.windowGross !== rev.windowNet ? `after ${money(rev.windowGross - rev.windowNet, cur)} refunded` : 'after refunds'} />
        <StatTile label="Accounts" value={users ? users.total : '—'}
          sub={users ? `${users.verified} verified email` : ''} />
        <StatTile label="Pro accounts" value={users ? users.pro : '—'}
          sub={users ? `${users.proStripe} paying · ${users.proManual} given by hand` : ''} />
        <StatTile label="New accounts, 7 days" value={users ? users.signups7d : '—'}
          sub={users ? `${users.signedIn7d} logged in this week` : ''} />
        <StatTile label="Newsletter subscribers" value={data?.newsletter ?? '—'}
          sub={data?.newsletterError ? 'unavailable' : 'nothing is sent yet'} />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        {rev && (
          <Panel>
            <BarChart
              title="Revenue per month (charged minus refunds)"
              data={rev.revenueByMonth.map(m => ({
                key: m.month, tick: monthTick(m.month),
                label: `${monthLabel(m.month)} · ${plural(m.payments, 'payment')}${m.refunds ? ` · ${money(m.refunds, cur)} refunded` : ''}`,
                value: m.net,
              }))}
              format={fmtMoney}
            />
          </Panel>
        )}
        {users && (
          <Panel>
            <BarChart
              title="New accounts per week"
              data={users.signupsByWeek.map(w => ({
                key: w.week, tick: weekTick(w.week), label: `Week of ${weekTick(w.week)}`, value: w.count,
              }))}
              format={(v) => String(Math.round(v))}
              tickEvery={2}
            />
          </Panel>
        )}
      </div>

      {rev && (
        <Panel>
          <h3 className="text-[13px] font-semibold text-slate-200 mb-2">Renewals in the next 30 days</h3>
          {rev.renewalsNext30d.length === 0 ? (
            <p className="text-[12px] text-slate-400">None.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-left text-slate-400">
                    <th className="font-normal py-1 pr-4">Date</th>
                    <th className="font-normal py-1 pr-4">Customer</th>
                    <th className="font-normal py-1 pr-4">Plan</th>
                    <th className="font-normal py-1 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {rev.renewalsNext30d.map((r, i) => (
                    <tr key={i} className="border-t border-white/5 text-slate-200">
                      <td className="py-1.5 pr-4 tabular-nums">{day(r.date)}</td>
                      <td className="py-1.5 pr-4">{r.email || '—'}</td>
                      <td className="py-1.5 pr-4">{r.interval === 'year' ? 'Annual' : r.interval === 'month' ? 'Monthly' : r.interval}</td>
                      <td className="py-1.5 text-right tabular-nums">{money(r.amount, r.currency || cur)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
