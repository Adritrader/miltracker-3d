// Finance: what reached the Stripe balance (after Stripe's fees), per day,
// week or month, with averages, plus how subscriptions moved.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminGet, money } from './adminApi.js';
import { BarChart, FlowChart, TrendChart } from './charts.jsx';
import { groupDays } from './periods.js';
import { Button, DataTable, Notice, Panel, Segmented, StatTile } from './ui.jsx';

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
  const periodWord = by;
  // Same daily average as the tiles, scaled to a full period (partial first/last periods would drag a plain mean down)
  const avgPerPeriod = perDay * (by === 'month' ? 30.44 : by === 'week' ? 7 : 1);
  const subsNow = data?.subscriptionsNow;

  const breakdown = [...periods].reverse().filter(p => by !== 'day' || p.payments || p.refunds || p.newSubs || p.cancellations);

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <Segmented label="Period" options={RANGES} value={range} onChange={pickRange} />
        <Segmented label="Group by" value={by} onChange={setBy} options={[
          { id: 'day', label: 'Day', disabled: !DAY_OK.has(range), title: DAY_OK.has(range) ? '' : 'Pick 30 or 90 days to see single days' },
          { id: 'week', label: 'Week' },
          { id: 'month', label: 'Month' },
        ]} />
        <div className="ml-auto flex items-center gap-3">
          <span className="text-[12px] text-slate-400 hidden sm:inline">
            {data ? `${data.from} → ${data.to} · updated ${new Date(data.generatedAt).toLocaleTimeString()}` : ''}
          </span>
          <Button onClick={() => load(range, true)} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</Button>
        </div>
        {data && <p className="w-full sm:hidden text-[11px] text-slate-400 -mt-1">{data.from} → {data.to}</p>}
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
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <StatTile label="Net revenue" value={fmt(t.net)} sub={`${fmt(t.gross)} charged · ${fmt(perDay * 30.44)} a month on average`} />
            <StatTile label="Stripe fees" value={fmt(t.fees)} sub={`${data.averages.feeRate}% of what was charged`} />
            <StatTile label="Refunds and disputes" value={fmt(t.refunds + t.disputes)}
              sub={t.disputes ? `${fmt(t.disputes)} in disputes` : 'no disputes'} />
            <StatTile label="Payments" value={t.payments}
              sub={t.payments ? `${fmt(data.averages.payment)} on average` : 'none in this period'} />
            <StatTile label="Average net per day" value={fmt(perDay)} sub={`${fmt(perDay * 7)} a week · over every day in the period`} />
            <StatTile label="Paying subscriptions now" value={subsNow?.paying ?? '—'}
              sub={subsNow ? `MRR ${money(subsNow.mrr, subsNow.priceCurrency)} · ${money(subsNow.arpu, subsNow.priceCurrency)} each` : ''} />
            <StatTile label="New subscriptions" value={t.newSubs} sub="started in this period" />
            <StatTile label="Subscriptions ended" value={t.cancellations}
              sub={t.newSubs || t.cancellations ? `net ${t.newSubs - t.cancellations >= 0 ? '+' : '−'}${Math.abs(t.newSubs - t.cancellations)} in this period` : 'in this period'} />
          </div>

          <Panel>
            <BarChart
              title={`Net revenue per ${periodWord}`}
              sub="After Stripe's fees and refunds"
              name="Net revenue"
              data={periods.map(p => ({
                key: p.key, tick: p.tick, value: p.net, label: p.label,
                note: `${fmt(p.gross)} charged · ${fmt(p.fees)} fees${p.refunds ? ` · ${fmt(p.refunds)} refunded` : ''} · ${plural(p.payments, 'payment')}`,
              }))}
              format={fmt}
              height={220}
              average={avgPerPeriod}
              averageLabel={`Average per ${periodWord}:`}
            />
          </Panel>

          <div className="grid lg:grid-cols-2 gap-3 sm:gap-4">
            <Panel>
              <TrendChart
                title="Paying subscriptions"
                sub={`At the end of each ${periodWord}`}
                name="Paying"
                data={periods.map(p => ({ key: p.key, tick: p.tick, label: p.label, value: p.activeSubs }))}
                format={count}
                integer
              />
            </Panel>
            <Panel>
              <FlowChart
                title="Subscriptions started and ended"
                sub={`Per ${periodWord}`}
                upName="Started" downName="Ended"
                data={periods.map(p => ({ key: p.key, tick: p.tick, label: p.label, up: p.newSubs, down: p.cancellations }))}
              />
            </Panel>
          </div>

          <Panel flush>
            <DataTable
              caption={`Breakdown per ${periodWord}, newest first`}
              rows={breakdown}
              rowKey={p => p.key}
              empty="No movement in this period."
              columns={[
                { key: 'label', label: periodWord[0].toUpperCase() + periodWord.slice(1), td: 'whitespace-nowrap' },
                { key: 'net', label: 'Net', align: 'right', aside: true, render: p => <b className="font-semibold text-slate-100">{fmt(p.net)}</b> },
                { key: 'gross', label: 'Charged', align: 'right', render: p => fmt(p.gross) },
                { key: 'fees', label: 'Fees', align: 'right', render: p => (p.fees ? `−${fmt(p.fees)}` : '—'), td: 'text-slate-400' },
                { key: 'refunds', label: 'Refunds', align: 'right', render: p => (p.refunds + p.disputes ? `−${fmt(p.refunds + p.disputes)}` : '—'), td: 'text-slate-400' },
                { key: 'payments', label: 'Payments', align: 'right' },
                { key: 'subs', label: 'Started / ended', align: 'right', render: p => `${p.newSubs} / ${p.cancellations}` },
                { key: 'activeSubs', label: 'Paying', align: 'right' },
              ]}
              footer={by === 'day' ? <span className="text-[11px] text-slate-400">Days with no movement are left out of this table.</span> : null}
            />
          </Panel>
          <p className="text-[11px] text-slate-400">
            From Stripe's balance: charges, Stripe's fees (card processing and Billing), refunds and disputes, by the UTC day they happened.
            Payouts to the bank are not counted.
          </p>
        </>
      )}
    </div>
  );
}
