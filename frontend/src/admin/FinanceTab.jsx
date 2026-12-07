// Finance: the total billed since the first sale, then what reached the
// Stripe balance (after Stripe's fees) in a period — 7 days to a year, per
// day, week or month — compared with the period before, plus how
// subscriptions moved.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminGet, money, day } from './adminApi.js';
import { BarChart, FlowChart, TrendChart } from './charts.jsx';
import { groupDays } from './periods.js';
import { downloadCsv } from './csv.js';
import { Button, DataTable, Notice, Panel, PanelTitle, Segmented, StatTile, Toolbar } from './ui.jsx';

const RANGES = [
  { id: '7d', label: '7 days', short: '7d', days: 7, by: 'day' },
  { id: '30d', label: '30 days', short: '30d', days: 30, by: 'day' },
  { id: '90d', label: '3 months', short: '3m', days: 90, by: 'week' },
  { id: '180d', label: '6 months', short: '6m', days: 180, by: 'week' },
  { id: '365d', label: '1 year', short: '1y', days: 365, by: 'month' },
  { id: 'all', label: 'All time', short: 'All', days: null, by: 'month' },
];
// Single days stop being readable past ~6 months
const DAY_OK = new Set(['7d', '30d', '90d', '180d']);
const METRICS = [
  { id: 'net', label: 'Net', title: 'Net revenue', sub: "After Stripe's fees and refunds" },
  { id: 'gross', label: 'Charged', title: 'Charged', sub: 'What customers paid, before fees' },
  { id: 'payments', label: 'Payments', title: 'Payments', sub: 'Number of successful charges' },
  { id: 'fees', label: 'Fees', title: "Stripe's fees", sub: 'Card processing and Billing' },
];
const MONEY_FIELDS = ['gross', 'fees', 'refunds', 'disputes', 'other', 'net', 'payments', 'newSubs', 'cancellations'];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function delta(now, before, fmt, vs, good = 'up') {
  if (now == null || before == null) return null;
  const diff = Math.round((now - before) * 100) / 100;
  return { diff, text: `${diff >= 0 ? '+' : '−'}${fmt(Math.abs(diff))}`, vs, good };
}

export default function FinanceTab() {
  const [range, setRange] = useState('30d');
  const [by, setBy] = useState('day');
  const [metric, setMetric] = useState('net');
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
    setBy(RANGES.find(x => x.id === r).by);
  };

  const { loading, data, error } = state;
  const cur = data?.currency || 'usd';
  const fmt = (v, axis) => money(v, cur, axis ? 0 : 2);
  const count = (v) => String(Math.round(v));
  const rangeInfo = RANGES.find(x => x.id === range);

  const periods = useMemo(
    () => (data ? groupDays(data.days, by, { sum: MONEY_FIELDS, last: ['activeSubs'] }) : []),
    [data, by],
  );
  const cumulative = useMemo(() => {
    let run = 0;
    return periods.map(p => { run += p.net; return { ...p, running: Math.round(run * 100) / 100 }; });
  }, [periods]);
  const nDays = data?.days.length || 0;
  const t = data?.totals;
  const prev = data?.previous;
  const life = data?.lifetime;
  const perDay = t && nDays ? t.net / nDays : 0;
  const periodWord = by;
  // Same daily average as the tiles, scaled to a full period (partial first/last periods would drag a plain mean down)
  const avgPerPeriod = perDay * (by === 'month' ? 30.44 : by === 'week' ? 7 : 1);
  const subsNow = data?.subscriptionsNow;
  const vs = rangeInfo?.days ? `vs previous ${rangeInfo.label}` : '';
  const m = METRICS.find(x => x.id === metric);
  const metricFmt = metric === 'payments' ? count : fmt;
  const metricAvg = metric === 'net' ? avgPerPeriod
    : t && nDays ? ((metric === 'gross' ? t.gross : metric === 'fees' ? t.fees : t.payments) / nDays) * (by === 'month' ? 30.44 : by === 'week' ? 7 : 1) : null;

  const breakdown = [...periods].reverse().filter(p => by !== 'day' || p.payments || p.refunds || p.newSubs || p.cancellations);
  const exportCsv = () => downloadCsv(`livewar3d-finance-${range}-${by}.csv`, [...periods], [
    { label: periodWord, value: p => p.key },
    { label: `charged (${cur})`, value: p => p.gross },
    { label: 'fees', value: p => p.fees },
    { label: 'refunds', value: p => p.refunds },
    { label: 'disputes', value: p => p.disputes },
    { label: 'other', value: p => p.other },
    { label: 'net', value: p => p.net },
    { label: 'payments', value: p => p.payments },
    { label: 'subscriptions started', value: p => p.newSubs },
    { label: 'subscriptions ended', value: p => p.cancellations },
    { label: 'paying at the end', value: p => p.activeSubs },
  ]);

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* All time first: the total billed is what the owner looks for */}
      {life && (
        <Panel>
          <PanelTitle aside={life.first ? `since the first payment, ${day(life.first)}` : 'no payments yet'}>All time</PanelTitle>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
            <div className="min-w-0">
              <div className="text-[12px] text-slate-400">Total billed</div>
              <div className="text-[24px] sm:text-[28px] font-semibold text-white tabular-nums leading-tight break-words">
                {money(life.invoiced?.total ?? life.gross, life.invoiced?.currency || cur)}
              </div>
              <div className="text-[11px] text-slate-400">
                {life.invoiced ? `${plural(life.invoiced.invoices, 'paid invoice')}${life.invoiced.tax ? ` · ${money(life.invoiced.tax, life.invoiced.currency)} of it tax` : ''}` : ''}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[12px] text-slate-400">Charged to the balance</div>
              <div className="text-[18px] sm:text-[20px] font-semibold text-slate-100 tabular-nums leading-tight">{fmt(life.gross)}</div>
              <div className="text-[11px] text-slate-400">{plural(life.payments, 'payment')}</div>
            </div>
            <div className="min-w-0">
              <div className="text-[12px] text-slate-400">Net, after fees and refunds</div>
              <div className="text-[18px] sm:text-[20px] font-semibold text-slate-100 tabular-nums leading-tight">{fmt(life.net)}</div>
              <div className="text-[11px] text-slate-400">{life.gross ? `${Math.round((life.net / life.gross) * 1000) / 10}% of what was charged` : ''}</div>
            </div>
            <div className="min-w-0">
              <div className="text-[12px] text-slate-400">Fees and refunds</div>
              <div className="text-[18px] sm:text-[20px] font-semibold text-slate-100 tabular-nums leading-tight">{fmt(life.fees + life.refunds + life.disputes)}</div>
              <div className="text-[11px] text-slate-400">{fmt(life.fees)} fees · {fmt(life.refunds + life.disputes)} returned</div>
            </div>
          </div>
          {life.invoiced && life.invoiced.currency !== cur && (
            <p className="mt-2 text-[11px] text-slate-400">
              Billed is in {life.invoiced.currency.toUpperCase()} (the invoices); the balance is in {cur.toUpperCase()}, the currency Stripe pays out in.
            </p>
          )}
        </Panel>
      )}

      <Toolbar
        note={data ? `${data.from} → ${data.to} · updated ${new Date(data.generatedAt).toLocaleTimeString()}` : ''}
        onRefresh={() => load(range, true)} loading={loading}
      >
        <Segmented label="Period" options={RANGES} value={range} onChange={pickRange} />
        <Segmented label="Group by" value={by} onChange={setBy} options={[
          { id: 'day', label: 'Day', disabled: !DAY_OK.has(range), title: DAY_OK.has(range) ? '' : 'Pick 6 months or less to see single days' },
          { id: 'week', label: 'Week' },
          { id: 'month', label: 'Month' },
        ]} />
      </Toolbar>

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
            <StatTile label={`Net revenue, ${rangeInfo.label.toLowerCase()}`} value={fmt(t.net)}
              delta={prev && delta(t.net, prev.net, (v) => fmt(v), vs)}
              sub={`${fmt(perDay * 30.44)} a month on average`} />
            <StatTile label="Charged" value={fmt(t.gross)}
              delta={prev && delta(t.gross, prev.gross, (v) => fmt(v), vs)}
              sub={t.payments ? `${plural(t.payments, 'payment')} · ${fmt(data.averages.payment)} on average` : 'no payments in this period'} />
            <StatTile label="Stripe fees" value={fmt(t.fees)} sub={`${data.averages.feeRate}% of what was charged`} />
            <StatTile label="Refunds and disputes" value={fmt(t.refunds + t.disputes)}
              sub={t.disputes ? `${fmt(t.disputes)} in disputes` : 'no disputes'} />
            <StatTile label="Average net per day" value={fmt(perDay)} sub={`${fmt(perDay * 7)} a week · over every day in the period`} />
            <StatTile label="Paying subscriptions now" value={subsNow?.paying ?? '—'}
              sub={subsNow ? `MRR ${money(subsNow.mrr, subsNow.priceCurrency)} · ${money(subsNow.arpu, subsNow.priceCurrency)} each` : ''} />
            <StatTile label="New subscriptions" value={t.newSubs}
              delta={prev && delta(t.newSubs, prev.newSubs, String, vs)} sub="started in this period" />
            <StatTile label="Subscriptions ended" value={t.cancellations}
              delta={prev && delta(t.cancellations, prev.cancellations, String, vs, 'down')}
              sub={t.newSubs || t.cancellations ? `net ${t.newSubs - t.cancellations >= 0 ? '+' : '−'}${Math.abs(t.newSubs - t.cancellations)} in this period` : 'in this period'} />
          </div>

          <Panel>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Segmented label="Show" options={METRICS} value={metric} onChange={setMetric} />
            </div>
            <BarChart
              title={`${m.title} per ${periodWord}`}
              sub={m.sub}
              name={m.title}
              data={periods.map(p => ({
                key: p.key, tick: p.tick, value: p[metric], label: p.label,
                note: `${fmt(p.gross)} charged · ${fmt(p.fees)} fees${p.refunds ? ` · ${fmt(p.refunds)} refunded` : ''} · ${plural(p.payments, 'payment')}`,
              }))}
              format={metricFmt}
              integer={metric === 'payments'}
              height={240}
              average={metricAvg}
              averageLabel={`Average per ${periodWord}:`}
            />
          </Panel>

          <div className="grid lg:grid-cols-3 gap-3 sm:gap-4">
            <Panel>
              <TrendChart
                title="Net revenue, running total"
                sub={`Added up ${periodWord} by ${periodWord} over the period`}
                name="Running total"
                data={cumulative.map(p => ({ key: p.key, tick: p.tick, label: p.label, value: p.running, note: `${fmt(p.net)} this ${periodWord}` }))}
                format={fmt}
              />
            </Panel>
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
              footer={(
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">{by === 'day' ? 'Days with no movement are left out of this table.' : ''}</span>
                  <Button onClick={exportCsv}>Download CSV</Button>
                </div>
              )}
            />
          </Panel>
          <p className="text-[11px] text-slate-400">
            Total billed: paid Stripe invoices. Everything else is from Stripe's balance: charges, Stripe's fees (card processing and Billing), refunds and disputes, by the UTC day they happened.
            Payouts to the bank are not counted. Costs and profit are in Accounting.
          </p>
        </>
      )}
    </div>
  );
}
