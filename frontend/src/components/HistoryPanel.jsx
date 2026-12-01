/**
 * HistoryPanel — the Pro analytics dashboard.
 *
 * Design rules (dataviz skill): every chart says what it counts and over which
 * window; one time-range control scopes every tab; ranked bars with readable
 * names instead of pies; one axis per chart (altitude and speed are separate
 * charts); every chart has a table view; colour follows the entity (aircraft
 * blue, ships aqua, roles = the map icon colours) and severity always comes
 * with its name, never colour alone. Units match the rest of the app (ft, kt).
 *
 * Opens as a centred dialog; can be minimised to a bottom-right widget (handy
 * to see a historical trail on the globe while the panel stays open).
 */
import React, { useState, useCallback, useEffect, useMemo, memo } from 'react';
import { createPortal } from 'react-dom';
import * as Cesium from 'cesium';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceDot } from 'recharts';

import { BACKEND } from '../utils/config.js';
import { useDialog } from '../hooks/useDialog.js';
import { authFetch } from '../utils/authFetch.js';
import { track } from '../utils/track.js';
import { getAircraftRole, AIRCRAFT_ROLES, getAircraftTypeName, resolveCountry } from '../utils/militaryFilter.js';

// ── Palette: dark steps of the dataviz reference palette, validated on the
//    card surface (#0e141e): blue/aqua pass CVD + normal-vision + contrast ──
const V = {
  surface: '#0e141e', grid: '#1b2330', axis: '#2a3340', ink: '#e2e8f0', ink2: '#94a3b8',
  aircraft: '#338ced', ships: '#00a888',
};
// Status colours never carry meaning alone: always icon + name + number
const SEVERITY = [
  { key: 'critical', label: 'Critical', color: '#dc3c3d', icon: '▲' },
  { key: 'high',     label: 'High',     color: '#f18a59', icon: '◆' },
  { key: 'medium',   label: 'Medium',   color: '#fbb315', icon: '●' },
  { key: 'low',      label: 'Low',      color: '#0aac23', icon: '○' },
];
const SEV = Object.fromEntries(SEVERITY.map(s => [s.key, s]));
// Positions are kept 7 days, so the longest window is 7 days
const RANGES = [{ h: 6, label: '6 h' }, { h: 24, label: '24 h' }, { h: 48, label: '48 h' }, { h: 168, label: '7 days' }];
const rangeText = (h) => (h >= 168 ? 'last 7 days' : `last ${h} hours`);

// ── Formatting ──────────────────────────────────────────────────────────────
const fmt = (n) => (n == null || Number.isNaN(+n) ? '—' : Number(n).toLocaleString('en-US'));
const pct = (n, total) => (total ? `${Math.round((n / total) * 100)}%` : '');
const M_TO_FT = 3.28084;
function fmtDuration(min) {
  if (!min) return '—';
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? `${h} h ${m ? `${m} m` : ''}`.trim() : `${m} m`;
}
function timeAgo(ts) {
  if (!ts) return '—';
  const s = Math.max(0, Math.floor((Date.now() - new Date(ts).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
const utcTime = (ts) => new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const utcDay = (ts) => new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const utcDayTime = (ts) => `${utcDay(ts)} ${utcTime(ts)}`;
// Names only: flag emojis render as two letters on Windows
const countryName = (code) => (!code || code === 'Unknown' ? 'Unknown' : resolveCountry(code).name);

// ── Data ────────────────────────────────────────────────────────────────────
const DB_DOWN_MSG = 'The historical database is temporarily unavailable. Live data on the globe is unaffected.';

async function fetchAPI(path) {
  const r = await authFetch(`${BACKEND}${path}`);
  const d = await r.json().catch(() => null);
  if (d?.code === 'DB_UNAVAILABLE' || d?.code === 'DB_SCHEMA_MISSING') throw new Error(DB_DOWN_MSG);
  if (d?.code === 'AUTH_REQUIRED' || d?.code === 'PRO_REQUIRED') throw new Error(d.error);
  if (!r.ok) throw new Error(d?.error || `Request failed (HTTP ${r.status})`);
  if (d?.error) throw new Error(d.error);
  return d;
}

/** Fetch several endpoints; keeps the previous data on screen while refetching. */
function useFetchAll(paths) {
  const key = paths.join('|');
  const [state, setState] = useState({ data: null, loading: true, error: '' });
  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true, error: '' }));
    Promise.all(paths.map(p => fetchAPI(p).then(d => ({ ok: true, d }), e => ({ ok: false, e }))))
      .then(results => {
        if (!alive) return;
        const firstErr = results.find(r => !r.ok)?.e?.message || '';
        setState({ data: results.map(r => (r.ok ? r.d : null)), loading: false, error: firstErr });
      });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

// ── UI primitives ───────────────────────────────────────────────────────────
const Notice = ({ tone = 'info', children }) => (
  <div role={tone === 'error' ? 'alert' : 'status'}
    className={`rounded-lg px-3 py-2 text-[12px] leading-snug font-sans border ${
      tone === 'error' ? 'bg-red-950/40 border-red-500/30 text-red-200'
      : tone === 'warn' ? 'bg-amber-950/30 border-amber-500/25 text-amber-100'
      : 'bg-white/[0.03] border-white/[0.07] text-slate-300'}`}>
    {children}
  </div>
);

const Empty = ({ children }) => (
  <div className="py-8 text-center text-[12px] font-sans text-slate-400">{children}</div>
);

const Card = ({ title, subtitle, action, children, className = '' }) => (
  <section className={`rounded-xl border border-white/[0.06] p-4 min-w-0 ${className}`} style={{ background: V.surface }}>
    <header className="flex items-start gap-3 mb-3">
      <div className="min-w-0 flex-1">
        <h3 className="font-sans text-[13px] font-semibold text-slate-100 leading-tight">{title}</h3>
        {subtitle && <p className="font-sans text-[11.5px] text-slate-400 mt-1 leading-snug">{subtitle}</p>}
      </div>
      {action}
    </header>
    {children}
  </section>
);

const ViewToggle = ({ table, onToggle }) => (
  <button type="button" onClick={onToggle}
    className="shrink-0 font-sans text-[11px] text-slate-400 hover:text-white border border-white/10 hover:border-white/25 rounded-md px-2 py-1 transition-colors"
    aria-pressed={table}>
    {table ? 'Chart' : 'Table'}
  </button>
);

const DataTable = ({ columns, rows, onRow, maxHeight }) => (
  <div className="overflow-x-auto" style={maxHeight ? { maxHeight, overflowY: 'auto' } : undefined}>
    <table className="w-full font-sans text-[12px]">
      <thead className="sticky top-0" style={{ background: V.surface }}>
        <tr className="text-slate-400 border-b border-white/[0.08]">
          {columns.map(c => (
            <th key={c.key} scope="col" className={`py-1.5 px-2 font-medium whitespace-nowrap ${c.align === 'right' ? 'text-right' : 'text-left'}`}>{c.label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.key ?? i}
            className={`border-b border-white/[0.04] ${onRow ? 'cursor-pointer hover:bg-white/[0.04]' : ''}`}
            onClick={onRow ? () => onRow(r) : undefined}>
            {columns.map(c => (
              <td key={c.key} className={`py-1.5 px-2 text-slate-200 ${c.align === 'right' ? 'text-right tabular-nums' : ''} ${c.className || ''}`}>
                {c.render ? c.render(r) : r[c.key]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const StatTile = ({ label, value, sub, marker }) => (
  <div className="rounded-xl border border-white/[0.06] px-3.5 py-3 min-w-0" style={{ background: V.surface }}>
    <div className="flex items-center gap-1.5 font-sans text-[11.5px] text-slate-400">
      {marker && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: marker }} aria-hidden="true" />}
      <span className="leading-snug">{label}</span>
    </div>
    <div className="font-sans text-[24px] font-semibold text-slate-50 leading-tight mt-1">{value}</div>
    {sub && <div className="font-sans text-[11.5px] text-slate-400 mt-0.5 leading-snug">{sub}</div>}
  </div>
);

/**
 * Ranked horizontal bars. One measure → one colour; an optional marker dot
 * beside the label carries identity (e.g. the role colour used on the map).
 */
const RankBars = ({ rows, color = V.aircraft, total, unit = '', onSelect }) => {
  const max = Math.max(1, ...rows.map(r => r.value));
  return (
    <ul className="space-y-2">
      {rows.map(r => {
        const inner = (
          <>
            <div className="flex items-baseline gap-2 font-sans text-[12px]">
              {r.marker && <span className="w-2 h-2 rounded-full shrink-0 self-center" style={{ background: r.marker }} aria-hidden="true" />}
              <span className={`truncate ${r.muted ? 'text-slate-400' : 'text-slate-200'}`}>{r.label}</span>
              {r.sub && <span className="text-slate-500 text-[11px] truncate">{r.sub}</span>}
              <span className="ml-auto shrink-0 tabular-nums text-slate-100 font-medium">{fmt(r.value)}</span>
              {total ? <span className="shrink-0 w-9 text-right tabular-nums text-slate-400 text-[11px]">{pct(r.value, total)}</span> : null}
            </div>
            <div className="mt-1 h-2 rounded-r-[4px] rounded-l-[1px]" aria-hidden="true"
              style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%`, background: r.muted ? V.axis : color }} />
          </>
        );
        return (
          <li key={r.key} title={`${r.label}: ${fmt(r.value)}${unit ? ` ${unit}` : ''}${total ? ` (${pct(r.value, total)})` : ''}`}>
            {onSelect
              ? <button type="button" onClick={() => onSelect(r)} className="w-full text-left rounded-md -mx-1 px-1 py-0.5 hover:bg-white/[0.04] focus-visible:bg-white/[0.06] outline-none">{inner}</button>
              : inner}
          </li>
        );
      })}
    </ul>
  );
};

/** Single-series line over time: 2px line, crosshair tooltip, peak marked. */
const TimeLine = ({ points, color, unit, hours, height = 180 }) => {
  const data = points.map(p => ({ t: new Date(p.t).getTime(), v: p.v }));
  const peak = data.reduce((best, p) => (p.v > (best?.v ?? -1) ? p : best), null);
  const tick = (t) => (hours > 48 ? utcDay(t) : utcTime(t));
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={V.grid} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={tick}
            tick={{ fill: V.ink2, fontSize: 11 }} tickLine={false} axisLine={{ stroke: V.axis }} minTickGap={28} />
          <YAxis allowDecimals={false} tick={{ fill: V.ink2, fontSize: 11 }} tickLine={false} axisLine={false} width={40}
            tickFormatter={(v) => (v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : fmt(v))} />
          <Tooltip
            cursor={{ stroke: V.ink2, strokeWidth: 1 }}
            content={({ active, payload }) => (active && payload?.length ? (
              <div className="rounded-md border border-white/15 px-2.5 py-1.5 font-sans text-[12px] shadow-xl" style={{ background: '#0a0f17' }}>
                <div className="text-slate-400">{utcDayTime(payload[0].payload.t)} UTC</div>
                <div className="text-slate-100"><span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: color }} />{fmt(payload[0].value)} {unit}</div>
              </div>
            ) : null)} />
          <Line type="monotone" dataKey="v" stroke={color} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: V.surface, strokeWidth: 2 }} isAnimationActive={false} />
          {peak && <ReferenceDot x={peak.t} y={peak.v} r={4} fill={color} stroke={V.surface} strokeWidth={2} />}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};

const SeverityList = ({ counts }) => {
  const total = SEVERITY.reduce((s, x) => s + (counts[x.key] || 0), 0);
  if (!total) return <Empty>No alerts in this window.</Empty>;
  return (
    <ul className="space-y-2">
      {SEVERITY.map(s => (
        <li key={s.key} className="font-sans text-[12px]">
          <div className="flex items-center gap-2">
            <span style={{ color: s.color }} aria-hidden="true">{s.icon}</span>
            <span className="text-slate-200">{s.label}</span>
            <span className="ml-auto tabular-nums text-slate-100 font-medium">{fmt(counts[s.key] || 0)}</span>
            <span className="w-9 text-right tabular-nums text-slate-400 text-[11px]">{pct(counts[s.key] || 0, total)}</span>
          </div>
          <div className="mt-1 h-2 rounded-r-[4px] rounded-l-[1px]" aria-hidden="true"
            style={{ width: `${Math.max(1.5, ((counts[s.key] || 0) / total) * 100)}%`, background: s.color }} />
        </li>
      ))}
    </ul>
  );
};

const SevBadge = ({ severity }) => {
  const s = SEV[severity];
  if (!s) return null;
  return (
    <span className="inline-flex items-center gap-1 font-sans text-[11px] font-medium shrink-0" style={{ color: s.color }}>
      <span aria-hidden="true">{s.icon}</span>{s.label}
    </span>
  );
};

const Chips = ({ options, value, onChange, label }) => (
  <div className="flex gap-1 flex-wrap" role="radiogroup" aria-label={label}>
    {options.map(o => (
      <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
        className={`font-sans text-[11.5px] rounded-full px-2.5 py-1 border transition-colors ${
          value === o.value ? 'border-hud-green/60 bg-hud-green/10 text-hud-green' : 'border-white/10 text-slate-400 hover:text-white hover:border-white/25'}`}>
        {o.label}
      </button>
    ))}
  </div>
);

// ════════════════════════════════════════════════════════════════════════════
// OVERVIEW
// ════════════════════════════════════════════════════════════════════════════
const OverviewTab = ({ hours, liveCounts, onOpenTrail }) => {
  const { data, loading, error } = useFetchAll([
    `/api/analytics/overview?hours=${hours}`,
    `/api/analytics/alerts-by-severity?hours=${hours}`,
    `/api/analytics/conflicts-by-type?hours=${hours}`,
    '/api/history/stats?days=14',
  ]);
  const [ov, sevRows, ctypes, daily] = data || [];
  const [tables, setTables] = useState({});
  const toggle = (k) => setTables(t => ({ ...t, [k]: !t[k] }));

  const derived = useMemo(() => {
    if (!ov) return null;
    const totalAc = ov.totals?.aircraft || 0;
    // Roles from the ICAO type code — same grouping and colours as the map icons
    const roleCount = {};
    for (const t of ov.types || []) {
      const role = t.type === 'Unknown' ? 'other' : getAircraftRole(t.type);
      roleCount[role] = (roleCount[role] || 0) + t.aircraft;
    }
    const roles = Object.entries(roleCount)
      .map(([role, n]) => ({ key: role, label: AIRCRAFT_ROLES[role]?.label || role, value: n, marker: AIRCRAFT_ROLES[role]?.color, muted: role === 'other' }))
      .sort((a, b) => (a.muted - b.muted) || b.value - a.value);
    // Countries: top 8, the rest folded into "Other countries", Unknown last
    const known = (ov.countries || []).filter(c => c.code !== 'Unknown');
    const unknown = (ov.countries || []).find(c => c.code === 'Unknown');
    const countries = known.slice(0, 8).map(c => ({ key: c.code, label: countryName(c.code), value: c.aircraft }));
    const rest = known.slice(8).reduce((s, c) => s + c.aircraft, 0);
    if (rest) countries.push({ key: 'other', label: `Other countries (${known.length - 8})`, value: rest, muted: true });
    if (unknown) countries.push({ key: 'unknown', label: 'Unknown', value: unknown.aircraft, muted: true });
    const types = (ov.types || []).filter(t => t.type !== 'Unknown').slice(0, 10)
      .map(t => ({ key: t.type, label: getAircraftTypeName(t.type) || t.type, sub: getAircraftTypeName(t.type) !== t.type ? t.type : '', value: t.aircraft }));
    const hourly = ov.hourly || [];
    const acPeak = hourly.reduce((b, h) => (h.aircraft > (b?.aircraft ?? -1) ? h : b), null);
    const shipPeak = hourly.reduce((b, h) => (h.ships > (b?.ships ?? -1) ? h : b), null);
    return { totalAc, roles, countries, types, hourly, acPeak, shipPeak };
  }, [ov]);

  if (!data && loading) return <Empty>Loading analytics…</Empty>;
  if (!ov) return <Notice tone="error">{error || 'Analytics are not available right now.'}</Notice>;

  const sevCounts = Object.fromEntries((sevRows || []).map(r => [r.severity, Number(r.count) || 0]));
  const alertTotal = Object.values(sevCounts).reduce((s, n) => s + n, 0);
  const eventTotal = (ctypes || []).reduce((s, c) => s + (Number(c.count) || 0), 0);
  const windowStart = Date.now() - hours * 3600_000;
  const partial = ov.coverage_since && new Date(ov.coverage_since).getTime() > windowStart + 3600_000;
  const unitWord = ov.metric === 'unique' ? 'aircraft' : 'positions';
  const lc = liveCounts || {};
  const d = derived;

  return (
    <div className={`space-y-4 transition-opacity ${loading ? 'opacity-60' : ''}`}>
      {error && <Notice tone="error">{error}</Notice>}
      {ov.degraded && <Notice tone="warn">Counts are approximate for now: they show logged positions rather than unique aircraft until the analytics upgrade is applied.</Notice>}
      {partial && <Notice>History starts on {utcDayTime(ov.coverage_since)} UTC, so the {rangeText(hours)} are only partly covered.</Notice>}

      {/* Headline numbers for the selected window */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatTile label="Military aircraft" value={fmt(ov.totals?.aircraft)} sub={`seen in the ${rangeText(hours)}`} marker={V.aircraft} />
        <StatTile label="Warships with live AIS" value={fmt(ov.totals?.ships)} sub={`seen in the ${rangeText(hours)}`} marker={V.ships} />
        <StatTile label="Threat alerts" value={fmt(alertTotal)} sub={sevCounts.critical ? `${fmt(sevCounts.critical)} critical` : 'none critical'} />
        <StatTile label="Conflict events" value={fmt(eventTotal)} sub="news, ACLED and fires" />
        <StatTile label="Countries" value={fmt(ov.totals?.countries)} sub="operating the aircraft" />
      </div>
      <p className="font-sans text-[11.5px] text-slate-400 -mt-1">
        On the globe right now: <span className="text-slate-200">{fmt(lc.aircraft)} aircraft</span> and <span className="text-slate-200">{fmt(lc.liveShips ?? lc.ships)} warships with live AIS</span>{lc.liveShips != null && lc.ships > lc.liveShips ? <> ({fmt(lc.ships - lc.liveShips)} more shown at their last known port)</> : null}, with your filters.
      </p>

      {/* Activity over time — two charts, one axis each (different scales) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Card className="lg:col-span-2" title={ov.metric === 'unique' ? 'Military aircraft tracked per hour' : 'Logged aircraft positions per hour'}
          subtitle={`${ov.metric === 'unique' ? 'Unique aircraft with at least one position in each hour' : 'Positions logged each hour (one about every 10 min per moving aircraft)'}, UTC.${d.acPeak ? ` Peak: ${fmt(d.acPeak.aircraft)} at ${utcDayTime(d.acPeak.hour)}.` : ''}`}
          action={<ViewToggle table={tables.hourly} onToggle={() => toggle('hourly')} />}>
          {!d.hourly.length ? <Empty>No positions recorded in this window yet.</Empty>
            : tables.hourly
              ? <DataTable maxHeight={220} columns={[{ key: 'h', label: 'Hour (UTC)' }, { key: 'a', label: 'Aircraft', align: 'right' }, { key: 's', label: 'Warships', align: 'right' }]}
                  rows={[...d.hourly].reverse().map(h => ({ key: h.hour, h: utcDayTime(h.hour), a: fmt(h.aircraft), s: fmt(h.ships) }))} />
              : <TimeLine points={d.hourly.map(h => ({ t: h.hour, v: h.aircraft }))} color={V.aircraft} unit={unitWord} hours={hours} />}
        </Card>
        <Card title={ov.metric === 'unique' ? 'Warships with live AIS per hour' : 'Logged ship positions per hour'}
          subtitle={`Ships shown at their home port are not counted.${d.shipPeak?.ships ? ` Peak: ${fmt(d.shipPeak.ships)}.` : ''}`}>
          {!d.hourly.length ? <Empty>No ship positions yet.</Empty>
            : <TimeLine points={d.hourly.map(h => ({ t: h.hour, v: h.ships }))} color={V.ships} unit={ov.metric === 'unique' ? 'ships' : 'positions'} hours={hours} />}
        </Card>
      </div>

      {/* Who is flying */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Card title="By role" subtitle="Unique aircraft per role, from the ICAO type code. Same colours as the map icons."
          action={<ViewToggle table={tables.roles} onToggle={() => toggle('roles')} />}>
          {!d.roles.length ? <Empty>No aircraft in this window.</Empty>
            : tables.roles
              ? <DataTable columns={[{ key: 'label', label: 'Role' }, { key: 'value', label: 'Aircraft', align: 'right' }, { key: 'p', label: 'Share', align: 'right' }]}
                  rows={d.roles.map(r => ({ ...r, p: pct(r.value, d.totalAc) }))} />
              : <RankBars rows={d.roles} total={d.totalAc} unit="aircraft" />}
        </Card>
        <Card title="By country" subtitle="Country of registration, from the aircraft's ICAO address. NATO's AWACS fleet is registered in Luxembourg."
          action={<ViewToggle table={tables.countries} onToggle={() => toggle('countries')} />}>
          {!d.countries.length ? <Empty>No aircraft in this window.</Empty>
            : tables.countries
              ? <DataTable columns={[{ key: 'label', label: 'Country' }, { key: 'value', label: 'Aircraft', align: 'right' }, { key: 'p', label: 'Share', align: 'right' }]}
                  rows={d.countries.map(r => ({ ...r, p: pct(r.value, d.totalAc) }))} />
              : <RankBars rows={d.countries} total={d.totalAc} unit="aircraft" />}
        </Card>
        <Card title="Most common types" subtitle="Unique aircraft per type. Trainers and helicopters often lead: fighters rarely broadcast."
          action={<ViewToggle table={tables.types} onToggle={() => toggle('types')} />}>
          {!d.types.length ? <Empty>No aircraft types recorded.</Empty>
            : tables.types
              ? <DataTable columns={[{ key: 'label', label: 'Type' }, { key: 'key', label: 'Code' }, { key: 'value', label: 'Aircraft', align: 'right' }]} rows={d.types} />
              : <RankBars rows={d.types} unit="aircraft" />}
        </Card>
      </div>

      {/* Alerts and events */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Card title="Threat alerts by severity" subtitle={`Alerts raised from verified news in the ${rangeText(hours)}.`}>
          <SeverityList counts={sevCounts} />
        </Card>
        <Card title="Conflict events by type" subtitle="Geolocated events: strikes, fires (NASA FIRMS), clashes."
          action={<ViewToggle table={tables.ctypes} onToggle={() => toggle('ctypes')} />}>
          {!(ctypes || []).length ? <Empty>No conflict events in this window.</Empty>
            : tables.ctypes
              ? <DataTable columns={[{ key: 'label', label: 'Type' }, { key: 'value', label: 'Events', align: 'right' }]}
                  rows={ctypes.map(c => ({ key: c.event_type, label: eventLabel(c.event_type), value: fmt(c.count) }))} />
              : <RankBars rows={ctypes.slice(0, 8).map(c => ({ key: c.event_type, label: eventLabel(c.event_type), value: Number(c.count) || 0 }))} color="#e76624" total={eventTotal} unit="events" />}
        </Card>
      </div>

      {/* Most observed aircraft */}
      <Card title="Most observed aircraft"
        subtitle={`Aircraft seen for longest in the ${rangeText(hours)} (a position is logged about every 10 minutes while they move). Select one to see its flight history.`}>
        {!(ov.top || []).length ? <Empty>No aircraft recorded in this window yet.</Empty> : (
          <DataTable maxHeight={320} onRow={(r) => onOpenTrail(r.entity_id)}
            columns={[
              { key: 'cs', label: 'Callsign', render: r => <span className="font-medium text-slate-100">{r.callsign || r.entity_id}</span> },
              { key: 'type', label: 'Type', render: r => <span className="text-slate-300">{r.aircraft_type ? getAircraftTypeName(r.aircraft_type) : '—'}</span> },
              { key: 'country', label: 'Country', render: r => <span className="text-slate-300 whitespace-nowrap">{countryName(r.country)}</span> },
              { key: 'obs', label: 'Time seen', align: 'right', render: r => fmtDuration(r.minutes_observed) },
              { key: 'last', label: 'Last seen', align: 'right', render: r => <span className="text-slate-400">{r.last_seen ? timeAgo(r.last_seen) : '—'}</span> },
              { key: 'go', label: '', align: 'right', render: () => <span className="text-hud-green text-[11px]">History →</span> },
            ]}
            rows={ov.top.map(t => ({ ...t, key: t.entity_id }))} />
        )}
      </Card>

      {/* Daily summary */}
      {(daily || []).length > 0 && (
        <Card title="Daily summary" subtitle="Last 14 days. “Most at once” is the highest number seen at the same time that day.">
          <DataTable columns={[
            { key: 'date', label: 'Date (UTC)' },
            { key: 'aircraft_count', label: 'Aircraft, most at once', align: 'right' },
            { key: 'ship_count', label: 'Warships', align: 'right' },
            { key: 'alert_count', label: 'Alerts', align: 'right' },
            { key: 'critical_alerts', label: 'Critical', align: 'right' },
            { key: 'conflict_count', label: 'Events', align: 'right' },
            { key: 'news_count', label: 'News', align: 'right' },
          ]} rows={[...daily].reverse().map(s => ({ ...s, key: s.date, date: s.date ? utcDay(`${s.date}T12:00:00Z`) : '—' }))} />
        </Card>
      )}
    </div>
  );
};

const EVENT_LABELS = {
  airstrike: 'Airstrikes', missile: 'Missile strikes', explosion: 'Explosions', fire: 'Fires (satellite)',
  drone: 'Drone strikes', artillery: 'Artillery', naval: 'Naval incidents', troops: 'Troop movements',
  unrest: 'Unrest', conflict: 'Armed clashes', unknown: 'Unclassified',
};
const eventLabel = (t) => EVENT_LABELS[t] || (t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Unclassified');

// ════════════════════════════════════════════════════════════════════════════
// ALERTS
// ════════════════════════════════════════════════════════════════════════════
const AlertsTab = ({ hours, onFlyTo }) => {
  const [severity, setSeverity] = useState('all');
  const p = new URLSearchParams({ hours, limit: 500 });
  if (severity !== 'all') p.set('severity', severity);
  const { data, loading, error } = useFetchAll([`/api/history/alerts?${p}`]);
  const alerts = Array.isArray(data?.[0]) ? data[0] : [];
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 flex-wrap">
        <Chips label="Severity" value={severity} onChange={setSeverity}
          options={[{ value: 'all', label: 'All' }, ...SEVERITY.slice(0, 3).map(s => ({ value: s.key, label: s.label }))]} />
        <span className="ml-auto font-sans text-[11.5px] text-slate-400">{fmt(alerts.length)} alerts · {rangeText(hours)}</span>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {!data && loading ? <Empty>Loading alerts…</Empty> : (
        <ul className={`space-y-1.5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          {alerts.map((a, i) => (
            <li key={a.alert_id || i}>
              <button type="button" disabled={a.lat == null}
                onClick={() => onFlyTo({ lat: a.lat, lon: a.lon })}
                className="w-full text-left rounded-lg border border-white/[0.06] hover:border-white/20 px-3 py-2.5 transition-colors disabled:cursor-default"
                style={{ background: V.surface }}>
                <div className="flex items-center gap-2 flex-wrap">
                  <SevBadge severity={a.severity} />
                  {a.region && <span className="font-sans text-[11px] text-slate-400 truncate max-w-[180px]">{a.region}</span>}
                  {a.credibility != null && <span className="font-sans text-[11px] text-slate-400">credibility {Math.round(a.credibility)}%</span>}
                  <span className="ml-auto font-sans text-[11px] text-slate-400">{timeAgo(a.timestamp)}</span>
                </div>
                <div className="font-sans text-[12.5px] text-slate-100 leading-snug mt-1">{a.title}</div>
                {a.source && <div className="font-sans text-[11px] text-slate-500 mt-0.5">{a.source}</div>}
              </button>
            </li>
          ))}
          {!loading && !error && alerts.length === 0 && <Empty>No alerts in the {rangeText(hours)}.</Empty>}
        </ul>
      )}
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// EVENTS
// ════════════════════════════════════════════════════════════════════════════
const SOURCES = [
  { value: 'all', label: 'All sources' }, { value: 'NASA FIRMS', label: 'NASA FIRMS' },
  { value: 'GDELT-GEO', label: 'GDELT' }, { value: 'ACLED', label: 'ACLED' }, { value: 'ReliefWeb', label: 'ReliefWeb' },
];
const EventsTab = ({ hours, onFlyTo }) => {
  const [source, setSource] = useState('all');
  const p = new URLSearchParams({ hours });
  if (source !== 'all') p.set('source', source);
  const { data, loading, error } = useFetchAll([`/api/history/conflicts?${p}`]);
  const items = Array.isArray(data?.[0]) ? data[0] : [];
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 flex-wrap">
        <Chips label="Source" value={source} onChange={setSource} options={SOURCES} />
        <span className="ml-auto font-sans text-[11.5px] text-slate-400">{fmt(items.length)} events · {rangeText(hours)}</span>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {!data && loading ? <Empty>Loading events…</Empty> : (
        <ul className={`space-y-1.5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          {items.map((c, i) => (
            <li key={c.event_id || i}>
              <button type="button" disabled={c.lat == null} onClick={() => onFlyTo({ lat: c.lat, lon: c.lon })}
                className="w-full text-left rounded-lg border border-white/[0.06] hover:border-white/20 px-3 py-2.5 transition-colors disabled:cursor-default"
                style={{ background: V.surface }}>
                <div className="flex items-center gap-2 flex-wrap font-sans text-[11px]">
                  <span className="text-slate-200 font-medium">{eventLabel(c.event_type)}</span>
                  {c.severity && <SevBadge severity={c.severity} />}
                  {c.frp != null && <span className="text-slate-400">{Number(c.frp).toFixed(1)} MW fire power</span>}
                  {c.zone && <span className="text-slate-400 truncate max-w-[160px]">{c.zone}</span>}
                  <span className="ml-auto text-slate-400">{c.source} · {timeAgo(c.published_at)}</span>
                </div>
                <div className="font-sans text-[12.5px] text-slate-100 leading-snug mt-1">{c.title}</div>
              </button>
            </li>
          ))}
          {!loading && !error && items.length === 0 && <Empty>No conflict events in the {rangeText(hours)}.</Empty>}
        </ul>
      )}
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// NEWS
// ════════════════════════════════════════════════════════════════════════════
const NewsTab = ({ hours }) => {
  const { data, loading, error } = useFetchAll([`/api/history/news?hours=${hours}`, `/api/analytics/news-by-source?hours=${hours}`]);
  const items = Array.isArray(data?.[0]) ? data[0] : [];
  const bySource = (Array.isArray(data?.[1]) ? data[1] : []).map(s => ({ key: s.source, label: s.source || 'Unknown', value: Number(s.count) || 0 }));
  const total = bySource.reduce((s, r) => s + r.value, 0);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
      <Card title="Where the news comes from" subtitle={`Articles archived in the ${rangeText(hours)}, by outlet.`}>
        {error && <Notice tone="error">{error}</Notice>}
        {!bySource.length ? <Empty>{loading ? 'Loading…' : 'No news archived yet.'}</Empty>
          : <RankBars rows={bySource.slice(0, 12)} color="#9887ef" total={total} unit="articles" />}
      </Card>
      <div className="lg:col-span-2 space-y-1.5">
        {items.map((n, i) => (
          <a key={n.news_id || i} href={n.url || undefined} target="_blank" rel="noopener noreferrer"
            className="flex gap-3 rounded-lg border border-white/[0.06] hover:border-white/20 px-3 py-2.5 transition-colors"
            style={{ background: V.surface }}>
            {n.image_url && <img src={n.image_url} alt="" loading="lazy" className="w-14 h-14 rounded-md object-cover shrink-0" />}
            <div className="min-w-0 flex-1">
              <div className="font-sans text-[12.5px] text-slate-100 leading-snug line-clamp-2">{n.title}</div>
              <div className="font-sans text-[11px] text-slate-400 mt-1">{n.source} · {timeAgo(n.published_at)}</div>
            </div>
          </a>
        ))}
        {!loading && !error && items.length === 0 && <Empty>No archived news in the {rangeText(hours)}.</Empty>}
      </div>
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// AI BRIEFS
// ════════════════════════════════════════════════════════════════════════════
const THREAT = { LOW: SEV.low, MEDIUM: SEV.medium, HIGH: SEV.high, CRITICAL: SEV.critical };
const IntelTab = () => {
  const { data, loading, error } = useFetchAll(['/api/history/insights?limit=12']);
  const items = Array.isArray(data?.[0]) ? data[0] : [];
  if (!data && loading) return <Empty>Loading AI briefs…</Empty>;
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!items.length) return <Empty>No AI briefs stored yet. A new one is written about every 30 minutes.</Empty>;
  return (
    <div className="space-y-3">
      <p className="font-sans text-[11.5px] text-slate-400">Automatic summaries written by AI from the live news and alerts. They can contain mistakes: check the sources.</p>
      {items.map((ins, i) => {
        const t = THREAT[ins.threat_level];
        return (
          <article key={i} className="rounded-xl border border-white/[0.06] p-4" style={{ background: V.surface }}>
            <div className="flex items-center gap-2 font-sans text-[11.5px]">
              {t ? <span style={{ color: t.color }} className="font-semibold"><span aria-hidden="true">{t.icon} </span>Threat level: {t.label}</span>
                : <span className="text-slate-300">Threat level: {ins.threat_level || 'not set'}</span>}
              <span className="ml-auto text-slate-400">{ins.analyzed_at ? `${utcDayTime(ins.analyzed_at)} UTC` : ''}{ins.model ? ` · ${ins.model}` : ''}</span>
            </div>
            {ins.summary && <p className="font-sans text-[12.5px] text-slate-200 leading-relaxed mt-2">{ins.summary}</p>}
            {ins.hotspots?.length > 0 && (
              <div className="mt-3">
                <div className="font-sans text-[11px] font-semibold text-slate-400 mb-1">Hotspots</div>
                <ul className="space-y-0.5">
                  {ins.hotspots.map((h, j) => <li key={j} className="font-sans text-[12px] text-slate-300"><span className="text-slate-100">{h.location}</span> — {h.reason}</li>)}
                </ul>
              </div>
            )}
            {ins.recommendations?.length > 0 && (
              <div className="mt-3">
                <div className="font-sans text-[11px] font-semibold text-slate-400 mb-1">What to watch</div>
                <ul className="space-y-0.5 list-disc pl-4">
                  {ins.recommendations.map((r, j) => <li key={j} className="font-sans text-[12px] text-slate-300">{r}</li>)}
                </ul>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// FLIGHT HISTORY (trail)
// ════════════════════════════════════════════════════════════════════════════
const TrailTab = ({ hours, onShowTrail, pendingTrailId, onPendingConsumed }) => {
  const [entityId, setEntityId] = useState('');
  const [trail, setTrail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [table, setTable] = useState(false);

  const search = useCallback(async (overrideId) => {
    const id = String(overrideId || entityId).trim();
    if (!id) return;
    setEntityId(id);
    setLoading(true); setError(''); setTrail(null);
    try {
      const data = await fetchAPI(`/api/history/trail/${encodeURIComponent(id)}?hours=${hours}`);
      if (Array.isArray(data) && data.length > 0) { setTrail(data); onShowTrail?.(id, data); }
      else { setTrail([]); setError(`No positions found for “${id}” in the ${rangeText(hours)}.`); }
    } catch (err) { setError(err.message); }
    setLoading(false);
  }, [entityId, hours, onShowTrail]);

  useEffect(() => {
    if (pendingTrailId) { search(pendingTrailId); onPendingConsumed?.(); }
  }, [pendingTrailId]); // eslint-disable-line react-hooks/exhaustive-deps

  const points = useMemo(() => (trail || []).map(p => ({
    t: p.sampled_at,
    alt: p.altitude != null ? Math.round(p.altitude * M_TO_FT) : null,
    spd: p.speed != null ? Math.round(p.speed) : null,
    ...p,
  })), [trail]);
  const last = points[points.length - 1];

  return (
    <div className="space-y-3">
      <form className="flex gap-2 flex-wrap" onSubmit={e => { e.preventDefault(); search(); }}>
        <label className="sr-only" htmlFor="trail-id">Aircraft or ship</label>
        <input id="trail-id" type="text" value={entityId} onChange={e => setEntityId(e.target.value)}
          placeholder="ICAO hex, callsign or MMSI — e.g. ae1233, RCH201, 211234567"
          className="flex-1 min-w-[220px] bg-black/40 border border-white/10 focus:border-hud-green/60 rounded-lg px-3 py-2 font-sans text-[13px] text-white placeholder:text-slate-500 outline-none" />
        <button type="submit" disabled={loading || !entityId.trim()}
          className="rounded-lg px-4 py-2 font-sans text-[12.5px] font-semibold bg-hud-green/15 border border-hud-green/40 text-hud-green hover:bg-hud-green/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
          {loading ? 'Searching…' : 'Show history'}
        </button>
      </form>
      <p className="font-sans text-[11.5px] text-slate-400">Shows where it has been in the {rangeText(hours)} and draws the route on the globe. Positions are kept for 7 days.</p>
      {error && <Notice tone={trail?.length === 0 ? 'info' : 'error'}>{error}</Notice>}

      {points.length > 0 && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile label="Positions" value={fmt(points.length)} sub="drawn on the globe" />
            <StatTile label="First seen" value={utcTime(points[0].t)} sub={`${utcDay(points[0].t)} UTC`} />
            <StatTile label="Last seen" value={utcTime(last.t)} sub={`${utcDay(last.t)} UTC · ${timeAgo(last.t)}`} />
            <StatTile label="Highest altitude" value={(() => { const m = Math.max(...points.map(p => p.alt ?? 0)); return m ? `${fmt(m)} ft` : '—'; })()} />
          </div>
          {!table ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <Card title="Altitude" subtitle="Feet above sea level." action={<ViewToggle table={false} onToggle={() => setTable(true)} />}>
                <TimeLine points={points.filter(p => p.alt != null).map(p => ({ t: p.t, v: p.alt }))} color={V.aircraft} unit="ft" hours={hours} height={160} />
              </Card>
              <Card title="Ground speed" subtitle="Knots.">
                <TimeLine points={points.filter(p => p.spd != null).map(p => ({ t: p.t, v: p.spd }))} color={V.ships} unit="kt" hours={hours} height={160} />
              </Card>
            </div>
          ) : (
            <Card title="Positions" subtitle="Newest first, times in UTC." action={<ViewToggle table onToggle={() => setTable(false)} />}>
              <DataTable maxHeight={320} columns={[
                { key: 'time', label: 'Time (UTC)' }, { key: 'pos', label: 'Position' },
                { key: 'altS', label: 'Altitude', align: 'right' }, { key: 'spdS', label: 'Speed', align: 'right' }, { key: 'hdg', label: 'Heading', align: 'right' },
              ]} rows={[...points].reverse().map((p, i) => ({
                key: i, time: utcDayTime(p.t), pos: `${p.lat?.toFixed(3)}°, ${p.lon?.toFixed(3)}°`,
                altS: p.alt != null ? `${fmt(p.alt)} ft` : '—', spdS: p.spd != null ? `${p.spd} kt` : '—', hdg: p.heading != null ? `${Math.round(p.heading)}°` : '—',
              }))} />
            </Card>
          )}
        </>
      )}
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// SHELL — dialog, minimised widget, closed chip
// ════════════════════════════════════════════════════════════════════════════
const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'alerts',   label: 'Alerts' },
  { id: 'events',   label: 'Events' },
  { id: 'news',     label: 'News' },
  { id: 'intel',    label: 'AI briefs' },
  { id: 'trail',    label: 'Flight history' },
];

const IconBtn = ({ label, onClick, children }) => (
  <button type="button" onClick={onClick} aria-label={label} title={label}
    className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.07] transition-colors">
    {children}
  </button>
);
const MinIcon = () => <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 11h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
const MaxIcon = () => <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="2" y="2" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>;
const CloseIcon = () => <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;

const RangeControl = ({ hours, onChange }) => (
  <div className="flex rounded-lg border border-white/10 p-0.5" role="radiogroup" aria-label="Time range">
    {RANGES.map(r => (
      <button key={r.h} type="button" role="radio" aria-checked={hours === r.h} onClick={() => onChange(r.h)}
        className={`font-sans text-[12px] px-2.5 py-1 rounded-md transition-colors outline-none focus-visible:ring-1 focus-visible:ring-white/50 ${hours === r.h ? 'bg-white/[0.1] text-white font-semibold' : 'text-slate-400 hover:text-white'}`}>
        {r.label}
      </button>
    ))}
  </div>
);

const HistoryPanel = ({ viewer, isMobile = false, externalTrailId = null, liveCounts = null }) => {
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(true);
  const dialogRef = useDialog(() => setMinimized(true), { open: open && !minimized });
  const [tab, setTab] = useState('overview');
  const [hours, setHours] = useState(24);
  const [pendingTrailId, setPendingTrailId] = useState(null);

  useEffect(() => { if (open) track('open_analytics'); }, [open]);

  // Trail request from an entity card ("Trail" button)
  useEffect(() => {
    if (externalTrailId?.id) {
      setOpen(true); setMinimized(false); setTab('trail'); setPendingTrailId(externalTrailId.id);
    }
  }, [externalTrailId]);

  const openTrail = useCallback((id) => { setTab('trail'); setPendingTrailId(id); }, []);

  const handleShowTrail = useCallback((entityId, trail) => {
    if (!viewer || viewer.isDestroyed()) return;
    const existing = viewer.entities.getById('__history_trail__');
    if (existing) viewer.entities.remove(existing);
    const positions = (trail || []).filter(p => p.lat != null && p.lon != null)
      .map(p => Cesium.Cartesian3.fromDegrees(p.lon, p.lat, Math.max(p.altitude || 0, 50)));
    if (positions.length < 2) return;
    viewer.entities.add({
      id: '__history_trail__',
      polyline: {
        positions, width: 3,
        material: new Cesium.PolylineGlowMaterialProperty({ glowPower: 0.15, color: Cesium.Color.MAGENTA.withAlpha(0.85) }),
        clampToGround: false,
      },
    });
    viewer.flyTo(viewer.entities.getById('__history_trail__'), { duration: 1.5 }).catch(() => {});
  }, [viewer]);

  const handleClose = useCallback(() => {
    setOpen(false); setMinimized(true);
    if (viewer && !viewer.isDestroyed()) {
      const e = viewer.entities.getById('__history_trail__');
      if (e) viewer.entities.remove(e);
    }
  }, [viewer]);

  const handleFlyTo = useCallback((target) => {
    if (!viewer || viewer.isDestroyed() || target?.lat == null || target?.lon == null) return;
    viewer.camera.flyTo({ destination: Cesium.Cartesian3.fromDegrees(target.lon, target.lat, 1_500_000), duration: 1.5 });
    setMinimized(true);
  }, [viewer]);

  if (!open) {
    return (
      <button onClick={() => { setOpen(true); setMinimized(false); }} className="ui-chip"
        title="Analytics dashboard — history, trends, flight history" aria-label="Analytics dashboard">
        <span className="pointer-events-none" aria-hidden="true">📊</span>
        <span className="pointer-events-none">Analytics</span>
      </button>
    );
  }

  const content = (
    <>
      {tab === 'overview' && <OverviewTab hours={hours} liveCounts={liveCounts} onOpenTrail={openTrail} />}
      {tab === 'alerts' && <AlertsTab hours={hours} onFlyTo={handleFlyTo} />}
      {tab === 'events' && <EventsTab hours={hours} onFlyTo={handleFlyTo} />}
      {tab === 'news' && <NewsTab hours={hours} />}
      {tab === 'intel' && <IntelTab />}
      {tab === 'trail' && <TrailTab hours={hours} onShowTrail={handleShowTrail} pendingTrailId={pendingTrailId} onPendingConsumed={() => setPendingTrailId(null)} />}
    </>
  );

  const tabBar = (compact) => (
    <div className={`flex overflow-x-auto scrollbar-none border-b border-white/[0.07] ${compact ? 'px-1' : 'px-3'}`} role="tablist" aria-label="Analytics sections">
      {TABS.map(t => (
        <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
          className={`shrink-0 whitespace-nowrap font-sans ${compact ? 'text-[11.5px] px-2.5 py-2' : 'text-[12.5px] px-3.5 py-2.5'} border-b-2 transition-colors ${
            tab === t.id ? 'border-hud-green text-white font-semibold' : 'border-transparent text-slate-400 hover:text-white'}`}>
          {t.label}
        </button>
      ))}
    </div>
  );

  if (minimized) {
    return createPortal(
      <div className="fixed z-[52] pointer-events-auto" style={{ bottom: isMobile ? 72 : 16, right: isMobile ? 8 : 16 }}>
        <div className="hud-panel shadow-2xl overflow-hidden" style={{ width: isMobile ? 'calc(100vw - 16px)' : 420 }}>
          <div className="flex items-center gap-2 px-3 py-1.5 border-b border-white/[0.07]">
            <span className="font-sans text-[13px] font-semibold text-slate-100">Analytics</span>
            <span className="font-sans text-[11px] text-slate-400">{rangeText(hours)}</span>
            <div className="ml-auto flex">
              <IconBtn label="Expand" onClick={() => setMinimized(false)}><MaxIcon /></IconBtn>
              <IconBtn label="Close analytics" onClick={handleClose}><CloseIcon /></IconBtn>
            </div>
          </div>
          {tabBar(true)}
          <div key={tab} className="max-h-[50vh] overflow-y-auto p-3 scrollbar-thin">{content}</div>
        </div>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center pointer-events-auto" style={{ background: 'rgba(2,5,10,0.65)' }}
      onMouseDown={e => { if (e.target === e.currentTarget) setMinimized(true); }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="analytics-title" tabIndex={-1}
        className="flex flex-col outline-none rounded-2xl border border-white/[0.08] shadow-2xl"
        style={{ background: 'rgba(7,10,16,0.98)', width: isMobile ? 'calc(100vw - 12px)' : 'min(96vw, 1320px)', height: isMobile ? 'calc(100dvh - 24px)' : 'min(92vh, 920px)' }}
        onMouseDown={e => e.stopPropagation()}>
        <header className="flex items-center gap-3 flex-wrap px-5 pt-4 pb-3">
          <div className="min-w-0 mr-auto">
            <h2 id="analytics-title" className="font-sans text-[17px] font-semibold text-slate-50 leading-tight">Analytics</h2>
            <p className="font-sans text-[12px] text-slate-400">Military activity recorded by LiveWar3D · times in UTC</p>
          </div>
          <RangeControl hours={hours} onChange={setHours} />
          <div className="flex">
            <IconBtn label="Minimise" onClick={() => setMinimized(true)}><MinIcon /></IconBtn>
            <IconBtn label="Close analytics" onClick={handleClose}><CloseIcon /></IconBtn>
          </div>
        </header>
        {tabBar(false)}
        <div key={tab} className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 scrollbar-thin">{content}</div>
        <footer className="hidden sm:flex items-center gap-3 flex-wrap px-5 py-2.5 border-t border-white/[0.07] font-sans text-[11px] text-slate-500">
          <span>Positions are kept 7 days; alerts, news and AI briefs 60 days.</span>
          <span className="ml-auto">Sources: ADS-B (adsb.lol, adsb.fi, airplanes.live), AIS, news outlets, ACLED, NASA FIRMS.</span>
        </footer>
      </div>
    </div>,
    document.body,
  );
};

export default memo(HistoryPanel);
