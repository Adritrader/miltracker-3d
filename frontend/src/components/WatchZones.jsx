/**
 * WatchZones — Pro: get told when military aircraft of chosen roles enter
 * chosen zones (conflict zones, or the area currently on screen).
 * Runs in the browser on every live aircraft update; settings and the recent
 * event log are kept in localStorage. In-app toasts + optional browser
 * notifications. Also hosts the Pro data export (CSV).
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAircraftRole, AIRCRAFT_ROLES } from '../utils/militaryFilter.js';
import { track } from '../utils/track.js';

const STORE_KEY = 'lw3d_watch_v1';
const LOG_KEY = 'lw3d_watch_log_v1';
const REARM_MS = 2 * 3600_000;    // same aircraft in the same zone is reported again after 2 h
const WATCHABLE_ROLES = ['bomber', 'isr', 'tanker', 'fighter', 'drone', 'transport', 'helicopter'];
const DEFAULT_CFG = { zones: [], view: null, roles: ['bomber', 'isr', 'tanker'], notify: false };

function distKm(lat1, lon1, lat2, lon2) {
  const R = 6371, toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const load = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage blocked */ } };

/** Watch-zone engine: returns config, setter, event log and fresh toasts. */
export function useWatchZones({ aircraft = [], dangerZones = [], isPro = false }) {
  const [cfg, setCfg] = useState(() => ({ ...DEFAULT_CFG, ...load(STORE_KEY, {}) }));
  const [log, setLog] = useState(() => load(LOG_KEY, []));
  const [toasts, setToasts] = useState([]);
  const seen = useRef(new Map()); // `${zone}|${aircraftId}` → last reported ms

  useEffect(() => { save(STORE_KEY, cfg); }, [cfg]);
  useEffect(() => { save(LOG_KEY, log.slice(0, 30)); }, [log]);

  const zones = useMemo(() => {
    const list = dangerZones.filter(z => cfg.zones.includes(z.id))
      .map(z => ({ id: z.id, name: z.name, test: (a) => distKm(z.lat, z.lon, a.lat, a.lon) <= z.radius }));
    if (cfg.view) {
      const v = cfg.view;
      list.push({ id: 'view', name: 'My saved area', test: (a) => a.lat >= v.s && a.lat <= v.n && (v.w <= v.e ? a.lon >= v.w && a.lon <= v.e : a.lon >= v.w || a.lon <= v.e) });
    }
    return list;
  }, [dangerZones, cfg.zones, cfg.view]);

  useEffect(() => {
    if (!isPro || zones.length === 0 || cfg.roles.length === 0) return;
    const now = Date.now();
    const fresh = [];
    for (const a of aircraft) {
      if (a.on_ground || a.lat == null || a.lon == null) continue;
      const role = getAircraftRole(a.aircraftType);
      const emergency = ['7500', '7600', '7700'].includes(String(a.squawk || ''));
      if (!emergency && !cfg.roles.includes(role)) continue;
      const id = a.icao24 || a.id;
      for (const z of zones) {
        if (!z.test(a)) continue;
        const key = `${z.id}|${id}`;
        const last = seen.current.get(key);
        seen.current.set(key, now);
        if (last && now - last < REARM_MS) continue;
        fresh.push({
          key: `${key}|${now}`, at: new Date(now).toISOString(), zone: z.name,
          id, callsign: a.callsign || id, type: a.aircraftType || '',
          role: emergency ? 'emergency' : role, squawk: emergency ? a.squawk : null,
          lat: a.lat, lon: a.lon,
        });
      }
    }
    // Forget aircraft that left long ago so the map stays small
    for (const [k, t] of seen.current) if (now - t > REARM_MS * 2) seen.current.delete(k);
    if (fresh.length === 0) return;

    setLog(prev => [...fresh, ...prev].slice(0, 30));
    setToasts(prev => [...fresh.slice(0, 3), ...prev].slice(0, 3));
    if (cfg.notify && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const first = fresh[0];
      try {
        new Notification(fresh.length > 1 ? `${fresh.length} aircraft entered your watch zones` : `${first.callsign} entered ${first.zone}`, {
          body: fresh.slice(0, 4).map(e => `${e.callsign} (${e.type || e.role}) — ${e.zone}`).join('\n'),
          tag: 'lw3d-watch', icon: '/icon-192.png',
        });
      } catch { /* notifications unavailable */ }
    }
  }, [aircraft, zones, cfg.roles, cfg.notify, isPro]);

  // Toasts disappear after 10 s
  useEffect(() => {
    if (toasts.length === 0) return undefined;
    const t = setTimeout(() => setToasts(prev => prev.slice(0, -1)), 10_000);
    return () => clearTimeout(t);
  }, [toasts]);

  return { cfg, setCfg, log, clearLog: () => setLog([]), toasts, dismissToast: (k) => setToasts(prev => prev.filter(t => t.key !== k)) };
}

/* ── CSV export ──────────────────────────────────────────────────────────── */
const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
function downloadCsv(name, rows) {
  if (!rows.length) return;
  track('export_csv', { dataset: name.split('-')[1] || 'data', rows: rows.length });
  const cols = Object.keys(rows[0]);
  const text = [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function exportAircraftCsv(aircraft) {
  downloadCsv(`livewar3d-aircraft-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`, aircraft.map(a => ({
    icao24: a.icao24, callsign: a.callsign, registration: a.registration, type: a.aircraftType,
    role: getAircraftRole(a.aircraftType), country: a.country, lat: a.lat, lon: a.lon,
    altitude_ft: a.altitudeFt, speed_kt: a.velocity != null ? Math.round(a.velocity) : '', heading: a.heading,
    vertical_rate_fpm: a.vertical_rate ?? '',
    squawk: a.squawk, on_ground: a.on_ground ? 1 : 0, last_seen: a.lastSeen, source: a.source,
  })));
}
export function exportShipsCsv(ships) {
  downloadCsv(`livewar3d-ships-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`, ships.map(s => ({
    mmsi: s.mmsi, name: s.name, flag: s.flag, lat: s.lat, lon: s.lon, speed_kt: s.velocity, heading: s.heading,
    destination: s.destination, position: s.isBaseline ? 'last known (home port)' : 'live AIS', last_seen: s.lastSeen,
  })));
}

/* ── UI: section for the left panel ─────────────────────────────────────── */
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export const WatchZonesSection = ({ watch, dangerZones = [], isPro, onOpenPricing, viewer, aircraft = [], ships = [], onFlyTo }) => {
  const { cfg, setCfg, log, clearLog } = watch;
  const [perm, setPerm] = useState(() => (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'));

  if (!isPro) {
    return (
      <button
        type="button"
        onClick={onOpenPricing}
        className="w-full text-left rounded-lg border border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.05] px-2.5 py-2 transition-colors"
      >
        <div className="flex items-center font-sans text-[12.5px] text-slate-200">
          Watch zones &amp; data export
          <span className="ml-auto text-[11px] font-semibold text-hud-amber/90 border border-hud-amber/30 rounded px-1 leading-4">PRO</span>
        </div>
        <div className="font-sans text-[11.5px] text-hud-muted mt-0.5 leading-snug">
          Get alerted when bombers, ISR or tankers enter the zones you pick. Export aircraft and ships to CSV.
        </div>
      </button>
    );
  }

  const toggle = (list, v) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
  const saveView = () => {
    const rect = viewer && !viewer.isDestroyed() ? viewer.camera.computeViewRectangle() : null;
    if (!rect) return;
    const deg = (r) => r * 180 / Math.PI;
    setCfg(c => ({ ...c, view: { w: deg(rect.west), s: deg(rect.south), e: deg(rect.east), n: deg(rect.north) } }));
  };
  const enableNotify = async () => {
    if (typeof Notification === 'undefined') return;
    const p = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    setPerm(p);
    setCfg(c => ({ ...c, notify: p === 'granted' ? !c.notify : false }));
  };

  return (
    <div className="space-y-2.5 px-1.5 font-sans">
      <div>
        <div className="text-[11px] text-hud-muted mb-1">Zones</div>
        <div className="flex flex-wrap gap-1">
          {dangerZones.map(z => {
            const on = cfg.zones.includes(z.id);
            return (
              <button key={z.id} type="button" aria-pressed={on}
                onClick={() => setCfg(c => ({ ...c, zones: toggle(c.zones, z.id) }))}
                className={`text-[11px] px-1.5 py-0.5 rounded-md border transition-colors ${on ? 'border-hud-green/60 text-hud-green bg-hud-green/10' : 'border-white/[0.08] text-slate-400 hover:text-slate-200'}`}>
                {z.name.replace(/ \(.*\)$/, '')}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 mt-1.5">
          <button type="button" onClick={saveView} className="hud-btn !px-2 !py-1 !text-[11px]">
            {cfg.view ? 'Update my area' : 'Watch current view'}
          </button>
          {cfg.view && (
            <button type="button" onClick={() => setCfg(c => ({ ...c, view: null }))} className="text-[11px] text-hud-muted hover:text-slate-200">
              Remove area
            </button>
          )}
        </div>
      </div>

      <div>
        <div className="text-[11px] text-hud-muted mb-1">Alert me about</div>
        <div className="flex flex-wrap gap-1">
          {WATCHABLE_ROLES.map(r => {
            const on = cfg.roles.includes(r);
            return (
              <button key={r} type="button" aria-pressed={on}
                onClick={() => setCfg(c => ({ ...c, roles: toggle(c.roles, r) }))}
                className={`text-[11px] px-1.5 py-0.5 rounded-md border transition-colors ${on ? 'font-semibold' : 'border-white/[0.08] text-slate-400 hover:text-slate-200'}`}
                style={on ? { color: AIRCRAFT_ROLES[r].color, borderColor: `${AIRCRAFT_ROLES[r].color}88`, background: `${AIRCRAFT_ROLES[r].color}14` } : undefined}>
                {AIRCRAFT_ROLES[r].label}
              </button>
            );
          })}
        </div>
        <div className="text-[11px] text-hud-muted mt-1">Emergency squawks (7500/7600/7700) are always reported.</div>
      </div>

      {perm !== 'unsupported' && (
        <button type="button" onClick={enableNotify} disabled={perm === 'denied'}
          className="w-full flex items-center justify-between text-[12px] text-slate-300 disabled:opacity-50">
          <span>Browser notifications{perm === 'denied' ? ' (blocked in the browser)' : ''}</span>
          <span className={`text-[11px] font-semibold ${cfg.notify && perm === 'granted' ? 'text-hud-green' : 'text-hud-muted'}`}>
            {cfg.notify && perm === 'granted' ? 'On' : 'Off'}
          </span>
        </button>
      )}

      <div>
        <div className="flex items-center text-[11px] text-hud-muted mb-1">
          Recent events
          {log.length > 0 && <button type="button" onClick={clearLog} className="ml-auto hover:text-slate-200">Clear</button>}
        </div>
        {log.length === 0 && (
          <div className="text-[11.5px] text-hud-muted leading-snug">
            {cfg.zones.length || cfg.view ? 'Nothing yet — events appear here while the map is open.' : 'Pick at least one zone.'}
          </div>
        )}
        <div className="max-h-36 overflow-y-auto">
          {log.slice(0, 12).map(e => (
            <button key={e.key} type="button" onClick={() => onFlyTo?.(e)}
              className="w-full flex items-center gap-1.5 py-0.5 text-left text-[11.5px] hover:bg-white/[0.04] rounded">
              <span className="text-hud-muted font-mono shrink-0">{fmtTime(e.at)}</span>
              <span className="font-mono text-slate-100 shrink-0">{e.callsign}</span>
              <span className="text-slate-400 truncate">{e.squawk ? `squawk ${e.squawk}` : e.type} · {e.zone}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="pt-2 border-t border-white/[0.05]">
        <div className="text-[11px] text-hud-muted mb-1">Export what is on the map</div>
        <div className="flex gap-1.5">
          <button type="button" className="hud-btn flex-1 !py-1 !text-[11.5px]" onClick={() => exportAircraftCsv(aircraft)}>Aircraft CSV</button>
          <button type="button" className="hud-btn flex-1 !py-1 !text-[11.5px]" onClick={() => exportShipsCsv(ships)}>Ships CSV</button>
        </div>
      </div>
    </div>
  );
};

/* ── Toasts (bottom-left, above the news ticker) ────────────────────────── */
export const WatchToasts = ({ toasts = [], onSelect, onDismiss, isMobile = false }) => {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed z-[45] flex flex-col gap-1.5" style={{ left: isMobile ? 8 : 16, bottom: isMobile ? 96 : 86, width: isMobile ? 'calc(100vw - 16px)' : 300 }} role="status" aria-live="polite">
      {toasts.map(t => (
        <div key={t.key} className="hud-panel px-3 py-2 flex items-start gap-2 animate-fade-in" style={{ borderLeft: '3px solid #00ff88' }}>
          <button type="button" onClick={() => onSelect?.(t)} className="flex-1 text-left font-sans">
            <div className="text-[11px] text-hud-green font-semibold">Watch zone · {t.zone}</div>
            <div className="text-[12.5px] text-slate-100">
              <span className="font-mono">{t.callsign}</span>{' '}
              <span className="text-slate-400">{t.squawk ? `squawk ${t.squawk}` : `${t.type} — ${AIRCRAFT_ROLES[t.role]?.label || t.role}`}</span>
            </div>
          </button>
          <button type="button" onClick={() => onDismiss?.(t.key)} aria-label="Dismiss" className="text-hud-muted hover:text-white text-sm">✕</button>
        </div>
      ))}
    </div>
  );
};
