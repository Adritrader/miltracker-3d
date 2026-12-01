/**
 * positionTracker.js – ring buffer of position snapshots for the timeline replay.
 *
 * Called once after every aircraft poll (≈30 s); keeps the last HISTORY_LIMIT
 * snapshots (120 = 1 hour). Frames are stored compact — one short array per
 * entity, positions only — and what does not change between frames (callsign,
 * type, country, registration; ship name and flag) is kept once per entity in
 * `meta`. The old format sent full objects for every frame: ~9 MB per request
 * with 330 aircraft, and it dropped altitude/type/country, so replayed aircraft
 * were drawn at ground level without their role colour.
 *
 * Wire format of getReplay() (also what the frontend decodes):
 *   { v: 2, frames: [{ ts, a: [[id, lat, lon, heading, altFt, velocity, onGround]],
 *                          s: [[id, lat, lon, heading, velocity]] }],
 *     meta: { a: { id: [callsign, aircraftType, country, registration] },
 *             s: { id: [name, flag] } } }
 *
 * Snapshots are persisted to disk every 5 min (saveHistory) so a redeploy keeps
 * the last hour.
 */

import { loadCache, saveCache } from './diskCache.js';

const HISTORY_LIMIT = 120; // snapshots — 30 s each → ~1 hour
const SNAPSHOT_TTL_MS = 90 * 60 * 1000;

const r4 = (n) => Math.round(n * 1e4) / 1e4;   // ~11 m
const r1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const ok = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/** @type {Array<{ts: string, a: any[][], s: any[][]}>} */
const snapshots = (loadCache('history', []) || []).filter(f => f && Array.isArray(f.a));   // old-format frames dropped
const metaA = new Map(Object.entries(loadCache('history_meta', {})?.a || {}));
const metaS = new Map(Object.entries(loadCache('history_meta', {})?.s || {}));
{
  const now = Date.now();
  while (snapshots.length > 0 && now - Date.parse(snapshots[0].ts) > SNAPSHOT_TTL_MS) snapshots.shift();
  while (snapshots.length > HISTORY_LIMIT) snapshots.shift();
}

/**
 * Record a new position snapshot.
 * @param {object[]} aircraft  full aircraft objects from pollAircraft
 * @param {object[]} ships     full ship objects from pollShips
 */
export function recordSnapshot(aircraft = [], ships = []) {
  const a = [];
  for (const ac of aircraft) {
    if (!ok(ac.lat, ac.lon)) continue;            // unknown positions would be NaN in Cesium
    const id = ac.id || ac.icao24;
    if (!id) continue;
    const altFt = ac.altitudeFt ?? Math.round((ac.altitude || 0) * 3.28084);
    a.push([id, r4(ac.lat), r4(ac.lon), Math.round(ac.heading ?? ac.track ?? 0), Math.round(altFt || 0), r1(ac.velocity), ac.on_ground ? 1 : 0]);
    metaA.set(id, [ac.callsign || '', ac.aircraftType || '', ac.country || '', ac.registration || '']);
  }
  const s = [];
  for (const sh of ships) {
    if (!ok(sh.lat, sh.lon)) continue;
    const id = sh.id || sh.mmsi;
    if (!id) continue;
    s.push([id, r4(sh.lat), r4(sh.lon), Math.round(sh.heading ?? 0), r1(sh.velocity)]);
    metaS.set(id, [sh.name || '', sh.flag || '']);
  }
  snapshots.push({ ts: new Date().toISOString(), a, s });
  while (snapshots.length > HISTORY_LIMIT) snapshots.shift();   // shift() is O(1) in V8
}

/** Ids still referenced by the buffer — meta for anything else is dropped. */
function pruneMeta() {
  const liveA = new Set(), liveS = new Set();
  for (const f of snapshots) { for (const r of f.a) liveA.add(r[0]); for (const r of f.s) liveS.add(r[0]); }
  for (const k of metaA.keys()) if (!liveA.has(k)) metaA.delete(k);
  for (const k of metaS.keys()) if (!liveS.has(k)) metaS.delete(k);
}

/** The whole buffer in the compact wire format (oldest frame first). */
export function getReplay() {
  pruneMeta();
  return {
    v: 2,
    frames: snapshots,
    meta: { a: Object.fromEntries(metaA), s: Object.fromEntries(metaS) },
  };
}

/** min/max timestamps of the buffer. */
export function getTimeRange() {
  if (snapshots.length === 0) return { start: null, end: null, count: 0 };
  return { start: snapshots[0].ts, end: snapshots[snapshots.length - 1].ts, count: snapshots.length };
}

/** Flush the buffer to disk (server.js calls it every 5 min and on shutdown). */
export function saveHistory() {
  pruneMeta();
  saveCache('history', snapshots);
  saveCache('history_meta', { a: Object.fromEntries(metaA), s: Object.fromEntries(metaS) });
}
