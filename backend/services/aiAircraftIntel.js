/**
 * aiAircraftIntel.js — AI-powered aircraft intelligence enrichment
 *
 * Given a callsign/registration + ICAO hex + aircraft type, asks the configured
 * LLM (self-hosted Ollama first, Gemini as fallback — see llm.js) to identify:
 * country, air base, squadron, mission role.
 *
 * Results are cached in a persistent LRU map so each unique callsign is only
 * queried once. The cache is also persisted to disk via diskCache.
 *
 * The aircraft poll never waits for the model: enrichBatchWithIntel() attaches
 * what is already cached and queues the rest for a background worker. (It used to
 * await up to 5 sequential Gemini calls — 15 s timeout each — before emitting
 * positions, so the map could lag by more than a minute.)
 */

import { loadCache, saveCache } from './diskCache.js';
import { generateJSON, aiEnabled, hasProvider } from './llm.js';

// ── In-memory LRU cache ─────────────────────────────────────────────────────
const MAX_CACHE = 2000;
const FAILURE_TTL_MS = 30 * 60_000;   // retry failed identifications after 30 min
let intelCache = new Map(); // callsign/icao → result

// Load from disk on startup
try {
  const disk = loadCache('aircraft_intel', null);
  if (disk && typeof disk === 'object') {
    // Convert plain object back to Map
    const entries = Array.isArray(disk) ? disk : Object.entries(disk);
    intelCache = new Map(entries.slice(-MAX_CACHE));
    console.log(`[AircraftIntel] Loaded ${intelCache.size} cached entries from disk`);
  }
} catch { /* ignore */ }

function persistCache() {
  try {
    saveCache('aircraft_intel', [...intelCache].slice(-MAX_CACHE));
  } catch { /* ignore */ }
}

// opensky.js fills missing callsigns with the literal "UNKNOWN": using it as the
// key made every callsign-less aircraft share one AI identification
const realCallsign = (cs) => {
  const c = String(cs || '').toUpperCase().trim();
  return c && !/^(UNKNOWN|N\/A|NONE|0+)$/.test(c) ? c : '';
};
const keyOf = (ac) => (realCallsign(ac.callsign) || ac.icao24 || ac.registration || '').toUpperCase().trim();

/** Cached entry, ignoring failures older than FAILURE_TTL_MS (they get retried). */
function cachedEntry(cacheKey) {
  const hit = intelCache.get(cacheKey);
  if (!hit) return null;
  if (hit.confidence === 'FAILED' && Date.now() - Date.parse(hit.queriedAt || 0) > FAILURE_TTL_MS) {
    intelCache.delete(cacheKey);
    return null;
  }
  return hit;
}

// ── Rate limiting — max 10 calls per minute (Gemini free tier / shared GPU) ──
let callTimestamps = [];
const MAX_CALLS_PER_MIN = 10;

function canCall() {
  const now = Date.now();
  callTimestamps = callTimestamps.filter(t => now - t < 60_000);
  return callTimestamps.length < MAX_CALLS_PER_MIN;
}

const INTEL_SCHEMA = {
  type: 'object',
  properties: {
    country:       { type: 'string' },
    countryCode:   { type: 'string' },
    airBase:       { type: 'string' },
    squadron:      { type: 'string' },
    role:          { type: 'string' },
    aircraftName:  { type: 'string' },
    unitInsignia:  { type: 'string' },
    notes:         { type: 'string' },
    confidence:    { type: 'string', enum: ['HIGH', 'MEDIUM', 'LOW'] },
    photoKeywords: { type: 'string' },
  },
  required: ['country', 'countryCode', 'airBase', 'squadron', 'role', 'aircraftName', 'confidence'],
};

const clean = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s && !/^(unknown|n\/a|none|null)$/i.test(s) ? s : null;
};

// ── Main: identify a single aircraft ────────────────────────────────────────

/**
 * Ask the LLM to identify an aircraft from its callsign, ICAO hex, type, etc.
 *
 * @param {object} params
 * @param {string} params.callsign  — e.g. "CONDR31"
 * @param {string} params.icao24    — e.g. "ae1234"
 * @param {string} params.registration — e.g. "09-5001"
 * @param {string} params.aircraftType — ICAO type code e.g. "B52"
 * @param {string} params.country   — operator country if known
 * @param {object} [opts]
 * @param {boolean} [opts.interactive] — a user is waiting (REST call): shorter Ollama timeout
 * @returns {object|null} { country, airBase, squadron, role, unitInsignia, notes, confidence, source, model }
 */
export async function identifyAircraft({ callsign, icao24, registration, aircraftType, country }, { interactive = false } = {}) {
  if (!aiEnabled()) return null;

  // Build a cache key from the most stable identifiers
  const cacheKey = keyOf({ callsign, icao24, registration });
  if (!cacheKey) return null;

  const cached = cachedEntry(cacheKey);
  if (cached) return cached;

  // Rate limit check
  if (!canCall()) {
    console.log(`[AircraftIntel] Rate limited — skipping ${cacheKey}`);
    return null;
  }
  callTimestamps.push(Date.now());

  try {
    const system = 'You are a military aviation OSINT analyst. You know military callsign conventions, ICAO 24-bit address allocations, squadron assignments and air bases. You never invent facts: anything you cannot support is "Unknown".';
    const prompt = `Identify this aircraft:
- Callsign: ${realCallsign(callsign) || 'unknown'}
- ICAO hex: ${icao24 || 'unknown'}
- Registration: ${registration || 'unknown'}
- Aircraft type (ICAO): ${aircraftType || 'unknown'}
- Country (from ADS-B): ${country || 'unknown'}

Fields:
- country / countryCode (ISO 3166-1 alpha-2) of the operator
- airBase: home base and location, e.g. "Whiteman AFB, Missouri"
- squadron: unit, e.g. "509th Bomb Wing"
- role: e.g. Strategic Bomber, Air Superiority Fighter, ISR/Reconnaissance, Maritime Patrol, Aerial Refueling, Transport, SIGINT
- aircraftName: e.g. "B-2A Spirit"
- unitInsignia: unit nickname if known
- notes: one sentence of notable context about this unit or aircraft
- confidence: HIGH, MEDIUM or LOW
- photoKeywords: 3-4 search keywords for a photo of this type in this livery

Rules:
- Use known callsign patterns (e.g. RCH = Reach, USAF Air Mobility Command) and military ICAO hex ranges (e.g. AE/AF = US military).
- A callsign or hex pattern alone justifies country, role and aircraft type, not a specific squadron or base: use "Unknown" and confidence LOW or MEDIUM unless the pattern is unit-specific.
- Use "Unknown" for anything you cannot support.`;

    const { data: result, provider, model } = await generateJSON({
      task: `aircraft-intel ${cacheKey}`, system, prompt, schema: INTEL_SCHEMA,
      temperature: 0.2, maxTokens: 500,
      // A user is waiting on the interactive path: give a busy GPU less time before Gemini
      timeoutMs: { ollama: interactive ? 25_000 : 60_000, gemini: 15_000 },
    });

    const confidence = ['HIGH', 'MEDIUM', 'LOW'].includes(String(result.confidence).toUpperCase())
      ? String(result.confidence).toUpperCase() : 'LOW';
    const intel = {
      country:       clean(result.country),
      countryCode:   /^[A-Z]{2}$/.test(String(result.countryCode || '').toUpperCase()) ? String(result.countryCode).toUpperCase() : null,
      airBase:       clean(result.airBase),
      squadron:      clean(result.squadron),
      role:          clean(result.role),
      aircraftName:  clean(result.aircraftName),
      unitInsignia:  clean(result.unitInsignia),
      notes:         clean(result.notes),
      confidence,
      photoKeywords: clean(result.photoKeywords),
      source:        provider,
      model,
      queriedAt:     new Date().toISOString(),
    };

    // Cache result
    intelCache.set(cacheKey, intel);
    // Evict oldest if over limit
    if (intelCache.size > MAX_CACHE) {
      const oldest = intelCache.keys().next().value;
      intelCache.delete(oldest);
    }
    persistCache();

    console.log(`[AircraftIntel] ${cacheKey} → ${intel.squadron || 'Unknown'} (${intel.confidence}, ${provider})`);
    return intel;

  } catch (err) {
    console.error(`[AircraftIntel] Error identifying ${cacheKey}:`, err.message);
    // Cache the failure for FAILURE_TTL_MS so we don't hammer the providers
    intelCache.set(cacheKey, { country: null, confidence: 'FAILED', error: 'Identification failed', queriedAt: new Date().toISOString() });
    return null;
  }
}

// ── Background queue ─────────────────────────────────────────────────────────

const queue = new Map();   // cacheKey → aircraft params, in arrival order
let workerRunning = false;
const MAX_QUEUE = 50;

async function runWorker() {
  if (workerRunning) return;
  workerRunning = true;
  try {
    while (queue.size > 0) {
      if (!canCall()) break;             // resume on the next poll
      const [cacheKey, params] = queue.entries().next().value;
      queue.delete(cacheKey);
      if (cachedEntry(cacheKey)) continue;
      await identifyAircraft(params);
    }
  } finally {
    workerRunning = false;
  }
}

/**
 * Attach cached AI intel to an array of aircraft and queue up to `maxNew`
 * uncached ones for background identification. Never waits for the model:
 * newly identified aircraft carry `.aiIntel` from the next poll on.
 */
// Background identifications per UTC day when only Gemini is available: its free
// tier has a small daily quota shared with the threat analysis, and up to
// 10 identifications/min would use it up and leave the analysis failing (429).
// No cap with a self-hosted Ollama.
const GEMINI_DAILY_BUDGET = () => {
  const v = parseInt(process.env.AI_INTEL_DAILY_BUDGET, 10);
  return Number.isFinite(v) && v >= 0 ? v : 200;   // 0 disables background identification
};
let budget = { day: '', used: 0 };
function backgroundBudgetLeft() {
  if (hasProvider('ollama')) return Infinity;
  const day = new Date().toISOString().slice(0, 10);
  if (budget.day !== day) budget = { day, used: 0 };
  return GEMINI_DAILY_BUDGET() - budget.used;
}

export function enrichBatchWithIntel(aircraft, maxNew = 5) {
  if (!aiEnabled() || !aircraft?.length) return aircraft;
  const budgetLeft = backgroundBudgetLeft();

  let queued = 0;
  const enriched = aircraft.map(ac => {
    const cacheKey = keyOf(ac);
    if (!cacheKey) return ac;
    const cached = cachedEntry(cacheKey);
    if (cached) return cached.confidence !== 'FAILED' ? { ...ac, aiIntel: cached } : ac;
    if (queued < maxNew && queued < budgetLeft && !queue.has(cacheKey) && queue.size < MAX_QUEUE) {
      queue.set(cacheKey, {
        callsign: ac.callsign, icao24: ac.icao24, registration: ac.registration,
        aircraftType: ac.aircraftType, country: ac.country,
      });
      queued++;
      if (budgetLeft !== Infinity) budget.used++;
    }
    return ac;
  });

  if (queue.size > 0) runWorker().catch(err => console.error('[AircraftIntel] worker error:', err.message));
  return enriched;
}

/**
 * Look up cached intel for a specific entity (no API call).
 */
export function getCachedIntel(entityId) {
  const key = (entityId || '').toUpperCase().trim();
  const intel = intelCache.get(key) || null;
  // Older disk-cache entries may still carry the raw upstream error text
  if (intel?.confidence === 'FAILED') return { ...intel, error: 'Identification failed' };
  return intel;
}

/**
 * Get cache stats.
 */
export function getIntelCacheStats() {
  return { size: intelCache.size, max: MAX_CACHE, queued: queue.size, backgroundBudgetLeft: backgroundBudgetLeft() === Infinity ? null : backgroundBudgetLeft() };
}
