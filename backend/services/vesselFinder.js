/**
 * vesselFinder.js – military ships from real AIS only.
 *
 *  1. aisstream.io global stream (aisLive.js — needs AISSTREAM_KEY): warships
 *     anywhere aisstream has receivers, mostly Europe and North America.
 *  2. Norwegian Coastal Administration AIS (kystdatahuset.no — free, no key): type 35.
 *  3. Finnish Digitraffic AIS (meri.digitraffic.fi — free, no key): type 35.
 *
 * Until 2026-12 a hand-made "catalog" of ~130 warships filled the map: its MMSIs
 * were invented (224123001, 273123001…) and its positions were guessed
 * deployment areas stamped with the current time, including ships already
 * decommissioned. It was removed — every ship shown now comes from an AIS report.
 * The aisstream REST endpoint used before does not exist (aisstream is
 * WebSocket-only) and was removed too.
 */

import fetch from 'node-fetch';
import { getAisShips } from './aisLive.js';

const TIMEOUT_MS = 10_000;
const SHOW_MAX_AGE_MS = 3 * 3600_000;   // same window as aisLive.js

// Raw AIS text fields (destination, name) are fixed-width and '@'-padded at the
// protocol level; some feeds forward that padding/garbage un-normalised. Strip
// non-printable chars and trailing '@' padding so the UI never shows binary junk.
function sanitizeAisText(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/[^\x20-\x7E]/g, '').replace(/@+$/g, '').trim();
}

// AIS report time when the feed gives one (ISO string or epoch ms), else now
export function aisTime(v) {
  // strings without a zone (Kystverket's date_time_utc) are UTC
  const t = typeof v === 'number' ? v : Date.parse(typeof v === 'string' && /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v) ? v + 'Z' : v);
  return new Date(Number.isFinite(t) && t > 0 && t <= Date.now() + 60_000 ? t : Date.now()).toISOString();
}

// ── Normalise a Norwegian AIS GeoJSON feature ─────────────────────────────────
// The Norwegian Coastal AIS API returns LineString geometries (last two positions)
// rather than Point, so coordinates is [[lon,lat],[lon,lat]] not [lon,lat].
function normNorwAIS(f) {
  const p = f.properties || {};
  const id = String(p.mmsi || '');
  if (!id) return null;

  const coords = f.geometry?.coordinates;
  let lon, lat;
  if (Array.isArray(coords?.[0])) {
    // LineString / MultiPoint: take the most recent (last) position
    const pt = coords[coords.length - 1];
    lon = parseFloat(pt?.[0]);
    lat = parseFloat(pt?.[1]);
  } else {
    // Point geometry
    lon = parseFloat(coords?.[0]);
    lat = parseFloat(coords?.[1]);
  }
  if (isNaN(lat) || isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;

  return {
    id,
    mmsi:        id,
    name:        p.ship_name || p.name || 'UNKNOWN',
    lat,
    lon,
    heading:     parseFloat(p.cog ?? p.true_heading ?? 0) || 0,
    velocity:    parseFloat(p.speed ?? 0) || 0,
    type:        'Military',
    flag:        p.flag || p.country || 'NO',
    destination: sanitizeAisText(p.destination),
    type_entity: 'ship',
    source:      'kystverket',
    detection:   'declared',
    lastSeen:    aisTime(p.date_time_utc),
  };
}

// ── Normalise a Finnish Digitraffic AIS location + vessel-metadata pair ───────
function normDigitraffic(feature, meta) {
  const mmsi = String(feature.mmsi || feature.properties?.mmsi || '');
  if (!mmsi) return null;
  const [lon, lat] = feature.geometry?.coordinates || [];
  if (lat == null || lon == null || isNaN(lat) || isNaN(lon)) return null;
  const p = feature.properties || {};
  return {
    id:          mmsi,
    mmsi,
    name:        meta?.name || 'UNKNOWN',
    lat,
    lon,
    heading:     p.heading != null && p.heading !== 511 ? p.heading : (p.cog ?? 0),
    velocity:    p.sog ?? 0,
    type:        'Military',
    flag:        'FI',
    destination: sanitizeAisText(meta?.destination),
    type_entity: 'ship',
    source:      'digitraffic',
    detection:   'declared',
    lastSeen:    aisTime(p.timestampExternal),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Source 1: Norwegian Coastal Administration (type 35 = military)
// ─────────────────────────────────────────────────────────────────────────────
async function tryNorwegianAIS() {
  const url = 'https://kystdatahuset.kystverket.no/ws/api/ais/realtime/geojson?limit=500';
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`NorwAIS HTTP ${res.status}`);
  const data  = await res.json();
  const ships = (data?.features || [])
    .filter(f => f.properties?.ship_type === 35)
    .map(normNorwAIS)
    .filter(Boolean);
  if (ships.length === 0) throw new Error('0 military vessels from NorwAIS');
  return ships;
}

// ─────────────────────────────────────────────────────────────────────────────
// Source: Finnish Digitraffic AIS (type 35 = military) — free, no key required
// https://www.digitraffic.fi/en/marine-traffic/ais/
// ─────────────────────────────────────────────────────────────────────────────
async function tryFinnishAIS() {
  const headers = { 'Accept': 'application/json', 'Digitraffic-User': 'MilTracker3D' };
  const [locRes, metaRes] = await Promise.all([
    fetch('https://meri.digitraffic.fi/api/ais/v1/locations', { signal: AbortSignal.timeout(TIMEOUT_MS), headers }),
    fetch('https://meri.digitraffic.fi/api/ais/v1/vessels',   { signal: AbortSignal.timeout(TIMEOUT_MS), headers }),
  ]);
  if (!locRes.ok) throw new Error(`Digitraffic locations HTTP ${locRes.status}`);
  if (!metaRes.ok) throw new Error(`Digitraffic vessels HTTP ${metaRes.status}`);

  const locData  = await locRes.json();
  const metaData = await metaRes.json();
  const metaArr  = Array.isArray(metaData) ? metaData : Object.values(metaData || {});
  const metaByMmsi = new Map(metaArr.filter(v => v.shipType === 35).map(v => [String(v.mmsi), v]));
  if (metaByMmsi.size === 0) throw new Error('0 military vessels in Digitraffic metadata');

  const ships = (locData?.features || [])
    .filter(f => metaByMmsi.has(String(f.mmsi ?? f.properties?.mmsi)))
    .map(f => normDigitraffic(f, metaByMmsi.get(String(f.mmsi ?? f.properties?.mmsi))))
    .filter(Boolean);
  if (ships.length === 0) throw new Error('0 military vessels with live position from Digitraffic');
  return ships;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main export
// ─────────────────────────────────────────────────────────────────────────────
export async function fetchShips() {
  const results = await Promise.allSettled([
    tryNorwegianAIS().then(ships => ({ name: 'NorwAIS',        ships })),
    tryFinnishAIS().then(ships    => ({ name: 'Digitraffic-FI', ships })),
  ]);
  const live = getAisShips();
  const all = [...live];
  for (const r of results) {
    if (r.status === 'fulfilled') all.push(...r.value.ships);
    else console.warn(`[Ships] source unavailable: ${r.reason?.message}`);
  }
  // One entry per MMSI — the most recent report wins
  const byMmsi = new Map();
  for (const s of all) {
    const prev = byMmsi.get(s.mmsi);
    if (!prev || Date.parse(s.lastSeen) > Date.parse(prev.lastSeen)) byMmsi.set(s.mmsi, s);
  }
  // Same age limit for every feed: a position older than 3 h is not "live"
  const now = Date.now();
  const ships = [...byMmsi.values()].filter(s => {
    const t = Date.parse(s.lastSeen || '');
    return !Number.isFinite(t) || now - t <= SHOW_MAX_AGE_MS;
  });
  console.log(`[Ships] ${ships.length} warships with live AIS (aisstream ${live.length}, ${results.map(r => r.status === 'fulfilled' ? `${r.value.name} ${r.value.ships.length}` : '').filter(Boolean).join(', ') || 'Nordic feeds down'})`);
  return ships;
}
