// Analytics: how accounts grow, come back, become paying customers and stay.
// From the accounts (Supabase) and subscriptions (Stripe); website visits
// are in Traffic (Google Analytics).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminGet, money } from './adminApi.js';
import { BarChart, MeterList } from './charts.jsx';
import { groupDays, monthLabel, monthTick } from './periods.js';
import { DataTable, Notice, Panel, PanelTitle, Segmented, StatTile, Toolbar } from './ui.jsx';

const RANGES = [
  { id: 7, label: '7 days', short: '7d', by: 'day' }, { id: 30, label: '30 days', short: '30d', by: 'day' }, { id: 90, label: '3 months', short: '3m', by: 'week' },
  { id: 180, label: '6 months', short: '6m', by: 'week' }, { id: 365, label: '1 year', short: '1y', by: 'month' },
];
const PROVIDER = { email: 'Email and password', google: 'Google', github: 'GitHub', apple: 'Apple' };
const INTERVAL = { month: 'Monthly', year: 'Annual', week: 'Weekly', day: 'Daily' };
const num = (v) => new Intl.NumberFormat('en-US').format(Math.round(v || 0));
const pctText = (v) => (v == null ? '—' : `${v}%`);
const share = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '—');

function delta(now, before, vs) {
  if (now == null || before == null) return null;
  const diff = now - before;
  return { diff, text: `${diff >= 0 ? '+' : '−'}${Math.abs(diff)}`, vs };
}

export default function AnalyticsTab() {
  const [days, setDays] = useState(30);
  const [by, setBy] = useState('day');
  const [state, setState] = useState({ loading: true, data: null, error: '' });

  const load = useCallback(async (d, fresh = false) => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const data = await adminGet(`/api/admin/analytics?days=${d}${fresh ? '&fresh=1' : ''}`);
      setState({ loading: false, data, error: '' });
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, []);
  useEffect(() => { load(days); }, [load, days]);

  const { loading, data, error } = state;
  const periods = useMemo(() => (data ? groupDays(data.signups, by, { sum: ['signups', 'verified'] }) : []), [data, by]);
  const range = RANGES.find(r => r.id === days);
  const t = data?.totals;
  const a = data?.active;
  const c = data?.conversion;
  const r = data?.retention;
  const cur = r?.currency || 'usd';
  const churnMonths = r ? r.churn.filter((m, i) => m.payingStart || m.ended || i >= r.churn.length - 3) : [];

  return (
    <div className="space-y-4 sm:space-y-5">
      <Toolbar note={data ? `${data.from} → ${data.to}` : ''} onRefresh={() => load(days, true)} loading={loading}>
        <Segmented label="Period" options={RANGES} value={days} onChange={(d) => { setDays(d); setBy(RANGES.find(x => x.id === d).by); }} />
        <Segmented label="Group by" value={by} onChange={setBy} options={[
          { id: 'day', label: 'Day', disabled: days > 180 }, { id: 'week', label: 'Week' }, { id: 'month', label: 'Month' },
        ]} />
      </Toolbar>
      {error && <Notice level="critical">{error}</Notice>}
      {data && !data.stripe && <Notice level="info">Stripe is not configured: conversion and cancellations are empty.</Notice>}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <StatTile label={`New accounts, ${range.label}`} value={num(t.signups)}
              delta={delta(t.signups, t.signupsPrev, `vs previous ${range.label}`)}
              sub={`${pctText(t.verifiedPct)} confirmed their email · ${num(t.accounts)} accounts in all`} />
            <StatTile label="Active in the last 7 days" value={num(a.d7)}
              sub={`${share(a.d7, t.accounts)} of accounts · ${num(a.d1)} today · ${num(a.d30)} in 30 days`} />
            <StatTile label="New accounts that pay" value={pctText(c.periodConvertedPct)}
              sub={`${c.periodConverted} of the ${c.periodSignups} who signed up in the period`} />
            <StatTile label="Accounts that ever paid" value={pctText(c.everSubscribedPct)}
              sub={`${c.everSubscribed} accounts · ${c.payingNow} paying now`} />
            <StatTile label="Time to subscribe" value={c.medianDaysToSubscribe == null ? '—' : `${c.medianDaysToSubscribe} d`}
              sub={c.sameDayPct == null ? 'no subscribers with an account yet' : `median from sign-up · ${c.sameDayPct}% on the first day`} />
            <StatTile label="Cancellations a month" value={pctText(r.avgChurnPct)}
              sub={r.avgChurnPct == null ? 'not enough paying months yet' : 'of paying subscriptions, last 6 complete months'} />
            <StatTile label="Expected customer lifetime" value={r.lifetimeMonths ? `${r.lifetimeMonths} months` : '—'}
              sub={r.medianTenureDays != null ? `ended ones lasted ${r.medianTenureDays} days (median)` : '1 ÷ monthly cancellation rate'} />
            <StatTile label="Value per customer" value={r.ltv != null ? money(r.ltv, cur) : '—'}
              sub={r.arpu != null ? `${money(r.arpu, cur)} a month × expected lifetime` : 'nobody pays yet'} />
          </div>

          <div className="grid lg:grid-cols-2 gap-3 sm:gap-4">
            <Panel>
              <BarChart
                title={`New accounts per ${by}`}
                sub={by === 'week' ? 'Weeks start on Monday (UTC)' : by === 'month' ? 'Calendar months (UTC)' : 'Days in UTC'}
                name="New accounts"
                integer
                format={(v) => (Number.isInteger(v) ? num(v) : v.toFixed(1))}
                average={t.signups / Math.max(1, data.signups.length) * (by === 'month' ? 30.44 : by === 'week' ? 7 : 1)}
                averageLabel={`Average per ${by}:`}
                data={periods.map(p => ({ key: p.key, tick: p.tick, label: p.label, value: p.signups, note: `${p.verified} confirmed the email` }))}
              />
            </Panel>
            <Panel>
              <BarChart
                title="Cancellation rate per month"
                sub="Subscriptions that ended ÷ paying at the start of the month"
                name="Cancelled"
                format={(v) => `${Math.round(v * 10) / 10}%`}
                data={churnMonths.map(m => ({
                  key: m.month, tick: monthTick(m.month), label: `${monthLabel(m.month)}${m.complete ? '' : ' (so far)'}`,
                  value: m.ratePct || 0, note: `${m.ended} ended of ${m.payingStart} paying`,
                }))}
              />
            </Panel>
            <Panel>
              <PanelTitle aside="accounts">When they last logged in</PanelTitle>
              <MeterList max={t.accounts || 1} format={num} rows={[
                { key: 'd1', name: 'Today (24 h)', value: a.d1, note: share(a.d1, t.accounts) },
                { key: 'd7', name: 'This week', value: a.d7, note: share(a.d7, t.accounts) },
                { key: 'd30', name: 'This month', value: a.d30, note: share(a.d30, t.accounts) },
                { key: 'dormant', name: 'Not for 90+ days', value: a.dormant90, note: share(a.dormant90, t.accounts) },
                { key: 'never', name: 'Never logged in', value: a.never, note: share(a.never, t.accounts) },
              ]} />
            </Panel>
            <Panel>
              <PanelTitle aside="in the period">How they sign up</PanelTitle>
              <MeterList format={num} empty="No sign-ups in this period."
                rows={Object.entries(t.providers).sort((x, y) => y[1] - x[1]).map(([k, v]) => ({ key: k, name: PROVIDER[k] || k, value: v, note: share(v, t.signups) }))} />
              <div className="mt-4">
                <PanelTitle aside="paying now">Plans</PanelTitle>
                <MeterList format={num} empty="Nobody pays yet."
                  rows={Object.entries(r.planMix).map(([k, v]) => ({ key: k, name: INTERVAL[k] || k, value: v }))} />
              </div>
            </Panel>
          </div>

          <Panel flush>
            <DataTable
              caption="Cohorts: accounts by the month they signed up"
              rows={[...data.cohorts].reverse().filter(m => m.accounts)}
              rowKey={m => m.month}
              empty="No accounts in the last 12 months."
              columns={[
                { key: 'month', label: 'Signed up', td: 'whitespace-nowrap', render: m => monthLabel(m.month) },
                { key: 'accounts', label: 'Accounts', align: 'right', aside: true },
                { key: 'verifiedPct', label: 'Confirmed email', align: 'right', render: m => pctText(m.verifiedPct) },
                { key: 'subscribedPct', label: 'Ever paid', align: 'right', render: m => pctText(m.subscribedPct) },
                { key: 'payingNowPct', label: 'Paying now', align: 'right', render: m => pctText(m.payingNowPct) },
                { key: 'proNowPct', label: 'Pro now', align: 'right', render: m => pctText(m.proNowPct) },
                { key: 'active30Pct', label: 'Active this month', align: 'right', render: m => pctText(m.active30Pct) },
              ]}
              footer={c.subscribersWithoutAccount
                ? <span>{c.subscribersWithoutAccount} subscriber email{c.subscribersWithoutAccount === 1 ? ' has' : 's have'} no account here, so {c.subscribersWithoutAccount === 1 ? 'it is' : 'they are'} not in these figures (see Subscriptions).</span>
                : null}
            />
          </Panel>
          <p className="text-[11px] text-slate-400">
            Logins are the last time each account signed in (Supabase keeps only the latest). A subscriber is matched to an account by email.
            Website visits and the visit-to-payment funnel are in <a href="#traffic" className="text-sky-300 hover:text-sky-200">Traffic</a>.
          </p>
        </>
      )}
    </div>
  );
}
