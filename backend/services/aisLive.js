/**
 * aisLive.js — warships from the global aisstream.io feed (needs AISSTREAM_KEY).
 *
 * One permanent WebSocket receives every AIS message aisstream relays (~20/s,
 * ~12 KB/s). A vessel counts as military when:
 *   - it declares AIS ship type 35 ("military operations") in its static data, or
 *   - its name says so ("WARSHIP", "NATO …"), or
 *   - its name carries a navy hull prefix AND its MMSI belongs to that navy's
 *     flag state ("HMS" only on a British MMSI, "KNM" only on a Norwegian one…).
 *     Without that check "LE BOUGAINVILLE" (a French cruise ship) would pass as an
 *     Irish naval vessel and "NAVE …" as Italian.
 * Positions are real AIS reports with their own timestamp — nothing is placed
 * by hand. Warships often switch AIS off, so this shows the ones that transmit,
 * mostly in European and North American coastal waters (aisstream's receivers).
 */

import WebSocket from 'ws';
import { loadCache, saveCache } from './diskCache.js';
import { mmsiCountry, isShipMmsi } from './mmsiCountry.js';

const STREAM_URL = 'wss://stream.aisstream.io/v0/stream';
const SHOW_MAX_AGE_MS = 3 * 3600_000;     // drop a ship 3 h after its last report
const KEEP_MAX_AGE_MS = 24 * 3600_000;    // positions kept in memory / on disk
const KNOWN_MAX_AGE_MS = 30 * 24 * 3600_000;
const MAX_TYPES = 200_000;

// Navy hull prefixes → flag states allowed to use them
const HULL_PREFIXES = [
  [/^(USS|USNS|USCGC)\s/, ['US']],
  [/^(HMS|RFA)\s/, ['GB']],
  [/^HMCS\s/, ['CA']],
  [/^HMAS\s/, ['AU']],
  [/^HMNZS\s/, ['NZ']],
  [/^(HNLMS|ZR\.?\s?MS)\s/, ['NL']],
  [/^(KNM|HNOMS)\s/, ['NO']],
  [/^HDMS\s/, ['DK']],
  [/^FGS\s/, ['DE']],
  [/^E?SPS\s/, ['ES']],
  [/^ITS\s/, ['IT']],
  [/^TCG\s/, ['TR']],
  [/^ORP\s/, ['PL']],
  [/^HS\s/, ['GR']],
  [/^BNS\s/, ['BE']],
  [/^NRP\s/, ['PT']],
  [/^HSWMS\s/, ['SE']],
  [/^(EML|ENS)\s/, ['EE']],
  [/^LVNS\s/, ['LV']],
  [/^LNS\s/, ['LT']],
  [/^NMS\s/, ['RO']],
  [/^(LÉ|LE)\s/, ['IE']],
  [/^ROKS\s/, ['KR']],
  [/^JS\s/, ['JP']],
  [/^INS\s/, ['IN', 'IL']],
  [/^ROCS\s/, ['TW']],
  [/^RSS\s/, ['SG']],
  [/^KD\s/, ['MY']],
  [/^KRI\s/, ['ID']],
  [/^BRP\s/, ['PH']],
  [/^HTMS\s/, ['TH']],
  [/^ARA\s/, ['AR']],
  [/^BAP\s/, ['PE']],
  [/^SAS\s/, ['ZA']],
];
const GENERIC_MILITARY = /\bWARSHIP\b|^NATO\s/;

/** AIS text fields are fixed-width and '@'-padded. */
export function cleanAisText(s) {
  return typeof s === 'string' ? s.replace(/[^\x20-\x7E]/g, '').replace(/@+/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

/**
 * Why a vessel counts as military — 'declared' (type 35) or 'name' — or null.
 * @param {string} mmsi
 * @param {string} name   cleaned AIS name
 * @param {number} [shipType]  AIS ship type from static data, if known
 */
export function classifyVessel(mmsi, name, shipType) {
  if (shipType === 35) return 'declared';
  const n = (name || '').toUpperCase();
  if (!n) return null;
  if (GENERIC_MILITARY.test(n)) return 'name';
  const flag = mmsiCountry(mmsi);
  for (const [re, flags] of HULL_PREFIXES) {
    if (re.test(n)) return flags.includes(flag) ? 'name' : null;
  }
  return null;
}

/** "2026-12-01 17:09:00.829492111 +0000 UTC" → ISO string (or now). */
export function parseAisTime(s) {
  const m = typeof s === 'string' && s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/);
  const t = m ? Date.parse(`${m[1]}T${m[2]}Z`) : NaN;
  return new Date(Number.isFinite(t) ? t : Date.now()).toISOString();
}

const validPos = (lat, lon) =>
  Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);

// ── State ────────────────────────────────────────────────────────────────────
const types = new Map();                                   // mmsi → AIS ship type (all ships)
const known = new Map(Object.entries(loadCache('ais_military', {})));   // mmsi → { reason, name, lastSeen }
const positions = new Map((loadCache('ais_positions', []) || []).map(s => [s.mmsi, s]));
const stats = { connected: false, messages: 0, lastMessageAt: 0, lastError: '', since: Date.now(), windowStart: Date.now(), windowCount: 0, perMin: 0 };

/**
 * Feed one aisstream message. Exported for tests.
 * @returns {object|null} the updated ship when the message was about a warship
 */
export function ingest(msg) {
  const md = msg?.MetaData;
  if (!md?.MMSI) return null;
  const mmsi = String(md.MMSI);
  if (!isShipMmsi(mmsi)) return null;
  const type = msg.MessageType;
  const body = msg.Message?.[type] || {};
  const name = cleanAisText(md.ShipName || body.Name);

  if (type === 'ShipStaticData' && Number.isFinite(body.Type)) {
    if (types.size >= MAX_TYPES) types.delete(types.keys().next().value);
    types.set(mmsi, body.Type);
  }
  const reason = classifyVessel(mmsi, name, types.get(mmsi)) || known.get(mmsi)?.reason || null;
  if (!reason) return null;

  const lastSeen = parseAisTime(md.time_utc);
  known.set(mmsi, { reason, name: name || known.get(mmsi)?.name || '', lastSeen });

  const prev = positions.get(mmsi);
  const lat = Number(md.latitude), lon = Number(md.longitude);
  const isPosition = /PositionReport$/.test(type);
  if (!validPos(lat, lon) && !prev) return null;

  const sog = Number.isFinite(body.Sog) && body.Sog < 102.3 ? body.Sog : null;
  const cog = Number.isFinite(body.Cog) && body.Cog < 360 ? body.Cog : null;
  const hdg = Number.isFinite(body.TrueHeading) && body.TrueHeading !== 511 ? body.TrueHeading : null;
  const ship = {
    id: mmsi,
    mmsi,
    name: name || prev?.name || 'UNKNOWN',
    lat: validPos(lat, lon) ? lat : prev.lat,
    lon: validPos(lat, lon) ? lon : prev.lon,
    heading: (isPosition ? (hdg ?? cog) : null) ?? prev?.heading ?? 0,
    velocity: (isPosition ? sog : null) ?? prev?.velocity ?? 0,
    type: 'Military',
    flag: mmsiCountry(mmsi),
    destination: type === 'ShipStaticData' ? cleanAisText(body.Destination) : (prev?.destination || ''),
    callsign: type === 'ShipStaticData' ? cleanAisText(body.CallSign) : (prev?.callsign || ''),
    type_entity: 'ship',
    source: 'aisstream',
    detection: reason,
    // a static message re-sends the last position; only a position report refreshes it
    lastSeen: isPosition || !prev ? lastSeen : prev.lastSeen,
  };
  positions.set(mmsi, ship);
  return ship;
}

/** Warships reported in the last 3 hours. */
export function getAisShips(now = Date.now()) {
  const out = [];
  for (const s of positions.values()) {
    if (now - Date.parse(s.lastSeen) <= SHOW_MAX_AGE_MS) out.push(s);
  }
  return out;
}

export function aisStatus() {
  if (!process.env.AISSTREAM_KEY) return { status: 'no-key' };
  return {
    status: stats.connected ? 'connected' : 'disconnected',
    messagesPerMin: stats.perMin,
    warshipsShown: getAisShips().length,
    warshipsKnown: known.size,
    lastMessageAt: stats.lastMessageAt ? new Date(stats.lastMessageAt).toISOString() : null,
    lastError: stats.lastError || undefined,
  };
}

function prune(now = Date.now()) {
  for (const [k, s] of positions) if (now - Date.parse(s.lastSeen) > KEEP_MAX_AGE_MS) positions.delete(k);
  for (const [k, v] of known) if (now - Date.parse(v.lastSeen) > KNOWN_MAX_AGE_MS) known.delete(k);
}

export function saveAisState() {
  prune();
  saveCache('ais_military', Object.fromEntries(known));
  saveCache('ais_positions', [...positions.values()]);
}

// ── Connection ───────────────────────────────────────────────────────────────
let ws = null;
let started = false;
let retryMs = 5_000;

function connect(key) {
  ws = new WebSocket(STREAM_URL);
  ws.on('open', () => {
    ws.send(JSON.stringify({
      APIKey: key,
      BoundingBoxes: [[[-90, -180], [90, 180]]],
      FilterMessageTypes: ['PositionReport', 'StandardClassBPositionReport', 'ExtendedClassBPositionReport', 'ShipStaticData'],
    }));
    stats.connected = true;
    console.log('[AIS] connected to aisstream');
  });
  ws.on('message', (raw) => {
    stats.messages++; stats.windowCount++; stats.lastMessageAt = Date.now();
    retryMs = 5_000;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.error) { stats.lastError = String(msg.error); console.warn('[AIS] aisstream error:', msg.error); return; }
    ingest(msg);
  });
  ws.on('error', (err) => { stats.lastError = err.message; });
  ws.on('close', () => {
    stats.connected = false;
    ws = null;
    const wait = retryMs;
    retryMs = Math.min(retryMs * 2, 5 * 60_000);
    console.warn(`[AIS] stream closed — reconnecting in ${Math.round(wait / 1000)} s`);
    setTimeout(() => connect(key), wait).unref?.();
  });
}

/** Open the stream (no-op without AISSTREAM_KEY or AIS_LIVE=0). */
export function startAisLive() {
  const key = process.env.AISSTREAM_KEY;
  if (started || !key || process.env.AIS_LIVE === '0') return;
  started = true;
  connect(key);
  // Watchdog: a silent socket (no message in 2 min) is dropped and reopened
  setInterval(() => {
    const now = Date.now();
    stats.perMin = Math.round(stats.windowCount / ((now - stats.windowStart) / 60_000));
    stats.windowStart = now; stats.windowCount = 0;
    if (ws && stats.connected && now - stats.lastMessageAt > 120_000) {
      console.warn('[AIS] no messages for 2 min — reconnecting');
      ws.terminate();
    }
  }, 60_000).unref?.();
  setInterval(saveAisState, 5 * 60_000).unref?.();
}
