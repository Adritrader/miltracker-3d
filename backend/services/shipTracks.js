/**
 * shipTracks.js — the recent route of each warship, built from its AIS reports.
 *
 * The map used to draw ship trails from the positions each browser happened to
 * receive, stored without their report time: a trail saved yesterday was joined
 * to today's position by a straight line (often across land), and a ship that
 * left receiver coverage for two hours reappeared with a long straight jump.
 *
 * Here every point carries the time of its AIS report. Points are only added in
 * time order, and the route served is the last stretch without a gap: a pause
 * of more than GAP_MS between reports, or a jump faster than MAX_KNOTS, starts
 * a new stretch.
 */

import { loadCache, saveCache } from './diskCache.js';

export const TRACK_MS = 6 * 3600_000;          // keep 6 h of route
export const GAP_MS = 45 * 60_000;             // no report for 45 min → new stretch
export const MAX_KNOTS = 45;                   // faster than any warship: bad fix or reused MMSI
const MIN_MOVE_KM = 0.15;                      // under 150 m: same point (anchored, GPS jitter)
const MIN_EVERY_MS = 10 * 60_000;              // but keep one point every 10 min when still
const MAX_POINTS = 240;
const CACHE_KEY = 'ship_tracks';

const tracks = new Map();                      // mmsi → [[tMs, lat, lon], ...] oldest first

export function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Knots between two points [t, lat, lon]. */
function knots(a, b) {
  const h = Math.abs(b[0] - a[0]) / 3600_000;
  const km = haversineKm(a[1], a[2], b[1], b[2]);
  if (h <= 0) return km > MIN_MOVE_KM ? Infinity : 0;
  return km / 1.852 / h;
}

/**
 * Add a report to a track (mutates it). Returns true when a point was added.
 * Older or same-time reports are ignored, so two feeds alternating can never
 * make the route go back and forth.
 */
export function appendPoint(track, point) {
  const [t, lat, lon] = point;
  if (!Number.isFinite(t) || !Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const last = track[track.length - 1];
  if (last) {
    if (t <= last[0]) return false;
    const moved = haversineKm(last[1], last[2], lat, lon) >= MIN_MOVE_KM;
    if (!moved && t - last[0] < MIN_EVERY_MS) return false;
  }
  track.push([t, lat, lon]);
  if (track.length > MAX_POINTS) track.splice(0, track.length - MAX_POINTS);
  return true;
}

/** The newest stretch of a track with no gap and no impossible jump. */
export function lastSegment(track) {
  let start = track.length - 1;
  while (start > 0) {
    const a = track[start - 1];
    const b = track[start];
    if (b[0] - a[0] > GAP_MS || knots(a, b) > MAX_KNOTS) break;
    start--;
  }
  return track.slice(Math.max(0, start));
}

/** Record the latest report of each ship (called after every ship poll). */
export function recordShipTracks(ships, now = Date.now()) {
  for (const s of ships || []) {
    const id = String(s.mmsi || s.id || '');
    const t = Date.parse(s.lastSeen || '');
    if (!id || !Number.isFinite(t) || !Number.isFinite(s.lat) || !Number.isFinite(s.lon)) continue;
    let track = tracks.get(id);
    if (!track) { track = []; tracks.set(id, track); }
    appendPoint(track, [t, s.lat, s.lon]);
  }
  for (const [id, track] of tracks) {
    while (track.length && now - track[0][0] > TRACK_MS) track.shift();
    if (!track.length) tracks.delete(id);
  }
}

/**
 * Routes for the map: { mmsi: [[tSec, lat, lon], ...] } — only the last
 * continuous stretch, only ships with at least two points. ~11 m precision.
 */
export function getShipTracks(ids = null) {
  const wanted = ids ? new Set(ids.map(String)) : null;
  const out = {};
  for (const [id, track] of tracks) {
    if (wanted && !wanted.has(id)) continue;
    const seg = lastSegment(track);
    if (seg.length < 2) continue;
    out[id] = seg.map(([t, lat, lon]) => [Math.round(t / 1000), Math.round(lat * 1e4) / 1e4, Math.round(lon * 1e4) / 1e4]);
  }
  return out;
}

export function loadShipTracks() {
  const saved = loadCache(CACHE_KEY, null);
  if (!saved || typeof saved !== 'object') return;
  for (const [id, track] of Object.entries(saved)) {
    if (Array.isArray(track)) tracks.set(id, track.filter(p => Array.isArray(p) && p.length === 3));
  }
  console.log(`[ShipTracks] restored ${tracks.size} routes from disk`);
}

export function saveShipTracks() {
  saveCache(CACHE_KEY, Object.fromEntries(tracks));
}

/** For tests. */
export function _resetShipTracks() { tracks.clear(); }
