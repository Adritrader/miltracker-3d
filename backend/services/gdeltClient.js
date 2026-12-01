/**
 * gdeltClient.js — one polite queue for every GDELT API request in the process.
 *
 * GDELT asks for at most one request every 5 seconds per client and answers 429
 * ("Please limit requests to one every 5 seconds") otherwise. newsService and
 * conflictService used to fire ~90 queries per 10 minutes, up to 19 at once, so
 * most of them failed. Here requests run one at a time, ≥ GAP_MS apart, and a 429
 * pauses GDELT for COOLDOWN_MS (queued requests resolve to null meanwhile).
 */

import fetch from 'node-fetch';

const BASE = 'https://api.gdeltproject.org/api/v2';
const GAP_MS = 5_500;
const COOLDOWN_MS = 5 * 60_000;
const TIMEOUT_MS = 20_000;

let chain = Promise.resolve();
let lastRequestAt = 0;
let pausedUntil = 0;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * GET a GDELT v2 endpoint ("doc/doc" or "geo/geo") with the given query params.
 * Resolves to the parsed JSON, or null on any failure (logged once per failure).
 */
export function gdeltGet(endpoint, params, label = '') {
  const run = async () => {
    if (Date.now() < pausedUntil) return null;
    const wait = lastRequestAt + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    const url = `${BASE}/${endpoint}?${new URLSearchParams({ format: 'json', ...params })}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.status === 429) {
        pausedUntil = Date.now() + COOLDOWN_MS;
        console.warn(`[GDELT] 429 rate limited — pausing GDELT for ${COOLDOWN_MS / 60_000} min`);
        return null;
      }
      if (!res.ok) { console.warn(`[GDELT] HTTP ${res.status} for ${label || endpoint}`); return null; }
      const text = await res.text();
      // GDELT answers some query errors with 200 + plain text ("Your search contained…")
      try { return JSON.parse(text); } catch {
        console.warn(`[GDELT] non-JSON answer for ${label || endpoint}: ${text.slice(0, 120)}`);
        return null;
      }
    } catch (err) {
      console.warn(`[GDELT] ${label || endpoint}: ${err.message}`);
      return null;
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

/** For /api/status: whether GDELT is paused after a 429, and until when. */
export function getGdeltStatus() {
  return Date.now() < pausedUntil
    ? { status: 'rate_limited', until: new Date(pausedUntil).toISOString() }
    : { status: 'ok' };
}

/** Run several queries through the queue; returns the non-null results in order. */
export async function gdeltMany(endpoint, paramList, label = '') {
  const results = await Promise.all(paramList.map((params, i) => gdeltGet(endpoint, params, `${label} #${i + 1}`)));
  return results.filter(Boolean);
}
