/**
 * AlertPanel – sliding panel showing AI danger alerts on the right side
 */

import React, { useState, useEffect, useRef } from 'react';
import * as Cesium from 'cesium';
import { timeAgo } from '../utils/geoUtils.js';

const SEVERITY_CONFIG = {
  critical: { label: 'Critical', dot: '#f87171' },
  high:     { label: 'High',     dot: '#fb923c' },
  medium:   { label: 'Medium',   dot: '#facc15' },
  low:      { label: 'Low',      dot: '#4ade80' },
};

const TABS = [
  { id: 'alerts',   label: 'Alerts',   pro: false },
  { id: 'ai',       label: 'AI brief', pro: true },
  { id: 'hotspots', label: 'Zones',    pro: true },
  { id: 'sitrep',   label: 'SITREP',   pro: true },
];

const CRED_COLOR = (pct) => pct >= 70 ? '#4ade80' : pct >= 45 ? '#facc15' : '#f87171';

const fmtUtc = (ts) => {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
};

const AlertItem = ({ alert, onFlyTo }) => {
  const cfg = SEVERITY_CONFIG[alert.severity] || SEVERITY_CONFIG.low;
  const hasGeo = alert.lat != null && alert.lon != null;
  const cred = alert.credibility ?? null;

  return (
    <article
      className="rounded-lg border border-white/[0.06] bg-white/[0.025] hover:bg-white/[0.045] px-2.5 py-2 mb-1.5 transition-colors"
      style={{ borderLeft: `3px solid ${cfg.dot}` }}
    >
      <div className="flex items-center gap-2 mb-1 font-sans text-[11px]">
        <span className="font-semibold px-1.5 rounded leading-[18px]" style={{ color: cfg.dot, background: `${cfg.dot}1f` }}>
          {cfg.label}
        </span>
        {alert.source && <span className="text-slate-400 truncate">{alert.source}</span>}
        <span className="ml-auto text-hud-muted shrink-0" title={fmtUtc(alert.timestamp)}>{timeAgo(alert.timestamp)}</span>
      </div>

      <h3 className="font-sans text-[13px] font-semibold text-slate-100 leading-snug">{alert.title}</h3>

      {alert.message && alert.message !== alert.title && (
        <p className="font-sans text-[12px] text-slate-400 mt-0.5 leading-snug line-clamp-2">{alert.message}</p>
      )}

      <div className="flex items-center gap-3 mt-1.5 font-sans text-[11.5px]">
        {hasGeo && (
          <button onClick={() => onFlyTo?.(alert)} className="text-hud-amber hover:text-white transition-colors">
            Show on map
          </button>
        )}
        {alert.url && /^https?:\/\//i.test(alert.url) && (
          <a
            href={alert.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-hud-green hover:text-white transition-colors"
            onClick={e => e.stopPropagation()}
          >
            Read source ↗
          </a>
        )}
        {cred != null && (
          <span
            className="ml-auto text-hud-muted cursor-help"
            title={alert.credibilityReasons?.length ? `Credibility: ${alert.credibilityReasons.join(' · ')}` : 'Cross-referenced credibility'}
          >
            credibility <span className="font-semibold" style={{ color: CRED_COLOR(cred) }}>{cred}%</span>
          </span>
        )}
      </div>
    </article>
  );
};

// ── Local SITREP generator — builds a military ops brief from alert data ──────
function generateSitrep(alerts) {
  const now = new Date();
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  const regions = {};
  const types   = {};

  for (const a of alerts) {
    counts[a.severity] = (counts[a.severity] || 0) + 1;
    const src = a.source || 'Unknown';
    regions[src] = (regions[src] || 0) + 1;
    const t = (() => {
      const title = (a.title || '').toLowerCase();
      if (/missile|ballistic|rocket/.test(title))  return 'Missile Activity';
      if (/airstrike|air strike|bomb/.test(title)) return 'Air Strikes';
      if (/naval|warship|fleet/.test(title))       return 'Naval Ops';
      if (/drone|uav|uas/.test(title))             return 'Drone Ops';
      if (/troops|ground|infantry/.test(title))    return 'Ground Forces';
      if (/nuclear|cbrn/.test(title))              return 'CBRN Threat';
      if (/cyber|hack/.test(title))                return 'Cyber Ops';
      return 'General Conflict';
    })();
    types[t] = (types[t] || 0) + 1;
  }

  const threatLevel =
    counts.critical >= 3 ? 'CRITICAL — Immediate escalation risk' :
    counts.critical >= 1 ? 'HIGH — Active conflict situations' :
    counts.high >= 3     ? 'ELEVATED — Multiple hostile incidents' :
                           'MODERATE — Routine surveillance posture';

  const topTypes    = Object.entries(types).sort((a,b) => b[1]-a[1]).slice(0,4);
  const topRegions  = Object.entries(regions).sort((a,b) => b[1]-a[1]).slice(0,4);

  return { threatLevel, counts, topTypes, topRegions, total: alerts.length, asOf: now };
}

const SitrepView = ({ alerts, aiInsight }) => {
  const s = generateSitrep(alerts);
  const isCrit = s.counts.critical > 0;
  return (
    <div className="space-y-3 text-xs font-mono">
      {/* Header */}
      <div className="border border-hud-border/50 rounded p-2 bg-black/30">
        <div className="hud-label mb-0.5">SITUATION REPORT</div>
        <div className="text-hud-text text-[11px]">
          {s.asOf.toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric', timeZone: 'UTC' })}&nbsp;
          {s.asOf.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit', timeZone: 'UTC' })} UTC
        </div>
      </div>

      {/* Threat level */}
      <div className={`p-2 rounded border ${isCrit ? 'border-red-600/60 bg-red-950/40' : 'border-hud-amber/40 bg-yellow-950/20'}`}>
        <div className="hud-label mb-0.5">OVERALL THREAT LEVEL</div>
        <div className={`font-bold ${isCrit ? 'text-red-400' : 'text-hud-amber'}`}>{s.threatLevel}</div>
      </div>

      {/* Alert counts */}
      <div>
        <div className="hud-label mb-1">INCIDENTS BY SEVERITY</div>
        <div className="grid grid-cols-2 gap-1">
          {[['CRITICAL', s.counts.critical,'text-red-400'],
            ['HIGH',     s.counts.high,    'text-orange-400'],
            ['MEDIUM',   s.counts.medium,  'text-yellow-400'],
            ['LOW',      s.counts.low,     'text-green-400']
          ].map(([label, count, cls]) => (
            <div key={label} className="flex justify-between border border-hud-border/30 rounded px-2 py-1">
              <span className={`${cls} font-bold`}>{label}</span>
              <span className="text-white">{count || 0}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Incident types */}
      {s.topTypes.length > 0 && (
        <div>
          <div className="hud-label mb-1">INCIDENT TYPES</div>
          {s.topTypes.map(([type, cnt]) => (
            <div key={type} className="flex justify-between text-hud-text py-0.5 border-b border-hud-border/20">
              <span className="text-hud-blue">&#x25B6; {type}</span>
              <span className="text-white font-bold">{cnt}</span>
            </div>
          ))}
        </div>
      )}

      {/* Sources */}
      {s.topRegions.length > 0 && (
        <div>
          <div className="hud-label mb-1">TOP SOURCES</div>
          {s.topRegions.map(([src, cnt]) => (
            <div key={src} className="flex justify-between text-hud-text py-0.5 border-b border-hud-border/20">
              <span className="text-hud-green truncate max-w-[160px]">{src}</span>
              <span className="text-white font-bold">{cnt}</span>
            </div>
          ))}
        </div>
      )}

      {/* Latest critical headlines */}
      {s.counts.critical > 0 && (
        <div>
          <div className="hud-label mb-1">LATEST CRITICAL EVENTS</div>
          {alerts.filter(a => a.severity === 'critical').slice(0,4).map((a) => (
            <div key={a.id} className="text-red-300 py-0.5 border-b border-red-900/30 text-[11px] leading-snug">
              &#x25A0; {a.title}
            </div>
          ))}
        </div>
      )}

      {/* AI assessment if available — removed (AI integration not active) */}

      <div className="text-hud-text text-[11px] text-right">
        {s.total} total events tracked
      </div>
    </div>
  );
};

const AlertPanel = ({ alerts, hotspots = [], aiInsight, aiError = null, geminiEnabled = null, viewer, onFlyTo, isMobile = false, onOpenChange, onHeightChange, isPro = false, onOpenPricing }) => {
  const [open, setOpen] = useState(!isMobile);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const panelRef = useRef(null);

  // Notify parent when open state changes
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);

  // Close drawer when switching to desktop
  useEffect(() => { if (!isMobile) setDrawerOpen(false); }, [isMobile]);

  // Measure panel height and report to parent so Timeline can move out of the way
  useEffect(() => {
    if (!panelRef.current || !onHeightChange) return;
    const ro = new ResizeObserver(entries => {
      for (const e of entries) onHeightChange(e.contentRect.height);
    });
    ro.observe(panelRef.current);
    return () => ro.disconnect();
  }, [onHeightChange]);
  const [tab, setTab] = useState('alerts'); // 'alerts' | 'sitrep' | 'ai'
  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [notifPerm, setNotifPerm] = useState(
    () => (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported')
  );
  const seenAlertIds = useRef(new Set());

  // §10.3 — fire browser push notification for new CRITICAL alerts
  useEffect(() => {
    if (notifPerm !== 'granted') return;
    for (const alert of alerts) {
      if (alert.severity !== 'critical') continue;
      if (seenAlertIds.current.has(alert.id)) continue;
      seenAlertIds.current.add(alert.id);
      try {
        new Notification(`⚠ CRITICAL — ${alert.title}`, {
          body: alert.message || alert.source || '',
          icon: '/favicon.ico',
          tag:  'critical-alerts', // F-M3: shared tag groups all criticals into one OS notification slot
          renotify: true,           // shows sound/vibrate even when replacing same tag
        });
      } catch (_) {/* Safari / iframe sandbox */}
    }
  }, [alerts, notifPerm]);

  const requestNotifPermission = async () => {
    if (typeof Notification === 'undefined') return;
    const result = await Notification.requestPermission();
    setNotifPerm(result);
  };

  // Show ALL alerts, sorted by date (newest first) then severity then credibility
  const sortedAlerts = [...alerts].sort((a, b) => {
    const tA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
    const tB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
    if (tB !== tA) return tB - tA;
    const sev = { critical: 4, high: 3, medium: 2, low: 1 };
    return (sev[b.severity] || 0) - (sev[a.severity] || 0) || (b.credibility || 0) - (a.credibility || 0);
  });
  const criticalCount  = alerts.filter(a => a.severity === 'critical').length;
  const totalCount     = alerts.length;
  // Free users: see only 3 alerts
  const FREE_ALERT_LIMIT = 3;
  const cappedAlerts   = isPro ? sortedAlerts : sortedAlerts.slice(0, FREE_ALERT_LIMIT);
  const hiddenAlerts   = isPro ? 0 : Math.max(0, sortedAlerts.length - FREE_ALERT_LIMIT);
  const visibleAlerts  = alertsExpanded ? cappedAlerts : cappedAlerts.slice(0, 8);

  const flyToAlert = (alert) => {
    if (viewer && !viewer.isDestroyed() && alert.lat != null && alert.lon != null) {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(alert.lon, alert.lat, 2_000_000),
        duration: 2,
      });
    }
    if (isMobile) setDrawerOpen(false);
    onFlyTo?.(alert);
  };

  /* ══════════════════════════════════════════════════════════
     Shared tab content (used by both mobile drawer and desktop panel)
  ══════════════════════════════════════════════════════════ */
  const TabContent = () => (
    <>
      {/* Tabs */}
      <div className="flex gap-1 p-1 mx-2 mt-2 rounded-lg bg-white/[0.04]" role="tablist">
        {TABS.map(({ id, label, pro }) => {
          const locked = pro && !isPro;
          return (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => { if (locked) { onOpenPricing?.(); return; } setTab(id); }}
              className={`flex-1 flex items-center justify-center gap-1 py-1 rounded-md font-sans text-[11.5px] font-medium transition-colors
                ${tab === id ? 'bg-white/[0.09] text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}
              title={locked ? 'Pro feature' : undefined}
            >
              {label}
              {id === 'alerts' && <span className="text-hud-muted font-normal">{totalCount}</span>}
              {id === 'hotspots' && !locked && <span className="text-hud-muted font-normal">{hotspots.length}</span>}
              {locked && <span className="text-[9.5px] font-semibold text-hud-amber/80">PRO</span>}
            </button>
          );
        })}
      </div>

      <div className="p-2 overflow-y-auto" style={{ maxHeight: isMobile ? '60vh' : 'min(18rem, 38vh)' }}>
        {tab === 'alerts' && (
          sortedAlerts.length > 0
            ? (
              <>
                {visibleAlerts.map(a => (
                  <AlertItem key={a.id} alert={a} onFlyTo={flyToAlert} />
                ))}
                {hiddenAlerts > 0 && (
                  <button
                    type="button"
                    className="w-full flex items-center justify-between gap-3 mt-1 px-2.5 py-2 rounded-lg text-left
                               border border-hud-amber/25 bg-hud-amber/[0.06] hover:bg-hud-amber/[0.12] transition-colors"
                    onClick={onOpenPricing}
                  >
                    <span className="font-sans text-[12px] text-slate-200">
                      <span className="text-hud-amber font-semibold">{hiddenAlerts} more alerts</span> with Pro
                    </span>
                    <span className="text-hud-amber" aria-hidden="true">→</span>
                  </button>
                )}
                {sortedAlerts.length > 8 && isPro && (
                  <button
                    onClick={() => setAlertsExpanded(e => !e)}
                    className="w-full text-center font-sans text-[12px] text-hud-green hover:text-white py-1.5 mt-1 transition-colors"
                  >
                    {alertsExpanded
                      ? 'Show fewer'
                      : `Show all ${sortedAlerts.length}`}
                  </button>
                )}
              </>
            )
            : <div className="font-sans text-[12px] text-slate-400 text-center py-4">No alerts right now</div>
        )}

        {tab === 'ai' && (
          aiInsight && !aiInsight.error
            ? <AIInsightView insight={aiInsight} />
            : <div className="font-sans text-[12px] text-slate-400 text-center py-4">
                {geminiEnabled === false ? 'AI analysis is not configured on this server.' : 'The next AI analysis is on its way…'}
              </div>
        )}

        {tab === 'hotspots' && (
          hotspots.length > 0
            ? hotspots.map((h, i) => (
                <div
                  key={i}
                  className="border border-hud-border/40 rounded p-2 mb-1.5 cursor-pointer hover:border-hud-green/60 transition-colors"
                  onClick={() => flyToAlert({ lat: h.lat, lon: h.lon })}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-hud-amber text-[11px] font-mono font-bold uppercase">{h.label}</span>
                    <span className="text-white text-[11px] font-mono font-bold">{h.total} events</span>
                  </div>
                  <div className="flex gap-2 mt-1 flex-wrap">
                    {h.aircraft > 0 && <span className="text-hud-blue text-[10px] font-mono">▲ {h.aircraft} aircraft</span>}
                    {h.ships > 0 && <span className="text-hud-blue text-[10px] font-mono">▬ {h.ships} ships</span>}
                    {h.news > 0 && <span className="text-hud-amber text-[10px] font-mono">■ {h.news} news</span>}
                    {h.firms > 0 && <span className="text-red-400 text-[10px] font-mono">● {h.firms} thermal</span>}
                  </div>
                  <div className="text-hud-text text-[10px] mt-0.5">
                    ⊕ Click to fly to zone
                  </div>
                </div>
              ))
            : <div className="text-hud-text text-[11px] text-center py-4">Computing hotspots…</div>
        )}

        {tab === 'sitrep' && (
          alerts.length > 0
            ? <SitrepView alerts={alerts} />
            : <div className="text-hud-text text-[11px] text-center py-4">Waiting for alert data…</div>
        )}
      </div>
    </>
  );

  /* ══════════════════════════════════════════════════════════
     MOBILE — pill button (top-right) + right-side slide-in drawer
  ══════════════════════════════════════════════════════════ */
  if (isMobile) {
    return (
      <>
        {/* Alert pill button — top-right, mirrors hamburger on left */}
        <button
          onClick={() => setDrawerOpen(true)}
          className="ui-chip fixed right-3 z-50 active:scale-95"
          style={{ top: 10 }}
          aria-label={`Open alerts (${criticalCount} critical)`}
        >
          <span className="text-red-400" aria-hidden="true">⚠</span>
          <span>Alerts</span>
          {criticalCount > 0 && (
            <span className="bg-red-500 text-white text-[11px] font-bold rounded-full min-w-[18px] h-[18px]
                             flex items-center justify-center px-1 leading-none">
              {criticalCount > 99 ? '99+' : criticalCount}
            </span>
          )}
          {/* §10.3 — notification bell */}
          {criticalCount > 0 && notifPerm === 'default' && (
            <button
              onClick={e => { e.stopPropagation(); requestNotifPermission(); }}
              title="Enable desktop notifications"
              className="text-hud-amber text-xs shrink-0 hover:text-white transition-colors"
            >🔔</button>
          )}
        </button>

        {/* Backdrop */}
        {drawerOpen && (
          <div
            className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-[1px]"
            onClick={() => setDrawerOpen(false)}
          />
        )}

        {/* Slide-in drawer from right */}
        <div
          className="fixed top-0 right-0 bottom-0 z-[70] w-[19rem] max-w-[86vw] flex flex-col
                     transition-transform duration-300 ease-in-out"
          style={{
            background: 'rgba(6,10,17,0.97)',
            borderLeft: '1px solid rgba(255,255,255,0.08)',
            transform: drawerOpen ? 'translateX(0)' : 'translateX(100%)',
          }}
        >
          {/* Drawer header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06] shrink-0">
            <div className="flex items-center gap-2 font-sans">
              <span className="text-[14px] font-semibold text-slate-100">Threat alerts</span>
              {criticalCount > 0 && (
                <span className="text-[11px] font-semibold px-1.5 rounded leading-[18px] text-red-300 bg-red-500/20">
                  {criticalCount} critical
                </span>
              )}
            </div>
            <button
              onClick={() => setDrawerOpen(false)}
              className="text-hud-text hover:text-red-400 text-lg leading-none ml-2 transition-colors duration-150"
              aria-label="Close alerts"
            >✕</button>
          </div>

          {/* Scrollable content */}
          <div className="flex-1 overflow-y-auto">
            <TabContent />
          </div>
        </div>
      </>
    );
  }

  /* ══════════════════════════════════════════════════════════
     DESKTOP — original fixed panel (top-right)
  ══════════════════════════════════════════════════════════ */
  return (
    <div
      ref={panelRef}
      className="fixed z-50 transition-all duration-300"
      style={{
        top: 60,
        right: 16,
        maxWidth: 320,
        width: open ? 320 : 'auto',
      }}
    >
      {/* Header toggle */}
      <div
        className="hud-panel px-3 h-10 flex items-center justify-between cursor-pointer mb-1.5"
        onClick={() => setOpen(!open)}
        role="button"
        aria-expanded={open}
      >
        <div className="flex items-center gap-2 min-w-0 font-sans">
          <span className="text-red-400 text-[13px] shrink-0" aria-hidden="true">⚠</span>
          <span className="text-[12.5px] font-semibold text-slate-100 truncate">Threat alerts</span>
          {criticalCount > 0 && (
            <span className="text-[11px] font-semibold px-1.5 rounded leading-[18px] text-red-300 bg-red-500/20 shrink-0">
              {criticalCount} critical
            </span>
          )}
          {/* §10.3 — notification bell */}
          {criticalCount > 0 && notifPerm === 'default' && (
            <button
              onClick={e => { e.stopPropagation(); requestNotifPermission(); }}
              title="Enable desktop notifications for critical alerts"
              className="text-hud-amber text-xs shrink-0 hover:text-white transition-colors"
            >
              🔔
            </button>
          )}
          {notifPerm === 'granted' && criticalCount > 0 && (
            <span title="Desktop notifications ON" className="text-hud-green text-[11px] shrink-0">🔔</span>
          )}
        </div>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className={`text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>

      {open && (
        <div className="hud-panel animate-fade-in">
          <TabContent />
        </div>
      )}
    </div>
  );
};

const THREAT_COLORS = {
  CRITICAL: 'text-red-400', HIGH: 'text-orange-400',
  MEDIUM: 'text-yellow-400', LOW: 'text-hud-green',
};

const AIInsightView = ({ insight }) => (
  <div className="space-y-2.5 font-sans text-[12px] px-0.5">
    <div className="flex items-center gap-2">
      <span className="text-slate-400">Global threat level</span>
      <span className={`font-semibold ${THREAT_COLORS[insight.threatLevel] || 'text-white'}`}>
        {String(insight.threatLevel || '').toLowerCase().replace(/^./, c => c.toUpperCase())}
      </span>
    </div>
    <p className="text-slate-200 leading-relaxed">{insight.summary}</p>
    {insight.hotspots?.length > 0 && (
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-hud-muted mb-1">Hotspots</div>
        {insight.hotspots.map((h, i) => (
          <div key={i} className="leading-snug mb-0.5">
            <span className="text-hud-amber font-medium">{h.location}</span>
            <span className="text-slate-400"> — {h.reason}</span>
          </div>
        ))}
      </div>
    )}
    {insight.recommendations?.length > 0 && (
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-hud-muted mb-1">Watch list</div>
        <ul className="list-disc pl-4 text-slate-300 space-y-0.5">
          {insight.recommendations.map((r, i) => <li key={i}>{r}</li>)}
        </ul>
      </div>
    )}
    <div className="text-[11px] text-hud-muted pt-1 border-t border-white/[0.06]">
      AI-generated from the latest headlines · {insight.model || insight.source} · {timeAgo(insight.timestamp)}
    </div>
  </div>
);

export default AlertPanel;
