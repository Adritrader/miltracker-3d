/**
 * ga4.js — Google Analytics 4 figures for the admin panel (Traffic tab), read
 * with the GA4 Data API as a service account. No Google SDK: the access token
 * comes from a JWT signed here with the account's private key (RS256).
 *
 * Setup (see PLAN_MEJORAS.md → "Analítica de Google en /admin"):
 *   GA4_PROPERTY_ID          numeric property id (Admin → Property details), not the G-… id
 *   GA4_SERVICE_ACCOUNT_JSON the service account's JSON key, as is or base64-encoded
 *     or, instead of the JSON: GA4_CLIENT_EMAIL + GA4_PRIVATE_KEY (\n escaped)
 * The service account needs the Viewer role on the GA4 property.
 */

import { createSign } from 'node:crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://analyticsdata.googleapis.com/v1beta';
const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const CACHE_MS = 10 * 60_000;

// Events the site sends (frontend utils/track.js) that matter for the business
export const KEY_EVENTS = ['sign_up', 'login', 'open_pricing', 'begin_checkout', 'purchase', 'checkout_cancel',
  'select_content', 'watch_live', 'open_analytics', 'export_csv'];

function credentials() {
  let email = process.env.GA4_CLIENT_EMAIL || '';
  let key = process.env.GA4_PRIVATE_KEY || '';
  const raw = (process.env.GA4_SERVICE_ACCOUNT_JSON || '').trim();
  if (raw) {
    try {
      const json = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
      email = json.client_email || email;
      key = json.private_key || key;
    } catch {
      console.warn('[GA4] GA4_SERVICE_ACCOUNT_JSON is not valid JSON (or base64 JSON)');
    }
  }
  return { email, key: key.replace(/\\n/g, '\n') };
}

export function ga4Configured() {
  const { email, key } = credentials();
  return !!(process.env.GA4_PROPERTY_ID && email && key.includes('PRIVATE KEY'));
}

const b64url = (input) => Buffer.from(input).toString('base64url');

/** Signed JWT asking Google for a read-only Analytics token. Exported for tests. */
export function signedAssertion({ email, key }, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: email, scope: SCOPE, aud: TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${signer.sign(key).toString('base64url')}`;
}

let token = null;   // { value, exp }

async function accessToken() {
  if (token && Date.now() < token.exp - 60_000) return token.value;
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedAssertion(credentials()) }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) throw new Error(`Google sign-in failed: ${data.error_description || data.error || `HTTP ${r.status}`}`);
  token = { value: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return token.value;
}

async function call(method, body) {
  const r = await fetch(`${API}/properties/${process.env.GA4_PROPERTY_ID}:${method}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = data.error?.message || `HTTP ${r.status}`;
    throw new Error(r.status === 403 ? `No access to the GA4 property (${msg}) — add the service account as Viewer` : msg);
  }
  return data;
}

/** GA4 report rows → [{ dim0, dim1…, metric0, metric1… }] keyed by the given names. */
export function rowsOf(report, dims, metrics) {
  return (report?.rows || []).map(row => {
    const o = {};
    dims.forEach((d, i) => { o[d] = row.dimensionValues?.[i]?.value ?? ''; });
    metrics.forEach((m, i) => { o[m] = Number(row.metricValues?.[i]?.value) || 0; });
    return o;
  });
}

/** GA leaves out days without visits: put them back with zeros (between the first and last day returned). */
export function fillDays(rows) {
  if (rows.length < 2) return rows;
  const byDay = new Map(rows.map(r => [r.day, r]));
  const out = [];
  const d = new Date(rows[0].day + 'T00:00:00Z');
  const last = rows[rows.length - 1].day;
  while (out.length < 400) {
    const k = d.toISOString().slice(0, 10);
    out.push(byDay.get(k) || { day: k, users: 0, newUsers: 0, sessions: 0, pageViews: 0 });
    if (k >= last) break;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const METRICS = ['activeUsers', 'newUsers', 'sessions', 'screenPageViews', 'engagementRate', 'averageSessionDuration'];
const m = (names) => names.map(name => ({ name }));

const cache = new Map();   // days → { at, body }

/** Traffic for the last `days` days (7, 28 or 90), cached 10 minutes. */
export async function trafficReport(days = 28, { fresh = false } = {}) {
  const hit = cache.get(days);
  if (hit && !fresh && Date.now() - hit.at < CACHE_MS) return hit.body;
  const dateRanges = [{ startDate: `${days - 1}daysAgo`, endDate: 'today' }];
  const [batch, realtime] = await Promise.all([
    call('batchRunReports', {
      requests: [
        { dateRanges, metrics: m(METRICS) },                                                    // totals (unique users)
        { dateRanges, dimensions: [{ name: 'date' }], metrics: m(['activeUsers', 'newUsers', 'sessions', 'screenPageViews']),
          orderBys: [{ dimension: { dimensionName: 'date' } }] },
        { dateRanges, dimensions: [{ name: 'pagePath' }], metrics: m(['screenPageViews', 'activeUsers']),
          orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: 15 },
        { dateRanges, dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: m(['sessions', 'activeUsers']),
          orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 10 },
        { dateRanges, dimensions: [{ name: 'country' }], metrics: m(['activeUsers']),
          orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }], limit: 10 },
      ],
    }),
    call('runRealtimeReport', { metrics: m(['activeUsers']) }).catch(() => null),
  ]);
  // Events in a second batch (batchRunReports takes at most 5 requests)
  const events = await call('runReport', {
    dateRanges, dimensions: [{ name: 'eventName' }], metrics: m(['eventCount', 'totalUsers']),
    dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: KEY_EVENTS } } },
  });

  const [totals, byDate, pages, channels, countries] = batch.reports || [];
  const t = rowsOf(totals, [], METRICS)[0] || {};
  const body = {
    generatedAt: new Date().toISOString(),
    days,
    activeNow: realtime ? (rowsOf(realtime, [], ['activeUsers'])[0]?.activeUsers ?? 0) : null,
    totals: {
      users: t.activeUsers || 0,
      newUsers: t.newUsers || 0,
      sessions: t.sessions || 0,
      pageViews: t.screenPageViews || 0,
      engagementRate: Math.round((t.engagementRate || 0) * 1000) / 10,         // %
      avgSessionSec: Math.round(t.averageSessionDuration || 0),
    },
    byDate: fillDays(rowsOf(byDate, ['date'], ['activeUsers', 'newUsers', 'sessions', 'screenPageViews'])
      .map(r => ({ day: `${r.date.slice(0, 4)}-${r.date.slice(4, 6)}-${r.date.slice(6, 8)}`, users: r.activeUsers, newUsers: r.newUsers, sessions: r.sessions, pageViews: r.screenPageViews }))),
    pages: rowsOf(pages, ['path'], ['views', 'users']),
    channels: rowsOf(channels, ['channel'], ['sessions', 'users']),
    countries: rowsOf(countries, ['country'], ['users']),
    events: Object.fromEntries(rowsOf(events, ['name'], ['count', 'users']).map(e => [e.name, { count: e.count, users: e.users }])),
  };
  cache.set(days, { at: Date.now(), body });
  return body;
}
