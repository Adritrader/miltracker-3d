/**
 * SitrepReport — Pro situation report built from everything on the map:
 * AI assessment, alerts, military air activity (by role, notable flights),
 * live warships, and a zone-by-zone breakdown. Exportable as Markdown
 * (copy to clipboard or download) for briefings, Discord, reports…
 */

import React, { useMemo, useState } from 'react';
import { getAircraftRole, getNotableFlight, AIRCRAFT_ROLES } from '../utils/militaryFilter.js';
import { timeAgo } from '../utils/geoUtils.js';

const SEV_RANK = { critical: 4, high: 3, medium: 2, low: 1 };
const SEV_COLOR = { critical: '#f87171', high: '#fb923c', medium: '#facc15', low: '#4ade80' };
const THREAT_COLOR = { CRITICAL: '#f87171', HIGH: '#fb923c', MEDIUM: '#facc15', ELEVATED: '#fb923c', MODERATE: '#facc15', LOW: '#4ade80' };

function distKm(lat1, lon1, lat2, lon2) {
  const R = 6371, toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const fmtUtc = (d) =>
  `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;

export function buildSitrep({ alerts = [], aircraft = [], ships = [], dangerZones = [], aiInsight = null }) {
  const asOf = new Date();
  const airborne = aircraft.filter(a => !a.on_ground && a.lat != null && a.lon != null);
  const liveShips = ships.filter(s => !s.isBaseline && s.lat != null && s.lon != null);

  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const a of alerts) counts[a.severity] = (counts[a.severity] || 0) + 1;

  const roles = {};
  for (const a of airborne) {
    const r = getAircraftRole(a.aircraftType);
    roles[r] = (roles[r] || 0) + 1;
  }
  const notable = airborne
    .map(a => ({ a, n: getNotableFlight(a) }))
    .filter(x => x.n)
    .sort((x, y) => (SEV_RANK[y.n.level] || 0) - (SEV_RANK[x.n.level] || 0))
    .slice(0, 6);

  const zones = dangerZones.map(z => {
    const inZone = (o) => o.lat != null && o.lon != null && distKm(z.lat, z.lon, o.lat, o.lon) <= z.radius;
    const zAlerts = alerts.filter(inZone).sort((x, y) => (SEV_RANK[y.severity] || 0) - (SEV_RANK[x.severity] || 0));
    const zAir = airborne.filter(inZone);
    const zShips = liveShips.filter(inZone);
    const zRoles = {};
    for (const a of zAir) { const r = getAircraftRole(a.aircraftType); zRoles[r] = (zRoles[r] || 0) + 1; }
    const crit = zAlerts.filter(a => a.severity === 'critical').length;
    const high = zAlerts.filter(a => a.severity === 'high').length;
    return {
      zone: z, alerts: zAlerts, crit, high, aircraft: zAir.length, ships: zShips.length, roles: zRoles,
      reports: z.recentReports ?? null,
      score: crit * 5 + high * 2 + zAlerts.length + zAir.length + zShips.length * 2,
    };
  }).filter(z => z.score > 0).sort((a, b) => b.score - a.score).slice(0, 6);

  const ai = aiInsight && !aiInsight.error ? aiInsight : null;
  const computedLevel = counts.critical >= 3 ? 'CRITICAL' : counts.critical >= 1 ? 'HIGH' : counts.high >= 3 ? 'ELEVATED' : 'MODERATE';
  const threatLevel = (ai?.threatLevel || computedLevel).toUpperCase();

  return { asOf, counts, roles, notable, zones, ai, threatLevel, airborne: airborne.length, liveShips: liveShips.length, totalShips: ships.length, totalAlerts: alerts.length };
}

const roleList = (roles) => Object.entries(roles)
  .filter(([r]) => r !== 'other')
  .sort((a, b) => b[1] - a[1])
  .map(([r, n]) => `${n} ${(AIRCRAFT_ROLES[r]?.label || r).toLowerCase()}`);

export function sitrepToMarkdown(s) {
  const lines = [];
  lines.push(`# SITREP — ${fmtUtc(s.asOf)}`, '');
  lines.push(`**Overall threat level:** ${s.threatLevel}${s.ai ? ' (AI assessment)' : ''}`, '');
  if (s.ai?.summary) lines.push(s.ai.summary, '');
  lines.push('## Picture', '');
  lines.push(`- Alerts (72 h of news): ${s.totalAlerts} — ${s.counts.critical} critical, ${s.counts.high} high, ${s.counts.medium} medium`);
  lines.push(`- Military aircraft airborne (ADS-B): ${s.airborne}${roleList(s.roles).length ? ` — ${roleList(s.roles).join(', ')}` : ''}`);
  lines.push(`- Warships with live AIS: ${s.liveShips} (of ${s.totalShips} tracked)`);
  if (s.notable.length) {
    lines.push('', '## Notable flights', '');
    for (const { a, n } of s.notable) lines.push(`- ${a.callsign || a.icao24} (${a.aircraftType || 'type ?'}) — ${n.reason}`);
  }
  if (s.zones.length) {
    lines.push('', '## By zone', '');
    for (const z of s.zones) {
      lines.push(`### ${z.zone.name}`);
      const facts = [`${z.alerts.length} alerts (${z.crit} critical, ${z.high} high)`, `${z.aircraft} military aircraft`];
      if (roleList(z.roles).length) facts[1] += ` (${roleList(z.roles).slice(0, 3).join(', ')})`;
      if (z.ships) facts.push(`${z.ships} live warships`);
      lines.push(`- ${facts.join(' · ')}`);
      if (z.alerts[0]) lines.push(`- Top report: ${z.alerts[0].title}${z.alerts[0].source ? ` — ${z.alerts[0].source}` : ''}`);
      lines.push('');
    }
  }
  if (s.ai?.recommendations?.length) {
    lines.push('## Watch list', '');
    for (const r of s.ai.recommendations) lines.push(`- ${r}`);
    lines.push('');
  }
  lines.push('---', 'Source: LiveWar3D (livewar3d.com) — public OSINT: ADS-B, AIS, news. Transponder-off traffic is not visible.');
  return lines.join('\n');
}

const Label = ({ children }) => (
  <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-hud-muted mb-1.5">{children}</div>
);

const SitrepReport = ({ alerts, aircraft, ships, dangerZones, aiInsight, onFlyTo }) => {
  const s = useMemo(
    () => buildSitrep({ alerts, aircraft, ships, dangerZones, aiInsight }),
    [alerts, aircraft, ships, dangerZones, aiInsight],
  );
  const [copied, setCopied] = useState(null); // 'ok' | 'fail'

  const copy = async () => {
    try { await navigator.clipboard.writeText(sitrepToMarkdown(s)); setCopied('ok'); }
    catch { setCopied('fail'); }
    setTimeout(() => setCopied(null), 2500);
  };
  const download = () => {
    const blob = new Blob([sitrepToMarkdown(s)], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `livewar3d-sitrep-${s.asOf.toISOString().slice(0, 16).replace(/[:T]/g, '-')}.md`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-3 font-sans text-[12px] px-0.5">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[13px] font-semibold text-slate-100">Situation report</div>
          <div className="text-[11px] text-hud-muted">{fmtUtc(s.asOf)}</div>
        </div>
        <div className="flex gap-1 shrink-0">
          <button type="button" onClick={copy} className="hud-btn !px-2 !py-1 !text-[11px]">
            {copied === 'ok' ? '✓ Copied' : copied === 'fail' ? 'Copy failed' : 'Copy'}
          </button>
          <button type="button" onClick={download} className="hud-btn !px-2 !py-1 !text-[11px]" title="Download as Markdown">
            Download
          </button>
        </div>
      </div>

      {/* Threat level + AI summary */}
      <div className="rounded-lg border border-white/[0.07] bg-white/[0.025] p-2.5">
        <div className="flex items-center gap-2">
          <span className="text-hud-muted">Threat level</span>
          <span className="font-semibold" style={{ color: THREAT_COLOR[s.threatLevel] || '#e2e8f0' }}>
            {s.threatLevel.charAt(0) + s.threatLevel.slice(1).toLowerCase()}
          </span>
          {s.ai && <span className="ml-auto text-[10.5px] text-hud-muted">AI · {timeAgo(s.ai.timestamp)}</span>}
        </div>
        {s.ai?.summary && <p className="text-slate-300 leading-relaxed mt-1.5">{s.ai.summary}</p>}
      </div>

      {/* Picture */}
      <div className="grid grid-cols-3 gap-1.5">
        {[
          [s.totalAlerts, 'alerts', '#f87171', `${s.counts.critical} critical · ${s.counts.high} high`],
          [s.airborne, 'aircraft aloft', '#38bdf8', null],
          [s.liveShips, 'live warships', '#38bdf8', `of ${s.totalShips}`],
        ].map(([v, l, c, sub]) => (
          <div key={l} className="rounded-lg bg-white/[0.03] border border-white/[0.05] px-2 py-1.5">
            <div className="font-mono text-[17px] leading-none font-bold" style={{ color: c }}>{v}</div>
            <div className="text-[10.5px] text-slate-400 mt-1">{l}</div>
            {sub && <div className="text-[10px] text-hud-muted">{sub}</div>}
          </div>
        ))}
      </div>
      {roleList(s.roles).length > 0 && (
        <div className="text-slate-400 leading-snug">Aloft: {roleList(s.roles).join(' · ')}</div>
      )}

      {/* Notable flights */}
      {s.notable.length > 0 && (
        <div>
          <Label>Notable flights</Label>
          {s.notable.map(({ a, n }) => (
            <button
              key={a.id || a.icao24}
              type="button"
              onClick={() => onFlyTo?.(a)}
              className="w-full flex items-center gap-2 py-1 border-b border-white/[0.05] text-left hover:bg-white/[0.03] rounded"
            >
              <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: SEV_COLOR[n.level] || '#facc15' }} />
              <span className="font-mono text-slate-100">{a.callsign || a.icao24}</span>
              <span className="text-hud-muted">{a.aircraftType}</span>
              <span className="ml-auto text-slate-400 truncate">{n.reason}</span>
            </button>
          ))}
        </div>
      )}

      {/* Zones */}
      <div>
        <Label>By zone</Label>
        {s.zones.length === 0 && <div className="text-hud-muted">No activity inside the tracked zones right now.</div>}
        {s.zones.map(z => (
          <button
            key={z.zone.id}
            type="button"
            onClick={() => onFlyTo?.({ lat: z.zone.lat, lon: z.zone.lon })}
            className="w-full text-left rounded-lg border border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.045] p-2 mb-1.5 transition-colors"
            style={{ borderLeft: `3px solid ${z.crit ? SEV_COLOR.critical : z.high ? SEV_COLOR.high : SEV_COLOR.medium}` }}
          >
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-100 truncate">{z.zone.name}</span>
              <span className="ml-auto text-[10.5px] text-hud-muted shrink-0">Show on map</span>
            </div>
            <div className="text-slate-400 mt-0.5">
              {z.alerts.length} alerts{z.crit ? ` · ${z.crit} critical` : ''} · {z.aircraft} aircraft{z.ships ? ` · ${z.ships} warships` : ''}
            </div>
            {roleList(z.roles).length > 0 && (
              <div className="text-[11px] text-hud-muted mt-0.5">{roleList(z.roles).slice(0, 3).join(' · ')}</div>
            )}
            {z.alerts[0] && <div className="text-slate-300 mt-1 leading-snug line-clamp-2">{z.alerts[0].title}</div>}
          </button>
        ))}
      </div>

      {s.ai?.recommendations?.length > 0 && (
        <div>
          <Label>Watch list</Label>
          <ul className="list-disc pl-4 text-slate-300 space-y-0.5">
            {s.ai.recommendations.map((r, i) => <li key={i}>{r}</li>)}
          </ul>
        </div>
      )}

      <div className="text-[10.5px] text-hud-muted pt-1 border-t border-white/[0.06]">
        Public OSINT only (ADS-B, AIS, news). Aircraft and ships with transponders off are not visible.
      </div>
    </div>
  );
};

export default SitrepReport;
