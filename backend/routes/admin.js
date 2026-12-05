/**
 * routes/admin.js — the admin panel's API (/admin in the frontend) and the
 * public announcement bar.
 *
 * Every /api/admin route needs a logged-in user whose verified email is in
 * ADMIN_EMAILS (requireAdmin). POST /api/admin/tweet also accepts the
 * X-Admin-Secret header, as scripts used it before the panel existed.
 */

import express from 'express';
import { timingSafeEqual } from 'crypto';
import { requireAdmin, isAdminEmail, forgetPlan } from '../services/access.js';
import { isStripeEnabled, listSubscriptions, listPaidInvoices, listRefunds, listBalanceTransactions } from '../services/stripeService.js';
import {
  isEnabled as dbEnabled, listAuthUsers, listProfiles, getProfile, upsertProfile,
  countNewsletter, resendSignupConfirmation,
} from '../services/supabaseStore.js';
import {
  revenueSummary, userSummary, userRows, parseProChange, monthsAgoStart, financeSummary, monthlyValue,
  attentionItems, activityFeed,
} from '../services/adminStats.js';
import { planSource, profileIsPro } from '../services/plan.js';
import { getBanner, saveBanner, validateBanner, publicBanner } from '../services/siteBanner.js';
import { tweetNow, tweetingStatus, buildTweetText } from '../services/twitterService.js';
import { ga4Configured, trafficReport } from '../services/ga4.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTHS = 12;
const OVERVIEW_TTL_MS = 60_000;
const DAY = 86400_000;
const FINANCE_TTL_MS = 5 * 60_000;
const FINANCE_RANGES = { '30d': 30, '90d': 90, '12m': 365, all: null };
const ALL_MAX_DAYS = 3 * 366;

function secretMatches(given) {
  const expected = process.env.ADMIN_SECRET;
  if (!expected || typeof given !== 'string' || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Admin panel user, or a script that sends the X-Admin-Secret header. */
function adminOrSecret(req, res, next) {
  if (secretMatches(req.headers['x-admin-secret'])) return next();
  return requireAdmin(req, res, next);
}

const settled = (r) => (r.status === 'fulfilled' ? r.value : null);
const failure = (r) => (r.status === 'rejected' ? (r.reason?.message || 'Failed') : null);

export function createAdminRouter({ getAlerts = () => [], startedAt = new Date() } = {}) {
  const router = express.Router();
  let overviewCache = null;
  const financeCache = new Map();   // range → { at, body }

  // ── Public: announcement bar ──────────────────────────────────────────────
  router.get('/api/banner', async (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ banner: publicBanner(await getBanner()) });
  });

  // ── Overview: revenue (Stripe) + accounts (Supabase) ──────────────────────
  router.get('/api/admin/overview', requireAdmin, async (req, res) => {
    const now = Date.now();
    if (overviewCache && now - overviewCache.at < OVERVIEW_TTL_MS && req.query.fresh !== '1') {
      return res.json(overviewCache.body);
    }
    const since = monthsAgoStart(now, MONTHS);
    const [stripeRows, dbRows, newsletter] = await Promise.allSettled([
      isStripeEnabled()
        ? Promise.all([listSubscriptions(), listPaidInvoices(since), listRefunds(since)])
          .then(([subscriptions, invoices, refunds]) => ({ subscriptions, invoices, refunds }))
        : Promise.reject(new Error('Stripe is not configured')),
      dbEnabled()
        ? Promise.all([listAuthUsers(), listProfiles()]).then(([users, profiles]) => ({ users, profiles }))
        : Promise.reject(new Error('Database is not configured')),
      dbEnabled() ? countNewsletter() : Promise.reject(new Error('Database is not configured')),
    ]);
    for (const [name, r] of [['revenue', stripeRows], ['users', dbRows], ['newsletter', newsletter]]) {
      if (r.status === 'rejected') console.error(`[Admin] overview ${name}:`, r.reason?.message);
    }
    const s = settled(stripeRows) || { subscriptions: [], invoices: [], refunds: [] };
    const d = settled(dbRows);
    const body = {
      generatedAt: new Date(now).toISOString(),
      revenue: settled(stripeRows) ? revenueSummary({ ...s, now, months: MONTHS }) : null, revenueError: failure(stripeRows),
      users: d ? userSummary({ ...d, now }) : null, usersError: failure(dbRows),
      newsletter: settled(newsletter), newsletterError: failure(newsletter),
      attention: attentionItems({ subscriptions: s.subscriptions, users: d?.users || null, profiles: d?.profiles || [], now }),
      activity: activityFeed({ users: d?.users || [], ...s, now }),
    };
    overviewCache = { at: now, body };
    res.json(body);
  });

  // ── Users ─────────────────────────────────────────────────────────────────
  router.get('/api/admin/users', requireAdmin, async (req, res) => {
    try {
      const [users, profiles] = await Promise.all([listAuthUsers(), listProfiles()]);
      res.json(userRows({ users, profiles, query: String(req.query.q || '').slice(0, 200), isAdmin: isAdminEmail, limit: 2000 }));
    } catch (err) {
      console.error('[Admin] users error:', err.message);
      res.status(500).json({ error: 'Failed to load users' });
    }
  });

  // Grant (optionally for N days) or revoke Pro by hand
  router.post('/api/admin/users/:id/pro', requireAdmin, async (req, res) => {
    const { id } = req.params;
    if (!UUID.test(id)) return res.status(400).json({ error: 'Invalid user id' });
    const change = parseProChange(req.body);
    if (change.error) return res.status(400).json({ error: change.error });
    try {
      let profile = null;
      try { profile = await getProfile(id); } catch { /* no profile row yet */ }
      if (planSource(profile) === 'stripe') {
        return res.status(409).json({
          error: 'This user pays through Stripe: change or cancel the subscription in Stripe instead.',
          code: 'STRIPE_MANAGED',
        });
      }
      const fields = change.action === 'grant'
        ? {
          plan: 'pro', subscription_status: 'active', stripe_subscription_id: null,
          plan_expires_at: change.days ? new Date(Date.now() + change.days * DAY).toISOString() : null,
        }
        : { plan: 'free', subscription_status: 'inactive', plan_expires_at: null };
      const saved = await upsertProfile(id, fields);
      forgetPlan(id);
      overviewCache = null;
      console.log(`[Admin] ${change.action} Pro for user ${id}${change.days ? ` (${change.days} d)` : ''} by admin ${req.user.id}`);
      res.json({ ok: true, plan: profileIsPro(saved) ? 'pro' : 'free', expiresAt: saved?.plan_expires_at || null });
    } catch (err) {
      console.error('[Admin] plan change error:', err.message);
      res.status(500).json({ error: 'Failed to change the plan' });
    }
  });

  router.post('/api/admin/users/:id/resend-confirmation', requireAdmin, async (req, res) => {
    const { id } = req.params;
    if (!UUID.test(id)) return res.status(400).json({ error: 'Invalid user id' });
    try {
      const user = (await listAuthUsers()).find(u => u.id === id);
      if (!user?.email) return res.status(404).json({ error: 'User not found' });
      if (user.email_confirmed_at || user.confirmed_at) return res.status(409).json({ error: 'This email is already verified' });
      await resendSignupConfirmation(user.email);
      console.log(`[Admin] confirmation email re-sent to user ${id}`);
      res.json({ ok: true });
    } catch (err) {
      console.error('[Admin] resend confirmation error:', err.message);
      // Supabase limits re-sends per address (about one a minute)
      res.status(502).json({ error: err.message || 'Could not send the email' });
    }
  });

  // ── Paying subscribers vs accounts ────────────────────────────────────────
  // For each paid Stripe subscription: does an account with that email exist in
  // this Supabase project, and does it have Pro? Customers without an account
  // (signed up in the previous project) must register again with the same
  // email; Pro is then restored on login (services/access.js).
  // ── Finance: money per day from Stripe's balance ──────────────────────────
  router.get('/api/admin/finance', requireAdmin, async (req, res) => {
    if (!isStripeEnabled()) return res.status(503).json({ error: 'Payments not configured' });
    const range = Object.hasOwn(FINANCE_RANGES, req.query.range) ? req.query.range : '90d';
    const now = Date.now();
    const hit = financeCache.get(range);
    if (hit && now - hit.at < FINANCE_TTL_MS && req.query.fresh !== '1') return res.json(hit.body);
    try {
      const days = FINANCE_RANGES[range];
      const since = days ? new Date(new Date(now - (days - 1) * DAY).toISOString().slice(0, 10) + 'T00:00:00Z') : null;
      const [transactions, subscriptions] = await Promise.all([listBalanceTransactions(since), listSubscriptions()]);
      let start = since;
      if (!start) {
        // All time: from the first payment or subscription, at most ~3 years back
        const first = Math.min(now, ...transactions.map(t => Date.parse(t.created)), ...subscriptions.map(s => Date.parse(s.created)).filter(Number.isFinite));
        start = new Date(Math.max(first, now - ALL_MAX_DAYS * DAY));
      }
      const paying = subscriptions.filter(s => s.status === 'active' || s.status === 'past_due');
      const priceCurrency = paying[0]?.currency || 'usd';
      const mrr = paying.filter(s => !s.currency || s.currency === priceCurrency).reduce((t, s) => t + monthlyValue(s), 0);
      const body = {
        generatedAt: new Date(now).toISOString(),
        range,
        ...financeSummary({ transactions, subscriptions, start, now }),
        subscriptionsNow: { paying: paying.length, priceCurrency, mrr: Math.round(mrr * 100) / 100,
          arpu: paying.length ? Math.round((mrr / paying.length) * 100) / 100 : 0 },
      };
      financeCache.set(range, { at: now, body });
      res.json(body);
    } catch (err) {
      console.error('[Admin] finance error:', err.message);
      res.status(500).json({ error: 'Failed to load Stripe figures' });
    }
  });

  router.get('/api/admin/subscribers', requireAdmin, async (req, res) => {
    if (!isStripeEnabled()) return res.status(503).json({ error: 'Payments not configured' });
    try {
      const [subs, users, profiles, invoices] = await Promise.all([
        listSubscriptions(), listAuthUsers(), listProfiles().catch(() => []), listPaidInvoices(null).catch(() => []),
      ]);
      const paidTotal = new Map();
      for (const inv of invoices) {
        if (inv.subscriptionId) paidTotal.set(inv.subscriptionId, (paidTotal.get(inv.subscriptionId) || 0) + inv.amount);
      }
      const paid = subs.filter(s => ['active', 'trialing', 'past_due'].includes(s.status));
      const byEmail = new Map(users.filter(u => u.email).map(u => [u.email.toLowerCase(), u]));
      const profileById = new Map(profiles.map(p => [p.id, p]));
      const rows = subs.map(s => {
        const u = s.email ? byEmail.get(s.email.toLowerCase()) : null;
        return {
          email: s.email, status: s.status, interval: s.interval, amount: s.amount, currency: s.currency,
          periodEnd: s.periodEnd, cancelAtPeriodEnd: s.cancelAtPeriodEnd,
          created: s.created, endedAt: s.endedAt || (s.status === 'canceled' ? s.canceledAt : null),
          totalPaid: Math.round((paidTotal.get(s.subscriptionId) || 0) * 100) / 100,
          paying: ['active', 'trialing', 'past_due'].includes(s.status),
          hasAccount: !!u, emailVerified: !!(u?.email_confirmed_at || u?.confirmed_at),
          profilePro: !!u && profileIsPro(profileById.get(u.id)),
          linkedToAccount: !!u && s.linkedUserId === u.id,
        };
      });
      const payingRows = rows.filter(r => r.paying);
      res.json({
        paidSubscriptions: paid.length,
        withPro: payingRows.filter(r => r.profilePro).length,
        withoutAccount: payingRows.filter(r => !r.hasAccount).length,
        rows,
      });
    } catch (err) {
      console.error('[Admin] subscribers error:', err.message);
      res.status(500).json({ error: 'Failed to build the report' });
    }
  });

  // ── Traffic: Google Analytics 4 ───────────────────────────────────────────
  router.get('/api/admin/traffic', requireAdmin, async (req, res) => {
    if (!ga4Configured()) return res.json({ configured: false });
    const days = [7, 28, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 28;
    try {
      res.json({ configured: true, ...(await trafficReport(days, { fresh: req.query.fresh === '1' })) });
    } catch (err) {
      console.error('[Admin] GA4 error:', err.message);
      res.status(502).json({ configured: true, error: err.message.slice(0, 300) });
    }
  });

  // ── System: process and configuration (which keys are set, never values) ─
  router.get('/api/admin/system', requireAdmin, (req, res) => {
    const m = process.memoryUsage();
    const env = process.env;
    res.json({
      startedAt: startedAt.toISOString(),
      uptimeSec: Math.round(process.uptime()),
      memoryMB: { rss: Math.round(m.rss / 1048576), heapUsed: Math.round(m.heapUsed / 1048576) },
      node: process.version,
      commit: (env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 7) || null,
      config: {
        database: dbEnabled(),
        stripe: isStripeEnabled(),
        stripeWebhook: !!env.STRIPE_WEBHOOK_SECRET,
        aisstream: !!env.AISSTREAM_KEY,
        youtubeApi: !!env.YOUTUBE_API_KEY,
        gemini: !!env.GEMINI_API_KEY,
        ollama: !!env.OLLAMA_URL,
        firms: !!env.FIRMS_MAP_KEY,
        acled: !!(env.ACLED_API_KEY && env.ACLED_EMAIL),
        newsapi: !!env.NEWSAPI_KEY,
        ga4: ga4Configured(),
        x: tweetingStatus(),
      },
    });
  });

  // ── Announcement bar ──────────────────────────────────────────────────────
  router.get('/api/admin/banner', requireAdmin, async (req, res) => {
    res.json({ banner: await getBanner() });
  });

  router.put('/api/admin/banner', requireAdmin, async (req, res) => {
    const v = validateBanner(req.body || {}, await getBanner());
    if (v.error) return res.status(400).json({ error: v.error });
    const storedIn = await saveBanner(v.banner);
    console.log(`[Admin] banner ${v.banner.active ? 'on' : 'off'} (${v.banner.audience}) by admin ${req.user.id}`);
    res.json({ banner: v.banner, storedIn });
  });

  // ── Post to X by hand ─────────────────────────────────────────────────────
  const newestCritical = () => (getAlerts() || [])
    .filter(a => a.severity === 'critical')
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0] || null;

  router.get('/api/admin/tweet', requireAdmin, (req, res) => {
    const alert = newestCritical();
    res.json({
      x: tweetingStatus(),
      candidate: alert ? {
        id: alert.id, title: alert.title, severity: alert.severity, timestamp: alert.timestamp,
        text: buildTweetText(alert),
      } : null,
    });
  });

  router.post('/api/admin/tweet', adminOrSecret, async (req, res) => {
    const alertId = typeof req.body?.alertId === 'string' ? req.body.alertId : null;
    const alert = alertId ? (getAlerts() || []).find(a => a.id === alertId) : newestCritical();
    if (alertId && !alert) return res.status(404).json({ error: 'That alert is no longer in the feed' });
    try {
      await tweetNow(alert || null);
      res.json({ ok: true, tweeted: alert?.title || 'Generic launch tweet' });
    } catch (err) {
      console.error('[Admin] tweet error:', err.message);
      res.status(500).json({ error: err.message || 'Failed to post' });
    }
  });

  return router;
}
