// Finance: what reached the Stripe balance (after Stripe's fees), per day,
// week or month, with averages, plus how subscriptions moved.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminGet, money } from './adminApi.js';
import BarChart from './BarChart.jsx';
import { groupDays, tickEvery } from './periods.js';
import { Button, Notice, Panel, Segmented, StatTile } from './ui.jsx';

const RANGES = [
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: '12m', label: '12 months' },
  { id: 'all', label: 'All time' },
];
// Daily columns stop being readable past ~3 months
const DAY_OK = new Set(['30d', '90d']);
const MONEY_FIELDS = ['gross', 'fees', 'refunds', 'disputes', 'other', 'net', 'payments', 'newSubs', 'cancellations'];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function FinanceTab() {
  const [range, setRange] = useState('90d');
  const [by, setBy] = useState('week');
  const [state, setState] = useState({ loading: true, data: null, error: '' });

  const load = useCallback(async (r, fresh = false) => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const data = await adminGet(`/api/admin/finance?range=${r}${fresh ? '&fresh=1' : ''}`);
      setState({ loading: false, data, error: '' });
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, []);
  useEffect(() => { load(range); }, [load, range]);

  const pickRange = (r) => {
    setRange(r);
    if (!DAY_OK.has(r) && by === 'day') setBy('week');
  };

  const { loading, data, error } = state;
  const cur = data?.currency || 'usd';
  const fmt = (v, axis) => money(v, cur, axis ? 0 : 2);
  const count = (v) => String(Math.round(v));

  const periods = useMemo(
    () => (data ? groupDays(data.days, by, { sum: MONEY_FIELDS, last: ['activeSubs'] }) : []),
    [data, by],
  );
  const nDays = data?.days.length || 0;
  const t = data?.totals;
  const perDay = t && nDays ? t.net / nDays : 0;
  const every = tickEvery(periods.length);
  const periodWord = by;
  // Same daily average as the tiles, scaled to a full period (partial first/last periods would drag a plain mean down)
  const avgPerPeriod = perDay * (by === 'month' ? 30.44 : by === 'week' ? 7 : 1);
  const subsNow = data?.subscriptionsNow;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Period" options={RANGES} value={range} onChange={pickRange} />
        <Segmented label="Group by" value={by} onChange={setBy} options={[
          { id: 'day', label: 'Day', disabled: !DAY_OK.has(range), title: DAY_OK.has(range) ? '' : 'Pick 30 or 90 days to see single days' },
          { id: 'week', label: 'Week' },
          { id: 'month', label: 'Month' },
        ]} />
        <span className="ml-auto text-[12px] text-slate-400">
          {data ? `${data.from} → ${data.to} · updated ${new Date(data.generatedAt).toLocaleTimeString()}` : ''}
        </span>
        <Button onClick={() => load(range, true)} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</Button>
      </div>

      {error && <Notice level="critical">{error}</Notice>}
      {data && subsNow && subsNow.priceCurrency !== cur && (
        <Notice level="info">
          Money is shown in {cur.toUpperCase()}, the currency Stripe pays out in; prices and MRR are in {subsNow.priceCurrency.toUpperCase()}.
        </Notice>
      )}
      {data?.otherCurrencies?.length > 0 && (
        <Notice level="info">Movements in {data.otherCurrencies.join(', ').toUpperCase()} are not included.</Notice>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile label="Net revenue" value={fmt(t.net)} sub={`${fmt(t.gross)} charged in this period`} />
            <StatTile label="Stripe fees" value={fmt(t.fees)} sub={`${data.averages.feeRate}% of what was charged`} />
            <StatTile label="Refunds and disputes" value={fmt(t.refunds + t.disputes)}
              sub={t.disputes ? `${fmt(t.disputes)} in disputes` : 'no disputes'} />
            <StatTile label="Payments" value={t.payments}
              sub={t.payments ? `${fmt(data.averages.payment)} on average` : 'none in this period'} />
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile label="Average per day" value={fmt(perDay)} sub="net, over every day in the period" />
            <StatTile label="Average per week" value={fmt(perDay * 7)} sub="net, daily average × 7" />
            <StatTile label="Average per month" value={fmt(perDay * 30.44)} sub="net, daily average × 30.4" />
            <StatTile label="Paying subscriptions now" value={subsNow?.paying ?? '—'}
              sub={subsNow ? `MRR ${money(subsNow.mrr, subsNow.priceCurrency)} · ${money(subsNow.arpu, subsNow.priceCurrency)} per subscriber` : ''} />
          </div>

          <Panel>
            <BarChart
              title={`Net revenue per ${periodWord} (after fees and refunds)`}
              data={periods.map(p => ({
                key: p.key, tick: p.tick, value: p.net,
                label: `${p.label} · ${fmt(p.gross)} charged, ${fmt(p.fees)} fees${p.refunds ? `, ${fmt(p.refunds)} refunded` : ''}`,
              }))}
              format={fmt}
              tickEvery={every}
              height={220}
              average={avgPerPeriod}
              averageLabel={`Average per ${periodWord}:`}
            />
          </Panel>

          <div className="grid lg:grid-cols-3 gap-4">
            <Panel>
              <BarChart
                title={`Paying subscriptions (end of each ${periodWord})`}
                data={periods.map(p => ({ key: p.key, tick: p.tick, label: p.label, value: p.activeSubs }))}
                format={count}
                integer
                tickEvery={tickEvery(periods.length, 6)}
              />
            </Panel>
            <Panel>
              <BarChart
                title={`New subscriptions per ${periodWord}`}
                data={periods.map(p => ({ key: p.key, tick: p.tick, label: p.label, value: p.newSubs }))}
                format={count}
                integer
                tickEvery={tickEvery(periods.length, 6)}
              />
            </Panel>
            <Panel>
              <BarChart
                title={`Subscriptions ended per ${periodWord}`}
                data={periods.map(p => ({ key: p.key, tick: p.tick, label: p.label, value: p.cancellations }))}
                format={count}
                integer
                tickEvery={tickEvery(periods.length, 6)}
              />
            </Panel>
          </div>

          <Panel className="p-0 overflow-x-auto">
            <h3 className="text-[13px] font-semibold text-slate-200 px-4 pt-3 pb-2">Breakdown per {periodWord}, newest first</h3>
            <table className="w-full text-[12px] tabular-nums">
              <thead>
                <tr className="text-slate-400 border-b border-white/10">
                  <th className="font-normal text-left px-4 py-2">{periodWord[0].toUpperCase() + periodWord.slice(1)}</th>
                  <th className="font-normal text-right px-3 py-2">Charged</th>
                  <th className="font-normal text-right px-3 py-2">Fees</th>
                  <th className="font-normal text-right px-3 py-2">Refunds</th>
                  <th className="font-normal text-right px-3 py-2">Net</th>
                  <th className="font-normal text-right px-3 py-2">Payments</th>
                  <th className="font-normal text-right px-3 py-2">New / ended</th>
                  <th className="font-normal text-right px-4 py-2">Paying</th>
                </tr>
              </thead>
              <tbody>
                {[...periods].reverse().filter(p => by !== 'day' || p.payments || p.refunds || p.newSubs || p.cancellations).map(p => (
                  <tr key={p.key} className="border-t border-white/5 text-slate-200">
                    <td className="text-left px-4 py-1.5 whitespace-nowrap">{p.label}</td>
                    <td className="text-right px-3 py-1.5">{fmt(p.gross)}</td>
                    <td className="text-right px-3 py-1.5 text-slate-400">{p.fees ? `−${fmt(p.fees)}` : '—'}</td>
                    <td className="text-right px-3 py-1.5 text-slate-400">{p.refunds + p.disputes ? `−${fmt(p.refunds + p.disputes)}` : '—'}</td>
                    <td className="text-right px-3 py-1.5 font-semibold">{fmt(p.net)}</td>
                    <td className="text-right px-3 py-1.5">{p.payments}</td>
                    <td className="text-right px-3 py-1.5">{p.newSubs} / {p.cancellations}</td>
                    <td className="text-right px-4 py-1.5">{p.activeSubs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {by === 'day' && <p className="px-4 py-2 text-[11px] text-slate-400">Days with no movement are left out of this table.</p>}
          </Panel>
          <p className="text-[11px] text-slate-400">
            From Stripe's balance: charges, Stripe's fees (card processing and Billing), refunds and disputes, by the UTC day they happened.
            Payouts to the bank are not counted. {plural(t.newSubs, 'subscription')} started and {t.cancellations} ended in this period.
          </p>
        </>
      )}
    </div>
  );
}
