// System: the public /api/status in readable form, plus which keys the
// server has (never their values) and the process figures. Refreshes every 30 s.
import { useCallback, useEffect, useState } from 'react';
import { adminGet, ago } from './adminApi.js';
import { BACKEND } from '../utils/config.js';
import { Notice, Panel, StatusChip } from './ui.jsx';

const MIN = 60_000;

function freshness(iso, okMin, warnMin) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return { level: 'critical', label: 'never' };
  const age = Date.now() - t;
  if (age <= okMin * MIN) return { level: 'good', label: ago(iso) };
  if (age <= warnMin * MIN) return { level: 'warning', label: ago(iso) };
  return { level: 'critical', label: ago(iso) };
}

function Row({ name, chip, detail }) {
  return (
    <tr className="border-t border-white/5">
      <td className="py-1.5 pr-4 text-slate-300 whitespace-nowrap">{name}</td>
      <td className="py-1.5 pr-4">{chip}</td>
      <td className="py-1.5 text-slate-400">{detail}</td>
    </tr>
  );
}

function sourceRows(st) {
  const s = st.sources || {};
  const rows = [];
  const db = { ok: ['good', 'Connected'], unreachable: ['critical', 'Unreachable'], schema_missing: ['critical', 'Tables missing'], disabled: ['warning', 'Not configured'] }[st.database] || ['warning', st.database];
  rows.push(['Database (Supabase)', db, '']);
  const ac = freshness(st.lastAircraftUpdate, 3, 10);
  rows.push(['Aircraft (ADS-B)', [ac.level, `${st.aircraft} · ${ac.label}`], 'adsb.lol / adsb.fi / airplanes.live']);
  const sh = freshness(st.lastShipUpdate, 5, 15);
  rows.push(['Ships', [sh.level, `${st.ships} · ${sh.label}`], '']);
  if (s.ais) {
    const level = s.ais.status === 'connected' ? (s.ais.messagesPerMin > 0 ? 'good' : 'warning') : s.ais.status === 'disabled' ? 'warning' : 'critical';
    rows.push(['AIS stream', [level, s.ais.status], `${s.ais.messagesPerMin ?? 0} msg/min · ${s.ais.warshipsShown ?? 0} warships shown of ${s.ais.warshipsKnown ?? 0} known`]);
  }
  const nw = freshness(st.lastNewsUpdate, 15, 45);
  rows.push(['News', [nw.level, `${st.news} · ${nw.label}`], '']);
  if (s.rss) {
    const failing = s.rss.failing?.length || 0;
    rows.push(['RSS feeds', [failing === 0 ? 'good' : failing > 5 ? 'critical' : 'warning', `${s.rss.ok}/${s.rss.total} OK`],
      failing ? `Failing: ${s.rss.failing.slice(0, 6).map(f => f.name || f).join(', ')}` : '']);
  }
  if (s.gdelt) rows.push(['GDELT', [s.gdelt.status === 'ok' ? 'good' : 'warning', String(s.gdelt.status).replace(/_/g, ' ')], '']);
  const cf = freshness(st.lastConflictUpdate, 30, 120);
  rows.push(['Conflict events', [cf.level, `${st.conflicts} · ${cf.label}`], `${st.firms} NASA FIRMS hotspots`]);
  if (s.cameras) {
    const { live = 0, offline = 0, unknown = 0 } = s.cameras;
    rows.push(['Cameras', [live > 0 ? 'good' : unknown > 0 ? 'warning' : 'critical', `${live} live`], `${offline} offline · ${unknown} not checked`]);
  }
  if (st.ai) {
    const ai = st.ai;
    const down = ai.providers?.length === 0;
    const failRate = ai.calls ? ai.failures / ai.calls : 0;
    rows.push(['AI analysis', [down ? 'warning' : failRate > 0.3 ? 'warning' : 'good', down ? 'No provider' : (ai.providers || []).join(', ')],
      [ai.lastModel && `last: ${ai.lastModel} ${ago(ai.lastSuccessAt)}`, ai.calls ? `${ai.failures}/${ai.calls} calls failed` : '',
        ai.lastError ? `last error: ${ai.lastError.provider} ${ai.lastError.reason} (${ago(ai.lastError.at)})` : ''].filter(Boolean).join(' · ')]);
  }
  const x = { on: ['good', 'Posting'], 'no-keys': ['warning', 'No keys'], 'disabled-local': ['warning', 'Off (local)'] }[st.x] || ['warning', String(st.x)];
  rows.push(['X (Twitter)', x, 'critical alerts are posted automatically']);
  return rows;
}

const CONFIG = [
  ['database', 'Supabase (accounts, history)'],
  ['stripe', 'Stripe payments'],
  ['stripeWebhook', 'Stripe webhook secret'],
  ['aisstream', 'AISStream key (warships worldwide)'],
  ['youtubeApi', 'YouTube API key (camera checks)'],
  ['gemini', 'Gemini key'],
  ['ollama', 'Ollama URL'],
  ['firms', 'NASA FIRMS key'],
  ['acled', 'ACLED key'],
  ['newsapi', 'NewsAPI key'],
  ['ga4', 'Google Analytics access (Traffic tab)'],
];

export default function SystemTab() {
  const [status, setStatus] = useState(null);
  const [system, setSystem] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [st, sys] = await Promise.all([
        fetch(`${BACKEND}/api/status`).then(r => (r.ok ? r.json() : Promise.reject(new Error(`status HTTP ${r.status}`)))),
        adminGet('/api/admin/system'),
      ]);
      setStatus(st); setSystem(sys); setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <div className="space-y-4">
      {error && <Notice level="critical">Backend not reachable: {error}</Notice>}
      {status && (
        <Panel>
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 mb-3">
            <h3 className="text-[13px] font-semibold text-slate-200">Data sources</h3>
            <span className="text-[12px] text-slate-400">{status.clients} visitors connected now · {status.alerts} alerts in the feed</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]"><tbody>
              {sourceRows(status).map(([name, [level, label], detail]) => (
                <Row key={name} name={name} chip={<StatusChip level={level} label={label} />} detail={detail} />
              ))}
            </tbody></table>
          </div>
        </Panel>
      )}
      {system && (
        <div className="grid lg:grid-cols-2 gap-4">
          <Panel>
            <h3 className="text-[13px] font-semibold text-slate-200 mb-2">Configuration on the server</h3>
            <table className="w-full text-[12px]"><tbody>
              {CONFIG.map(([key, name]) => (
                <Row key={key} name={name}
                  chip={<StatusChip level={system.config[key] ? 'good' : 'warning'} label={system.config[key] ? 'Set' : 'Missing'} />}
                  detail="" />
              ))}
            </tbody></table>
          </Panel>
          <Panel>
            <h3 className="text-[13px] font-semibold text-slate-200 mb-2">Server process</h3>
            <table className="w-full text-[12px]"><tbody>
              <Row name="Deployed commit" chip={<span className="text-slate-200 font-mono">{system.commit || '—'}</span>} detail="" />
              <Row name="Running since" chip={<span className="text-slate-200">{ago(system.startedAt)}</span>} detail={new Date(system.startedAt).toLocaleString()} />
              <Row name="Memory" chip={<span className="text-slate-200 tabular-nums">{system.memoryMB.rss} MB</span>} detail={`${system.memoryMB.heapUsed} MB JavaScript heap`} />
              <Row name="Node.js" chip={<span className="text-slate-200">{system.node}</span>} detail="" />
            </tbody></table>
          </Panel>
        </div>
      )}
    </div>
  );
}
