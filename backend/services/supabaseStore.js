/**
 * supabaseStore.js — Historical data persistence via Supabase (PostgreSQL)
 *
 * All methods are fire-and-forget safe: they catch errors internally
 * so a Supabase outage never breaks the real-time pipeline.
 *
 * Tables: alert_archive, position_snapshots, daily_stats
 * Migration: backend/migrations/001_initial.sql
 */

import { createClient } from '@supabase/supabase-js';
import { icaoCountry } from './icaoCountry.js';
import { summarizeEntities } from './analyticsSummary.js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY;
// Service role key bypasses RLS — required for writing to profiles from webhooks
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || SUPABASE_KEY;

// Data client for every table read/write below. Uses the service role key so
// the history tables can keep RLS closed to `anon` — the anon key ships in the
// frontend bundle, so anon write policies would let anyone fill or wipe the DB.
let supabase = null;
// Admin client for writes that need to bypass RLS (Stripe webhooks, profile upserts)
let supabaseAdmin = null;
// Anon client, only for verifying user access tokens (auth.getUser)
let authClient = null;

if (SUPABASE_URL && SUPABASE_KEY) {
  supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
  supabaseAdmin = supabase;
  authClient = createClient(SUPABASE_URL, SUPABASE_KEY);
  console.log('[Supabase] Connected →', SUPABASE_URL.replace(/https?:\/\//, '').split('.')[0]);
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.warn('[Supabase] SUPABASE_SERVICE_ROLE_KEY not set — falling back to the anon key; '
      + 'writes will fail once RLS is locked down (backend/migrations/setup_new_project.sql)');
  }
} else {
  console.warn('[Supabase] SUPABASE_URL or SUPABASE_ANON_KEY not set — historical storage disabled');
}

/** Check if Supabase is configured */
export function isEnabled() {
  return supabase !== null;
}

// ─── Health / error classification ──────────────────────────────────────────

const DB_UNREACHABLE = /fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|UND_ERR_CONNECT/i;
// PostgREST / Postgres codes for a table or function that does not exist —
// i.e. the project is reachable but setup_new_project.sql was never run
const SCHEMA_MISSING_CODES = new Set(['PGRST205', 'PGRST202', '42P01', '42883']);

/** 'unreachable' | 'schema_missing' | 'error' for a Supabase/PostgREST error. */
export function classifyDbError(err) {
  if (SCHEMA_MISSING_CODES.has(err?.code)) return 'schema_missing';
  if (DB_UNREACHABLE.test(`${err?.message || ''} ${err?.details || ''} ${err?.cause?.code || ''}`)) return 'unreachable';
  return 'error';
}

const HEALTH_TTL_MS = 60_000;
let _health = { at: 0, value: null };

/**
 * Cheap DB health probe for /api/status (cached 60s): 'disabled' | 'ok' |
 * 'unreachable' | 'schema_missing' | 'error'. Never exposes error text.
 */
export async function checkDbHealth() {
  if (!supabase) return 'disabled';
  if (_health.value && Date.now() - _health.at < HEALTH_TTL_MS) return _health.value;
  let value = 'ok';
  try {
    // Plain GET of one row: a HEAD request gets no error body for a missing
    // table, so supabase-js reported it as healthy
    const { error } = await supabase.from('daily_stats').select('date').limit(1);
    if (error) throw error;
  } catch (err) {
    value = classifyDbError(err);
    console.error('[Supabase] health check failed:', value, err?.code || '', err?.message || '');
  }
  _health = { at: Date.now(), value };
  return value;
}

/** Expose the anon client for auth token verification in server.js */
export { authClient as supabaseClient };

// ─── Alert Archive ──────────────────────────────────────────────────────────

// Track already-archived alert IDs — seeded from DB on first call to survive restarts
const archivedAlertIds = new Set();
let alertDeduplicateSeeded = false;

async function seedArchivedIds() {
  if (alertDeduplicateSeeded || !supabase) return;
  alertDeduplicateSeeded = true;
  try {
    // Fetch last 48h of alert_ids from DB to pre-fill the in-memory Set
    const cutoff = new Date(Date.now() - 48 * 3600_000).toISOString();
    const { data } = await supabase
      .from('alert_archive')
      .select('alert_id')
      .gte('created_at', cutoff)
      .limit(5000);
    for (const row of (data || [])) {
      if (row.alert_id) archivedAlertIds.add(row.alert_id);
    }
    console.log(`[Supabase] Seeded ${archivedAlertIds.size} known alert IDs from DB`);
  } catch (err) {
    console.warn('[Supabase] seedArchivedIds error:', err.message);
    alertDeduplicateSeeded = false; // retry next call
  }
}

/**
 * Archive new alerts. Deduplicates by alert_id using an in-memory Set seeded
 * from the DB on startup, so restarts don't cause re-inserts.
 */
export async function archiveAlerts(alerts) {
  if (!supabase || !alerts?.length) return;
  await seedArchivedIds();
  try {
    const newAlerts = alerts.filter(a => a.id && !archivedAlertIds.has(a.id));
    if (newAlerts.length === 0) return;

    const rows = newAlerts.map(a => ({
      alert_id:    a.id,
      title:       (a.title || '').slice(0, 500),
      summary:     (a.message || '').slice(0, 1000),
      severity:    a.severity,
      credibility: a.credibility ?? null,
      lat:         a.lat ?? null,
      lon:         a.lon ?? null,
      region:      a.geocodedFrom || null,
      source:      a.source || null,
      event_type:  a.type || 'news_alert',
      url:         a.url || null,
      timestamp:   a.timestamp || new Date().toISOString(),
    }));

    const { error } = await supabase.from('alert_archive').insert(rows);
    if (error) throw error;

    for (const a of newAlerts) archivedAlertIds.add(a.id);
    // Prevent unbounded growth — trim if over 10k entries
    if (archivedAlertIds.size > 10000) {
      const arr = [...archivedAlertIds];
      archivedAlertIds.clear();
      for (const id of arr.slice(-5000)) archivedAlertIds.add(id);
    }
    console.log(`[Supabase] Archived ${newAlerts.length} new alerts`);
  } catch (err) {
    console.error('[Supabase] archiveAlerts error:', err.message);
  }
}

// ─── Position Snapshots ─────────────────────────────────────────────────────

let lastPositionSave = 0;
const POSITION_INTERVAL_MS = 10 * 60_000; // every 10 minutes
// Skip a sample when the entity hasn't really moved since its last stored one
// (parked aircraft, ships alongside) — those rows were most of the volume
const MIN_MOVE_DEG = 0.01;          // ~1 km
const MIN_ALT_CHANGE_M = 150;
const _lastStored = new Map();      // entity_id → { lat, lon, alt }

function movedEnough(id, lat, lon, alt) {
  const prev = _lastStored.get(id);
  if (prev && Math.abs(prev.lat - lat) < MIN_MOVE_DEG && Math.abs(prev.lon - lon) < MIN_MOVE_DEG
      && Math.abs((prev.alt ?? 0) - (alt ?? 0)) < MIN_ALT_CHANGE_M) return false;
  _lastStored.set(id, { lat, lon, alt });
  if (_lastStored.size > 20000) _lastStored.clear();
  return true;
}

/**
 * Sample current positions and insert into position_snapshots.
 * Throttled to one save every 10 minutes to conserve storage.
 */
export async function snapshotPositions(aircraft, ships) {
  if (!supabase) return;
  const now = Date.now();
  if (now - lastPositionSave < POSITION_INTERVAL_MS) return;
  lastPositionSave = now;

  try {
    const rows = [];

    // Aircraft — military only (regional feeds include civilian traffic), with
    // valid positions, and only when they moved since the last stored sample.
    // Every row MUST have the same set of columns — PostgREST requires
    // uniform keys in bulk inserts. Include ship-specific fields as null.
    for (const a of (aircraft || [])) {
      if (a.lat == null || a.lon == null || a.military === false) continue;
      if (!movedEnough(a.id || a.icao24 || a.callsign, a.lat, a.lon, a.altitude)) continue;
      rows.push({
        entity_type:   'aircraft',
        entity_id:     a.id || a.icao24 || a.callsign,
        callsign:      a.callsign || null,
        name:          null,
        // The ADS-B feeds rarely fill the operator; the ICAO address block gives
        // the state of registry (ISO-2), so analytics can group by country.
        flag:          a.country || icaoCountry(a.icao24 || a.id) || null,
        lat:           a.lat,
        lon:           a.lon,
        altitude:      a.altitude ?? null,
        heading:       a.heading ?? null,
        speed:         a.velocity ?? null,
        registration:  a.registration || null,
        aircraft_type: a.aircraftType || null,
        squawk:        a.squawk || null,
        on_ground:     a.on_ground ?? null,
        vertical_rate: a.vertical_rate ?? null,
        carrier_name:  a.carrierName || null,
        carrier_ops:   a.carrierOps || null,
        source:        a.source || null,
        ship_type:     null,
        destination:   null,
        imo:           null,
      });
    }

    // Ships — include aircraft-specific fields as null for uniform columns
    // Ships — skip baseline (static last-known) positions: no new information
    for (const s of (ships || [])) {
      if (s.lat == null || s.lon == null || s.isBaseline) continue;
      if (!movedEnough(s.id || s.mmsi, s.lat, s.lon, null)) continue;
      rows.push({
        entity_type:   'ship',
        entity_id:     s.id || s.mmsi,
        callsign:      null,
        name:          s.name || null,
        flag:          s.flag || null,
        lat:           s.lat,
        lon:           s.lon,
        altitude:      null,
        heading:       s.heading ?? null,
        speed:         s.velocity ?? null,
        registration:  null,
        aircraft_type: null,
        squawk:        null,
        on_ground:     null,
        vertical_rate: null,
        carrier_name:  null,
        carrier_ops:   null,
        source:        s.source || null,
        ship_type:     s.shipType || s.type_name || null,
        destination:   s.destination || null,
        imo:           s.imo || null,
      });
    }

    if (rows.length === 0) return;

    // Strip extended columns that require migration 002
    const BASIC_KEYS = ['entity_type','entity_id','callsign','name','flag','lat','lon','altitude','heading','speed'];
    const stripExtended = (row) => Object.fromEntries(BASIC_KEYS.filter(k => k in row).map(k => [k, row[k]]));

    // Supabase has a max payload size — batch in chunks of 500
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const { error } = await supabase.from('position_snapshots').insert(chunk);
      if (error) {
        // If columns don't exist (migration 002 not applied), retry with basic columns
        if (error.message?.includes('column')) {
          const basic = chunk.map(stripExtended);
          const { error: e2 } = await supabase.from('position_snapshots').insert(basic);
          if (e2) throw e2;
          console.warn('[Supabase] Snapshot fallback to basic columns — run migration 002 + 004');
        } else {
          throw error;
        }
      }
    }

    console.log(`[Supabase] Snapshot: ${rows.length} positions (${aircraft?.length || 0} ac + ${ships?.length || 0} ships)`);
  } catch (err) {
    console.error('[Supabase] snapshotPositions error:', err.message);
  }
}

// ─── Daily Stats ────────────────────────────────────────────────────────────

let lastStatsSave = 0;
const STATS_INTERVAL_MS = 10 * 60_000; // update stats every 10 minutes
const STAT_COLUMNS = {
  aircraft_count: 'aircraftCount', ship_count: 'shipCount', alert_count: 'alertCount',
  conflict_count: 'conflictCount', news_count: 'newsCount', critical_alerts: 'criticalAlerts',
};
let dayPeak = null; // { date, seeded, values: { column: max } }

/**
 * Upsert today's aggregate stats: the PEAK of each count seen today.
 * The peak is tracked on every call (every aircraft poll) and written at most
 * every 10 minutes. It used to write whatever the latest count was, so the daily
 * chart depended on the hour of the day's last poll.
 */
export async function upsertDailyStats(counts = {}) {
  if (!supabase) return;
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
  if (!dayPeak || dayPeak.date !== today) dayPeak = { date: today, seeded: false, values: {} };
  for (const [col, key] of Object.entries(STAT_COLUMNS)) {
    dayPeak.values[col] = Math.max(dayPeak.values[col] || 0, Number(counts[key]) || 0);
  }

  const now = Date.now();
  if (now - lastStatsSave < STATS_INTERVAL_MS) return;
  lastStatsSave = now;

  try {
    if (!dayPeak.seeded) {
      // After a restart, keep a higher peak written earlier today
      const { data } = await supabase.from('daily_stats')
        .select(Object.keys(STAT_COLUMNS).join(',')).eq('date', today).maybeSingle();
      for (const col of Object.keys(STAT_COLUMNS)) {
        if (Number(data?.[col]) > dayPeak.values[col]) dayPeak.values[col] = Number(data[col]);
      }
      dayPeak.seeded = true;
    }
    const { error } = await supabase.from('daily_stats').upsert({ date: today, ...dayPeak.values }, { onConflict: 'date' });
    if (error) throw error;
    const v = dayPeak.values;
    console.log(`[Supabase] Daily stats for ${today} upserted (peak ac:${v.aircraft_count} ships:${v.ship_count} alerts:${v.alert_count})`);
  } catch (err) {
    console.error('[Supabase] upsertDailyStats error:', err.message);
  }
}

// ─── Cleanup — purge old position snapshots ─────────────────────────────────

const ARCHIVE_RETENTION_DAYS = 60;
const ARCHIVE_TABLES = [
  ['alert_archive',   'timestamp'],
  ['news_archive',    'published_at'],
  ['conflict_events', 'published_at'],
  ['ai_insights',     'analyzed_at'],
];
const RETENTION_DAYS = 7; // free-tier DB is 500 MB — the previous project was closed for usage

/**
 * Delete position snapshots older than RETENTION_DAYS.
 * Called once on startup and then once per day.
 */
export async function purgeOldSnapshots() {
  if (!supabase) return;
  try {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 86400_000).toISOString();
    const { error, count } = await supabase
      .from('position_snapshots')
      .delete({ count: 'exact' })
      .lt('sampled_at', cutoff);
    if (error) throw error;
    console.log(`[Supabase] Purged ${count ?? '?'} snapshots older than ${RETENTION_DAYS}d`);
  } catch (err) {
    console.error('[Supabase] purgeOldSnapshots error:', err.message);
  }
  // Archive tables grew without bound too — keep ARCHIVE_RETENTION_DAYS
  const archiveCutoff = new Date(Date.now() - ARCHIVE_RETENTION_DAYS * 86400_000).toISOString();
  for (const [table, column] of ARCHIVE_TABLES) {
    try {
      const { error, count } = await supabase.from(table).delete({ count: 'exact' }).lt(column, archiveCutoff);
      if (error) throw error;
      if (count) console.log(`[Supabase] Purged ${count} ${table} rows older than ${ARCHIVE_RETENTION_DAYS}d`);
    } catch (err) {
      console.error(`[Supabase] purge ${table} error:`, err.message);
    }
  }
}

// ─── Query: Entity trail ────────────────────────────────────────────────────

/**
 * Fetch historical positions for a specific entity.
 * @param {string} entityId
 * @param {number} hours — look-back window (default 24)
 * @returns {Array<{lat, lon, altitude, heading, speed, sampled_at}>}
 */
export async function getEntityTrail(entityId, hours = 24) {
  if (!supabase) return [];
  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  const idLower = entityId.toLowerCase();
  const ids = idLower === entityId ? [entityId] : [entityId, idLower];

  // Try full select first (requires migration 002), fall back to basic columns
  const FULL_COLS = 'lat, lon, altitude, heading, speed, callsign, registration, aircraft_type, squawk, on_ground, vertical_rate, carrier_ops, sampled_at';
  const BASIC_COLS = 'lat, lon, altitude, heading, speed, sampled_at';

  for (const cols of [FULL_COLS, BASIC_COLS]) {
    const { data, error } = await supabase
      .from('position_snapshots')
      .select(cols)
      .in('entity_id', ids)
      .gte('sampled_at', cutoff)
      .order('sampled_at', { ascending: true })
      .limit(2000);
    if (!error) return data || [];
    // If it's a column-not-found error, try basic cols; otherwise throw
    if (cols === FULL_COLS && error.message?.includes('column')) continue;
    throw error;
  }
  return [];
}

// ─── Query: Recent alerts ───────────────────────────────────────────────────

/**
 * Fetch recent alerts from the archive.
 * @param {number} hours — look-back window
 * @param {string} severity — optional severity filter
 * @param {number} limit — max results
 */
export async function getRecentAlerts(hours = 48, severity = null, limit = 200) {
  if (!supabase) return [];
  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  let q = supabase
    .from('alert_archive')
    .select('alert_id, title, summary, severity, credibility, lat, lon, region, source, url, timestamp')
    .gte('timestamp', cutoff)
    .order('timestamp', { ascending: false })
    .limit(limit);
  if (severity) q = q.eq('severity', severity);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

// ─── Query: Daily stats ─────────────────────────────────────────────────────

/**
 * Fetch daily stats for the last N days.
 */
export async function getDailyStats(days = 14) {
  if (!supabase) return [];
  const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from('daily_stats')
    .select('*')
    .gte('date', cutoff)
    .order('date', { ascending: true });
  if (error) throw error;
  return data || [];
}

// ─── Query: Active entities (distinct recent entities) ──────────────────────

/**
 * Get distinct entities seen in the last N hours with their latest position.
 */
export async function getActiveEntities(entityType = 'aircraft', hours = 24, limit = 500) {
  if (!supabase) return [];
  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  // Use a subquery approach: get the latest snapshot per entity
  const { data, error } = await supabase
    .rpc('get_active_entities', { p_entity_type: entityType, p_cutoff: cutoff, p_limit: limit })
    .catch(() => ({ data: null, error: { message: 'RPC not available — using fallback' } }));

  // Fallback: just get recent snapshots and deduplicate client-side
  if (error || !data) {
    const { data: raw, error: e2 } = await supabase
      .from('position_snapshots')
      .select('entity_id, callsign, name, flag, lat, lon, altitude, heading, speed, sampled_at')
      .eq('entity_type', entityType)
      .gte('sampled_at', cutoff)
      .order('sampled_at', { ascending: false })
      .limit(limit * 5);
    if (e2) throw e2;
    // Deduplicate — keep latest per entity_id
    const seen = new Map();
    for (const r of (raw || [])) {
      if (!seen.has(r.entity_id)) seen.set(r.entity_id, r);
    }
    return [...seen.values()].slice(0, limit);
  }
  return data;
}

// ─── Conflict Events Archive ────────────────────────────────────────────────

const archivedConflictIds = new Set();
let conflictDeduplicateSeeded = false;

async function seedConflictIds() {
  if (conflictDeduplicateSeeded || !supabase) return;
  conflictDeduplicateSeeded = true;
  try {
    const cutoff = new Date(Date.now() - 72 * 3600_000).toISOString();
    const { data } = await supabase
      .from('conflict_events')
      .select('event_id')
      .gte('created_at', cutoff)
      .limit(5000);
    for (const r of (data || [])) if (r.event_id) archivedConflictIds.add(r.event_id);
    console.log(`[Supabase] Seeded ${archivedConflictIds.size} conflict IDs from DB`);
  } catch (err) {
    console.warn('[Supabase] seedConflictIds error:', err.message);
    conflictDeduplicateSeeded = false;
  }
}

export async function archiveConflicts(conflicts) {
  if (!supabase || !conflicts?.length) return;
  await seedConflictIds();
  try {
    const fresh = conflicts.filter(c => c.id && !archivedConflictIds.has(c.id));
    if (fresh.length === 0) return;

    const rows = fresh.map(c => ({
      event_id:      c.id,
      event_type:    c.type || null,
      title:         (c.title || '').slice(0, 500),
      url:           c.url || null,
      lat:           c.lat ?? null,
      lon:           c.lon ?? null,
      country:       c.country || null,
      source:        c.source || null,
      severity:      c.severity || null,
      tone:          c.tone ?? null,
      frp:           c.frp ?? null,
      zone:          c.zone || null,
      published_at:  c.publishedAt || null,
      first_seen_at: c.firstSeenAt || null,
    }));

    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase.from('conflict_events').insert(rows.slice(i, i + 500));
      if (error && !error.message?.includes('duplicate')) throw error;
    }
    for (const c of fresh) archivedConflictIds.add(c.id);
    if (archivedConflictIds.size > 10000) {
      const arr = [...archivedConflictIds];
      archivedConflictIds.clear();
      for (const id of arr.slice(-5000)) archivedConflictIds.add(id);
    }
    console.log(`[Supabase] Archived ${fresh.length} conflict events`);
  } catch (err) {
    console.error('[Supabase] archiveConflicts error:', err.message);
  }
}

export async function getRecentConflicts(hours = 48, source = null, limit = 500) {
  if (!supabase) return [];
  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  let q = supabase
    .from('conflict_events')
    .select('event_id, event_type, title, url, lat, lon, country, source, severity, tone, frp, zone, published_at')
    .gte('published_at', cutoff)
    .order('published_at', { ascending: false })
    .limit(limit);
  if (source) q = q.eq('source', source);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

// ─── News Archive ───────────────────────────────────────────────────────────

const archivedNewsIds = new Set();
let newsDeduplicateSeeded = false;

async function seedNewsIds() {
  if (newsDeduplicateSeeded || !supabase) return;
  newsDeduplicateSeeded = true;
  try {
    const cutoff = new Date(Date.now() - 72 * 3600_000).toISOString();
    const { data } = await supabase
      .from('news_archive')
      .select('news_id')
      .gte('created_at', cutoff)
      .limit(5000);
    for (const r of (data || [])) if (r.news_id) archivedNewsIds.add(r.news_id);
    console.log(`[Supabase] Seeded ${archivedNewsIds.size} news IDs from DB`);
  } catch (err) {
    console.warn('[Supabase] seedNewsIds error:', err.message);
    newsDeduplicateSeeded = false;
  }
}

export async function archiveNews(newsItems) {
  if (!supabase || !newsItems?.length) return;
  await seedNewsIds();
  try {
    const fresh = newsItems.filter(n => n.id && !archivedNewsIds.has(n.id));
    if (fresh.length === 0) return;

    const rows = fresh.map(n => ({
      news_id:       n.id,
      source:        n.source || null,
      title:         (n.title || '').slice(0, 500),
      url:           n.url || null,
      description:   (n.description || '').slice(0, 1000),
      image_url:     n.imageUrl || null,
      lat:           n.lat ?? null,
      lon:           n.lon ?? null,
      tone:          n.tone ?? null,
      news_type:     n.type || 'news',
      published_at:  n.publishedAt || null,
      first_seen_at: n.firstSeenAt || null,
    }));

    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase.from('news_archive').insert(rows.slice(i, i + 500));
      if (error && !error.message?.includes('duplicate')) throw error;
    }
    for (const n of fresh) archivedNewsIds.add(n.id);
    if (archivedNewsIds.size > 10000) {
      const arr = [...archivedNewsIds];
      archivedNewsIds.clear();
      for (const id of arr.slice(-5000)) archivedNewsIds.add(id);
    }
    console.log(`[Supabase] Archived ${fresh.length} news items`);
  } catch (err) {
    console.error('[Supabase] archiveNews error:', err.message);
  }
}

export async function getRecentNews(hours = 48, source = null, limit = 200) {
  if (!supabase) return [];
  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  let q = supabase
    .from('news_archive')
    .select('news_id, source, title, url, description, image_url, lat, lon, tone, news_type, published_at')
    .gte('published_at', cutoff)
    .order('published_at', { ascending: false })
    .limit(limit);
  if (source) q = q.eq('source', source);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

// ─── AI Insights Archive ────────────────────────────────────────────────────

export async function archiveAIInsight(insight) {
  if (!supabase || !insight) return;
  try {
    const { error } = await supabase.from('ai_insights').insert({
      threat_level:    insight.threatLevel || null,
      summary:         (insight.summary || '').slice(0, 2000),
      hotspots:        insight.hotspots || null,
      recommendations: insight.recommendations || null,
      model:           insight.model || null,
      analyzed_at:     insight.timestamp || new Date().toISOString(),
    });
    if (error) throw error;
    console.log(`[Supabase] Archived AI insight: ${insight.threatLevel}`);
  } catch (err) {
    console.error('[Supabase] archiveAIInsight error:', err.message);
  }
}

export async function getRecentInsights(limit = 20) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('ai_insights')
    .select('threat_level, summary, hotspots, recommendations, model, analyzed_at')
    .order('analyzed_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data || [];
}

// ═══════════════════════════════════════════════════════════════════════════
// Advanced Analytics — RPC-backed aggregations with JS fallbacks
// Migration: backend/migrations/005_analytics_functions.sql
// ═══════════════════════════════════════════════════════════════════════════

/**
 * A) Fleet Composition — count entities by flag, split by aircraft/ship.
 * @param {number} hours — look-back window (default 24)
 * @returns {Array<{entity_type, flag, count}>}
 */
export async function analyticsFleetComposition(hours = 24) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('analytics_fleet_composition', { p_hours: hours });
    if (!error && data) return data.map(r => ({ ...r, count: Number(r.count) }));
  } catch {}

  // Fallback: fetch raw and aggregate in JS (distinct entities per flag)
  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  const { data: raw, error } = await supabase
    .from('position_snapshots')
    .select('entity_id, entity_type, flag')
    .gte('sampled_at', cutoff)
    .limit(50000);
  if (error) throw error;
  // Deduplicate: one entry per entity_id (last seen wins)
  const entities = {};
  for (const r of (raw || [])) entities[r.entity_id] = r;
  const counts = {};
  for (const r of Object.values(entities)) {
    const key = `${r.entity_type}||${r.flag || 'Unknown'}`;
    counts[key] = (counts[key] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([k, count]) => { const [entity_type, flag] = k.split('||'); return { entity_type, flag, count }; })
    .sort((a, b) => b.count - a.count);
}

/**
 * B) Aircraft Type Breakdown — count snapshots by aircraft_type.
 * @param {number} hours — look-back window (default 24)
 * @returns {Array<{aircraft_type, count}>}
 */
export async function analyticsAircraftTypes(hours = 24) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('analytics_aircraft_types', { p_hours: hours });
    if (!error && data) return data.map(r => ({ ...r, count: Number(r.count) }));
  } catch {}

  // Fallback: distinct entities per aircraft_type
  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  const { data: raw, error } = await supabase
    .from('position_snapshots')
    .select('entity_id, aircraft_type')
    .eq('entity_type', 'aircraft')
    .gte('sampled_at', cutoff)
    .limit(50000);
  if (error) throw error;
  const entities = {};
  for (const r of (raw || [])) entities[r.entity_id] = r;
  const counts = {};
  for (const r of Object.values(entities)) {
    const t = r.aircraft_type || 'Unknown';
    counts[t] = (counts[t] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([aircraft_type, count]) => ({ aircraft_type, count }))
    .sort((a, b) => b.count - a.count);
}

/**
 * C) Hourly Activity — position count per hour for area charts.
 * @param {number} hours — look-back window (default 48)
 * @returns {Array<{hour, aircraft_count, ship_count}>}
 */
export async function analyticsHourlyActivity(hours = 48) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('analytics_hourly_activity', { p_hours: hours });
    if (!error && data) return data.map(r => ({ ...r, aircraft_count: Number(r.aircraft_count), ship_count: Number(r.ship_count) }));
  } catch {}

  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  const { data: raw, error } = await supabase
    .from('position_snapshots')
    .select('entity_type, sampled_at')
    .gte('sampled_at', cutoff)
    .order('sampled_at', { ascending: true })
    .limit(100000);
  if (error) throw error;
  const buckets = {};
  for (const r of (raw || [])) {
    const h = r.sampled_at.slice(0, 13) + ':00:00Z'; // truncate to hour
    if (!buckets[h]) buckets[h] = { hour: h, aircraft_count: 0, ship_count: 0 };
    if (r.entity_type === 'aircraft') buckets[h].aircraft_count++;
    else buckets[h].ship_count++;
  }
  return Object.values(buckets).sort((a, b) => a.hour.localeCompare(b.hour));
}

/**
 * D) Top Tracked Entities — most frequently appearing entity_ids.
 * @param {number} hours — look-back window (default 24)
 * @param {number} limit — max results (default 50)
 * @returns {Array<{entity_type, entity_id, callsign, name, flag, snapshot_count}>}
 */
export async function analyticsTopEntities(hours = 24, limit = 50) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('analytics_top_entities', { p_hours: hours, p_limit: limit });
    if (!error && data) return data.map(r => ({ ...r, snapshots: Number(r.snapshots), snapshot_count: Number(r.snapshots) }));
  } catch {}

  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  const { data: raw, error } = await supabase
    .from('position_snapshots')
    .select('entity_type, entity_id, callsign, name, flag')
    .gte('sampled_at', cutoff)
    .limit(50000);
  if (error) throw error;
  const map = {};
  for (const r of (raw || [])) {
    if (!map[r.entity_id]) map[r.entity_id] = { entity_type: r.entity_type, entity_id: r.entity_id, callsign: r.callsign, name: r.name, flag: r.flag, snapshot_count: 0 };
    map[r.entity_id].snapshot_count++;
    if (r.callsign) map[r.entity_id].callsign = r.callsign;
    if (r.name) map[r.entity_id].name = r.name;
  }
  return Object.values(map).sort((a, b) => b.snapshot_count - a.snapshot_count).slice(0, limit);
}

/**
 * E) Altitude Distribution — bucket aircraft altitudes (meters).
 * @param {number} hours — look-back window (default 24)
 * @returns {Array<{bucket, count}>}
 */
export async function analyticsAltitudeDistribution(hours = 24) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('analytics_altitude_distribution', { p_hours: hours });
    if (!error && data) return data.map(r => ({ ...r, count: Number(r.count) }));
  } catch {}

  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  const { data: raw, error } = await supabase
    .from('position_snapshots')
    .select('altitude, on_ground')
    .eq('entity_type', 'aircraft')
    .gte('sampled_at', cutoff)
    .limit(50000);
  if (error) throw error;
  const BUCKETS = ['ground', '0-1000', '1000-5000', '5000-10000', '10000-15000', '15000+'];
  const counts = Object.fromEntries(BUCKETS.map(b => [b, 0]));
  for (const r of (raw || [])) {
    const alt = r.altitude;
    if (alt == null || r.on_ground) counts['ground']++;
    else if (alt < 1000)  counts['0-1000']++;
    else if (alt < 5000)  counts['1000-5000']++;
    else if (alt < 10000) counts['5000-10000']++;
    else if (alt < 15000) counts['10000-15000']++;
    else counts['15000+']++;
  }
  return BUCKETS.map(bucket => ({ bucket, count: counts[bucket] }));
}

/**
 * F) Speed Distribution — bucket speeds by entity type.
 * @param {number} hours — look-back window (default 24)
 * @returns {Array<{bucket, entity_type, count}>}
 */
export async function analyticsSpeedDistribution(hours = 24) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('analytics_speed_distribution', { p_hours: hours });
    if (!error && data) return data.map(r => ({ ...r, count: Number(r.count) }));
  } catch {}

  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  const { data: raw, error } = await supabase
    .from('position_snapshots')
    .select('speed, entity_type')
    .gte('sampled_at', cutoff)
    .limit(50000);
  if (error) throw error;
  const SPEED_BUCKETS = ['unknown', '0-50', '50-150', '150-300', '300-500', '500-800', '800+'];
  const counts = {};
  for (const r of (raw || [])) {
    const spd = r.speed;
    let bucket;
    if (spd == null) bucket = 'unknown';
    else if (spd < 50)  bucket = '0-50';
    else if (spd < 150) bucket = '50-150';
    else if (spd < 300) bucket = '150-300';
    else if (spd < 500) bucket = '300-500';
    else if (spd < 800) bucket = '500-800';
    else bucket = '800+';
    const key = `${bucket}||${r.entity_type}`;
    counts[key] = (counts[key] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([k, count]) => { const [bucket, entity_type] = k.split('||'); return { bucket, entity_type, count }; })
    .sort((a, b) => SPEED_BUCKETS.indexOf(a.bucket) - SPEED_BUCKETS.indexOf(b.bucket) || a.entity_type.localeCompare(b.entity_type));
}

/**
 * G) Conflict by Zone — count events grouped by zone.
 * @param {number} hours — look-back window (default 72)
 * @returns {Array<{zone, count}>}
 */
export async function analyticsConflictsByZone(hours = 72) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('analytics_conflicts_by_zone', { p_hours: hours });
    if (!error && data) return data.map(r => ({ ...r, count: Number(r.count) }));
  } catch {}

  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  const { data: raw, error } = await supabase
    .from('conflict_events')
    .select('zone')
    .gte('published_at', cutoff)
    .limit(10000);
  if (error) throw error;
  const counts = {};
  for (const r of (raw || [])) {
    const z = r.zone || 'unclassified';
    counts[z] = (counts[z] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([zone, count]) => ({ zone, count }))
    .sort((a, b) => b.count - a.count);
}

/**
 * H) Conflict by Type — count events grouped by event_type.
 * @param {number} hours — look-back window (default 72)
 * @returns {Array<{event_type, count}>}
 */
export async function analyticsConflictsByType(hours = 72) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('analytics_conflicts_by_type', { p_hours: hours });
    if (!error && data) return data.map(r => ({ ...r, count: Number(r.count) }));
  } catch {}

  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  const { data: raw, error } = await supabase
    .from('conflict_events')
    .select('event_type')
    .gte('published_at', cutoff)
    .limit(10000);
  if (error) throw error;
  const counts = {};
  for (const r of (raw || [])) {
    const t = r.event_type || 'unknown';
    counts[t] = (counts[t] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([event_type, count]) => ({ event_type, count }))
    .sort((a, b) => b.count - a.count);
}

/**
 * I) News by Source — count news grouped by source.
 * @param {number} hours — look-back window (default 72)
 * @returns {Array<{source, count}>}
 */
export async function analyticsNewsBySource(hours = 72) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('analytics_news_by_source', { p_hours: hours });
    if (!error && data) return data.map(r => ({ ...r, count: Number(r.count) }));
  } catch {}

  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  const { data: raw, error } = await supabase
    .from('news_archive')
    .select('source')
    .gte('published_at', cutoff)
    .limit(10000);
  if (error) throw error;
  const counts = {};
  for (const r of (raw || [])) {
    const s = r.source || 'unknown';
    counts[s] = (counts[s] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count);
}

/**
 * J) Alert Severity Breakdown — count alerts by severity.
 * @param {number} hours — look-back window (default 72)
 * @returns {Array<{severity, count}>}
 */
export async function analyticsAlertsBySeverity(hours = 72) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('analytics_alerts_by_severity', { p_hours: hours });
    if (!error && data) return data.map(r => ({ ...r, count: Number(r.count) }));
  } catch {}

  const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
  const { data: raw, error } = await supabase
    .from('alert_archive')
    .select('severity')
    .gte('timestamp', cutoff)
    .limit(10000);
  if (error) throw error;
  const ORDER = ['critical', 'high', 'medium', 'low'];
  const counts = {};
  for (const r of (raw || [])) {
    const s = r.severity || 'unknown';
    counts[s] = (counts[s] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([severity, count]) => ({ severity, count }))
    .sort((a, b) => (ORDER.indexOf(a.severity) === -1 ? 99 : ORDER.indexOf(a.severity)) - (ORDER.indexOf(b.severity) === -1 ? 99 : ORDER.indexOf(b.severity)));
}

// ─── Analytics v2: one call for the dashboard overview ──────────────────────
// Migration: backend/migrations/006_analytics_v2.sql. Counts unique aircraft
// (v1 counted logged positions). Without the migration it degrades to v1 and
// says so (`metric: 'positions'`, `degraded: true`) instead of mislabelling.

const isMissingFunction = (err) => !!err && (err.code === 'PGRST202' || err.code === '42883'
  || /could not find the function|function .* does not exist/i.test(err.message || ''));

// Supabase returns at most 1000 rows per request (RPC included): page through
async function rpcAll(fn, args, pageSize = 1000, maxPages = 20) {
  const out = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const { data, error } = await supabase.rpc(fn, args).range(from, from + pageSize - 1);
    if (error) return { data: null, error };
    out.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return { data: out, error: null };
}

export async function analyticsOverview(hours = 24) {
  if (!supabase) return null;
  const [ent, hourly, cov] = await Promise.all([
    rpcAll('analytics_entities', { p_hours: hours }),
    supabase.rpc('analytics_hourly_unique', { p_hours: hours }),
    supabase.rpc('analytics_coverage'),
  ]);
  const coverageSince = !cov.error ? (cov.data || null) : null;

  if (!ent.error && !hourly.error) {
    const summary = summarizeEntities(ent.data);
    return {
      window_hours: hours, metric: 'unique', degraded: false, coverage_since: coverageSince,
      hourly: (hourly.data || []).map(h => ({ hour: h.hour, aircraft: Number(h.aircraft_count) || 0, ships: Number(h.ship_count) || 0 })),
      ...summary,
    };
  }
  const err = ent.error || hourly.error;
  if (!isMissingFunction(err)) throw err; // outage → 503 upstream

  // v1 fallback (migration 006 not run yet)
  const [fleet, types, hourlyV1, top] = await Promise.all([
    analyticsFleetComposition(hours), analyticsAircraftTypes(hours),
    analyticsHourlyActivity(hours), analyticsTopEntities(hours, 25),
  ]);
  const aircraftFleet = fleet.filter(f => f.entity_type === 'aircraft');
  return {
    window_hours: hours, metric: 'positions', degraded: true, coverage_since: coverageSince,
    hourly: hourlyV1.map(h => ({ hour: h.hour, aircraft: h.aircraft_count, ships: h.ship_count })),
    totals: {
      aircraft: aircraftFleet.reduce((s, f) => s + f.count, 0),
      ships: fleet.filter(f => f.entity_type === 'ship').reduce((s, f) => s + f.count, 0),
      countries: aircraftFleet.filter(f => f.flag && f.flag !== 'Unknown').length,
    },
    countries: aircraftFleet.map(f => ({ code: f.flag || 'Unknown', aircraft: f.count })),
    types: types.map(t => ({ type: t.aircraft_type || 'Unknown', aircraft: t.count })),
    top: top.filter(t => t.entity_type === 'aircraft').map(t => ({
      entity_id: t.entity_id, callsign: t.callsign || null, country: t.flag || null, aircraft_type: null,
      positions: t.snapshots, minutes_observed: t.snapshots * 10, first_seen: null, last_seen: null,
    })),
  };
}

// ─── Newsletter ──────────────────────────────────────────────────────────────
// Postgres / PostgREST codes for a column that does not exist yet: the
// newsletter table before migrations/008_admin_tools.sql
const MISSING_COLUMN_CODES = new Set(['42703', 'PGRST204']);

/** True when an error means migrations/008_admin_tools.sql has not been run. */
export function needsMigration(err) {
  return MISSING_COLUMN_CODES.has(err?.code) || classifyDbError(err) === 'schema_missing';
}

/**
 * Add an email to the newsletter. status 'pending' waits for the confirmation
 * link (double opt-in), 'active' is subscribed at once. Someone who had
 * unsubscribed and signs up again is subscribed again.
 * Returns { status, created } — status is the row's status afterwards.
 */
export async function subscribeNewsletter(email, { status = 'active', source = null } = {}) {
  if (!supabase) throw new Error('Database not configured');
  const now = new Date().toISOString();
  const { data: row, error } = await supabase
    .from('newsletter_subscribers').select('id, status').eq('email', email).maybeSingle();
  if (error && MISSING_COLUMN_CODES.has(error.code)) {
    // Before migration 008: the table only has email + subscribed_at
    const { error: e2 } = await supabase
      .from('newsletter_subscribers')
      .upsert({ email, subscribed_at: now }, { onConflict: 'email', ignoreDuplicates: true });
    if (e2) throw e2;
    return { status: 'active', created: true, legacy: true };
  }
  if (error) throw error;
  if (row) {
    if (row.status === 'active' || row.status === status) return { status: row.status, created: false };
    const { error: e3 } = await supabase.from('newsletter_subscribers')
      .update({ status, subscribed_at: now, unsubscribed_at: null, confirmed_at: status === 'active' ? now : null })
      .eq('id', row.id);
    if (e3) throw e3;
    return { status, created: false };
  }
  const { error: e4 } = await supabase.from('newsletter_subscribers').insert({
    email, status, source, subscribed_at: now, confirmed_at: status === 'active' ? now : null,
  });
  if (e4) throw e4;
  return { status, created: true };
}

/** Confirm (double opt-in) or unsubscribe one address. False when it is not on the list. */
export async function setNewsletterStatus(email, status) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const now = new Date().toISOString();
  const fields = status === 'active'
    ? { status, confirmed_at: now, unsubscribed_at: null }
    : { status, unsubscribed_at: now };
  const { data, error } = await supabaseAdmin
    .from('newsletter_subscribers').update(fields).eq('email', email).select('id');
  if (error) throw error;
  return (data || []).length > 0;
}

/** Every newsletter row. legacy: true before migration 008 (no status columns). */
export async function listNewsletter() {
  if (!supabaseAdmin) throw new Error('Database not configured');
  try {
    return { legacy: false, rows: await allRows('newsletter_subscribers', 'id, email, subscribed_at, status, confirmed_at, unsubscribed_at, source', 'subscribed_at') };
  } catch (err) {
    if (!MISSING_COLUMN_CODES.has(err?.code)) throw err;
    const rows = await allRows('newsletter_subscribers', 'id, email, subscribed_at', 'subscribed_at');
    return { legacy: true, rows: rows.map(r => ({ ...r, status: 'active' })) };
  }
}

export async function updateNewsletterRow(id, status) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const now = new Date().toISOString();
  const fields = status === 'active' ? { status, confirmed_at: now, unsubscribed_at: null } : { status, unsubscribed_at: now };
  const { data, error } = await supabaseAdmin.from('newsletter_subscribers').update(fields).eq('id', id).select('id');
  if (error) throw error;
  return (data || []).length > 0;
}

export async function deleteNewsletterRow(id) {
  return deleteRow('newsletter_subscribers', id);
}

// ─── User profiles ────────────────────────────────────────────────────────────

export async function getProfile(userId) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('id, plan, stripe_customer_id, stripe_subscription_id, plan_expires_at, subscription_status')
    .eq('id', userId)
    .single();
  if (error) throw error;
  return data;
}

/** Profile id for a Stripe customer (webhooks without supabase_user_id metadata). */
export async function findProfileIdByCustomer(customerId) {
  if (!supabaseAdmin || !customerId) return null;
  // Service role: the profiles RLS policy only lets a user read their own row,
  // so an anon lookup by customer id always came back empty
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('stripe_customer_id', customerId)
    .maybeSingle();
  if (error) throw error;
  return data?.id || null;
}

export async function upsertProfile(userId, fields) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const allowed = ['plan', 'stripe_customer_id', 'plan_expires_at', 'stripe_subscription_id', 'stripe_price_id', 'subscription_status'];
  const safe = Object.fromEntries(
    Object.entries(fields).filter(([k]) => allowed.includes(k))
  );
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .upsert({ id: userId, ...safe }, { onConflict: 'id' })
    .select('id, plan, stripe_customer_id, stripe_subscription_id, plan_expires_at, subscription_status')
    .single();
  if (error) throw error;
  return data;
}

/** Every auth user of this project (id, email, confirmation) — admin report only. */
export async function listAuthUsers() {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const out = [];
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const users = data?.users || [];
    for (const u of users) {
      out.push({
        id: u.id, email: u.email, email_confirmed_at: u.email_confirmed_at, confirmed_at: u.confirmed_at,
        created_at: u.created_at || null, last_sign_in_at: u.last_sign_in_at || null,
        provider: u.app_metadata?.provider || null,
      });
    }
    if (users.length < 1000) break;
  }
  return out;
}

/** Every profile row (admin panel: plan of each user). */
export async function listProfiles() {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const out = [];
  for (let from = 0; from < 100_000; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from('profiles')
      .select('id, plan, subscription_status, plan_expires_at, stripe_subscription_id, stripe_customer_id')
      .range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Newsletter subscribers who get it (count only); everyone before migration 008. */
export async function countNewsletter() {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const head = () => supabaseAdmin.from('newsletter_subscribers').select('id', { count: 'exact', head: true });
  const { count, error } = await head().eq('status', 'active');
  if (!error) return count ?? 0;
  // A HEAD request gets no error body, so a missing column shows as a bare error: count all
  const all = await head();
  if (all.error) throw all.error;
  return all.count ?? 0;
}

/** Send the sign-up confirmation email again (admin panel). */
export async function resendSignupConfirmation(email) {
  if (!authClient) throw new Error('Auth not configured');
  const { error } = await authClient.auth.resend({
    type: 'signup',
    email,
    options: { emailRedirectTo: process.env.FRONTEND_URL || 'https://livewar3d.com' },
  });
  if (error) throw error;
}

// ─── App settings (key → JSON), e.g. the site-wide banner ──────────────────
// Table from migrations/007_app_settings.sql; backend-only (RLS, no policies).

export async function getSetting(key) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const { data, error } = await supabaseAdmin
    .from('app_settings').select('value').eq('key', key).maybeSingle();
  if (error) throw error;
  return data ? data.value : undefined;
}

export async function setSetting(key, value) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const { error } = await supabaseAdmin
    .from('app_settings')
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw error;
}

// ─── Admin tools: generic rows (migrations/008_admin_tools.sql) ─────────────
// email_campaigns, email_suppressions, feedback, expenses — backend only.

/** Every row of a table, 1000 at a time, newest `order` first. */
async function allRows(table, columns, order, { max = 50_000 } = {}) {
  const out = [];
  for (let from = 0; from < max; from += 1000) {
    let q = supabaseAdmin.from(table).select(columns);
    if (order) q = q.order(order, { ascending: false });
    const { data, error } = await q.range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function insertRow(table, row) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const { data, error } = await supabaseAdmin.from(table).insert(row).select().single();
  if (error) throw error;
  return data;
}

async function updateRow(table, id, fields) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const { data, error } = await supabaseAdmin.from(table).update(fields).eq('id', id).select().maybeSingle();
  if (error) throw error;
  return data;   // null: no such row
}

async function deleteRow(table, id) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const { data, error } = await supabaseAdmin.from(table).delete().eq('id', id).select('id');
  if (error) throw error;
  return (data || []).length > 0;
}

// Emails sent from the panel
export const insertCampaign = (row) => insertRow('email_campaigns', row);
export const updateCampaign = (id, fields) => updateRow('email_campaigns', id, fields);
export async function listCampaigns(limit = 100) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const { data, error } = await supabaseAdmin.from('email_campaigns')
    .select('id, created_at, finished_at, kind, audience, subject, recipients, sent, failed, status, error, created_by')
    .order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return data || [];
}
export async function getCampaign(id) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const { data, error } = await supabaseAdmin.from('email_campaigns').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

// Addresses that unsubscribed from announcements
export async function listSuppressions() {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const rows = await allRows('email_suppressions', 'email, reason, created_at', 'created_at');
  return rows;
}
export async function addSuppression(email, reason = 'unsubscribed') {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const { error } = await supabaseAdmin.from('email_suppressions')
    .upsert({ email, reason, created_at: new Date().toISOString() }, { onConflict: 'email' });
  if (error) throw error;
}
export async function removeSuppression(email) {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const { error } = await supabaseAdmin.from('email_suppressions').delete().eq('email', email);
  if (error) throw error;
}

// Feedback from the live map
export const insertFeedback = (row) => insertRow('feedback', row);
export const updateFeedback = (id, fields) => updateRow('feedback', id, fields);
export const deleteFeedback = (id) => deleteRow('feedback', id);
export async function listFeedback() {
  if (!supabaseAdmin) throw new Error('Database not configured');
  return allRows('feedback', 'id, created_at, user_id, email, kind, rating, message, page, user_agent, status, admin_note, replied_at', 'created_at', { max: 10_000 });
}

// Expenses (Accounting)
export const insertExpense = (row) => insertRow('expenses', row);
export const updateExpense = (id, fields) => updateRow('expenses', id, fields);
export const deleteExpense = (id) => deleteRow('expenses', id);
export async function listExpenses() {
  if (!supabaseAdmin) throw new Error('Database not configured');
  const rows = await allRows('expenses', 'id, created_at, date, vendor, category, description, amount, currency, recurring, ends_on', 'date');
  return rows.map(r => ({ ...r, amount: Number(r.amount) }));
}
