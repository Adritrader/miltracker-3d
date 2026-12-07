/**
 * FilterPanel – HUD overlay controls in top-left corner
 * Mobile: menu button → slide-in drawer
 * Desktop: one card — status always visible, Layers / Filters sections fold
 */

import React, { useState, useEffect } from 'react';
import { timeAgo } from '../utils/geoUtils.js';
import { AIRCRAFT_ROLES } from '../utils/militaryFilter.js';
import RegionActivity, { useRegionActivity } from './RegionActivity.jsx';

const COLOR_MAP = {
  'hud-green': { bg: 'rgba(0,255,136,0.2)', border: '#00ff88', dot: '#00ff88', text: 'text-hud-green' },
  'hud-blue':  { bg: 'rgba(0,170,255,0.2)', border: '#00aaff', dot: '#00aaff', text: 'text-hud-blue'  },
  'hud-amber': { bg: 'rgba(255,170,0,0.2)', border: '#ffaa00', dot: '#ffaa00', text: 'text-hud-amber'  },
  'violet':    { bg: 'rgba(167,139,250,0.2)', border: '#a78bfa', dot: '#a78bfa', text: 'text-violet-300' },
};

const SOURCE_BADGE = {
  'adsb.lol':       { label: 'adsb.lol',       color: '#00ff88' },
  'adsb.fi':        { label: 'adsb.fi',        color: '#00ff88' },
  'airplanes.live': { label: 'airplanes.live', color: '#00ff88' },
  cached:           { label: 'Cached data (real)',     color: '#ffb347' },
  empty:            { label: 'No data yet',            color: '#ff4444' },
  loading:          { label: 'Connecting…',            color: '#aaa' },
};

/* ────────────────────────────────────────────────────────── */
/* Map Legend – complete reference for all map symbology      */
/* ────────────────────────────────────────────────────────── */
const ALT_STOPS = [
  { alt: '0',      color: '#00ffff', ft: '0' },
  { alt: '3 750',  color: '#00ff00', ft: '12 300' },
  { alt: '7 500',  color: '#ffff00', ft: '24 600' },
  { alt: '11 250', color: '#ff8000', ft: '36 900' },
  { alt: '15 000', color: '#ff0000', ft: '49 200' },
];

const EVENT_COLORS = [
  { label: 'Airstrike',  color: '#ff5500' },
  { label: 'Missile',    color: '#ff2200' },
  { label: 'Explosion',  color: '#ff7700' },
  { label: 'Artillery',  color: '#ffaa00' },
  { label: 'Drone',      color: '#cc44ff' },
  { label: 'Naval',      color: '#0099ff' },
  { label: 'Troops',     color: '#ffdd00' },
  { label: 'Casualties', color: '#ff0055' },
  { label: 'Fire',       color: '#ff6600' },
  { label: 'Cyber',      color: '#00ffcc' },
  { label: 'CBRN',       color: '#aaff00' },
];

const COUNTRY_COLORS = [
  { label: 'US / UK',  color: '#4488ff' },
  { label: 'France',   color: '#0055aa' },
  { label: 'Russia',   color: '#cc2222' },
  { label: 'China',    color: '#dd1111' },
  { label: 'Turkey',   color: '#cc4400' },
  { label: 'Ukraine',  color: '#ffcc00' },
  { label: 'Israel',   color: '#0066cc' },
  { label: 'Germany',  color: '#555555' },
];

const BASE_TYPES = [
  { code: 'AB', label: 'Airbase',     color: '#4af7ff' },
  { code: 'NB', label: 'Naval Base',  color: '#3399ff' },
  { code: 'MS', label: 'Missile/Nuc', color: '#ff6600' },
  { code: 'RD', label: 'Radar/Cmd',   color: '#00ff88' },
];

const NEWS_CATEGORIES = [
  { label: 'Attack/Blast', color: '#ff3b3b' },
  { label: 'Aircraft',     color: '#ff6600' },
  { label: 'Naval',        color: '#00aaff' },
  { label: 'Military',     color: '#ffaa00' },
  { label: 'General',      color: '#00ff88' },
];

export const MapLegend = ({ isMobile = false }) => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('main'); // main | events | countries

  if (!open) return (
    <button
      onClick={() => setOpen(true)}
      className={`ui-chip pointer-events-auto ${isMobile ? 'px-2.5' : ''}`}
      aria-label="Map legend"
      title="Map legend"
    >
      <span className="text-hud-green" aria-hidden="true">◈</span>
      {!isMobile && <span>Legend</span>}
    </button>
  );

  const Tab = ({ id, label }) => (
    <button
      onClick={() => setTab(id)}
      className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold transition-colors
        ${tab === id ? 'bg-hud-green/20 text-hud-green border border-hud-green/40' : 'text-hud-text hover:text-white border border-transparent'}`}
    >
      {label}
    </button>
  );

  const panelContent = (
    <div className="hud-panel p-2.5 pointer-events-auto"
         style={{ width: isMobile ? 'calc(100vw - 32px)' : 290, maxWidth: 340, maxHeight: isMobile ? '75vh' : '70vh', overflowY: 'auto' }}>
      <div className="flex items-center justify-between mb-1.5">
        <span className="hud-title text-xs">MAP LEGEND</span>
        <button onClick={() => setOpen(false)} className="text-hud-text hover:text-white text-sm leading-none">✕</button>
      </div>

      {/* Tab row */}
      <div className="flex gap-1 mb-2">
        <Tab id="main" label="GENERAL" />
        <Tab id="events" label="EVENTS" />
        <Tab id="countries" label="COUNTRIES" />
      </div>

      {/* ─── MAIN TAB ─── */}
      {tab === 'main' && (
        <div className="space-y-2">
          {/* Entities */}
          <div>
            <div className="hud-label text-[11px] mb-1 opacity-70">ENTITIES</div>
            <div className="grid grid-cols-2 gap-y-0.5 gap-x-2 text-[11px] font-mono">
              <span className="text-white">✈ Aircraft</span>
              <span className="text-white">⬡ Mil Base</span>
              <span className="text-white">🚁 Helicopter</span>
              <span className="text-hud-amber">📰 News Event</span>
              <span style={{color:'#00aaff'}}>⚓ Warship</span>
              <span className="text-red-400">🔥 FIRMS Fire</span>
              <span className="text-orange-400">◆ Conflict Evt</span>
              <span className="text-red-500">⚠ Alert / Danger</span>
              <span style={{color:'#4af7ff'}}>⊕ Military Base</span>
              <span style={{color:'#00aaff'}}>📷 Live Cam</span>
            </div>
          </div>

          {/* Aircraft role colours */}
          <div>
            <div className="hud-label text-[11px] mb-1 opacity-70">AIRCRAFT ROLE</div>
            <div className="grid grid-cols-2 gap-y-0.5 gap-x-2 text-[11px] font-mono">
              {Object.entries(AIRCRAFT_ROLES).map(([key, r]) => (
                <span key={key} style={{ color: r.color }}>✈ {r.label}</span>
              ))}
            </div>
          </div>

          {/* Trail altitude gradient */}
          <div>
            <div className="hud-label text-[11px] mb-1 opacity-70">AIRCRAFT TRAIL – ALTITUDE</div>
            <div className="h-3 rounded" style={{ background: 'linear-gradient(to right, #00ffff 0%, #00ff00 25%, #ffff00 50%, #ff8000 75%, #ff0000 100%)' }} />
            <div className="flex justify-between text-[11px] font-mono mt-0.5">
              {ALT_STOPS.map(s => (
                <span key={s.alt} style={{ color: s.color }}>{s.alt}</span>
              ))}
            </div>
            <div className="text-[11px] font-mono text-hud-text opacity-60 mt-0.5 text-center">
              metres · trail fades older segments
            </div>
          </div>

          {/* Severity + Credibility side by side  */}
          <div className="flex gap-3">
            <div className="flex-1">
              <div className="hud-label text-[11px] mb-1 opacity-70">SEVERITY</div>
              <div className="flex flex-col gap-0.5 text-[11px] font-mono font-bold">
                <span style={{color:'#ff2222'}}>● CRITICAL</span>
                <span style={{color:'#ff6600'}}>● HIGH</span>
                <span style={{color:'#ffaa00'}}>● MEDIUM</span>
                <span style={{color:'#00ff88'}}>● LOW</span>
              </div>
            </div>
            <div className="flex-1">
              <div className="hud-label text-[11px] mb-1 opacity-70">CREDIBILITY</div>
              <div className="flex flex-col gap-0.5 text-[11px] font-mono font-bold">
                <span style={{ color: '#00ff88' }}>≥70 % HIGH</span>
                <span style={{ color: '#ffaa00' }}>≥45 % MED</span>
                <span style={{ color: '#ff6666' }}>&lt;45 % LOW</span>
              </div>
            </div>
          </div>

          {/* Alliances + special */}
          <div className="flex gap-3 text-[11px] font-mono">
            <div className="flex-1">
              <div className="hud-label text-[11px] mb-1 opacity-70">ALLIANCES</div>
              <div className="flex flex-col gap-0.5">
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#4488ff] inline-block" /> NATO</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#ff4444] inline-block" /> ADVERSARY</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#ffaa00] inline-block" /> OTHER</span>
              </div>
            </div>
            <div className="flex-1">
              <div className="hud-label text-[11px] mb-1 opacity-70">SPECIAL</div>
              <div className="flex flex-col gap-0.5">
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#FFD700] inline-block" /> Tracked</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-white inline-block" /> Default</span>
              </div>
            </div>
          </div>

          {/* Base types */}
          <div>
            <div className="hud-label text-[11px] mb-1 opacity-70">MILITARY BASE TYPES</div>
            <div className="grid grid-cols-2 gap-y-0.5 gap-x-2 text-[11px] font-mono">
              {BASE_TYPES.map(b => (
                <span key={b.code} style={{ color: b.color }}>[{b.code}] {b.label}</span>
              ))}
            </div>
          </div>

          {/* Danger zone rings */}
          <div>
            <div className="hud-label text-[11px] mb-1 opacity-70">DANGER ZONE PERIMETER</div>
            <div className="flex gap-2 text-[11px] font-mono font-bold">
              <span style={{color:'#ff2222'}}>━ CRIT</span>
              <span style={{color:'#ff6600'}}>━ HIGH</span>
              <span style={{color:'#ffaa00'}}>━ MED</span>
              <span style={{color:'#00ff88'}}>━ LOW</span>
            </div>
            <div className="text-[11px] font-mono text-hud-text opacity-60 mt-0.5">
              glow polyline · crosshair center pin
            </div>
          </div>

          {/* News categories */}
          <div>
            <div className="hud-label text-[11px] mb-1 opacity-70">NEWS PIN COLOURS</div>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-mono">
              {NEWS_CATEGORIES.map(n => (
                <span key={n.label} style={{ color: n.color }}>● {n.label}</span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ─── EVENTS TAB ─── */}
      {tab === 'events' && (
        <div className="space-y-2">
          <div className="hud-label text-[11px] mb-1 opacity-70">CONFLICT EVENT TYPES</div>
          <div className="grid grid-cols-2 gap-y-0.5 gap-x-2 text-[11px] font-mono font-bold">
            {EVENT_COLORS.map(e => (
              <span key={e.label} style={{ color: e.color }}>◆ {e.label}</span>
            ))}
          </div>
          <div className="text-[11px] font-mono text-hud-text opacity-60 mt-1">
            Each event has a severity ring (CRIT / HIGH / MED / LOW) and unique SVG symbol.
            Cluster badges show event count when zoomed out.
          </div>

          {/* FIRMS detail */}
          <div>
            <div className="hud-label text-[11px] mb-1 opacity-70">NASA FIRMS HOTSPOTS</div>
            <div className="flex gap-3 text-[11px] font-mono">
              <span style={{color:'#ff6600'}}>🔥 Single</span>
              <span style={{color:'#ff4400'}}>⊙ Cluster</span>
            </div>
            <div className="text-[11px] font-mono text-hud-text opacity-60 mt-0.5">
              thermal anomalies via MODIS / VIIRS satellite
            </div>
          </div>
        </div>
      )}

      {/* ─── COUNTRIES TAB ─── */}
      {tab === 'countries' && (
        <div className="space-y-2">
          <div className="hud-label text-[11px] mb-1 opacity-70">AIRCRAFT / SHIP COLOURS BY COUNTRY</div>
          <div className="grid grid-cols-2 gap-y-0.5 gap-x-2 text-[11px] font-mono font-bold">
            {COUNTRY_COLORS.map(c => (
              <span key={c.label} className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ backgroundColor: c.color }} />
                {c.label}
              </span>
            ))}
          </div>
          <div className="text-[11px] font-mono text-hud-text opacity-60 mt-1">
            Icons use white by default — country colour applies when hex/MMSI is matched.
            Tracked entities override to gold (#FFD700).
          </div>
        </div>
      )}
    </div>
  );

  if (isMobile) {
    return (
      <>
        <div className="fixed inset-0 z-[60] bg-black/50" onClick={() => setOpen(false)} />
        <div className="fixed inset-0 z-[65] flex items-center justify-center pointer-events-none p-4">
          <div className="pointer-events-auto">{panelContent}</div>
        </div>
      </>
    );
  }

  return panelContent;
};

/* ────────────────────────────────────────────────────────── */
/* Building blocks                                            */
/* ────────────────────────────────────────────────────────── */
const Chevron = ({ open }) => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"
       className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`}>
    <path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const ProTag = () => (
  <span className="ml-auto shrink-0 text-[11px] font-sans font-semibold text-hud-amber/90 border border-hud-amber/30 rounded px-1 leading-4">
    PRO
  </span>
);

/** Collapsible section; open/closed is remembered per browser. */
const Section = ({ id, title, defaultOpen = true, aside = null, children }) => {
  const key = `lw3d_section_${id}`;
  const [open, setOpen] = useState(() => {
    try { const v = localStorage.getItem(key); return v == null ? defaultOpen : v === '1'; } catch { return defaultOpen; }
  });
  useEffect(() => { try { localStorage.setItem(key, open ? '1' : '0'); } catch { /* storage blocked */ } }, [key, open]);
  return (
    <div className="border-t border-white/[0.06]">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-2 px-3 py-2 text-[11px] font-sans font-semibold uppercase tracking-[0.08em]
                   text-slate-400 hover:text-slate-200 transition-colors"
      >
        <span>{title}</span>
        {aside && <span className="normal-case tracking-normal font-normal text-hud-muted">{aside}</span>}
        <span className="ml-auto"><Chevron open={open} /></span>
      </button>
      {open && <div className="px-2 pb-2.5">{children}</div>}
    </div>
  );
};

const Toggle = ({ label, checked, onChange, color = 'hud-green', locked = false, hint = null }) => {
  const c = COLOR_MAP[color] || COLOR_MAP['hud-green'];
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-full flex items-center gap-2.5 px-1.5 py-[5px] rounded-md text-left select-none
                 hover:bg-white/[0.04] transition-colors"
    >
      <span
        className="relative w-8 h-[18px] rounded-full border shrink-0 transition-colors duration-200"
        style={checked ? { background: c.bg, borderColor: c.border } : { borderColor: '#2a3646', background: 'rgba(255,255,255,0.02)' }}
      >
        <span
          className="absolute top-[2px] left-[2px] w-3 h-3 rounded-full transition-transform duration-200"
          style={{ background: checked ? c.dot : '#3d4a5c', transform: checked ? 'translateX(14px)' : 'none' }}
        />
      </span>
      <span className={`font-sans text-[12.5px] leading-tight ${checked ? 'text-slate-100' : 'text-slate-400'}`}>
        {label}
        {hint && <span className="block text-[11px] text-hud-muted">{hint}</span>}
      </span>
      {locked && <ProTag />}
    </button>
  );
};

const Stat = ({ value, label, color, title }) => (
  <div className="flex-1 min-w-0 rounded-lg bg-white/[0.03] border border-white/[0.05] px-2 py-1.5" title={title}>
    <div className="font-mono text-[18px] leading-none font-bold" style={{ color }}>{value}</div>
    <div className="font-sans text-[11px] text-slate-400 mt-1 truncate">{label}</div>
  </div>
);

/* ────────────────────────────────────────────────────────── */
/* Status block (desktop card + mobile drawer)                */
/* ────────────────────────────────────────────────────────── */
// Re-render every `ms` so "x ago" keeps counting even when no data arrives —
// that is precisely when it matters (a frozen "updated 40s ago" hid outages).
function useNow(ms) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const STALE_WARN_MS = 3 * 60_000;   // amber: a few polls missed
const STALE_DOWN_MS = 10 * 60_000;  // red: the aircraft feed is down

// How old the newest aircraft position is, and what to tell the user about it.
function freshnessOf({ connected, aircraftFreshAt, lastUpdate, aircraftSource, now }) {
  const at = aircraftFreshAt || (lastUpdate?.aircraft ? Date.parse(lastUpdate.aircraft) : null);
  const age = at ? Math.max(0, now - at) : null;
  const ago = at ? timeAgo(at) : null;
  if (!connected) {
    return { color: '#f87171', label: 'Offline — reconnecting', detail: ago ? `data from ${ago}` : null };
  }
  if (age == null) {
    const badge = SOURCE_BADGE[aircraftSource] || SOURCE_BADGE.loading;
    return { color: badge.color, label: badge.label, detail: null };
  }
  if (age > STALE_DOWN_MS) {
    return { color: '#f87171', label: 'Aircraft feed delayed', detail: `last positions ${ago}`,
             hint: 'The ADS-B sources are not responding. Aircraft stay at their last known position until they come back.' };
  }
  if (age > STALE_WARN_MS) {
    return { color: '#ffb347', label: 'Aircraft data delayed', detail: ago };
  }
  const badge = SOURCE_BADGE[aircraftSource];
  return { color: '#00ff88', label: badge && aircraftSource !== 'cached' ? badge.label : 'Live data', detail: ago };
}

const StatusBlock = ({ aircraftCount, shipCount, liveShipCount, newsCount, conflictCount, alertCount, lastUpdate, aircraftSource, aircraftFreshAt, connected, regionActivity, isPro, onOpenPricing }) => {
  const now = useNow(15_000);
  const fresh = freshnessOf({ connected, aircraftFreshAt, lastUpdate, aircraftSource, now });
  const live = liveShipCount ?? shipCount;
  return (
    <div className="px-3 pb-2.5">
      <div className="flex gap-1.5">
        <Stat value={aircraftCount} label="aircraft" color="#38bdf8" title="Military aircraft broadcasting ADS-B" />
        <Stat
          value={live}
          label={live < shipCount ? 'live ships' : 'ships'}
          color="#38bdf8"
          title={`${live} ships with live AIS · ${shipCount - live} more shown at their last known position (home port)`}
        />
        <Stat value={alertCount} label="alerts" color="#f87171" title="Threat alerts from the last 72 h of news" />
      </div>
      <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap mt-2 font-sans text-[11px] text-slate-400">
        <span><span className="text-hud-amber font-semibold">{newsCount}</span> news on map</span>
        <span className="text-hud-muted">·</span>
        <span><span className="text-orange-400 font-semibold">{conflictCount}</span> events</span>
      </div>
      <div className="flex items-center gap-1.5 mt-1 font-sans text-[11px]" role="status" title={fresh.hint}>
        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: fresh.color }} />
        <span style={{ color: fresh.color }}>{fresh.label}</span>
        {fresh.detail && <span className="text-slate-400 ml-auto">{fresh.detail}</span>}
      </div>
      {fresh.hint && <p className="mt-1 font-sans text-[11px] leading-snug text-slate-400">{fresh.hint}</p>}
      <RegionActivity regions={regionActivity} isPro={isPro} onOpenPricing={onOpenPricing} />
    </div>
  );
};

/* ────────────────────────────────────────────────────────── */
/* Controls (shared by desktop card + mobile drawer)          */
/* ────────────────────────────────────────────────────────── */
const ALLIANCES = [
  { value: 'ALL',             label: 'All',         color: '#00ff88' },
  { value: 'NATO',            label: 'NATO',        color: '#4488ff' },
  { value: 'Axis of Concern', label: 'Adversaries', color: '#ff4444' },
  { value: 'Other',           label: 'Others',      color: '#ffaa00' },
];

const SELECT_CLS = `w-full bg-[#0a0f18] border border-white/[0.08] text-slate-200 font-sans text-[12px]
                    px-2 py-1.5 rounded-md outline-none focus:border-hud-green/60 cursor-pointer`;

const PanelBody = ({ filters, set, spaceView, onSpaceViewChange, isPro = false, authUser = null, onOpenPricing, onLoginClick, proTools = null }) => {
  const filtersActive = filters.alliance !== 'ALL' || (isPro && (filters.country !== 'ALL' || (filters.missionType || 'ALL') !== 'ALL'));
  const proOnly = (fn) => (v) => { if (!isPro) { onOpenPricing?.(); return; } fn(v); };
  return (
    <>
      <Section id="layers" title="Layers" defaultOpen>
        <Toggle label="Aircraft"        checked={filters.showAircraft}      onChange={v => set('showAircraft', v)} />
        <Toggle label="Warships"        checked={filters.showShips}         onChange={v => set('showShips', v)} />
        <Toggle label="Conflict events" checked={filters.showConflicts}     onChange={v => set('showConflicts', v)} />
        <Toggle label="Danger zones"    checked={filters.showDanger}        onChange={v => set('showDanger', v)} />
        <Toggle label="Fires (NASA FIRMS)" checked={filters.showFIRMS ?? true} onChange={v => set('showFIRMS', v)} color="hud-amber" />
        <Toggle label="Military bases"  checked={filters.showBases}         onChange={v => set('showBases', v)} color="hud-amber" />
        <Toggle label="Military strength" hint="Spending, troops and arsenal per country" checked={!!filters.showForces} onChange={v => set('showForces', v)} color="violet" />
        <Toggle label="News on globe"   checked={filters.showNews && isPro}  onChange={proOnly(v => set('showNews', v))} color="hud-amber" locked={!isPro} />
        <Toggle label="Live cameras & TV" checked={filters.showCameras && isPro} onChange={proOnly(v => set('showCameras', v))} color="hud-blue" locked={!isPro} />
        <Toggle label="Aircraft on ground" checked={filters.showOnGround}   onChange={v => set('showOnGround', v)} />
        <div className="mt-1 pt-1 border-t border-white/[0.05]">
          <Toggle label="Space view" hint="Real atmosphere and lighting" checked={spaceView} onChange={onSpaceViewChange} color="hud-blue" />
        </div>
      </Section>

      <Section id="filters" title="Filters" defaultOpen={false} aside={filtersActive ? '● active' : null}>
        <div className="px-1.5 space-y-2.5">
          <div>
            <div className="font-sans text-[11px] text-hud-muted mb-1">Alliance / bloc</div>
            <div className="grid grid-cols-2 gap-1">
              {ALLIANCES.map(opt => {
                const on = filters.alliance === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set('alliance', opt.value)}
                    className={`flex items-center gap-1.5 font-sans text-[12px] px-2 py-1 rounded-md border transition-colors ${
                      on ? 'font-semibold' : 'border-white/[0.07] text-slate-400 hover:text-slate-200 hover:border-white/20'}`}
                    style={on ? { color: opt.color, borderColor: `${opt.color}99`, background: `${opt.color}14` } : undefined}
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: opt.color }} />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block">
            <span className="flex items-center font-sans text-[11px] text-hud-muted mb-1">Country{!isPro && <ProTag />}</span>
            <select
              value={isPro ? filters.country : 'ALL'}
              onMouseDown={e => { if (!isPro) { e.preventDefault(); onOpenPricing?.(); } }}
              onKeyDown={e => { if (!isPro && e.key !== 'Tab') { e.preventDefault(); onOpenPricing?.(); } }}
              onChange={e => { if (isPro) set('country', e.target.value); }}
              className={SELECT_CLS}
            >
              <option value="ALL">All countries</option>
              <option value="United States">🇺🇸 United States</option>
              <option value="Russia">🇷🇺 Russia</option>
              <option value="China">🇨🇳 China</option>
              <option value="United Kingdom">🇬🇧 United Kingdom</option>
              <option value="France">🇫🇷 France</option>
              <option value="Germany">🇩🇪 Germany</option>
              <option value="Israel">🇮🇱 Israel</option>
              <option value="Turkey">🇹🇷 Turkey</option>
              <option value="Ukraine">🇺🇦 Ukraine</option>
            </select>
          </label>

          <label className="block">
            <span className="flex items-center font-sans text-[11px] text-hud-muted mb-1">Mission type{!isPro && <ProTag />}</span>
            <select
              value={isPro ? (filters.missionType || 'ALL') : 'ALL'}
              onMouseDown={e => { if (!isPro) { e.preventDefault(); onOpenPricing?.(); } }}
              onKeyDown={e => { if (!isPro && e.key !== 'Tab') { e.preventDefault(); onOpenPricing?.(); } }}
              onChange={e => { if (isPro) set('missionType', e.target.value); }}
              className={SELECT_CLS}
            >
              <option value="ALL">All missions</option>
              <option value="FIGHTER">Fighter</option>
              <option value="BOMBER">Bomber</option>
              <option value="ISR">ISR / reconnaissance</option>
              <option value="TANKER">Tanker</option>
              <option value="TRANSPORT">Transport</option>
              <option value="PATROL">Maritime patrol</option>
              <option value="HELICOPTER">Helicopter</option>
            </select>
          </label>
        </div>
      </Section>

      {proTools && (
        <Section id="watch" title="Watch zones" defaultOpen={!isPro} aside={isPro ? null : 'Pro'}>
          {proTools}
        </Section>
      )}

      {!isPro && (
        <div className="border-t border-white/[0.06] px-3 py-2.5">
          <button
            type="button"
            onClick={onOpenPricing}
            className="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left
                       bg-hud-green/[0.07] border border-hud-green/25 hover:bg-hud-green/[0.12] hover:border-hud-green/50 transition-colors"
          >
            <span className="font-sans text-[12px] text-slate-200 leading-snug">
              <span className="text-hud-green font-semibold">Pro</span> — news pins, cameras, AI intel, history &amp; replay
            </span>
            <span className="text-hud-green text-sm" aria-hidden="true">→</span>
          </button>
          {!authUser && (
            <button
              type="button"
              onClick={onLoginClick}
              className="mt-1.5 w-full font-sans text-[11.5px] text-slate-400 hover:text-hud-amber transition-colors"
            >
              Log in or create a free account
            </button>
          )}
        </div>
      )}
    </>
  );
};

/* ────────────────────────────────────────────────────────── */
/* Main FilterPanel                                           */
/* ────────────────────────────────────────────────────────── */
const CARD_CLS = 'rounded-xl border border-white/[0.08] shadow-2xl shadow-black/50';
const CARD_BG  = { background: 'rgba(8,12,20,0.86)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)' };

const FilterPanel = ({
  filters, onFilterChange,
  aircraftCount, shipCount, liveShipCount = null, newsCount, conflictCount = 0, alertCount,
  connected, lastUpdate, aircraftSource = 'loading', aircraftFreshAt = null,
  spaceView = false, onSpaceViewChange,
  isMobile = false, onSearchOpen, onLoginClick, onOpenFeedback,
  isPro = false, authUser = null, onOpenPricing, proTools = null,
}) => {
  const set = (key, value) => onFilterChange({ ...filters, [key]: value });
  const regionActivity = useRegionActivity();
  const [panelOpen, setPanelOpen] = useState(() => {
    try { return localStorage.getItem('lw3d_panel_open') !== '0'; } catch { return true; }
  });
  useEffect(() => { try { localStorage.setItem('lw3d_panel_open', panelOpen ? '1' : '0'); } catch { /* ignore */ } }, [panelOpen]);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Close drawer when switching to desktop
  useEffect(() => { if (!isMobile) setDrawerOpen(false); }, [isMobile]);

  const statusProps = { aircraftCount, shipCount, liveShipCount, newsCount, conflictCount, alertCount, lastUpdate, aircraftSource, aircraftFreshAt, connected, regionActivity, isPro, onOpenPricing };
  const bodyProps = { filters, set, spaceView, onSpaceViewChange, isPro, authUser, onOpenPricing, onLoginClick, proTools };

  const LiveBadge = () => (
    <span className={`flex items-center gap-1.5 font-sans text-[11px] font-semibold ${connected ? 'text-hud-green' : 'text-red-400'}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-hud-green animate-pulse' : 'bg-red-500'}`} />
      {connected ? 'Live' : 'Offline'}
    </span>
  );

  /* ══════════════════════════════════════════════════════════
     MOBILE — menu button + slide-in drawer
  ══════════════════════════════════════════════════════════ */
  if (isMobile) {
    return (
      <>
        {/* Menu button (alerts have their own button on the right) */}
        <button
          onClick={() => setDrawerOpen(true)}
          className={`fixed left-3 z-50 flex items-center gap-2 h-10 px-3 active:scale-95 transition-transform duration-100 select-none ${CARD_CLS}`}
          style={{ top: 10, ...CARD_BG }}
          aria-label="Open menu"
        >
          <span className="flex flex-col gap-[4px]" aria-hidden="true">
            <span className="block w-4 h-[2px] bg-hud-green rounded" />
            <span className="block w-4 h-[2px] bg-hud-green rounded" />
            <span className="block w-4 h-[2px] bg-hud-green rounded" />
          </span>
          <span className={`w-2 h-2 rounded-full ${connected ? 'bg-hud-green' : 'bg-red-500'}`} />
        </button>

        {/* Backdrop */}
        {drawerOpen && (
          <div className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-[1px]" onClick={() => setDrawerOpen(false)} />
        )}

        {/* Slide-in drawer */}
        <div
          className="fixed top-0 left-0 bottom-0 z-[70] w-[19rem] max-w-[86vw] flex flex-col transition-transform duration-300 ease-in-out"
          style={{
            background: 'rgba(6,10,17,0.97)',
            borderRight: '1px solid rgba(255,255,255,0.08)',
            transform: drawerOpen ? 'translateX(0)' : 'translateX(-100%)',
          }}
          aria-hidden={!drawerOpen}
        >
          <div className="flex items-center justify-between px-3 py-3 shrink-0">
            <span className="font-mono text-[15px] font-bold tracking-[0.12em] text-hud-green">LIVEWAR3D</span>
            <div className="flex items-center gap-3">
              <LiveBadge />
              <button
                onClick={() => setDrawerOpen(false)}
                className="w-8 h-8 flex items-center justify-center rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06]"
                aria-label="Close menu"
              >✕</button>
            </div>
          </div>

          <StatusBlock {...statusProps} />

          <div className="px-3 pb-2.5 grid grid-cols-2 gap-1.5 shrink-0">
            <button
              onClick={() => { setDrawerOpen(false); onSearchOpen?.(); }}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] py-2 font-sans text-[12.5px] text-slate-200 hover:border-hud-green/50"
            >
              <span aria-hidden="true">⌕</span> Search
            </button>
            {!authUser && (
              <button
                onClick={() => { setDrawerOpen(false); onLoginClick?.(); }}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] py-2 font-sans text-[12.5px] text-hud-amber hover:border-hud-amber/50"
              >
                Log in
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto pb-2">
            <PanelBody {...bodyProps} />
          </div>

          <nav className="shrink-0 flex items-center justify-center gap-4 px-3 py-2.5 border-t border-white/[0.06] font-sans text-[11.5px]">
            <a href="/briefings/" className="text-slate-400 hover:text-hud-green">Briefings</a>
            <a href="/about.html" className="text-hud-muted hover:text-slate-300">About</a>
            <a href="/privacy.html" className="text-hud-muted hover:text-slate-300">Privacy</a>
            <a href="/terms.html" className="text-hud-muted hover:text-slate-300">Terms</a>
            {onOpenFeedback && (
              <button type="button" onClick={() => { setDrawerOpen(false); onOpenFeedback(); }} className="text-hud-muted hover:text-slate-300">
                Feedback
              </button>
            )}
          </nav>
        </div>
      </>
    );
  }

  /* ══════════════════════════════════════════════════════════
     DESKTOP — one card: status always visible, sections fold
  ══════════════════════════════════════════════════════════ */
  return (
    <div
      className={`fixed top-4 left-4 z-50 w-[15.5rem] flex flex-col overflow-hidden ${CARD_CLS}`}
      style={{ ...CARD_BG, maxHeight: 'calc(100vh - 96px)' }}
    >
      <div className="flex items-center justify-between px-3 pt-2.5 pb-2 shrink-0">
        <span className="font-mono text-[14px] font-bold tracking-[0.12em] text-hud-green">LIVEWAR3D</span>
        <div className="flex items-center gap-2">
          <LiveBadge />
          <button
            type="button"
            onClick={() => setPanelOpen(p => !p)}
            aria-expanded={panelOpen}
            aria-label={panelOpen ? 'Collapse panel' : 'Expand panel'}
            className="w-6 h-6 flex items-center justify-center rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06]"
          >
            <Chevron open={panelOpen} />
          </button>
        </div>
      </div>

      <div className="shrink-0"><StatusBlock {...statusProps} /></div>

      {panelOpen && (
        <div className="overflow-y-auto min-h-0">
          <PanelBody {...bodyProps} />
        </div>
      )}
    </div>
  );
};

export default FilterPanel;
