// Traffic: Google Analytics 4 figures read by the backend (GA4 Data API).
// Visitors who refuse cookies are not counted (Consent Mode), so these are a
// lower bound.
import { useCallback, useEffect, useState } from 'react';
import { adminGet } from './adminApi.js';
import { MeterList, TrendChart } from './charts.jsx';
import { Button, Notice, Panel, PanelTitle, Segmented, StatTile } from './ui.jsx';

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

function Ranked({ title, rows, aside }) {
  return (
    <Panel>
      <PanelTitle aside={aside}>{title}</PanelTitle>
      <MeterList rows={rows} format={num} />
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

  const funnel = t ? [
    { key: 'visit', name: 'Visited the site', value: t.users },
    { key: 'signup', name: 'Created an account', value: e('sign_up'), note: `${pct(e('sign_up'), t.users)} of visitors` },
    { key: 'pricing', name: 'Opened the prices', value: e('open_pricing'), note: `${pct(e('open_pricing'), t.users)} of visitors` },
    { key: 'checkout', name: 'Went to checkout', value: e('begin_checkout'), note: `${pct(e('begin_checkout'), e('open_pricing'))} of those` },
    { key: 'paid', name: 'Paid', value: e('purchase'), note: `${pct(e('purchase'), e('begin_checkout'))} of those` },
  ] : [];

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <Segmented label="Period" options={RANGES} value={days} onChange={setDays} />
        <span className="ml-auto text-[12px] text-slate-400 hidden sm:inline">
          {data?.generatedAt ? `Google Analytics · updated ${new Date(data.generatedAt).toLocaleTimeString()}` : ''}
        </span>
        <Button onClick={() => load(days, true)} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</Button>
      </div>
      {error && <Notice level="critical">{error}</Notice>}

      {t && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <StatTile label="On the site now" value={data.activeNow ?? '—'} sub="last 30 minutes" />
            <StatTile label="Visitors" value={num(t.users)} sub={`${num(t.newUsers)} new · ${num(avgUsers)} a day`}
              trend={byDate.length > 2 ? byDate.map(d => d.users) : null} />
            <StatTile label="Visits" value={num(t.sessions)} sub={`${num(t.pageViews)} pages viewed · ${t.sessions ? (t.pageViews / t.sessions).toFixed(1) : 0} per visit`} />
            <StatTile label="Engaged visits" value={`${t.engagementRate}%`} sub={`${duration(t.avgSessionSec)} per visit on average`} />
          </div>

          <Panel>
            <TrendChart
              title="Visitors per day"
              name="Visitors"
              data={byDate.map(d => ({
                key: d.day, tick: short(d.day), value: d.users, label: short(d.day),
                note: `${num(d.sessions)} visits · ${num(d.pageViews)} pages · ${num(d.newUsers)} new`,
              }))}
              format={num}
              integer
              average={avgUsers}
              averageLabel="Average per day:"
            />
          </Panel>

          <div className="grid lg:grid-cols-2 gap-3 sm:gap-4">
            <Panel>
              <PanelTitle aside="people">From visit to payment</PanelTitle>
              <MeterList rows={funnel} format={num} max={t.users || 1} />
              <p className="mt-3 text-[11px] text-slate-400">
                Also: {num(e('select_content'))} opened an aircraft or ship card · {num(e('watch_live'))} watched our live broadcast ·
                {' '}{num(e('checkout_cancel'))} left the checkout. Visitors who decline cookies are not counted.
              </p>
            </Panel>
            <Ranked title="Where visitors come from" aside="visits"
              rows={(data.channels || []).map(c => ({ key: c.channel, name: c.channel || '(not set)', value: c.sessions, note: `${num(c.users)} visitors` }))} />
            <Ranked title="Most viewed pages" aside="views"
              rows={(data.pages || []).map(p => ({ key: p.path, name: p.path || '(not set)', value: p.views, note: `${num(p.users)} visitors` }))} />
            <Ranked title="Countries" aside="visitors"
              rows={(data.countries || []).map(c => ({ key: c.country, name: c.country || '(not set)', value: c.users }))} />
          </div>
        </>
      )}
    </div>
  );
}
