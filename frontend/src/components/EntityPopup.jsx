/**
 * EntityPopup – HUD-style info panel for selected aircraft, ship, or news item
 * All logic pre-computed before JSX return to avoid IIFE-in-JSX issues.
 * v3 – no orphaned block-scope variables, no IIFEs in JSX
 */

import React, { useState, useRef, useCallback, useEffect } from 'react';
import * as Cesium from 'cesium';
import {
  headingToCompass, timeAgo
} from '../utils/geoUtils.js';
import { COUNTRY_FLAGS, icaoToCountry, getAircraftTypeName, resolveCountry, resolveAirport, getAircraftRole, AIRCRAFT_ROLES } from '../utils/militaryFilter.js';
import { PATTERNS } from '../utils/trajectoryAnalysis.js';
import {
  getAircraftImageUrl, getShipImageUrl, getBaseImageUrl, getConflictImageUrl, getCountryFallbackImage,
} from '../utils/mediaLookup.js';
import { useWikiSummary } from '../utils/wikiSummary.js';
import FlightProfile from './FlightProfile.jsx';
import { authFetch } from '../utils/authFetch.js';
import { getShipWikiTitle } from '../utils/shipWiki.js';

import { BACKEND } from '../utils/config.js';
import { formatUsd, formatCount, FORCES_COLOR } from '../utils/militaryStrength.js';

const Row = ({ label, value, highlight }) => (
  <div className="flex justify-between items-center py-px border-b border-hud-border/40">
    <span className="hud-label text-xs">{label}</span>
    <span className={`font-mono text-xs font-bold ${highlight || 'text-white'}`}>{value ?? '—'}</span>
  </div>
);

// ── Military strength of a country (CountryForcesLayer) ─────────────────────
const ForcesHeading = ({ children, source }) => (
  <div className="flex items-baseline justify-between gap-2 pt-2 pb-0.5">
    <span className="hud-label text-[11px] text-violet-300">{children}</span>
    {source && <span className="font-sans text-[10px] text-hud-muted">{source}</span>}
  </div>
);
const SHIPS = [
  ['carriers', 'AIRCRAFT CARRIERS'], ['cruisers', 'CRUISERS'], ['destroyers', 'DESTROYERS'], ['frigates', 'FRIGATES'],
  ['corvettes', 'CORVETTES'], ['amphibious', 'AMPHIBIOUS SHIPS'],
];
function ForcesBody({ entity: c }) {
  const e = c.equipment || {};
  const notes = e.notes || {};
  const withNote = (k) => (notes[k] ? `${formatCount(e[k])} (${notes[k].toLowerCase()})` : formatCount(e[k]));
  const subs = (e.subsNuclear || 0) + (e.subsOther || 0);
  const ships = SHIPS.filter(([k]) => e[k] > 0);
  const p = c.personnel;
  const src = Object.fromEntries((c.sources || []).map(s => [s.id, s]));
  return (
    <>
      <ForcesHeading source={c.spending ? `SIPRI ${c.spending.year}` : null}>SPENDING</ForcesHeading>
      {c.spending ? (
        <>
          <Row label="PER YEAR" value={formatUsd(c.spending.usd)} highlight="text-violet-200" />
          {c.spending.pctGdp != null && <Row label="SHARE OF GDP" value={`${c.spending.pctGdp}%`} />}
          {c.rank && <Row label="WORLD RANK" value={`#${c.rank}`} />}
        </>
      ) : (
        <p className="text-hud-text text-xs py-1">Not reported in the SIPRI figures published by the World Bank.</p>
      )}

      {p && (
        <>
          <ForcesHeading source={p.year ? `IISS ${p.year}` : 'IISS'}>PERSONNEL</ForcesHeading>
          <Row label="ACTIVE" value={formatCount(p.active)} highlight="text-violet-200" />
          <Row label="RESERVE" value={formatCount(p.reserve)} />
          <Row label="PARAMILITARY" value={formatCount(p.paramilitary)} />
        </>
      )}

      {c.equipment && (
        <>
          <ForcesHeading source="approx. · IISS 2020, Flight Global 2023">EQUIPMENT</ForcesHeading>
          <Row label="COMBAT AIRCRAFT" value={formatCount(e.combatAircraft)} />
          <Row label="ATTACK HELICOPTERS" value={formatCount(e.attackHelicopters)} />
          <Row label="MAIN BATTLE TANKS" value={formatCount(e.tanks)} />
          {ships.map(([k, label]) => <Row key={k} label={label} value={withNote(k)} />)}
          {subs > 0 && <Row label="SUBMARINES" value={e.subsNuclear ? `${formatCount(subs)} (${formatCount(e.subsNuclear)} nuclear)` : formatCount(subs)} />}
          {!ships.length && !subs && <Row label="MAJOR WARSHIPS" value="None" />}
          {c.note && <p className="text-amber-200/80 text-[11px] leading-snug pt-1">{c.note}</p>}
        </>
      )}

      {c.nuclear && (
        <>
          <ForcesHeading source={c.nuclear.year ? `SIPRI ${c.nuclear.year}` : 'SIPRI'}>NUCLEAR WARHEADS</ForcesHeading>
          <Row label="STOCKPILE" value={formatCount(c.nuclear.total)} highlight="text-amber-300" />
          <Row label="DEPLOYED" value={formatCount(c.nuclear.deployed)} />
        </>
      )}

      <p className="text-hud-muted text-[10px] leading-snug pt-2">
        Approximate public estimates.{' '}
        {[c.spending && 'spending', p && 'personnel', c.equipment && 'equipment', c.nuclear && 'nuclear'].filter(id => id && src[id]).map((id, i) => (
          <span key={id}>{i ? ' · ' : ''}<a href={src[id].url} target="_blank" rel="noopener noreferrer" className="underline hover:text-white">{src[id].name}</a></span>
        ))}
        {src.equipment ? ` (${src.equipment.licence}).` : ''}
      </p>
    </>
  );
}

/** Compact image banner shown at the top of every popup */
const EntityImage = ({ src, alt, pending = false, credit = null }) => {
  const [state, setState] = useState('loading'); // loading | ok | err
  useEffect(() => { setState('loading'); }, [src]);
  // `pending`: a better photo is still being looked up — hold the banner space
  if (!src && pending) {
    return (
      <div className="relative w-full flex items-center justify-center bg-black/60" style={{ height: 120 }}>
        <span className="text-hud-text text-xs font-mono animate-pulse">LOADING IMAGE…</span>
      </div>
    );
  }
  if (!src || state === 'err') return null;
  return (
    <div className="relative w-full overflow-hidden" style={{ height: 120 }}>
      {state === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60">
          <span className="text-hud-text text-xs font-mono animate-pulse">LOADING IMAGE…</span>
        </div>
      )}
      <img
        src={src}
        alt={alt}
        onLoad={() => setState('ok')}
        onError={() => setState('err')}
        className="w-full h-full"
        style={{
          objectFit: 'cover',
          objectPosition: 'center',
          display: state === 'loading' ? 'none' : 'block',
          filter: 'brightness(0.85) saturate(0.9)',
        }}
      />
      {/* scan-line overlay */}
      <div className="absolute inset-0 pointer-events-none"
        style={{ background: 'repeating-linear-gradient(0deg,transparent,transparent 2px,rgba(0,0,0,0.15) 2px,rgba(0,0,0,0.15) 4px)' }}
      />
      {/* bottom vignette */}
      <div className="absolute bottom-0 left-0 right-0 h-8 pointer-events-none"
        style={{ background: 'linear-gradient(transparent, rgba(5,8,16,0.9))' }}
      />
      {credit && state === 'ok' && (
        <a href={credit.href} target="_blank" rel="noopener noreferrer"
          className="absolute bottom-0.5 right-1 text-[11px] font-mono text-white/70 hover:text-white truncate max-w-[90%]">
          {credit.text}
        </a>
      )}
    </div>
  );
};

const EntityPopup = ({ entity, viewer, onClose, isMobile = false, trackedList = null, onTrack, onUntrack, onSatellite, onLoadTrail, speedUnit = 'kt', onToggleSpeedUnit, altUnit = 'ft', onToggleAltUnit, isPro = false, authUser = null, onOpenPricing }) => {
  const panelRef  = useRef(null);
  const dragState = useRef({ active: false, startX: 0, startY: 0, startLeft: 0, startTop: 0 });
  const [pos, setPos] = useState(null); // null = centered, {left,top} = dragged
  const [dragging, setDragging] = useState(false);
  const [aiIntel, setAiIntel] = useState(null);      // AI aircraft identification
  const [aiIntelLoading, setAiIntelLoading] = useState(false);
  const [acPhoto, setAcPhoto] = useState({ hex: null, photo: null, loading: false });
  const [shareState, setShareState] = useState(null); // null | 'copied' | 'failed'
  useEffect(() => { setShareState(null); }, [entity]);

  // Wikipedia photo + summary for bases (verified title) and named ships
  const isShipEntity = !!entity && (entity.type_entity === 'ship' || !!entity.mmsi);
  const wikiTitle = (entity?.type === 'base' || entity?.type === 'forces') ? entity.wiki
                  : isShipEntity ? getShipWikiTitle(entity.name) : null;
  const { summary: wiki, loading: wikiLoading } = useWikiSummary(wikiTitle);

  // Photo of this specific airframe (Planespotters, proxied + cached by backend)
  const acHex = entity && (entity.type === 'aircraft' || entity.icao24) && /^[0-9a-f]{6}$/i.test(entity.icao24 || '')
    ? entity.icao24.toLowerCase() : null;
  useEffect(() => {
    if (!acHex) { setAcPhoto({ hex: null, photo: null, loading: false }); return; }
    let alive = true;
    setAcPhoto({ hex: acHex, photo: null, loading: true });
    fetch(`${BACKEND}/api/aircraft/photo/${acHex}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive) setAcPhoto({ hex: acHex, photo: d?.photo || null, loading: false }); })
      .catch(() => { if (alive) setAcPhoto({ hex: acHex, photo: null, loading: false }); });
    return () => { alive = false; };
  }, [acHex]);

  // Reset position and AI intel when new entity is shown
  useEffect(() => {
    setPos(null);
    // Load AI intel: first from entity data, then try backend
    if (entity?.aiIntel) {
      setAiIntel(entity.aiIntel);
      setAiIntelLoading(false);
    } else if (isPro && entity && (entity.type === 'aircraft' || entity.icao24)) {
      // Pro only: the result is never shown to free users, so asking for it
      // just spent Gemini quota on every aircraft they clicked
      setAiIntel(null);
      setAiIntelLoading(true);
      // F-C7: validate entity fields before sending to backend
      const RE_CS   = /^[A-Z0-9 _-]{2,10}$/i;
      const RE_ICAO = /^[0-9a-f]{6}$/i;
      const RE_REG  = /^[A-Z0-9-]{2,12}$/i;
      const RE_TYPE = /^[A-Z0-9/-]{1,10}$/i;
      const params = new URLSearchParams();
      if (entity.callsign     && RE_CS.test(entity.callsign))     params.set('callsign', entity.callsign);
      if (entity.icao24       && RE_ICAO.test(entity.icao24))     params.set('icao24', entity.icao24);
      if (entity.registration && RE_REG.test(entity.registration)) params.set('registration', entity.registration);
      if (entity.aircraftType && RE_TYPE.test(entity.aircraftType)) params.set('type', entity.aircraftType);
      if (entity.country)      params.set('country', String(entity.country).slice(0, 50));
      authFetch(`${BACKEND}/api/aircraft/intel?${params}`)
        .then(r => r.json())
        .then(data => {
          if (data && data.confidence && data.confidence !== 'UNAVAILABLE' && data.confidence !== 'NOT_CACHED' && data.confidence !== 'FAILED') {
            setAiIntel(data);
          } else {
            setAiIntel(null);
          }
        })
        .catch(() => setAiIntel(null))
        .finally(() => setAiIntelLoading(false));
    } else {
      setAiIntel(null);
      setAiIntelLoading(false);
    }
  }, [entity, isPro]);

  const onDragStart = useCallback((e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const rect = panelRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragState.current = { active: true, startX: e.clientX, startY: e.clientY, startLeft: rect.left, startTop: rect.top };
    setDragging(true);
    const onMove = (me) => {
      if (!dragState.current.active) return;
      setPos({
        left: Math.max(0, dragState.current.startLeft + (me.clientX - dragState.current.startX)),
        top:  Math.max(70, dragState.current.startTop  + (me.clientY - dragState.current.startY)),
      });
    };
    const onUp = () => {
      dragState.current.active = false;
      setDragging(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  if (!entity) return null;

  // ── Entity type detection ─────────────────────────────────────────────────
  const isAircraft = entity.type === 'aircraft' || !!entity.icao24;
  const isShip     = entity.type_entity === 'ship' || !!entity.mmsi;
  const isConflict = entity.eventCategory === 'conflict' || entity.type === 'conflict';
  const isFirms    = entity.type === 'firms';
  const isBase     = entity.type === 'base';
  const isForces   = entity.type === 'forces';
  // B1: check entity.type === 'alert' explicitly; fall back to field presence for legacy data
  const isAlert    = !isAircraft && !isShip && !isConflict && !isFirms && !isBase && !isForces &&
                     (entity.type === 'alert' || !!(entity.title && entity.message && entity.severity));
  const isNews     = !isAircraft && !isShip && !isConflict && !isFirms && !isBase && !isForces && !isAlert &&
                     (entity.type === 'news' || entity.type === 'geo_event' || !!entity.source);

  // ── Pre-compute aircraft fields (before JSX) ──────────────────────────────
  let acCountryDisplay = '\u2753 Unknown';
  let acTypeName   = '';
  let acAltFt      = 0;
  let acVrStr      = '\u2014';
  if (isAircraft) {
    const rawCountry = entity.country || '';
    const icaoCode   = icaoToCountry(entity.icao24 || '');
    let resolved = rawCountry ? resolveCountry(rawCountry) : null;
    if (!resolved || resolved.code === '??') resolved = icaoCode ? resolveCountry(icaoCode) : null;
    if (!resolved || resolved.code === '??') resolved = { name: rawCountry || 'Unknown', emoji: '\u2753' };
    acCountryDisplay = `${resolved.emoji}\u00a0${resolved.name}`;
    acTypeName = getAircraftTypeName(entity.aircraftType || '');
    acAltFt    = entity.altitudeFt != null ? entity.altitudeFt : Math.round((entity.altitude || 0) * 3.28084);
    // vertical_rate is already ft/min (readsb `baro_rate`). It used to be
    // converted again as if it were m/s, showing values ~197\u00d7 too large.
    const vr   = Math.round(entity.vertical_rate || 0);
    acVrStr    = vr
      ? `${vr > 0 ? '\u25b2' : '\u25bc'} ${Math.abs(vr).toLocaleString()} fpm`
      : '\u2014';
  }

  // ── Pre-compute ship fields (before JSX) ──────────────────────────────────
  let shipFlagDisplay = '\u2753 Unknown';
  if (isShip) {
    const rawFlag = entity.flag || entity.country || '';
    let resolved = rawFlag ? resolveCountry(rawFlag) : null;
    if (!resolved || resolved.code === '??') resolved = { name: rawFlag || 'Unknown', emoji: '\u2753' };
    shipFlagDisplay = `${resolved.emoji}\u00a0${resolved.name}`;
  }

  // ── Tracking ──────────────────────────────────────────────────────────────
  const trackableId = isAircraft
    ? (entity.icao24 || entity.id)
    : isShip ? (entity.mmsi || entity.id) : null;
  const isTracking = !!trackableId && (trackedList?.has(trackableId) ?? false);

  // ── Share link (?aircraft= / ?ship=, resolved by App.jsx on load) ─────────
  const shareUrl = isAircraft && /^[0-9a-f]{6}$/i.test(entity.icao24 || '')
    ? `${window.location.origin}/?aircraft=${entity.icao24.toLowerCase()}`
    : isShip && /^\d{9}$/.test(String(entity.mmsi || ''))
      ? `${window.location.origin}/?ship=${entity.mmsi}`
      : null;
  const handleShare = async () => {
    const label = isAircraft
      ? `${entity.callsign || entity.icao24}${entity.aircraftType ? ` (${entity.aircraftType})` : ''}`
      : entity.name || `MMSI ${entity.mmsi}`;
    try { window.gtag?.('event', 'share', { method: navigator.share && isMobile ? 'native' : 'link', content_type: isAircraft ? 'aircraft' : 'ship', item_id: trackableId }); } catch { /* analytics optional */ }
    if (navigator.share && isMobile) {
      try { await navigator.share({ title: `${label} — LiveWar3D`, text: `Live position of ${label} on LiveWar3D`, url: shareUrl }); return; }
      catch (err) { if (err?.name === 'AbortError') return; /* fall back to copying */ }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareState('copied');
    } catch {
      setShareState('failed'); // the link is still in the address bar
    }
  };

  // ── Image URL ─────────────────────────────────────────────────────────────
  // F-C8: only allow safe URL schemes for images that come from external data
  const SAFE_IMG = /^(https?:\/\/|\/)/;
  let imageUrl = null;
  let imageCredit = null;
  let imagePending = false;
  if (isNews) {
    const rawImg = entity.imageUrl || entity.urlToImage || null;
    imageUrl = rawImg && SAFE_IMG.test(rawImg) ? rawImg : null;
  } else if (isAircraft) {
    const own = acPhoto.hex === acHex ? acPhoto : { photo: null, loading: !!acHex };
    if (own.photo) {
      imageUrl    = own.photo.src;
      imageCredit = { text: `\u00a9 ${own.photo.photographer} \u00b7 Planespotters.net`, href: own.photo.link };
    } else if (own.loading) {
      imagePending = true;
    } else {
      imageUrl = getAircraftImageUrl(entity.aircraftType);
      if (!imageUrl) {
        const raw = entity.country || icaoToCountry(entity.icao24 || '');
        const r   = raw ? resolveCountry(raw) : null;
        imageUrl  = r && r.code !== '??' ? getCountryFallbackImage(r.code) : null;
      }
    }
  } else if (isShip || isBase || isForces) {
    if (wiki?.image) {
      imageUrl    = wiki.image;
      imageCredit = wiki.url ? { text: 'Wikipedia', href: wiki.url } : null;
    } else if (wikiLoading) {
      imagePending = true;
    } else {
      imageUrl = isShip ? getShipImageUrl(entity) : isBase ? getBaseImageUrl(entity.baseType) : null;
    }
  }
  else if (isConflict)   imageUrl = getConflictImageUrl(entity.type || entity.eventType);
  // isFirms: no photo — thermal data speaks for itself

  const wikiBlurb = wiki?.extract ? (
    <div className="mt-1 border-t border-hud-border/40 pt-1">
      <p className="text-hud-text text-xs sm:text-sm leading-relaxed line-clamp-4">{wiki.extract}</p>
      {wiki.url && (
        <a href={wiki.url} target="_blank" rel="noopener noreferrer"
          className="text-[11px] sm:text-xs font-mono text-hud-cyan hover:text-white">
          &#x21D7; WIKIPEDIA
        </a>
      )}
    </div>
  ) : null;

  // ── Fly to ────────────────────────────────────────────────────────────────
  const flyTo = () => {
    if (!viewer || !entity.lat || !entity.lon) return;
    // U3: use entity-type-specific altitude instead of a fixed 1.5Mm for all types
    const FLY_ALT = {
      aircraft: 500_000,
      ship:     800_000,
      firms:    200_000,
      base:     300_000,
      forces:   3_500_000,
      conflict: 400_000,
      news:     600_000,
      geo_event:600_000,
      alert:    500_000,
    };
    const alt = FLY_ALT[entity.type] ?? FLY_ALT[entity.type_entity] ?? 600_000;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(entity.lon, entity.lat, Math.max(1000, alt)),
      duration: 2,
    });
  };

  // ── Severity color map ─────────────────────────────────────────────────────
  const SEVERITY_COLOR = {
    critical: 'text-red-400', high: 'text-orange-400',
    medium: 'text-yellow-400', low: 'text-green-400',
  };

  const borderColor = isAircraft ? '#4488ff' : isShip ? '#00aaff' : isConflict ? '#ff4400'
                    : isFirms ? '#ff6600' : isBase ? '#4af7ff' : isForces ? FORCES_COLOR : isAlert ? '#ff3b3b' : '#ffaa00';

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-40"
        style={{ background: 'rgba(0,0,0,0.55)' }}
        onClick={onClose}
      />

      {/* Centering overlay — constrained between top chrome and bottom chrome */}
      <div
        className="fixed z-50 flex items-center justify-center pointer-events-none"
        style={{ top: isMobile ? 47 : 72, left: 0, right: 0, bottom: isMobile ? 78 : 88 }}
      >
      {/* Panel – positioned by overlay when not dragged; draggable by header */}
      <div
        ref={panelRef}
        className="hud-panel pointer-events-auto"
        style={{
          borderColor: `${borderColor}66`,
          ...(pos
            ? { position: 'fixed', top: pos.top, left: pos.left, transform: 'none' }
            : { position: 'relative' }
          ),
          width: isMobile ? 'min(320px, calc(100vw - 24px))' : 'min(460px, calc(100vw - 32px))',
          maxHeight: '100%',
          overflowY: 'auto',
          userSelect: dragging ? 'none' : undefined,
        }}
      >
        {/* Header — drag handle */}
        <div
          className="flex items-center justify-between gap-2 px-3 py-2 border-b border-white/[0.06] select-none"
          style={{ cursor: dragging ? 'grabbing' : 'grab' }}
          onMouseDown={onDragStart}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg flex items-center justify-center text-sm shrink-0"
                  style={{ background: `${borderColor}22`, color: borderColor }} aria-hidden="true">
              {isAircraft ? '\u25b2' : isShip ? '\u25ac' : isConflict ? '\u25c6' : isFirms ? '\uD83D\uDD25' : isBase ? '\u2b21' : isForces ? '\u25c9' : isAlert ? '\u26a0' : '\u25a0'}
            </span>
            <div className="min-w-0">
              <div className="font-sans text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400">
                {isAircraft ? 'Aircraft' : isShip ? 'Vessel' : isConflict ? 'Conflict event'
                 : isFirms ? 'Thermal hotspot' : isBase ? 'Military facility' : isForces ? 'Military strength' : isAlert ? 'Threat alert' : 'News'}
              </div>
              <div className="text-white font-sans font-semibold text-[14px] sm:text-[15px] leading-tight truncate max-w-[200px] sm:max-w-[300px]">
                {isAircraft ? (entity.callsign || 'UNKNOWN')
                 : isShip    ? (entity.name || entity.mmsi)
                 : isConflict? (entity.eventType || entity.type || 'EVENT').toUpperCase()
                 : isFirms   ? `FRP ${entity.frp != null ? Number(entity.frp).toFixed(1) + ' MW' : '—'}`
                 : isBase    ? (entity.name || 'BASE')
                 : isForces  ? entity.name
                 : isAlert   ? (entity.title?.slice(0, 28) || 'ALERT')
                 : entity.source || 'NEWS'}
              </div>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close"
                  className="w-8 h-8 shrink-0 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.07]">✕</button>
        </div>

        {/* Photo banner */}
        <EntityImage src={imageUrl} pending={imagePending} credit={imageCredit}
          alt={entity.name || entity.callsign || entity.title || ''} />

        {/* Body */}
        <div className="px-2 py-1 space-y-0">

          {/* ALERT */}
          {isAlert && (
            <>
              <Row label="SEVERITY" value={(entity.severity || '\u2014').toUpperCase()}
                highlight={SEVERITY_COLOR[entity.severity] || 'text-hud-amber'} />
              {entity.lat != null && <Row label="LOCATION" value={`${entity.lat?.toFixed(2)}\u00b0, ${entity.lon?.toFixed(2)}\u00b0`} />}
              {entity.entityId && <Row label="ENTITY ID" value={entity.entityId} />}
              <Row label="TIME" value={timeAgo(entity.timestamp)} />
              <div className="pt-1">
                <p className="text-white text-xs sm:text-sm font-mono leading-relaxed">{entity.title}</p>
                <p className="text-hud-text text-xs sm:text-sm mt-1 leading-relaxed">{entity.message}</p>
              </div>
            </>
          )}

          {/* BASE */}
          {isBase && (
            <>
              <Row label="COUNTRY" value={entity.country}             highlight="text-hud-amber" />
              <Row label="TYPE"    value={(entity.baseType || '').toUpperCase()} />
              <Row label="LAT"     value={entity.lat?.toFixed(4)}     highlight="text-hud-green" />
              <Row label="LON"     value={entity.lon?.toFixed(4)}     highlight="text-hud-green" />
              {entity.note && (
                <p className="text-hud-text text-xs sm:text-sm mt-1 leading-relaxed border-t border-hud-border/40 pt-1">
                  {entity.note}
                </p>
              )}
              {wikiBlurb}
            </>
          )}

          {/* COUNTRY MILITARY STRENGTH */}
          {isForces && (
            <>
              <ForcesBody entity={entity} />
              {wikiBlurb}
            </>
          )}

          {/* AIRCRAFT */}
          {isAircraft && (
            <>
              <Row label="CALLSIGN"  value={entity.callsign}                       highlight="text-hud-green" />
              {entity.registration && <Row label="REG"      value={entity.registration} highlight="text-hud-blue" />}
              {entity.aircraftType  && <Row label="AC TYPE" value={acTypeName}          highlight="text-white" />}
              {entity.aircraftType && getAircraftRole(entity.aircraftType) !== 'other' && (() => {
                const r = AIRCRAFT_ROLES[getAircraftRole(entity.aircraftType)];
                return (
                  <div className="flex justify-between items-center py-px border-b border-hud-border/40">
                    <span className="hud-label text-xs">ROLE</span>
                    <span className="font-mono text-xs font-bold" style={{ color: r.color }}>{r.label.toUpperCase()}</span>
                  </div>
                );
              })()}
              <Row label="ICAO24"    value={entity.icao24} />
              <Row label="COUNTRY"   value={acCountryDisplay} />
              <div className="flex justify-between items-center py-px border-b border-hud-border/40">
                <span className="hud-label text-[11px] sm:text-xs">ALTITUDE</span>
                <span className="flex items-center gap-1">
                  <span className="font-mono text-[11px] sm:text-xs font-bold text-hud-amber">
                    {altUnit === 'm' ? `${Math.round(acAltFt / 3.28084).toLocaleString()} m` : `${acAltFt.toLocaleString()} ft`}
                  </span>
                  {onToggleAltUnit && (
                    <button
                      onClick={onToggleAltUnit}
                      className="px-1 py-px rounded border border-hud-border/50 text-[11px] font-mono font-bold text-hud-text hover:text-hud-cyan hover:border-hud-cyan transition-colors"
                      title="Toggle ft / m"
                    >{altUnit === 'ft' ? 'M' : 'FT'}</button>
                  )}
                </span>
              </div>
              <div className="flex justify-between items-center py-px border-b border-hud-border/40">
                <span className="hud-label text-[11px] sm:text-xs">SPEED</span>
                <span className="flex items-center gap-1">
                  <span className="font-mono text-[11px] sm:text-xs font-bold text-hud-amber">
                    {speedUnit === 'kmh' ? `${Math.round((entity.velocity || 0) * 1.852)} km/h` : `${Math.round(entity.velocity || 0)} kt`}
                  </span>
                  {onToggleSpeedUnit && (
                    <button
                      onClick={onToggleSpeedUnit}
                      className="px-1 py-px rounded border border-hud-border/50 text-[11px] font-mono font-bold text-hud-text hover:text-hud-cyan hover:border-hud-cyan transition-colors"
                      title="Toggle kt / km/h"
                    >{speedUnit === 'kt' ? 'KM/H' : 'KT'}</button>
                  )}
                </span>
              </div>
              <Row label="HEADING"   value={`${Math.round(entity.heading || 0)}\u00b0 ${headingToCompass(entity.heading || 0)}`} />
              <Row label="VERT RATE" value={acVrStr} />
              <Row label="SQUAWK"    value={entity.squawk || '\u2014'} />
              <Row label="STATUS"    value={entity.on_ground ? '\u25cf ON GROUND' : '\u25cf AIRBORNE'}
                highlight={entity.on_ground ? 'text-green-400' : 'text-hud-blue'} />
              <Row label="ORIGIN"    value={entity.dep_airport ? resolveAirport(entity.dep_airport) : '\u2014'} highlight={entity.dep_airport ? 'text-hud-green' : undefined} />
              <Row label="DEST"      value={entity.arr_airport ? resolveAirport(entity.arr_airport) : '\u2014'} highlight={entity.arr_airport ? 'text-hud-amber' : undefined} />
              <Row label="LAST SEEN" value={timeAgo(entity.lastSeen)} />
              <FlightProfile icao24={entity.icao24} altUnit={altUnit} speedUnit={speedUnit} />
              {entity.carrierOps && (
                <div className="mt-1 rounded-lg border border-amber-400/40 bg-amber-950/40 p-1.5 space-y-0.5">
                  <div className="text-[11px] font-mono font-bold text-amber-300/80 tracking-widest uppercase mb-0.5">
                    {"\u2708"} Carrier Air Wing
                  </div>
                  {entity.carrierOps.carrier &&
                    <Row label="CARRIER"  value={entity.carrierOps.carrier}  highlight="text-amber-300" />}
                  {entity.carrierOps.cvw !== 'UNKNOWN CVW' &&
                    <Row label="CVW"    value={entity.carrierOps.cvw}      highlight="text-hud-blue" />}
                  {entity.carrierOps.squadron !== 'CARRIER OPS' &&
                    <Row label="SQ"     value={entity.carrierOps.squadron} highlight="text-hud-green" />}
                  <Row label="MATCH"    value={entity.carrierOps.matchType === 'callsign' ? 'Callsign' : entity.carrierOps.matchType === 'hex_range' ? 'ICAO Hex Range' : `Proximity ${entity.carrierOps.distanceKm}km`} />
                </div>
              )}
              {/* Trajectory Analysis */}
              {entity._trajAnalysis && entity._trajAnalysis.pattern !== 'UNKNOWN' && (
                <div className="mt-1 rounded-lg border border-cyan-400/40 bg-cyan-950/40 p-1.5 space-y-0.5">
                  <div className="text-[11px] font-mono font-bold text-cyan-300/80 tracking-widest uppercase mb-0.5">
                    {"\u25C6"} TRAJECTORY INTELLIGENCE
                  </div>
                  <Row label="PATTERN"    value={entity._trajAnalysis.pattern.replace('_', ' ')}
                    highlight={{
                      [PATTERNS.ORBIT]:     'text-red-400',
                      [PATTERNS.RACETRACK]: 'text-orange-400',
                      [PATTERNS.LINEAR]:    'text-hud-green',
                      [PATTERNS.LOITER]:    'text-yellow-400',
                      [PATTERNS.ERRATIC]:   'text-red-300',
                      [PATTERNS.DESCENT]:   'text-hud-blue',
                      [PATTERNS.CLIMB]:     'text-hud-blue',
                    }[entity._trajAnalysis.pattern] || 'text-hud-amber'} />
                  <Row label="MISSION"    value={entity._trajAnalysis.mission} highlight="text-cyan-300" />
                  <Row label="CONFIDENCE" value={`${entity._trajAnalysis.confidence}%`}
                    highlight={entity._trajAnalysis.confidence >= 70 ? 'text-hud-green' : entity._trajAnalysis.confidence >= 45 ? 'text-hud-amber' : 'text-red-400'} />
                  {entity._trajAnalysis.metrics && (
                    <div className="grid grid-cols-2 gap-x-2 gap-y-0 mt-0.5 text-[11px] font-mono text-hud-text">
                      <span>PATH: {entity._trajAnalysis.metrics.totalDistKm} km</span>
                      <span>DIRECT: {entity._trajAnalysis.metrics.directDistKm} km</span>
                      <span>ORBITS: {entity._trajAnalysis.metrics.orbits}</span>
                      <span>BBOX: {entity._trajAnalysis.metrics.bboxDiagKm} km</span>
                      <span>STRT: {entity._trajAnalysis.metrics.straightness}</span>
                      <span>{"\u0394"}ALT: {entity._trajAnalysis.metrics.altChangeM}m</span>
                    </div>
                  )}
                </div>
              )}
              {/* AI Aircraft Intelligence */}
              {aiIntelLoading && isPro && (
                <div className="mt-1 rounded-lg border border-purple-400/30 bg-purple-950/30 p-1.5">
                  <div className="text-[11px] font-mono font-bold text-purple-300/80 tracking-widest uppercase animate-pulse">
                    {"\u{1F916}"} AI IDENTIFYING…
                  </div>
                </div>
              )}
              {aiIntel && !aiIntelLoading && isPro && (
                <div className="mt-1 rounded-lg border border-purple-400/40 bg-purple-950/40 p-1.5 space-y-0.5">
                  <div className="text-[11px] font-mono font-bold text-purple-300/80 tracking-widest uppercase mb-0.5">
                    {"\u{1F916}"} AI AIRCRAFT INTEL
                    <span className={`ml-2 text-[11px] px-1 py-px rounded ${
                      aiIntel.confidence === 'HIGH' ? 'bg-green-900/50 text-green-400' :
                      aiIntel.confidence === 'MEDIUM' ? 'bg-amber-900/50 text-amber-400' :
                      'bg-red-900/50 text-red-400'
                    }`}>
                      {aiIntel.confidence}
                    </span>
                  </div>
                  {aiIntel.aircraftName && aiIntel.aircraftName !== 'Unknown' &&
                    <Row label="AIRCRAFT" value={aiIntel.aircraftName} highlight="text-purple-300" />}
                  {aiIntel.country && aiIntel.country !== 'Unknown' &&
                    <Row label="OPERATOR" value={`${aiIntel.countryCode ? COUNTRY_FLAGS[aiIntel.countryCode] + ' ' : ''}${aiIntel.country}`} highlight="text-white" />}
                  {aiIntel.airBase && aiIntel.airBase !== 'Unknown' &&
                    <Row label="BASE" value={aiIntel.airBase} highlight="text-hud-green" />}
                  {aiIntel.squadron && aiIntel.squadron !== 'Unknown' &&
                    <Row label="UNIT" value={aiIntel.squadron} highlight="text-hud-amber" />}
                  {aiIntel.unitInsignia && aiIntel.unitInsignia !== 'Unknown' &&
                    <Row label="INSIGNIA" value={aiIntel.unitInsignia} highlight="text-hud-cyan" />}
                  {aiIntel.role && aiIntel.role !== 'Unknown' &&
                    <Row label="ROLE" value={aiIntel.role} highlight="text-hud-blue" />}
                  {aiIntel.notes && aiIntel.notes !== 'Unknown' && (
                    <div className="mt-0.5 text-[11px] font-mono text-purple-200/70 leading-snug">
                      {"\u{1F4CB}"} {aiIntel.notes}
                    </div>
                  )}
                </div>
              )}
              {/* AI Intel teaser for free/unlogged users */}
              {!isPro && (
                <div
                  className="mt-1 rounded-lg border border-purple-400/25 bg-purple-950/20 p-1.5 cursor-pointer
                             hover:border-purple-400/50 transition-colors"
                  onClick={() => onOpenPricing?.()}
                >
                  <div className="text-[11px] font-mono font-bold text-purple-300/60 tracking-widest uppercase mb-0.5">
                    🔒 AI AIRCRAFT INTEL — PRO
                  </div>
                  <div className="text-[11px] font-mono text-purple-200/40 leading-snug blur-[3px] select-none">
                    UNIT: 5th Ftr Wing · BASE: Langley AFB · ROLE: Air Superiority
                  </div>
                  <div className="text-[11px] font-mono text-purple-300/50 mt-1">
                    ⚡ Tap to unlock full intelligence
                  </div>
                </div>
              )}
            </>
          )}
          {isShip && (
            <>
              <Row label="NAME"        value={entity.name}            highlight="text-hud-blue" />
              <Row label="MMSI"        value={entity.mmsi} />
              <Row label="FLAG"        value={shipFlagDisplay} />
              <Row label="TYPE"        value={entity.type || 'Military'} />
              <div className="flex justify-between items-center py-px border-b border-hud-border/40">
                <span className="hud-label text-[11px] sm:text-xs">SPEED</span>
                <span className="flex items-center gap-1">
                  <span className="font-mono text-[11px] sm:text-xs font-bold text-hud-amber">
                    {speedUnit === 'kmh' ? `${Math.round((entity.velocity || 0) * 1.852)} km/h` : `${Math.round(entity.velocity || 0)} kn`}
                  </span>
                  {onToggleSpeedUnit && (
                    <button
                      onClick={onToggleSpeedUnit}
                      className="px-1 py-px rounded border border-hud-border/50 text-[11px] font-mono font-bold text-hud-text hover:text-hud-cyan hover:border-hud-cyan transition-colors"
                      title="Toggle kt / km/h"
                    >{speedUnit === 'kt' ? 'KM/H' : 'KT'}</button>
                  )}
                </span>
              </div>
              <Row label="HEADING"     value={`${Math.round(entity.heading || 0)}\u00b0 ${headingToCompass(entity.heading || 0)}`} />
              <Row label="DESTINATION" value={entity.destination || '\u2014'} />
              <Row label="POSITION"    value={`${entity.lat?.toFixed(3)}\u00b0, ${entity.lon?.toFixed(3)}\u00b0`} />
              <Row label="SOURCE"      value={entity.source || 'AIS'} />
              <Row label="LAST SEEN"   value={timeAgo(entity.lastSeen)} />
              {entity.isBaseline && (
                <div className="mt-1 px-1 py-1 rounded bg-amber-900/30 border border-amber-500/40 text-amber-300 text-[11px] sm:text-xs font-mono leading-tight">
                  &#x26A0; No live AIS available &mdash; showing last known homeport / deployment position
                </div>
              )}
              {wikiBlurb}
            </>
          )}

          {/* CONFLICT */}
          {isConflict && (
            <>
              <Row label="EVENT TYPE" value={(entity.eventType || entity.type || '\u2014').toUpperCase()} highlight="text-orange-400" />
              <Row label="SEVERITY"   value={(entity.severity || '\u2014').toUpperCase()}
                highlight={SEVERITY_COLOR[entity.severity] || 'text-hud-amber'} />
              <Row label="COUNTRY"    value={entity.country || '\u2014'} />
              <Row label="POSITION"   value={`${entity.lat?.toFixed(2)}\u00b0, ${entity.lon?.toFixed(2)}\u00b0`} />
              <Row label="SOURCE"     value={entity.source || 'GDELT'} />
              {(() => {
                const ts = entity.firstSeenAt || entity.publishedAt;
                return ts ? (
                  <>
                    <Row label="DETECTED" value={new Date(ts).toLocaleString('en-GB', {
                      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
                    })} />
                    <Row label="AGE" value={timeAgo(ts)} />
                  </>
                ) : null;
              })()}
              <div className="pt-2">
                <p className="text-white text-sm sm:text-base font-mono leading-relaxed">{entity.title}</p>
              </div>
            </>
          )}

          {/* NASA FIRMS THERMAL HOTSPOT */}
          {isFirms && (() => {
            const frp    = entity.frp    != null ? `${Number(entity.frp).toFixed(1)} MW` : '—';
            const bright = entity.brightness != null ? `${Number(entity.brightness).toFixed(0)} K` : '—';
            const conf   = entity.confidence != null
              ? ({ l: 'LOW', n: 'NOMINAL', h: 'HIGH' }[entity.confidence] ?? String(entity.confidence).toUpperCase())
              : '—';
            const sat    = entity.satellite != null
              ? ({ N: 'NOAA-20 (VIIRS)', T: 'Terra (MODIS)', A: 'Aqua (MODIS)' }[entity.satellite] ?? entity.satellite)
              : '—';
            const acqDate = entity.acq_date || '—';
            const acqTime = entity.acq_time
              ? `${String(entity.acq_time).padStart(4, '0').slice(0, 2)}:${String(entity.acq_time).padStart(4, '0').slice(2)} UTC`
              : '—';
            const dayNight = entity.daynight === 'D' ? 'DAYTIME' : entity.daynight === 'N' ? 'NIGHTTIME' : '—';
            const zone = entity.zone || entity.country || '—';
            return (
              <>
                {/* Visual FRP bar */}
                <div className="mb-2 p-2 rounded border border-orange-500/30 bg-orange-950/20">
                  <div className="flex items-center justify-between mb-1">
                    <span className="hud-label text-[11px]">FIRE RADIATIVE POWER</span>
                    <span className="text-orange-400 font-mono font-bold text-xs">{frp}</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, (Number(entity.frp) || 0) / 3)}%`,
                        background: 'linear-gradient(to right, #ff6600, #ff2200)',
                      }}
                    />
                  </div>
                  <div className="text-orange-300/60 text-[11px] font-mono mt-0.5 text-right">
                    max ~300 MW typical conflict zone
                  </div>
                </div>
                <Row label="BRIGHTNESS" value={bright}   highlight="text-orange-400" />
                <Row label="CONFIDENCE" value={conf}     highlight={conf === 'HIGH' ? 'text-red-400' : conf === 'NOMINAL' ? 'text-amber-400' : 'text-hud-text'} />
                <Row label="SATELLITE"  value={sat}      highlight="text-hud-blue" />
                <Row label="ACQ DATE"   value={acqDate}  highlight="text-hud-green" />
                <Row label="ACQ TIME"   value={acqTime}  highlight="text-hud-green" />
                <Row label="PASS"       value={dayNight} />
                <Row label="ZONE"       value={zone} />
                <Row label="POSITION"   value={`${entity.lat?.toFixed(3)}°, ${entity.lon?.toFixed(3)}°`} />
                <Row label="SOURCE"     value="NASA FIRMS / VIIRS NRT" highlight="text-hud-amber" />
                <div className="mt-2 px-2 py-1.5 rounded bg-orange-950/30 border border-orange-500/20 text-orange-300/70 text-[11px] font-mono leading-snug">
                  ■ Thermal anomaly detected by satellite. In active conflict zones these signatures
                  correlate with artillery impacts, weapons fires, and burning infrastructure.
                </div>
              </>
            );
          })()}

          {/* NEWS */}
          {isNews && (
            <>
              <Row label="SOURCE"    value={entity.source}            highlight="text-hud-amber" />
              <Row label="PUBLISHED" value={timeAgo(entity.firstSeenAt || entity.publishedAt)} />
              {entity.lat && <Row label="LOCATION" value={`${entity.lat?.toFixed(2)}\u00b0, ${entity.lon?.toFixed(2)}\u00b0`} />}
              <div className="pt-1">
                <p className="text-white text-xs sm:text-sm font-mono leading-relaxed">{entity.title}</p>
                {entity.description && (
                  <p className="text-hud-text text-xs sm:text-sm mt-1 leading-relaxed line-clamp-3">{entity.description}</p>
                )}
              </div>
            </>
          )}

        </div>

        {/* Footer actions */}
        <div className="flex gap-1.5 px-2.5 pb-2.5 pt-1.5 flex-wrap">
          <button className="hud-btn-primary flex-1" onClick={flyTo}>
            Fly to
          </button>

          {(isAircraft || isShip) && trackableId && (
            <button
              className={`hud-btn flex-1 ${isTracking ? '!border-red-500/60 !text-red-300 !bg-red-500/10' : ''}`}
              onClick={() => isTracking ? onUntrack?.(trackableId) : onTrack?.(trackableId, isAircraft ? 'aircraft' : 'ship')}
            >
              {isTracking ? 'Stop tracking' : 'Track'}
            </button>
          )}

          {shareUrl && (
            <button
              className="hud-btn"
              onClick={handleShare}
              title={shareState === 'failed' ? 'Copy the link from the address bar' : `Copy a link to this ${isAircraft ? 'aircraft' : 'ship'}`}
              aria-label={`Share a link to this ${isAircraft ? 'aircraft' : 'ship'}`}
            >
              {shareState === 'copied' ? '\u2713 Link copied' : shareState === 'failed' ? 'Link in address bar' : 'Share'}
            </button>
          )}

          {isNews && entity.url && /^https?:\/\//i.test(entity.url) && (
            <a href={entity.url} target="_blank" rel="noopener noreferrer" className="hud-btn flex-1">
              Read article ↗
            </a>
          )}
          {isConflict && entity.url && /^https?:\/\//i.test(entity.url) && (
            <a href={entity.url} target="_blank" rel="noopener noreferrer" className="hud-btn flex-1">
              Source ↗
            </a>
          )}

          {/* SAT IMG — Pro only */}
          {entity.lat != null && entity.lon != null && onSatellite && !isForces && (
            isPro ? (
              <button
                className="hud-btn"
                title="Open satellite imagery portal for this location"
                onClick={() => onSatellite({ lat: entity.lat, lon: entity.lon, title: entity.callsign || entity.name || entity.title || entity.type })}
              >
                Satellite
              </button>
            ) : (
              <button
                className="hud-btn text-hud-muted"
                title="Pro feature — satellite imagery"
                onClick={() => onOpenPricing?.()}
              >
                Satellite <span className="text-[10px] font-semibold text-hud-amber/80">PRO</span>
              </button>
            )
          )}

          {/* TRAIL — Pro only */}
          {(isAircraft || isShip) && trackableId && onLoadTrail && (
            isPro ? (
              <button
                className="hud-btn"
                title="Load historical trajectory from database"
                onClick={() => onLoadTrail(trackableId)}
              >
                Trail
              </button>
            ) : (
              <button
                className="hud-btn text-hud-muted"
                title="Pro feature — historical trajectory"
                onClick={() => onOpenPricing?.()}
              >
                Trail <span className="text-[10px] font-semibold text-hud-amber/80">PRO</span>
              </button>
            )
          )}
        </div>
      </div>
      </div>
    </>
  );
};

export default EntityPopup;
