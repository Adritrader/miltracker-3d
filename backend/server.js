// Must be the first import: services read process.env when their module loads
// (supabaseStore, stripeService…), before the rest of this file runs.
import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { fetchAircraft } from './services/opensky.js';
import { fetchShips } from './services/vesselFinder.js';
import { startAisLive, saveAisState, aisStatus } from './services/aisLive.js';
import { fetchGDELTNews, fetchNewsAPI, fetchRSSFeeds, geocodeNewsItem, getFeedHealth } from './services/newsService.js';
import { getGdeltStatus } from './services/gdeltClient.js';
import { analyzeThreats, analyzeLocalDanger, alertsFromNews, computeHotspots, probeGeminiModel } from './services/aiDanger.js';
import { aiEnabled, probeOllama, getAIStatus } from './services/llm.js';
import { classifyPending, classifierEnabled } from './services/newsClassifier.js';
import { headlineKey } from './services/textUtils.js';
import { loadCache, saveCache } from './services/diskCache.js';
import { fetchConflictEvents } from './services/conflictService.js';
import { recordSnapshot, getReplay, getTimeRange, saveHistory } from './services/positionTracker.js';
import { enrichWithCarrierOps } from './services/carrierAirWing.js';
import { getCameras, startCameraHealth, cameraSummary } from './services/cameraService.js';
import { maybeTweetAlert, tweetNow, tweetingStatus } from './services/twitterService.js';
import { archiveAlerts, snapshotPositions, upsertDailyStats, purgeOldSnapshots, isEnabled as supabaseEnabled, getEntityTrail, getRecentAlerts, getDailyStats, getActiveEntities, archiveConflicts, getRecentConflicts, archiveNews, getRecentNews, archiveAIInsight, getRecentInsights, analyticsFleetComposition, analyticsAircraftTypes, analyticsHourlyActivity, analyticsTopEntities, analyticsAltitudeDistribution, analyticsSpeedDistribution, analyticsConflictsByZone, analyticsConflictsByType, analyticsNewsBySource, analyticsAlertsBySeverity, analyticsOverview, subscribeNewsletter, getProfile, upsertProfile, findProfileIdByCustomer, listAuthUsers, supabaseClient, classifyDbError, checkDbHealth } from './services/supabaseStore.js';
import { identifyAircraft, enrichBatchWithIntel, getCachedIntel, getIntelCacheStats } from './services/aiAircraftIntel.js';
import { getAircraftPhoto } from './services/aircraftPhotos.js';
import { requirePro, attachViewer, isAdminEmail, forgetPlan, refreshPlan } from './services/access.js';
import { recordRegionActivity, getRegionActivity } from './services/regionActivity.js';
import { isStripeEnabled, createCheckoutSession, createPortalSession, constructWebhookEvent, planFromSubscription, listPaidSubscriptions } from './services/stripeService.js';


const ALLOWED_ORIGINS = (origin, cb) => {
  // Allow localhost (dev), Vercel deployments, and any domain set via env var
  // Own domains only. It used to accept ANY *.vercel.app / *.railway.app /
  // *.onrender.com origin, so anyone could host a clone of the site on top of
  // this backend. Preview deployments of this Vercel project look like
  // miltracker-3d-<hash>-adritraders-projects.vercel.app; add others through
  // ALLOWED_ORIGIN (comma-separated).
  const allowed = [
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
    /^https:\/\/(www\.)?livewar3d\.com$/,
    /^https:\/\/miltracker-3d(-[a-z0-9-]+)?-adritraders-projects\.vercel\.app$/,
    /^https:\/\/miltracker-3d\.vercel\.app$/,
  ];
  if (!origin) return cb(null, true); // server-to-server / curl
  // Support comma-separated list of extra allowed origins in env var
  const extraOrigins = (process.env.ALLOWED_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
  if (extraOrigins.includes(origin)) return cb(null, true);
  if (allowed.some(re => re.test(origin))) return cb(null, true);
  // In production AND dev, reject unknown origins — B-M7: explicit whitelist always enforced
  console.warn(`[CORS] Blocked origin: ${origin}`);
  return cb(new Error(`CORS: origin ${origin} not allowed`), false);
};

const app = express();
app.set('trust proxy', 1); // S4: respect X-Forwarded-For behind Railway proxy so rate-limiter uses real client IP
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: ALLOWED_ORIGINS, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 5e6, // 5 MB — prevents silent disconnects with large payloads (A5)
});

app.use(compression());
app.use(cors({ origin: ALLOWED_ORIGINS }));

// ── Stripe webhook needs raw body — register BEFORE express.json() ────────────
app.post('/api/stripe/webhook',
  express.raw({ type: 'application/json' }),
  async (req, res) => {
    const sig = req.headers['stripe-signature'];
    let event;
    try {
      event = constructWebhookEvent(req.body, sig);
    } catch (err) {
      console.error('[Stripe] Webhook signature invalid:', err.message);
      return res.status(400).send('Webhook Error: invalid signature');
    }

    const sub = event.data?.object;
    const userId = sub?.metadata?.supabase_user_id;

    try {
      switch (event.type) {
        case 'checkout.session.completed': {
          // sub here is the checkout.session; fetch the actual subscription
          if (sub.mode === 'subscription' && sub.subscription && userId) {
            // stripe_customer_id update happens via customer.subscription.updated below
            await upsertProfile(userId, { stripe_customer_id: sub.customer });
            forgetPlan(userId);
          }
          break;
        }
        case 'customer.subscription.created':
        case 'customer.subscription.updated': {
          const uid = sub.metadata?.supabase_user_id || userId;
          if (!uid) {
            // Look up profile by stripe_customer_id
            const data = { id: await findProfileIdByCustomer(sub.customer) };
            if (data?.id) {
              const fields = planFromSubscription(sub);
              await upsertProfile(data.id, {
                ...fields,
                stripe_subscription_id: sub.id,
                stripe_customer_id: sub.customer,
              });
              forgetPlan(data.id);
            }
          } else {
            const fields = planFromSubscription(sub);
            await upsertProfile(uid, {
              ...fields,
              stripe_subscription_id: sub.id,
              stripe_customer_id: sub.customer,
            });
            forgetPlan(uid);
          }
          break;
        }
        case 'customer.subscription.deleted': {
          const uid = sub.metadata?.supabase_user_id || userId;
          if (uid) {
            await upsertProfile(uid, {
              plan: 'free',
              subscription_status: 'canceled',
              stripe_subscription_id: sub.id,
            });
            forgetPlan(uid);
          } else {
            const data = { id: await findProfileIdByCustomer(sub.customer) };
            if (data?.id) {
              await upsertProfile(data.id, {
                plan: 'free',
                subscription_status: 'canceled',
                stripe_subscription_id: sub.id,
              });
              forgetPlan(data.id);
            }
          }
          break;
        }
        default:
          // Unhandled event type — ignore
      }
    } catch (err) {
      // Answer 5xx so Stripe retries (with backoff, up to 3 days). Replying 200
      // here silently dropped the plan change whenever Supabase had a blip.
      console.error('[Stripe] Webhook handler error:', err.message);
      return res.status(500).json({ error: 'Webhook handler failed' });
    }

    res.json({ received: true });
  }
);

app.use(express.json());
// F-L16: security headers — helmet with relaxed CSP compatible with Railway/Socket.io
app.use(helmet({
  contentSecurityPolicy: false,  // CSP managed on frontend (Vercel headers)
  crossOriginEmbedderPolicy: false, // required for CesiumJS WebGL
}));

// Rate limit REST endpoints — 120 req/min per IP
// Dashboard opens ≈13 analytics calls at once + live data polling ≈ 20 req burst
const apiLimiter = rateLimit({
  windowMs: 60_000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});
app.use('/api/', apiLimiter);

// Optional REST API key check — set REST_API_KEY env var to enforce. (S3)
// If not set the check is a no-op so existing deployments keep working.
// B-C1: warn on startup if running in production without a key set
app.use('/api/', (req, res, next) => {
  const secret = process.env.REST_API_KEY;
  if (!secret) return next();
  const provided = req.headers['x-api-key'];
  if (!provided || provided !== secret) {
    return res.status(401).json({ error: 'Unauthorized — missing or invalid X-Api-Key header.' });
  }
  next();
});

// ─── WebSocket change detection — avoid re-emitting identical data ───────────
const prevHash = { aircraft: '', ships: '', news: '', conflicts: '', danger: '' };
function hashArr(arr) {
  if (!arr || arr.length === 0) return '';
  // S3: use \x00 as field separator — printable chars like '|' can appear in callsigns/ids
  return arr.map(i =>
    [i.id || i.mmsi || '', i.lat ?? '', i.lon ?? '', Math.round(i.heading || i.track || 0), Math.round(i.altitudeFt || (i.altitude || 0) * 3.28)].join('\x00')
  ).join(',');
}
function hashDanger(zones, alerts) {
  const z = (zones || []).map(z => `${z.id || z.label || ''}:${z.recentReports ?? ''}`).join(',');
  // Severity/position included: an AI review can change them without changing ids
  const a = (alerts || []).map(a => `${a.id || ''}:${a.severity || ''}:${a.geocodedFrom || ''}`).join(',');
  return `${z}|${a}`;
}

// ─── Conflict/news persistent accumulating stores ────────────────────────────
// Events are ADDED (never replaced) and expire after 72h.
// This preserves the original firstSeenAt so "1m ago" is accurate.
const CONFLICT_TTL = 72 * 60 * 60_000;  // 72 hours in ms
const NEWS_TTL     = 72 * 60 * 60_000;

// Rebuild stores from disk cache (only keep non-expired events)
function buildStore(diskItems, ttl) {
  const now = Date.now();
  const store = new Map();
  for (const item of (diskItems || [])) {
    const ts = item.firstSeenAt || item.publishedAt;
    if (ts && now - new Date(ts).getTime() < ttl) {
      store.set(item.id, item);
    }
  }
  return store;
}

// One entry per story: the same AP/Reuters piece reaches GDELT from dozens of
// local outlets under different URLs (one live AP story showed up 10+ times).
function dedupeStoreByHeadline(store) {
  const seen = new Set();
  let removed = 0;
  for (const [id, item] of store) {
    const key = headlineKey(item.title);
    if (!key) continue;
    if (seen.has(key)) { store.delete(id); removed++; }
    else seen.add(key);
  }
  return removed;
}

const conflictStore = buildStore(loadCache('conflicts', []), CONFLICT_TTL);
const newsStore     = buildStore(loadCache('news',      []), NEWS_TTL);
const dupesOnLoad = dedupeStoreByHeadline(newsStore);
if (dupesOnLoad) console.log(`[News] Removed ${dupesOnLoad} syndicated duplicates from the cached store`);
// Items cached by an older version were geocoded with substring matching
// ("women" → Oman…): every news position comes from geocodeNewsItem, so redo it
let regeocoded = 0;
for (const [id, item] of newsStore) {
  if (item.geoPrecision) continue;
  newsStore.set(id, geocodeNewsItem({ ...item, lat: null, lon: null, geocodedFrom: undefined }));
  regeocoded++;
}
if (regeocoded) console.log(`[News] Re-geocoded ${regeocoded} cached items`);

// Load persisted AI insight (served immediately on connect, refreshed every ~30min)
let cachedAiInsight = loadCache('ai_insight', null);
// Minutes between global threat analyses. 30 keeps Gemini's free tier safe; with a
// self-hosted Ollama it can be lower (AI_ANALYSIS_INTERVAL_MIN=10).
const AI_COOLDOWN_MS = Math.max(5, parseInt(process.env.AI_ANALYSIS_INTERVAL_MIN, 10) || 30) * 60_000;
let lastAiCallAt = 0;   // epoch ms of last successful analysis
let aiHasRun = false;   // first run bypasses 'changed' requirement

// Merge fresh events into a store; returns { changed, items[] }
function mergeIntoStore(store, freshEvents, ttl, maxSize = Infinity) {
  const now = Date.now();
  const nowIso = new Date().toISOString();
  let changed = false;

  // Add events not yet seen — firstSeenAt = NOW (poll time) so articles added in
  // different polls get naturally different ages in the UI
  for (const ev of freshEvents) {
    if (!ev.id) continue;
    if (!store.has(ev.id)) {
      store.set(ev.id, { ...ev, firstSeenAt: nowIso });
      changed = true;
    }
  }

  // Expire events older than TTL — anchor on publishedAt (real article time) with firstSeenAt as fallback
  for (const [id, ev] of store.entries()) {
    const ts = ev.publishedAt || ev.firstSeenAt;
    if (!ts || now - new Date(ts).getTime() >= ttl) {
      store.delete(id);
      changed = true;
    }
  }

  const items = [...store.values()]
    .sort((a, b) => new Date(b.publishedAt || b.firstSeenAt || 0) - new Date(a.publishedAt || a.firstSeenAt || 0));
  // Enforce max store size — evict oldest entries beyond limit (B3/O15)
  if (isFinite(maxSize) && store.size > maxSize) {
    for (const item of items.slice(maxSize)) {
      store.delete(item.id);
    }
    changed = true;
    return { changed, items: items.slice(0, maxSize) };
  }
  return { changed, items };
}

// ─── In-memory cache (pre-loaded from disk so first connect serves real data)
let cache = {
  aircraft:           loadCache('aircraft',  []),
  ships:              loadCache('ships',     []),
  news:               [...newsStore.values()].sort((a,b) => new Date(b.publishedAt||b.firstSeenAt||0) - new Date(a.publishedAt||a.firstSeenAt||0)),
  conflicts:          [...conflictStore.values()].sort((a,b) => new Date(b.publishedAt||b.firstSeenAt||0) - new Date(a.publishedAt||a.firstSeenAt||0)),
  alerts:             [],
  hotspots:           [],
  dangerZones:        [],
  lastAircraftUpdate: null,
  lastShipUpdate:     null,
  lastNewsUpdate:     null,
  lastConflictUpdate: null,
};

// ─── REST endpoints ──────────────────────────────────────────────────────────
app.get('/api/status', async (req, res) => {
  const firmsCount = cache.conflicts.filter(c => c.source === 'NASA FIRMS').length;
  res.json({
    status: 'online',
    clients: io.engine.clientsCount,
    aircraft: cache.aircraft.length,
    ships: cache.ships.length,
    news: cache.news.length,
    conflicts: cache.conflicts.length - firmsCount,
    firms: firmsCount,
    alerts: cache.alerts.length,
    lastAircraftUpdate: cache.lastAircraftUpdate,
    lastShipUpdate: cache.lastShipUpdate,
    lastNewsUpdate: cache.lastNewsUpdate,
    lastConflictUpdate: cache.lastConflictUpdate,
    version: process.env.npm_package_version || '2.1.0',
    // Which commit is deployed (Railway sets this) — answers "is the fix live?"
    commit: (process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 7) || undefined,
    database: await checkDbHealth(),
    ai: { ...getAIStatus(), newsReview: classifierEnabled() },
    sources: { rss: getFeedHealth(), gdelt: getGdeltStatus(), cameras: cameraSummary(), ais: aisStatus() },
    x: tweetingStatus(),   // 'on' only on Railway (or ALLOW_TWEETS=1)
  });
});

app.get('/api/aircraft', (req, res) => res.json(cache.aircraft));
app.get('/api/ships',    (req, res) => res.json(cache.ships));
app.get('/api/news',     (req, res) => res.json(cache.news));
app.get('/api/alerts',   (req, res) => res.json(cache.alerts));
app.get('/api/hotspots', (req, res) => res.json(cache.hotspots));
app.get('/api/conflicts',(req, res) => res.json(cache.conflicts));
// Pro only (checked on the server — it used to be hidden only in the browser)
app.get('/api/cameras', requirePro, (req, res) => res.json(getCameras()));
// Timeline replay (Pro): last hour of positions in the compact format of
// positionTracker.js — gzip by the compression middleware (~9 MB → well under 1 MB)
app.get('/api/timeline', requirePro, (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ ...getReplay(), range: getTimeRange() });
});

// ─── AI Aircraft Intel endpoint ──────────────────────────────────────────────
// On-demand identification: /api/aircraft/intel?callsign=CONDR31&icao24=ae1234&type=B2
// B-C5: validate all user-supplied query params before passing to Gemini
const RE_CALLSIGN = /^[A-Z0-9 _-]{2,10}$/i;
const RE_ICAO24   = /^[0-9a-f]{6}$/i;
const RE_REG      = /^[A-Z0-9-]{2,12}$/i;
const RE_TYPE     = /^[A-Z0-9/-]{2,10}$/i;
const RE_COUNTRY  = /^[A-Za-z ]{2,50}$/;

app.get('/api/aircraft/intel', requirePro, async (req, res) => {
  let { callsign, icao24, registration, type: aircraftType, country } = req.query;
  if (!callsign && !icao24 && !registration) {
    return res.status(400).json({ error: 'Provide at least one of: callsign, icao24, registration' });
  }
  // Sanitize — reject anything that doesn't match expected patterns
  if (callsign     && !RE_CALLSIGN.test(callsign))     return res.status(400).json({ error: 'Invalid callsign format' });
  if (icao24       && !RE_ICAO24.test(icao24))         return res.status(400).json({ error: 'Invalid icao24 format (6 hex chars)' });
  if (registration && !RE_REG.test(registration))      return res.status(400).json({ error: 'Invalid registration format' });
  if (aircraftType && !RE_TYPE.test(aircraftType))     aircraftType = undefined; // silently drop unknown type
  if (country      && !RE_COUNTRY.test(country))       country = undefined;
  // Normalize to uppercase where applicable
  if (callsign)     callsign     = callsign.toUpperCase().trim();
  if (icao24)       icao24       = icao24.toLowerCase().trim();
  if (registration) registration = registration.toUpperCase().trim();
  try {
    const intel = await identifyAircraft({ callsign, icao24, registration, aircraftType, country }, { interactive: true });
    res.json(intel || { confidence: 'UNAVAILABLE', reason: 'AI provider not configured, busy or rate limited' });
  } catch (err) {
    console.error('[AircraftIntel] REST error:', err.message);
    res.status(500).json({ error: 'Failed to identify aircraft' });
  }
});

// Photo of the specific airframe (Planespotters): /api/aircraft/photo/:icao24
app.get('/api/aircraft/photo/:icao24', async (req, res) => {
  const hex = String(req.params.icao24 || '').toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(hex)) return res.status(400).json({ error: 'Invalid icao24 format (6 hex chars)' });
  try {
    const photo = await getAircraftPhoto(hex);
    res.set('Cache-Control', 'public, max-age=86400');
    res.json({ photo });
  } catch (err) {
    console.warn('[AircraftPhoto] lookup failed:', err.message);
    res.json({ photo: null }); // graceful degradation — client falls back to the type photo
  }
});

// Cached intel lookup (no API call): /api/aircraft/intel/cached/:id
app.get('/api/aircraft/intel/cached/:id', requirePro, (req, res) => {
  const intel = getCachedIntel(req.params.id);
  res.json(intel || { confidence: 'NOT_CACHED' });
});

// Intel cache stats
app.get('/api/aircraft/intel/stats', (req, res) => {
  res.json(getIntelCacheStats());
});

// Military air activity per hotspot region vs. the same hour yesterday
app.get('/api/activity/regions', (req, res) => {
  res.set('Cache-Control', 'public, max-age=120');
  res.json(getRegionActivity());
});

// ─── History endpoints (Supabase) ────────────────────────────────────────────

// Supabase unreachable (project paused/deleted, DNS or network failure) or not
// initialised (tables missing) is an outage, not a bug in the request: answer
// 503 + a stable code so the dashboard can show "history unavailable".
function sendHistoryError(res, err, message) {
  const kind = classifyDbError(err);
  if (kind === 'unreachable')    return res.status(503).json({ error: 'Historical database unavailable', code: 'DB_UNAVAILABLE' });
  if (kind === 'schema_missing') return res.status(503).json({ error: 'Historical database not initialised', code: 'DB_SCHEMA_MISSING' });
  res.status(500).json({ error: message });
}

// Entity trail — e.g. /api/history/trail/a4b7c2?hours=24
app.get('/api/history/trail/:entityId', attachViewer, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  // B-C5: validate entityId to prevent injection via Supabase RPC
  const entityId = req.params.entityId;
  if (!entityId || !/^[a-zA-Z0-9_:.-]{1,64}$/.test(entityId)) {
    return res.status(400).json({ error: 'Invalid entityId' });
  }
  try {
    // Free: the 6 h flight profile on the aircraft card; Pro: up to 14 days
    const hours = Math.min(Math.max(parseInt(req.query.hours) || 24, 1), req.isPro ? 336 : 6);
    const data = await getEntityTrail(req.params.entityId, hours);
    res.json(data);
  } catch (err) {
    console.error('[History] trail error:', err.message);
    sendHistoryError(res, err, 'Failed to fetch trail history');
  }
});

// Recent alerts — e.g. /api/history/alerts?hours=48&severity=critical
app.get('/api/history/alerts', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const hours = Math.min(Math.max(parseInt(req.query.hours) || 48, 1), 336);
    const severity = ['critical','high','medium','low'].includes(req.query.severity) ? req.query.severity : null;
    const limit = Math.min(parseInt(req.query.limit) || 200, 1000);
    const data = await getRecentAlerts(hours, severity, limit);
    res.json(data);
  } catch (err) {
    console.error('[History] alerts error:', err.message);
    sendHistoryError(res, err, 'Failed to fetch alert history');
  }
});

// Daily stats — e.g. /api/history/stats?days=14
app.get('/api/history/stats', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const days = Math.min(Math.max(parseInt(req.query.days) || 14, 1), 90);
    const data = await getDailyStats(days);
    res.json(data);
  } catch (err) {
    console.error('[History] stats error:', err.message);
    sendHistoryError(res, err, 'Failed to fetch daily stats');
  }
});

// Active entities — e.g. /api/history/entities?type=aircraft&hours=24
app.get('/api/history/entities', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const type = ['aircraft','ship'].includes(req.query.type) ? req.query.type : 'aircraft';
    const hours = Math.min(Math.max(parseInt(req.query.hours) || 24, 1), 336);
    const data = await getActiveEntities(type, hours);
    res.json(data);
  } catch (err) {
    console.error('[History] entities error:', err.message);
    sendHistoryError(res, err, 'Failed to fetch entity list');
  }
});

// Conflict events — e.g. /api/history/conflicts?hours=48&source=NASA%20FIRMS
app.get('/api/history/conflicts', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const hours = Math.min(Math.max(parseInt(req.query.hours) || 48, 1), 336);
    const source = req.query.source || null;
    const data = await getRecentConflicts(hours, source, 500);
    res.json(data);
  } catch (err) {
    console.error('[History] conflicts error:', err.message);
    sendHistoryError(res, err, 'Failed to fetch conflict history');
  }
});

// News archive — e.g. /api/history/news?hours=48&source=BBC%20World
app.get('/api/history/news', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const hours = Math.min(Math.max(parseInt(req.query.hours) || 48, 1), 336);
    const source = req.query.source || null;
    const data = await getRecentNews(hours, source, 200);
    res.json(data);
  } catch (err) {
    console.error('[History] news error:', err.message);
    sendHistoryError(res, err, 'Failed to fetch news history');
  }
});

// AI Insights — e.g. /api/history/insights?limit=10
app.get('/api/history/insights', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
    const data = await getRecentInsights(limit);
    res.json(data);
  } catch (err) {
    console.error('[History] insights error:', err.message);
    sendHistoryError(res, err, 'Failed to fetch AI insights');
  }
});

// ─── Analytics endpoints (Supabase RPC) ──────────────────────────────────────

const parseHours = (val, def, max = 336) => Math.min(Math.max(parseInt(val) || def, 1), max);

// Dashboard overview in one call: unique aircraft/ships, per-hour activity,
// countries (ICAO address block when the feed has none), types, most-seen
// aircraft and how far back history goes — /api/analytics/overview?hours=24
app.get('/api/analytics/overview', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.status(503).json({ error: 'Historical database unavailable', code: 'DB_UNAVAILABLE' });
  try {
    res.json(await analyticsOverview(parseHours(req.query.hours, 24)));
  } catch (err) {
    console.error('[Analytics] overview error:', err.message); sendHistoryError(res, err, 'Failed to load analytics');
  }
});

// A) Fleet composition — /api/analytics/fleet?hours=24
app.get('/api/analytics/fleet', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const data = await analyticsFleetComposition(parseHours(req.query.hours, 24));
    res.json(data);
  } catch (err) {
    console.error('[Analytics] fleet error:', err.message); sendHistoryError(res, err, 'Failed to load analytics');
  }
});

// B) Aircraft types — /api/analytics/aircraft-types?hours=24
app.get('/api/analytics/aircraft-types', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const data = await analyticsAircraftTypes(parseHours(req.query.hours, 24));
    res.json(data);
  } catch (err) {
    console.error('[Analytics] aircraft-types error:', err.message); sendHistoryError(res, err, 'Failed to load analytics');
  }
});

// C) Hourly activity — /api/analytics/hourly-activity?hours=48
app.get('/api/analytics/hourly-activity', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const data = await analyticsHourlyActivity(parseHours(req.query.hours, 48));
    res.json(data);
  } catch (err) {
    console.error('[Analytics] hourly-activity error:', err.message); sendHistoryError(res, err, 'Failed to load analytics');
  }
});

// D) Top entities — /api/analytics/top-entities?hours=24&limit=50
app.get('/api/analytics/top-entities', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const hours = parseHours(req.query.hours, 24);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 200);
    const data = await analyticsTopEntities(hours, limit);
    res.json(data);
  } catch (err) {
    console.error('[Analytics] top-entities error:', err.message); sendHistoryError(res, err, 'Failed to load analytics');
  }
});

// E) Altitude distribution — /api/analytics/altitude?hours=24
app.get('/api/analytics/altitude', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const data = await analyticsAltitudeDistribution(parseHours(req.query.hours, 24));
    res.json(data);
  } catch (err) {
    console.error('[Analytics] altitude error:', err.message); sendHistoryError(res, err, 'Failed to load analytics');
  }
});

// F) Speed distribution — /api/analytics/speed?hours=24
app.get('/api/analytics/speed', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const data = await analyticsSpeedDistribution(parseHours(req.query.hours, 24));
    res.json(data);
  } catch (err) {
    console.error('[Analytics] speed error:', err.message); sendHistoryError(res, err, 'Failed to load analytics');
  }
});

// G) Conflicts by zone — /api/analytics/conflicts-by-zone?hours=72
app.get('/api/analytics/conflicts-by-zone', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const data = await analyticsConflictsByZone(parseHours(req.query.hours, 72));
    res.json(data);
  } catch (err) {
    console.error('[Analytics] conflicts-by-zone error:', err.message); sendHistoryError(res, err, 'Failed to load analytics');
  }
});

// H) Conflicts by type — /api/analytics/conflicts-by-type?hours=72
app.get('/api/analytics/conflicts-by-type', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const data = await analyticsConflictsByType(parseHours(req.query.hours, 72));
    res.json(data);
  } catch (err) {
    console.error('[Analytics] conflicts-by-type error:', err.message); sendHistoryError(res, err, 'Failed to load analytics');
  }
});

// I) News by source — /api/analytics/news-by-source?hours=72
app.get('/api/analytics/news-by-source', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const data = await analyticsNewsBySource(parseHours(req.query.hours, 72));
    res.json(data);
  } catch (err) {
    console.error('[Analytics] news-by-source error:', err.message); sendHistoryError(res, err, 'Failed to load analytics');
  }
});

// J) Alerts by severity — /api/analytics/alerts-by-severity?hours=72
app.get('/api/analytics/alerts-by-severity', requirePro, async (req, res) => {
  if (!supabaseEnabled()) return res.json([]);
  try {
    const data = await analyticsAlertsBySeverity(parseHours(req.query.hours, 72));
    res.json(data);
  } catch (err) {
    console.error('[Analytics] alerts-by-severity error:', err.message); sendHistoryError(res, err, 'Failed to load analytics');
  }
});

// ─── Admin: manual tweet trigger ─────────────────────────────────────────────
app.post('/api/admin/tweet', async (req, res) => {
  const secret = req.headers['x-admin-secret'];
  if (!secret || secret !== process.env.ADMIN_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    // Pick most recent critical alert, or post a generic launch tweet
    const alert = cache.alerts.find(a => a.severity === 'critical') || null;
    await tweetNow(alert);
    res.json({ ok: true, tweeted: alert?.title || 'Generic launch tweet' });
  } catch (err) {
    console.error('[Admin] tweet error:', err.message);
    res.status(500).json({ error: 'Failed to post tweet' });
  }
});

// ─── reCAPTCHA v2 server-side verification ───────────────────────────────────
app.post('/api/auth/verify-recaptcha', async (req, res) => {
  const { token } = req.body || {};
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ error: 'Missing reCAPTCHA token.' });
  }

  const secret = process.env.RECAPTCHA_SECRET_KEY;
  if (!secret) {
    // No secret configured — dev mode, allow through
    console.warn('[reCAPTCHA] RECAPTCHA_SECRET_KEY not set — skipping verification (dev mode).');
    return res.json({ valid: true });
  }

  try {
    const response = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `secret=${encodeURIComponent(secret)}&response=${encodeURIComponent(token)}`,
    });
    const data = await response.json();
    res.json({ valid: data.success === true });
  } catch (err) {
    console.error('[reCAPTCHA] verify error:', err.message);
    res.status(500).json({ error: 'reCAPTCHA verification service unavailable.' });
  }
});

// ─── Newsletter subscription ─────────────────────────────────────────────────
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
app.post('/api/newsletter/subscribe', async (req, res) => {
  const { email } = req.body || {};
  if (!email || typeof email !== 'string' || !EMAIL_PATTERN.test(email.trim())) {
    return res.status(400).json({ error: 'Invalid email address' });
  }
  if (!supabaseEnabled()) {
    // Gracefully accept even when DB is not wired — log for later import
    console.warn('[Newsletter] subscription received but no database is configured — it was NOT stored');
    return res.json({ ok: true });
  }
  try {
    await subscribeNewsletter(email.trim().toLowerCase());
    res.json({ ok: true });
  } catch (err) {
    // DB error (e.g. table not yet created) — log and accept gracefully
    console.error('[Newsletter] subscribe error:', err.message); // no email in logs (PII)
    res.json({ ok: true }); // don't surface DB errors to users
  }
});

// ─── User profile ─────────────────────────────────────────────────────────────
// Requires valid Supabase JWT in Authorization header (issued by supabase.auth)
async function requireAuth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  if (!supabaseEnabled() || !supabaseClient) return res.status(503).json({ error: 'Auth not configured' });
  const { data: authData, error: authErr } = await supabaseClient.auth.getUser(token);
  if (authErr || !authData?.user) return res.status(401).json({ error: 'Invalid token' });
  req.user = authData.user;
  next();
}

// isAdminEmail (permanent Pro, server-side ADMIN_EMAILS) lives in services/access.js

app.get('/api/profile', requireAuth, async (req, res) => {
  const isAdmin = isAdminEmail(req.user.email);
  // Re-check the plan on every profile load (login, account panel): a paying
  // customer whose profile row is missing gets it restored from Stripe here
  const isPro = await refreshPlan(req.user).catch(() => false);
  try {
    const profile = await getProfile(req.user.id);
    res.json({ ...profile, email: req.user.email, isAdmin, isPro });
  } catch (err) {
    // Profile row may not exist yet (pre-migration users) — return default
    if (err.message?.includes('No rows')) {
      return res.json({ id: req.user.id, plan: 'free', email: req.user.email, isAdmin, isPro });
    }
    console.error('[Profile] get error:', err.message);
    res.status(500).json({ error: 'Failed to fetch profile', isAdmin, isPro });
  }
});

// ─── Stripe checkout — create a Checkout Session ─────────────────────────────
app.post('/api/stripe/checkout', requireAuth, async (req, res) => {
  if (!isStripeEnabled()) return res.status(503).json({ error: 'Payments not configured' });
  const { priceId } = req.body || {};
  const allowed = [process.env.STRIPE_PRICE_MONTHLY, process.env.STRIPE_PRICE_ANNUAL].filter(Boolean);
  if (!priceId || !allowed.includes(priceId)) {
    return res.status(400).json({ error: 'Invalid price ID' });
  }
  try {
    // Already paying (possibly under an older account with the same email)?
    // Restore Pro instead of opening a second subscription.
    if (await refreshPlan(req.user)) {
      return res.status(409).json({ error: 'You already have an active Pro subscription', code: 'ALREADY_SUBSCRIBED' });
    }
    let profile;
    try { profile = await getProfile(req.user.id); } catch { profile = {}; }
    const origin = req.headers.origin || process.env.FRONTEND_URL || 'http://localhost:5173';
    const { url, customerId } = await createCheckoutSession({
      userId:             req.user.id,
      email:              req.user.email,
      priceId,
      existingCustomerId: profile.stripe_customer_id || null,
      // Stripe fills in {CHECKOUT_SESSION_ID}; the frontend uses it as the GA4
      // purchase transaction_id so a reload never counts a sale twice
      successUrl:         `${origin}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl:          `${origin}/?checkout=cancel`,
    });
    // Pre-save customer ID so webhook has it even before checkout completes
    if (customerId && (!profile.stripe_customer_id || profile.stripe_customer_id !== customerId)) {
      await upsertProfile(req.user.id, { stripe_customer_id: customerId }).catch(() => {});
    }
    res.json({ url });
  } catch (err) {
    console.error('[Stripe] checkout error:', err.message);
    res.status(500).json({ error: 'Failed to create checkout session' });
  }
});

// ─── Admin: paying subscribers and whether their account has Pro ─────────────
// For each paid Stripe subscription: does a LiveWar3D account with that email
// exist in this Supabase project, and does it have Pro? Customers without an
// account (signed up in the previous project) must register again with the
// same email; Pro is then restored on login (services/access.js).
app.get('/api/admin/subscribers', requireAuth, async (req, res) => {
  if (!isAdminEmail(req.user.email)) return res.status(403).json({ error: 'Admins only' });
  if (!isStripeEnabled()) return res.status(503).json({ error: 'Payments not configured' });
  try {
    const [subs, users] = await Promise.all([listPaidSubscriptions(), listAuthUsers()]);
    const byEmail = new Map(users.filter(u => u.email).map(u => [u.email.toLowerCase(), u]));
    const rows = [];
    for (const s of subs) {
      const u = s.email ? byEmail.get(s.email.toLowerCase()) : null;
      let profilePro = false;
      if (u) { try { const p = await getProfile(u.id); profilePro = p?.plan === 'pro'; } catch { /* no row */ } }
      rows.push({
        email: s.email, status: s.status, interval: s.interval, amount: s.amount, currency: s.currency,
        periodEnd: s.periodEnd, cancelAtPeriodEnd: s.cancelAtPeriodEnd,
        hasAccount: !!u, emailVerified: !!(u?.email_confirmed_at || u?.confirmed_at),
        profilePro, linkedToAccount: !!u && s.linkedUserId === u.id,
      });
    }
    res.set('Cache-Control', 'private, no-store');
    res.json({
      paidSubscriptions: rows.length,
      withPro: rows.filter(r => r.profilePro).length,
      withoutAccount: rows.filter(r => !r.hasAccount).length,
      rows,
    });
  } catch (err) {
    console.error('[Admin] subscribers error:', err.message);
    res.status(500).json({ error: 'Failed to build the report' });
  }
});

// ─── Stripe portal — let users manage their subscription ─────────────────────
app.post('/api/stripe/portal', requireAuth, async (req, res) => {
  if (!isStripeEnabled()) return res.status(503).json({ error: 'Payments not configured' });
  try {
    let profile;
    try { profile = await getProfile(req.user.id); } catch { profile = {}; }
    if (!profile.stripe_customer_id) {
      return res.status(400).json({ error: 'No active subscription found' });
    }
    const origin = req.headers.origin || process.env.FRONTEND_URL || 'http://localhost:5173';
    const url = await createPortalSession({
      customerId: profile.stripe_customer_id,
      returnUrl:  `${origin}/`,
    });
    res.json({ url });
  } catch (err) {
    console.error('[Stripe] portal error:', err.message);
    res.status(500).json({ error: 'Failed to open billing portal' });
  }
});

// ─── Aircraft polling (every 15 seconds) ────────────────────────────────────
async function pollAircraft() {
  const pollStartedAt = Date.now();
  try {
    const raw = await fetchAircraft();
    // Enrich with carrier air wing detection
    let aircraft = enrichWithCarrierOps(raw, cache.ships);
    const carrierCount = aircraft.filter(a => a.carrierOps).length;
    if (carrierCount > 0) console.log(`[Carrier] ${carrierCount} aircraft tagged with carrier ops`);

    // Identify up to 5 unknown aircraft per poll in the background (never awaited:
    // positions must not wait for a model). The result is NOT attached to the
    // broadcast — it is a Pro feature, served on demand by /api/aircraft/intel.
    enrichBatchWithIntel(aircraft, 5);

    cache.aircraft = aircraft;
    cache.lastAircraftUpdate = new Date().toISOString();

    // Refresh danger zones (static — no alert generation from positions)
    const zones = analyzeLocalDanger(aircraft, cache.ships, cache.news);
    cache.dangerZones = zones.dangerZones;

    // Record position snapshot for timeline replay
    recordSnapshot(aircraft, cache.ships);

    // Supabase: sample positions every 10 min + daily stats
    snapshotPositions(aircraft, cache.ships).catch(err => console.error('[Supabase] snapshot failed:', err.message));
    upsertDailyStats({
      aircraftCount:  aircraft.length,
      shipCount:      cache.ships.length,
      alertCount:     cache.alerts.length,
      conflictCount:  cache.conflicts.length,
      newsCount:      cache.news.length,
      criticalAlerts: cache.alerts.filter(a => a.severity === 'critical').length,
    }).catch(err => console.error('[Supabase] upsertDailyStats failed:', err.message));

    const acHash = hashArr(aircraft);
    if (acHash !== prevHash.aircraft) {
      io.emit('aircraft_update', { aircraft, timestamp: cache.lastAircraftUpdate });
      prevHash.aircraft = acHash;
    }
    // Only emit danger_update when zones or alerts changed (P3)
    const dHash = hashDanger(cache.dangerZones, cache.alerts);
    if (dHash !== prevHash.danger) {
      io.emit('danger_update', { dangerZones: cache.dangerZones, alerts: cache.alerts, hotspots: cache.hotspots });
      prevHash.danger = dHash;
    }
    // Any aircraft normalised during THIS poll means live data (a fully cached
    // list keeps its old lastSeen). Checking only aircraft[0]
    // misreported a live poll as cached whenever /mil was down and the regional
    // feeds came first, which skipped the disk cache and the activity stats.
    const liveSource = aircraft.find(a => Date.parse(a.lastSeen) >= pollStartedAt)?.source;
    const isReal = !!liveSource;
    console.log(`[Aircraft] ${aircraft.length} aircraft emitted (${isReal ? `REAL – ${liveSource}` : 'CACHED – awaiting next cycle'})`);
    if (isReal) saveCache('aircraft', aircraft);
    // Activity stats count /mil aircraft only, so they need a fresh /mil result:
    // a poll with only regional feeds would log a false drop in military traffic.
    const MIL_FEEDS = ['adsb.lol', 'adsb.fi', 'airplanes.live'];
    const milFresh = aircraft.some(a => MIL_FEEDS.includes(a.source) && Date.parse(a.lastSeen) >= pollStartedAt);
    if (milFresh) recordRegionActivity(aircraft);
  } catch (err) {
    console.error('[Aircraft] Poll error:', err.message);
  }
}

// ─── Ships polling (every 60 seconds) ────────────────────────────────────────
async function pollShips() {
  try {
    const ships = await fetchShips();
    cache.ships = ships;
    cache.lastShipUpdate = new Date().toISOString();
    const shipHash = hashArr(ships);
    if (shipHash !== prevHash.ships) {
      io.emit('ship_update', { ships, timestamp: cache.lastShipUpdate });
      prevHash.ships = shipHash;
    }
    console.log(`[Ships] ${ships.length} vessels emitted`);
    if (ships.length > 0) saveCache('ships', ships);
  } catch (err) {
    console.error('[Ships] Poll error:', err.message);
  }
}

// ─── Conflict events polling (every 10 minutes) ─────────────────────────────
async function pollConflicts() {
  try {
    const freshEvents = await fetchConflictEvents();
    const { changed, items: conflicts } = mergeIntoStore(conflictStore, freshEvents, CONFLICT_TTL, 500);
    if (changed) {
      cache.conflicts = conflicts;
      cache.lastConflictUpdate = new Date().toISOString();
      io.emit('conflict_update', { conflicts, timestamp: cache.lastConflictUpdate });
      saveCache('conflicts', conflicts);
      // Supabase: archive conflict events
      archiveConflicts(conflicts).catch(err => console.error('[Archive] conflicts failed:', err.message));
      console.log(`[Conflicts] Store updated: ${conflicts.length} events total (${freshEvents.length} fetched)`);
    } else {
      console.log(`[Conflicts] No new events (${freshEvents.length} fetched, ${conflictStore.size} in store)`);
    }
  } catch (err) {
    console.error('[Conflicts] Poll error:', err.message);
  }
}

// ─── Alerts (derived from news) ──────────────────────────────────────────────
function emitDangerIfChanged() {
  // Only emit danger_update when alerts or zones actually changed (B11/P3)
  const dangerHash = hashDanger(cache.dangerZones, cache.alerts);
  if (dangerHash !== prevHash.danger) {
    io.emit('danger_update', { dangerZones: cache.dangerZones, alerts: cache.alerts, hotspots: cache.hotspots });
    prevHash.danger = dangerHash;
  }
}

function recomputeAlerts({ tweet = true, archive = true } = {}) {
  cache.alerts = alertsFromNews(cache.news, { aircraft: cache.aircraft, ships: cache.ships, conflicts: cache.conflicts });
  cache.hotspots = computeHotspots({ alerts: cache.alerts, aircraft: cache.aircraft, ships: cache.ships, conflicts: cache.conflicts });
  saveCache('alerts', cache.alerts);
  const critical = cache.alerts.filter(a => a.severity === 'critical').length;
  const reviewed = cache.alerts.filter(a => a.classifiedBy === 'ai').length;
  console.log(`[Alerts] ${cache.alerts.length} alerts (critical:${critical}, AI-reviewed:${reviewed}) | ${cache.hotspots.length} hotspots`);
  if (tweet) maybeTweetAlert(cache.alerts).catch(err => console.error('[Tweet] failed:', err.message));
  if (archive) archiveAlerts(cache.alerts).catch(err => console.error('[Archive] alerts failed:', err.message));
  emitDangerIfChanged();
}

// ─── News polling (every 5 minutes) ──────────────────────────────────────────
let newsPollRunning = false;
async function pollNews() {
  // setInterval-driven: skip a tick if the previous run (slow feeds + AI) is still going
  if (newsPollRunning) return;
  newsPollRunning = true;
  try {
    const [gdelt, newsapi, rss] = await Promise.allSettled([
      fetchGDELTNews(),
      fetchNewsAPI(),
      fetchRSSFeeds(),
    ]);
    const gdeltItems = gdelt.status === 'fulfilled' ? gdelt.value : [];
    const newsItems  = newsapi.status === 'fulfilled' ? newsapi.value : [];
    const rssItems   = rss.status   === 'fulfilled' ? rss.value   : [];
    console.log(`[News] GDELT:${gdeltItems.length} NewsAPI:${newsItems.length} RSS:${rssItems.length}`);

    // Geocode items that lack coordinates (NewsAPI/RSS often have null lat/lon).
    // RSS (named outlets) first, so a syndicated story keeps its best-known source.
    const merged = [...rssItems, ...gdeltItems, ...newsItems].map(geocodeNewsItem);
    const seenUrl   = new Set();
    // Story-level dedup across sources and against what is already stored: the
    // same wire story arrives from many outlets with different URLs
    const seenStory = new Set([...newsStore.values()].map(n => headlineKey(n.title)).filter(Boolean));
    let syndicated = 0;
    const freshNews = merged.filter(n => {
      // URL dedup
      if (n.url && seenUrl.has(n.url)) return false;
      if (n.url) seenUrl.add(n.url);
      const story = headlineKey(n.title);
      if (story) {
        if (seenStory.has(story)) { if (!newsStore.has(n.id)) syndicated++; return false; }
        seenStory.add(story);
      }
      const key = n.url || n.title;
      if (!key) return false;
      if (!n.id) n.id = `news-${encodeURIComponent(key).slice(0, 80)}`;
      return true;
    }).slice(0, 200);
    if (syndicated) console.log(`[News] Skipped ${syndicated} syndicated copies of stories already listed`);

    // Merge into persistent store — only add new items, preserve firstSeenAt
    const { changed, items: news } = mergeIntoStore(newsStore, freshNews, NEWS_TTL, 200);
    if (changed) {
      cache.news = news.slice(0, 100);
      cache.lastNewsUpdate = new Date().toISOString();
      saveCache('news', cache.news);
      archiveNews(cache.news).catch(err => console.error('[Archive] news failed:', err.message));
      io.emit('news_update', { news: cache.news, timestamp: cache.lastNewsUpdate });
      console.log(`[News] Store updated: ${cache.news.length} items total`);

      // Re-compute alerts only when news changed — avoids unnecessary CPU + network (B11/O17).
      // With AI review enabled, the map updates now with the keyword rules and
      // tweets wait for the reviewed result, so a false "critical" is never tweeted.
      const review = classifierEnabled();
      recomputeAlerts({ tweet: !review });
      if (review) {
        classifyPending(cache.news)
          .then(() => recomputeAlerts({ tweet: true }))
          .catch(err => console.error('[NewsAI] review failed:', err.message));
      }
    } else {
      console.log(`[News] No new items (${freshNews.length} fetched, ${newsStore.size} in store)`);
    }
    emitDangerIfChanged();

    // AI analysis — first run doesn't require 'changed'; subsequent runs need changed news + cooldown
    const cooldownOk = (Date.now() - lastAiCallAt) >= AI_COOLDOWN_MS;
    const aiReady = aiEnabled()
      && cache.news.length > 0
      && (changed || !aiHasRun)
      && cooldownOk;

    if (aiReady) {
      try {
        console.log('[AI] Requesting threat analysis…');
        const aiInsights = await analyzeThreats(cache.news.slice(0, 15), cache.aircraft, cache.ships);
        if (aiInsights) {
          cachedAiInsight = aiInsights;
          lastAiCallAt = Date.now();
          aiHasRun = true;
          saveCache('ai_insight', aiInsights);
          io.emit('ai_insight', aiInsights);
          // Supabase: archive AI insight
          archiveAIInsight(aiInsights).catch(err => console.error('[Archive] ai_insight failed:', err.message));
          console.log(`[AI] Analysis complete — threat: ${aiInsights.threatLevel} (${aiInsights.source}/${aiInsights.model})`);
        }
      } catch (e) {
        console.error('[AI] Analysis error:', e.message);
        // Generic text only — raw provider errors (model names, quota details) stay in the log
        io.emit('ai_insight', { error: 'AI analysis temporarily unavailable', source: 'ai_error', timestamp: new Date().toISOString() });
        // Don't block retries — allow next poll to try again
        if (!aiHasRun) lastAiCallAt = 0;
      }
    } else if (aiEnabled() && !cooldownOk && lastAiCallAt > 0) {
      const waitMin = Math.ceil((AI_COOLDOWN_MS - (Date.now() - lastAiCallAt)) / 60000);
      console.log(`[AI] Cooldown active — next analysis in ~${waitMin}m`);
    }
  } catch (err) {
    console.error('[News] Poll error:', err.message);
  } finally {
    newsPollRunning = false;
  }
}

// ─── Socket.io events ────────────────────────────────────────────────────────
const SERVER_INFO = {
  // Field name kept for already-deployed clients; true with any AI provider (Ollama or Gemini)
  geminiEnabled: aiEnabled(),
  aiEnabled: aiEnabled(),
};

// Socket.io serves a public live-data stream (no per-user auth — data is free for
// anonymous visitors by design, see useRealTimeData.js). The only practical abuse
// guard is capping how much a single IP can consume: connection rate + concurrent sockets.
const socketIpConnections = new Map(); // ip -> open socket count
const socketIpAttempts    = new Map(); // ip -> recent *accepted* connection timestamps (last 60s)
// Both caps sized for real-world conditions: many legitimate users share one public IP
// (mobile carrier CGNAT, corporate/university NAT, VPN exit nodes), and the frontend
// auto-reconnects indefinitely (1-5s backoff) after any drop (redeploy, network blip,
// laptop sleep). These only need to catch gross abuse (scripted floods), not normal churn.
const MAX_SOCKETS_PER_IP   = 40;  // generous headroom for shared/CGNAT IPs
const MAX_CONNECTS_PER_MIN = 60;  // tolerates a full minute of 1s-interval auto-reconnect

function getSocketIp(socket) {
  const fwd = socket.handshake.headers['x-forwarded-for'];
  if (fwd) return fwd.split(',')[0].trim();
  return socket.handshake.address;
}

io.use((socket, next) => {
  const ip = getSocketIp(socket);
  const now = Date.now();

  // IMPORTANT: only count attempts that are actually let through. If a rejected
  // attempt were pushed here too, a client stuck auto-reconnecting every 1-5s would
  // keep the sliding window permanently full and never recover on its own — turning
  // one transient drop into a lockout that lasts until the process restarts.
  const attempts = (socketIpAttempts.get(ip) || []).filter(t => now - t < 60_000);
  if (attempts.length >= MAX_CONNECTS_PER_MIN) {
    socketIpAttempts.set(ip, attempts);
    return next(new Error('Too many connection attempts — please slow down.'));
  }

  const openCount = socketIpConnections.get(ip) || 0;
  if (openCount >= MAX_SOCKETS_PER_IP) {
    return next(new Error('Too many concurrent connections from this address.'));
  }

  attempts.push(now);
  socketIpAttempts.set(ip, attempts);
  next();
});

// Periodic sweep so socketIpAttempts doesn't grow unbounded with one-off IPs
setInterval(() => {
  const now = Date.now();
  for (const [ip, attempts] of socketIpAttempts) {
    const fresh = attempts.filter(t => now - t < 60_000);
    if (fresh.length === 0) socketIpAttempts.delete(ip);
    else socketIpAttempts.set(ip, fresh);
  }
}, 5 * 60_000).unref();

io.on('connection', (socket) => {
  const ip = getSocketIp(socket);
  socketIpConnections.set(ip, (socketIpConnections.get(ip) || 0) + 1);
  console.log(`[Socket] Client connected: ${socket.id} (${ip})`);

  // Per-socket rate limiting for client-initiated events

  // Inform client of server capabilities
  socket.emit('server_info', SERVER_INFO);

  // Send cached data immediately on connect
  socket.emit('aircraft_update', { aircraft: cache.aircraft, timestamp: cache.lastAircraftUpdate });
  socket.emit('ship_update',     { ships: cache.ships,       timestamp: cache.lastShipUpdate });
  socket.emit('news_update',     { news: cache.news,         timestamp: cache.lastNewsUpdate });
  socket.emit('conflict_update', { conflicts: cache.conflicts, timestamp: cache.lastConflictUpdate });
  socket.emit('danger_update',   { dangerZones: cache.dangerZones, alerts: cache.alerts, hotspots: cache.hotspots });
  // Serve persisted AI insight immediately — no need to wait for next Gemini poll
  if (cachedAiInsight) socket.emit('ai_insight', cachedAiInsight);

  socket.on('disconnect', () => {
    const n = (socketIpConnections.get(ip) || 1) - 1;
    if (n <= 0) socketIpConnections.delete(ip);
    else socketIpConnections.set(ip, n);
    console.log(`[Socket] Client disconnected: ${socket.id}`);
  });
});

// ─── Global error handler ────────────────────────────────────────────────────
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[Express] Unhandled error:', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

// ─── Start polling ────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => {
  console.log(`\n🛰️  LiveWar3D Backend running on port ${PORT}`);
  console.log(`   Aircraft polling: every 30 seconds (adsb.lol / adsb.fi / airplanes.live)`);
  console.log(`   Conflicts polling: every 10 minutes`);
  console.log(`   Ships polling:    every 60 seconds`);
  console.log(`   News polling:     every 5 minutes\n`);
  if (!process.env.REST_API_KEY && process.env.NODE_ENV === 'production') {
    console.warn('[Security] REST_API_KEY not set — REST endpoints are publicly accessible. Set this env var to restrict access.');
  }

  // Alerts from the cached news straight away — otherwise they stayed empty after a
  // restart until a poll brought a news item the store had not seen yet
  if (cache.news.length) recomputeAlerts({ tweet: false, archive: false });

  // Initial fetch (the AIS stream starts first: ships appear as reports arrive)
  startAisLive();
  pollAircraft();
  pollShips();
  pollNews();
  pollConflicts();

  // Probe AI providers on startup — logs which model is available (or why not).
  // Gemini: listModels only (no generateContent) — does NOT consume quota.
  console.log(`[AI] Providers: ${getAIStatus().providers.join(' → ') || 'none (rule-based only)'}; news review: ${classifierEnabled() ? 'on' : 'off'}`);
  probeOllama();
  startCameraHealth();
  if (process.env.GEMINI_API_KEY) probeGeminiModel(process.env.GEMINI_API_KEY);
  // If no cached insight, allow the analysis on the very first news poll (no stagger).
  // If an insight already exists from disk cache, stagger by 5 min to avoid quota burn on rapid redeploys.
  lastAiCallAt = cachedAiInsight
    ? Date.now() - AI_COOLDOWN_MS + 5 * 60_000  // allow after 5 min
    : 0;                                          // allow immediately

  // Intervals — use recursive setTimeout for pollShips to prevent overlap
  // if a fetch takes longer than the interval (B4)
  const scheduleAircraft = () => pollAircraft().finally(() => setTimeout(scheduleAircraft, 30_000));
  setTimeout(scheduleAircraft, 30_000); // recursive — prevents overlap if fetch > 30 s (A7)
  const scheduleShips = () => pollShips().finally(() => setTimeout(scheduleShips, 60_000));
  setTimeout(scheduleShips, 60_000);
  setInterval(pollNews,    5 * 60_000);
  setInterval(pollConflicts, 10 * 60_000);
  // Persist snapshot ring buffer to disk every 5 min so Railway redeploys retain history (A4)
  setInterval(saveHistory, 5 * 60_000);

  // Supabase: purge old snapshots on startup and daily
  if (supabaseEnabled()) {
    purgeOldSnapshots();
    setInterval(purgeOldSnapshots, 24 * 60 * 60_000);
  }
});

// ─── Graceful shutdown (SIGTERM from Railway redeploy, SIGINT from Ctrl-C) ──
// Without this, Railway kills the process mid-write corrupting disk caches.
async function shutdown(signal) {
  console.log(`[Server] ${signal} received — shutting down gracefully`);
  // Flush the timeline buffer (otherwise up to 5 min of replay history is lost per redeploy)
  try { saveHistory(); } catch (err) { console.error('[Server] history flush failed:', err.message); }
  try { saveAisState(); } catch (err) { console.error('[Server] AIS state flush failed:', err.message); }
  // Stop accepting new HTTP/WebSocket connections
  io.close(() => console.log('[Server] Socket.io closed'));
  httpServer.close(() => {
    console.log('[Server] HTTP server closed — exiting');
    process.exit(0);
  });
  // Force exit after 5 seconds in case open connections stall the close
  setTimeout(() => {
    console.warn('[Server] Force-exiting after 5s timeout');
    process.exit(1);
  }, 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));

