// Traffic: Google Analytics 4 figures read by the backend (GA4 Data API).
// Visitors who refuse cookies are not counted (Consent Mode), so these are a
// lower bound.
import { useCallback, useEffect, useState } from 'react';
import { adminGet } from './adminApi.js';
import BarChart from './BarChart.jsx';
import { tickEvery } from './periods.js';
import { Button, Notice, Panel, Segmented, StatTile } from './ui.jsx';

const RANGES = [{ id: 7, label: '7 days' }, { id: 28, label: '28 days' }, { id: 90, label: '90 days' }];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (k) => `${MONTHS[Number(k.slice(5, 7)) - 1]} ${Number(k.slice(8, 10))}`;
const num = (v) => new Intl.NumberFormat('en-US').format(Math.round(v || 0));
const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '—');

function duration(sec) {
  if (!sec) return '0s';
  const m = Math.floor(sec / 60);
  return m ? `${m}m ${sec % 60}s` : `${sec}s`;
}

function Table({ title, cols, rows }) {
  return (
    <Panel className="p-0 overflow-x-auto">
      <h3 className="text-[13px] font-semibold text-slate-200 px-4 pt-3 pb-2">{title}</h3>
      {rows.length === 0 ? <p className="px-4 pb-3 text-[12px] text-slate-400">No data.</p> : (
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-slate-400 border-b border-white/10">
              {cols.map((c, i) => <th key={c[0]} className={`font-normal py-1.5 ${i ? 'text-right px-3' : 'text-left px-4'}`}>{c[1]}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, j) => (
              <tr key={j} className="border-t border-white/5 text-slate-200">
                {cols.map((c, i) => (
                  <td key={c[0]} className={`py-1.5 ${i ? 'text-right px-3 tabular-nums' : 'text-left px-4 break-all'}`}>
                    {i ? num(r[c[0]]) : (r[c[0]] || '(not set)')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function Setup() {
  return (
    <Panel>
      <h3 className="text-[13px] font-semibold text-slate-200 mb-2">Connect Google Analytics</h3>
      <p className="text-[12px] text-slate-300 mb-3">
        The site already sends visits to GA4. To see them here, the server needs read access to the GA4 property:
      </p>
      <ol className="list-decimal pl-5 space-y-1.5 text-[12px] text-slate-300">
        <li>Google Cloud console → create a project (or use one) → enable the <b>Google Analytics Data API</b>.</li>
        <li>IAM → Service accounts → create one (no roles needed) → Keys → Add key → JSON. Keep the file private.</li>
        <li>Google Analytics → Admin → Property access management → add the service account's email as <b>Viewer</b>.</li>
        <li>Google Analytics → Admin → Property details → copy the numeric <b>Property ID</b> (not the G-… measurement id).</li>
        <li>Railway → backend → Variables: <code className="text-sky-200">GA4_PROPERTY_ID</code> = that number, and
          {' '}<code className="text-sky-200">GA4_SERVICE_ACCOUNT_JSON</code> = the whole JSON file (or base64 of it). Redeploy.</li>
      </ol>
    </Panel>
  );
}

export default function TrafficTab() {
  const [days, setDays] = useState(28);
  const [state, setState] = useState({ loading: true, data: null, error: '' });

  const load = useCallback(async (d, fresh = false) => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const data = await adminGet(`/api/admin/traffic?days=${d}${fresh ? '&fresh=1' : ''}`);
      setState({ loading: false, data, error: '' });
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, []);
  useEffect(() => { load(days); }, [load, days]);

  const { loading, data, error } = state;
  if (data && data.configured === false) return <Setup />;
  const t = data?.totals;
  const ev = data?.events || {};
  const e = (name, k = 'users') => ev[name]?.[k] || 0;
  const byDate = data?.byDate || [];
  const avgUsers = byDate.length ? byDate.reduce((s, d) => s + d.users, 0) / byDate.length : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Period" options={RANGES} value={days} onChange={setDays} />
        <span className="ml-auto text-[12px] text-slate-400">
          {data?.generatedAt ? `Google Analytics · updated ${new Date(data.generatedAt).toLocaleTimeString()}` : ''}
        </span>
        <Button onClick={() => load(days, true)} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</Button>
      </div>
      {error && <Notice level="critical">{error}</Notice>}

      {t && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile label="On the site now" value={data.activeNow ?? '—'} sub="last 30 minutes" />
            <StatTile label="Visitors" value={num(t.users)} sub={`${num(t.newUsers)} new`} />
            <StatTile label="Visits" value={num(t.sessions)} sub={`${num(t.pageViews)} pages viewed`} />
            <StatTile label="Engaged visits" value={`${t.engagementRate}%`} sub={`${duration(t.avgSessionSec)} per visit on average`} />
          </div>

          <Panel>
            <BarChart
              title="Visitors per day"
              data={byDate.map(d => ({
                key: d.day, tick: short(d.day), value: d.users,
                label: `${short(d.day)} · ${num(d.sessions)} visits, ${num(d.pageViews)} pages, ${num(d.newUsers)} new`,
              }))}
              format={num}
              tickEvery={tickEvery(byDate.length, 10)}
              average={avgUsers}
              averageLabel="Average per day:"
            />
          </Panel>

          <Panel>
            <h3 className="text-[13px] font-semibold text-slate-200 mb-2">From visit to payment</h3>
            <table className="w-full text-[12px] tabular-nums">
              <thead>
                <tr className="text-slate-400 border-b border-white/10">
                  <th className="font-normal text-left py-1.5">Step</th>
                  <th className="font-normal text-right py-1.5 px-3">People</th>
                  <th className="font-normal text-right py-1.5">Of the step before</th>
                </tr>
              </thead>
              <tbody className="text-slate-200">
                {[
                  ['Visited the site', t.users, null],
                  ['Created an account', e('sign_up'), t.users],
                  ['Opened the prices', e('open_pricing'), t.users],
                  ['Went to checkout', e('begin_checkout'), e('open_pricing')],
                  ['Paid', e('purchase'), e('begin_checkout')],
                ].map(([name, n, before]) => (
                  <tr key={name} className="border-t border-white/5">
                    <td className="py-1.5">{name}</td>
                    <td className="py-1.5 px-3 text-right">{num(n)}</td>
                    <td className="py-1.5 text-right text-slate-400">{before == null ? '' : pct(n, before)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-slate-400">
              Also: {num(e('select_content'))} opened an aircraft or ship card · {num(e('watch_live'))} watched our live broadcast ·
              {' '}{num(e('checkout_cancel'))} left the checkout. Visitors who decline cookies are not counted.
            </p>
          </Panel>

          <div className="grid lg:grid-cols-2 gap-4">
            <Table title="Most viewed pages" cols={[['path', 'Page'], ['views', 'Views'], ['users', 'Visitors']]} rows={data.pages} />
            <div className="space-y-4">
              <Table title="Where visitors come from" cols={[['channel', 'Channel'], ['sessions', 'Visits'], ['users', 'Visitors']]} rows={data.channels} />
              <Table title="Countries" cols={[['country', 'Country'], ['users', 'Visitors']]} rows={data.countries} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
