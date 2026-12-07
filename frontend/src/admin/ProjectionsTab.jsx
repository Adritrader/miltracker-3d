// Projections: where paying subscriptions and revenue go from here. The
// server gives today's figures and the recent pace; the projection runs here
// (projection.js) so every assumption can be changed and seen at once.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminGet, money } from './adminApi.js';
import { BarChart, ForecastChart } from './charts.jsx';
import { monthLabel, monthTick } from './periods.js';
import { scenario, monthsToReach, addMonth, SCENARIOS } from './projection.js';
import { downloadCsv } from './csv.js';
import { Button, DataTable, Field, Notice, Panel, PanelTitle, Segmented, StatTile, Toolbar, inputClass } from './ui.jsx';

const HORIZONS = [{ id: 3, label: '3 months' }, { id: 6, label: '6 months' }, { id: 12, label: '1 year' }, { id: 24, label: '2 years' }];
const DEFAULT_CHURN = 5;   // % a month when there is no history yet: a common figure for small subscriptions
const r1 = (v) => Math.round(v * 10) / 10;

/** Inputs from the server's figures: the recent pace, with fallbacks when there is little history. */
function inputsFrom(b) {
  const churn = b.rates.churnPct6 || b.rates.churnPct3;
  return {
    subs: b.now.paying,
    arpu: b.now.arpu,
    newPerMonth: b.rates.newPerMonth3 || b.rates.newPerMonth6 || 0,
    churnPct: churn || DEFAULT_CHURN,
    growthPct: 0,
    feePct: b.rates.feePct || 3,
    costs: b.costs.recurringPerMonth || b.costs.avgPerMonth6m || 0,
  };
}

function NumberField({ label, hint, value, onChange, step = 'any', suffix }) {
  return (
    <Field label={label} hint={hint}>
      <div className="flex items-center gap-1.5">
        <input type="number" inputMode="decimal" step={step} min="0" className={inputClass}
          value={Number.isFinite(value) ? value : ''} onChange={e => onChange(e.target.value === '' ? 0 : Number(e.target.value))} />
        {suffix && <span className="text-[12px] text-slate-400 whitespace-nowrap">{suffix}</span>}
      </div>
    </Field>
  );
}

export default function ProjectionsTab() {
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  const [inputs, setInputs] = useState(null);
  const [months, setMonths] = useState(12);
  const [view, setView] = useState('base');
  const [target, setTarget] = useState('');

  const load = useCallback(async (fresh = false) => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const data = await adminGet(`/api/admin/projections${fresh ? '?fresh=1' : ''}`);
      setState({ loading: false, data, error: '' });
      setInputs(i => i || inputsFrom(data));
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const { loading, data, error } = state;
  const cur = data?.currency || 'usd';
  const fmt = (v, axis) => money(v, cur, axis ? 0 : 2);
  const fmt0 = (v) => money(v, cur, 0);
  const set = (k) => (v) => setInputs(x => ({ ...x, [k]: v }));

  const full = useMemo(() => (inputs && data ? { ...inputs, startMonth: data.startMonth, months } : null), [inputs, data, months]);
  const runs = useMemo(() => (full ? { low: scenario(full, 'low'), base: scenario(full, 'base'), high: scenario(full, 'high') } : null), [full]);
  const reach = useMemo(() => (full && Number(target) > 0 ? monthsToReach(full, Number(target)) : null), [full, target]);

  if (error && !data) return <Notice level="critical">{error}</Notice>;
  if (!data || !inputs || !runs) return <p className="text-[12px] text-slate-400">{loading ? 'Loading…' : ''}</p>;

  const base = runs.base;
  const shown = runs[view];
  const history = data.history.filter((h, i) => h.paying || h.mrr || i >= data.history.length - 3);
  const chartData = [
    ...history.map((h, i) => {
      const last = i === history.length - 1;
      return {
        key: h.month, tick: monthTick(h.month), label: `${monthLabel(h.month)}${last ? ' (now)' : ''}`,
        // The projection starts from the assumptions, which may differ from the actual MRR
        actual: h.mrr, ...(last ? { base: inputs.subs * inputs.arpu, low: inputs.subs * inputs.arpu, high: inputs.subs * inputs.arpu } : {}),
        note: `${h.paying} paying`,
      };
    }),
    ...base.rows.map((r, i) => ({
      key: r.month, tick: monthTick(r.month), label: monthLabel(r.month),
      base: r.mrr, low: runs.low.rows[i].mrr, high: runs.high.rows[i].mrr, note: `${r1(r.subs)} paying expected`,
    })),
  ];
  const endMonth = addMonth(data.startMonth, months);
  const few = data.rates.monthsOfHistory < 3;
  const churnAssumed = !(data.rates.churnPct6 || data.rates.churnPct3);
  const breakEven = base.profitableFrom;
  const nowProfit = inputs.subs * inputs.arpu * (1 - inputs.feePct / 100) - inputs.costs;
  const contractedTotal = data.contracted.reduce((s, c) => s + c.amount, 0);

  const exportCsv = () => downloadCsv(`livewar3d-projection-${SCENARIOS[view].label.toLowerCase()}-${months}m.csv`, shown.rows, [
    { label: 'month', value: r => r.month },
    { label: 'paying subscriptions', value: r => r1(r.subs) },
    { label: 'new', value: r => r1(r.added) },
    { label: 'cancelled', value: r => r1(r.lost) },
    { label: `mrr (${cur})`, value: r => r.mrr },
    { label: 'stripe fees', value: r => r.fees },
    { label: 'costs', value: r => r.costs },
    { label: 'profit', value: r => r.profit },
    { label: 'profit so far', value: r => r.cumProfit },
  ]);

  return (
    <div className="space-y-4 sm:space-y-5">
      <Toolbar note={`From today's figures · ${data.rates.monthsOfHistory} months of history`} onRefresh={() => load(true)} loading={loading}>
        <Segmented label="Horizon" options={HORIZONS} value={months} onChange={setMonths} />
      </Toolbar>
      {error && <Notice level="critical">{error}</Notice>}
      {few && (
        <Notice level="warning">
          Little history yet ({data.rates.monthsOfHistory} complete month{data.rates.monthsOfHistory === 1 ? '' : 's'} with subscriptions): treat these numbers as a sketch and set the pace yourself below.
        </Notice>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <StatTile label={`MRR in ${monthLabel(endMonth)}`} value={fmt(base.end.mrr)}
          sub={`${fmt0(runs.low.end.mrr)} cautious · ${fmt0(runs.high.end.mrr)} strong · now ${fmt(inputs.subs * inputs.arpu)}`} />
        <StatTile label="Paying subscriptions then" value={r1(base.end.subs)}
          sub={`${r1(runs.low.end.subs)} – ${r1(runs.high.end.subs)} · now ${inputs.subs}`} />
        <StatTile label={`Revenue over ${HORIZONS.find(h => h.id === months).label}`} value={fmt(base.totals.revenue)}
          sub={`${fmt(base.totals.profit)} profit after fees and costs`} />
        <StatTile label="Covers its costs"
          value={nowProfit >= 0 ? 'Already' : breakEven ? monthLabel(base.rows[breakEven - 1].month) : 'Not yet'}
          sub={nowProfit >= 0 ? `${fmt(nowProfit)} a month left over today` : breakEven ? `in ${breakEven} month${breakEven === 1 ? '' : 's'} at the expected pace` : `not within ${months} months at this pace`} />
      </div>

      <Panel>
        <ForecastChart
          title="Monthly recurring revenue"
          sub={`Actual at each month end, then expected. The band runs from cautious (½ the new subscriptions, 1.5× the cancellations) to strong (1.5× new, 0.6× cancellations).`}
          name="MRR"
          data={chartData}
          format={fmt}
          height={260}
        />
      </Panel>

      <div className="grid lg:grid-cols-3 gap-3 sm:gap-4">
        <Panel className="lg:col-span-2">
          <PanelTitle aside={<button type="button" onClick={() => setInputs(inputsFrom(data))} className="text-sky-300 hover:text-sky-200">Reset to actual figures</button>}>
            Assumptions
          </PanelTitle>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <NumberField label="Paying subscriptions now" value={inputs.subs} onChange={set('subs')} step="1" hint={`Actual: ${data.now.paying}`} />
            <NumberField label="Revenue per subscription" value={inputs.arpu} onChange={set('arpu')} suffix={`${cur.toUpperCase()} / month`}
              hint={data.now.arpuFromList ? 'Average list price (nobody pays yet)' : `Actual: ${fmt(data.now.arpu)} (annual ÷ 12)`} />
            <NumberField label="New subscriptions a month" value={inputs.newPerMonth} onChange={set('newPerMonth')}
              hint={`Last 3 months: ${data.rates.newPerMonth3} · last 6: ${data.rates.newPerMonth6}`} />
            <NumberField label="Cancellations a month" value={inputs.churnPct} onChange={set('churnPct')} suffix="% of paying"
              hint={churnAssumed ? `No cancellations measured yet: ${DEFAULT_CHURN}% is a common guess` : `Last 3 months: ${data.rates.churnPct3}% · last 6: ${data.rates.churnPct6}%`} />
            <NumberField label="Growth of new subscriptions" value={inputs.growthPct} onChange={set('growthPct')} suffix="% a month"
              hint="0 = the same number every month" />
            <NumberField label="Stripe's fee" value={inputs.feePct} onChange={set('feePct')} suffix="% of revenue" hint={`Last 12 months: ${data.rates.feePct}%`} />
            <NumberField label="Costs a month" value={inputs.costs} onChange={set('costs')} suffix={cur.toUpperCase()}
              hint={`Recurring expenses: ${fmt(data.costs.recurringPerMonth)} · all expenses, 6-month average: ${fmt(data.costs.avgPerMonth6m)}`} />
          </div>
          {base.ceiling && (
            <p className="mt-3 text-[12px] text-slate-300">
              At this pace subscriptions level off around <b className="text-slate-100">{r1(base.ceiling.subs)}</b> ({fmt(base.ceiling.mrr)} MRR):
              that is where the {r1(inputs.newPerMonth)} new ones a month equal the {r1(inputs.churnPct)}% that cancel.
            </p>
          )}
        </Panel>
        <Panel>
          <PanelTitle>Goal</PanelTitle>
          <Field label={`Reach an MRR of (${cur.toUpperCase()})`}>
            <input type="number" min="0" inputMode="decimal" className={inputClass} value={target} onChange={e => setTarget(e.target.value)} placeholder="1000" />
          </Field>
          <p className="mt-3 text-[12px] text-slate-300 min-h-[2.5rem]">
            {!(Number(target) > 0) ? 'Type a monthly revenue to see when the expected pace gets there.'
              : reach === 0 ? 'Already there.'
                : reach ? <>In <b className="text-slate-100">{reach} month{reach === 1 ? '' : 's'}</b> ({monthLabel(addMonth(data.startMonth, reach))}) at the expected pace.</>
                  : <>Not within 5 years at this pace: it needs about <b className="text-slate-100">{r1((Number(target) / Math.max(inputs.arpu, 0.01)) * inputs.churnPct / 100)}</b> new subscriptions a month to hold there.</>}
          </p>
        </Panel>
      </div>

      <Panel>
        <BarChart
          title="Renewals already scheduled"
          sub={`Charges due if nobody cancels: ${fmt(contractedTotal)} over 12 months (active subscriptions, not counting new ones)`}
          name="Renewals"
          format={fmt}
          data={data.contracted.map(c => ({ key: c.month, tick: monthTick(c.month), label: monthLabel(c.month), value: c.amount, note: `${c.renewals} renewal${c.renewals === 1 ? '' : 's'}` }))}
        />
      </Panel>

      <Panel flush>
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 pt-3">
          <h3 className="text-[13px] font-semibold text-slate-200">Month by month</h3>
          <Segmented label="Scenario" value={view} onChange={setView}
            options={Object.entries(SCENARIOS).map(([id, s]) => ({ id, label: s.label }))} />
        </div>
        <DataTable
          rows={shown.rows}
          rowKey={r => r.month}
          columns={[
            { key: 'month', label: 'Month', td: 'whitespace-nowrap', render: r => monthLabel(r.month) },
            { key: 'mrr', label: 'MRR', align: 'right', aside: true, render: r => fmt(r.mrr) },
            { key: 'subs', label: 'Paying', align: 'right', render: r => r1(r.subs) },
            { key: 'flow', label: 'New / cancelled', align: 'right', render: r => `+${r1(r.added)} / −${r1(r.lost)}` },
            { key: 'fees', label: 'Fees', align: 'right', td: 'text-slate-400', render: r => `−${fmt(r.fees)}` },
            { key: 'costs', label: 'Costs', align: 'right', td: 'text-slate-400', render: r => (r.costs ? `−${fmt(r.costs)}` : '—') },
            { key: 'profit', label: 'Profit', align: 'right', render: r => <span className={r.profit < 0 ? 'text-red-300' : ''}>{fmt(r.profit)}</span> },
            { key: 'cum', label: 'Profit so far', align: 'right', render: r => fmt(r.cumProfit) },
          ]}
          footer={(
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{SCENARIOS[view].label}: {fmt(shown.totals.revenue)} revenue, {fmt(shown.totals.profit)} profit</span>
              <Button onClick={exportCsv}>Download CSV</Button>
            </div>
          )}
        />
      </Panel>
      <p className="text-[11px] text-slate-400">
        Revenue here is the MRR: annual plans count as 1/12 a month, although Stripe charges them once a year (see the scheduled renewals for the cash).
        Prices are today's; taxes are not included. A projection only repeats the pace you give it.
      </p>
    </div>
  );
}
