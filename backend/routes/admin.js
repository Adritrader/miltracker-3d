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
  countNewsletter, resendSignupConfirmation, needsMigration,
  listExpenses, insertExpense, updateExpense, deleteExpense, listFeedback,
} from '../services/supabaseStore.js';
import {
  revenueSummary, userSummary, userRows, parseProChange, financeSummary, monthlyValue,
  attentionItems, activityFeed, mainCurrency,
} from '../services/adminStats.js';
import { accountingSummary, balanceTotals, projectionBaseline, validateExpense, EXPENSE_CATEGORIES } from '../services/accounting.js';
import { accountAnalytics } from '../services/accountAnalytics.js';
import { planSource, profileIsPro } from '../services/plan.js';
import { getBanner, saveBanner, validateBanner, publicBanner } from '../services/siteBanner.js';
import { tweetNow, tweetingStatus, buildTweetText } from '../services/twitterService.js';
import { ga4Configured, trafficReport } from '../services/ga4.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTHS = 12;
const OVERVIEW_TTL_MS = 60_000;
const DAY = 86400_000;
const FINANCE_TTL_MS = 5 * 60_000;
const FINANCE_RANGES = { '7d': 7, '30d': 30, '90d': 90, '180d': 180, '365d': 365, all: null };
const RANGE_ALIASES = { '12m': '365d', '3m': '90d', '6m': '180d', '1y': '365d' };
const ALL_MAX_DAYS = 3 * 366;
const STRIPE_TTL_MS = 5 * 60_000;
const ACCOUNTS_TTL_MS = 60_000;
const ANALYTICS_DAYS = new Set([7, 30, 90, 180, 365]);
const ROW_ID = /^\d{1,15}$/;
export const MIGRATION_HINT = 'Run backend/migrations/008_admin_tools.sql in Supabase (SQL Editor) to turn this on.';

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

/** Paid invoices of all time, in their main currency: what customers were billed. */
export function lifetimeBilled({ invoices = [] } = {}) {
  const currency = mainCurrency(invoices);
  const same = invoices.filter(i => !i.currency || i.currency === currency);
  const total = same.reduce((t, i) => t + (Number(i.amount) || 0), 0);
  const tax = same.reduce((t, i) => t + (Number(i.tax) || 0), 0);
  const first = same.map(i => i.paidAt).filter(Boolean).sort()[0] || null;
  return { currency, total: Math.round(total * 100) / 100, tax: Math.round(tax * 100) / 100, invoices: same.length, first };
}

const settled = (r) => (r.status === 'fulfilled' ? r.value : null);
const failure = (r) => (r.status === 'rejected' ? (r.reason?.message || 'Failed') : null);

/** 503 with a hint when the 008 tables are missing, else 500. */
export function dbFailure(res, err, what) {
  if (needsMigration(err)) return res.status(503).json({ error: MIGRATION_HINT, code: 'MIGRATION_NEEDED' });
  console.error(`[Admin] ${what}:`, err?.message);
  return res.status(500).json({ error: `Failed to ${what}` });
}

export function createAdminRouter({ getAlerts = () => [], startedAt = new Date() } = {}) {
  const router = express.Router();
  let overviewCache = null;
  const financeCache = new Map();   // range → { at, body }

  // Everything Stripe knows, loaded once for every tab (5 min; Refresh reloads).
  // A small business has a few thousand rows at most.
  let stripeSnap = null;
  let stripeLoading = null;
  function stripeData({ fresh = false } = {}) {
    if (!isStripeEnabled()) return Promise.reject(new Error('Stripe is not configured'));
    if (!fresh && stripeSnap && Date.now() - stripeSnap.at < STRIPE_TTL_MS) return Promise.resolve(stripeSnap.data);
    if (stripeLoading) return stripeLoading;
    stripeLoading = Promise.all([listSubscriptions(), listPaidInvoices(null), listRefunds(null), listBalanceTransactions(null)])
      .then(([subscriptions, invoices, refunds, transactions]) => {
        const data = { subscriptions, invoices, refunds, transactions };
        stripeSnap = { at: Date.now(), data };
        return data;
      })
      .finally(() => { stripeLoading = null; });
    return stripeLoading;
  }
  const noStripe = { subscriptions: [], invoices: [], refunds: [], transactions: [] };

  // Accounts (Supabase auth users + profiles), 1 min; a plan change clears it
  let accountsSnap = null;
  async function accountsData({ fresh = false } = {}) {
    if (!fresh && accountsSnap && Date.now() - accountsSnap.at < ACCOUNTS_TTL_MS) return accountsSnap.data;
    const [users, profiles] = await Promise.all([listAuthUsers(), listProfiles()]);
    accountsSnap = { at: Date.now(), data: { users, profiles } };
    return accountsSnap.data;
  }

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
    const fresh = req.query.fresh === '1';
    const [stripeRows, dbRows, newsletter, feedback] = await Promise.allSettled([
      stripeData({ fresh }),
      dbEnabled() ? accountsData({ fresh }) : Promise.reject(new Error('Database is not configured')),
      dbEnabled() ? countNewsletter() : Promise.reject(new Error('Database is not configured')),
      dbEnabled() ? listFeedback() : Promise.reject(new Error('Database is not configured')),
    ]);
    for (const [name, r] of [['revenue', stripeRows], ['users', dbRows], ['newsletter', newsletter]]) {
      if (r.status === 'rejected') console.error(`[Admin] overview ${name}:`, r.reason?.message);
    }
    const s = settled(stripeRows) || noStripe;
    const d = settled(dbRows);
    const fb = settled(feedback);
    const body = {
      generatedAt: new Date(now).toISOString(),
      revenue: settled(stripeRows) ? { ...revenueSummary({ ...s, now, months: MONTHS }), lifetime: lifetimeBilled(s) } : null,
      revenueError: failure(stripeRows),
      feedback: fb ? { new: fb.filter(f => f.status === 'new').length, total: fb.length } : null,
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
      accountsSnap = null;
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
    const asked = RANGE_ALIASES[req.query.range] || req.query.range;
    const range = Object.hasOwn(FINANCE_RANGES, asked) ? asked : '90d';
    const now = Date.now();
    const fresh = req.query.fresh === '1';
    const hit = financeCache.get(range);
    if (hit && now - hit.at < FINANCE_TTL_MS && !fresh) return res.json(hit.body);
    try {
      const days = FINANCE_RANGES[range];
      const since = days ? new Date(new Date(now - (days - 1) * DAY).toISOString().slice(0, 10) + 'T00:00:00Z') : null;
      const { transactions, subscriptions, invoices } = await stripeData({ fresh });
      let start = since;
      if (!start) {
        // All time: from the first payment or subscription, at most ~3 years back
        const first = Math.min(now, ...transactions.map(t => Date.parse(t.created)), ...subscriptions.map(s => Date.parse(s.created)).filter(Number.isFinite));
        start = new Date(Math.max(first, now - ALL_MAX_DAYS * DAY));
      }
      const paying = subscriptions.filter(s => s.status === 'active' || s.status === 'past_due');
      const priceCurrency = paying[0]?.currency || 'usd';
      const mrr = paying.filter(s => !s.currency || s.currency === priceCurrency).reduce((t, s) => t + monthlyValue(s), 0);
      const summary = financeSummary({ transactions, subscriptions, start, now });
      // The period just before, as long as this one, to compare with
      const previous = days
        ? financeSummary({ transactions, subscriptions, start: since.getTime() - days * DAY, now: since.getTime() - 1 }).totals
        : null;
      const body = {
        generatedAt: new Date(now).toISOString(),
        range,
        ...summary,
        previous,
        lifetime: { ...balanceTotals(transactions, summary.currency), invoiced: lifetimeBilled({ invoices }) },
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
      const [{ subscriptions: subs, invoices }, { users, profiles }] = await Promise.all([
        stripeData({ fresh: req.query.fresh === '1' }), accountsData({ fresh: req.query.fresh === '1' }),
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

  // ── Accounting: income from Stripe, expenses by hand, profit ──────────────
  // period: a year ('2026') or 'last12' (this month and the 11 before)
  router.get('/api/admin/accounting', requireAdmin, async (req, res) => {
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const period = /^\d{4}$/.test(req.query.period || '') ? req.query.period : 'last12';
    let from, to;
    if (period === 'last12') {
      const d = new Date(now);
      from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 11, 1)).toISOString().slice(0, 10);
      to = today;
    } else {
      from = `${period}-01-01`;
      to = `${period}-12-31` < today ? `${period}-12-31` : today;
      if (from > today) return res.status(400).json({ error: 'That year has not started' });
    }
    const [stripeRows, expenseRows] = await Promise.allSettled([
      isStripeEnabled() ? stripeData({ fresh: req.query.fresh === '1' }) : Promise.resolve(noStripe),
      dbEnabled() ? listExpenses() : Promise.reject(new Error('Database is not configured')),
    ]);
    if (stripeRows.status === 'rejected') console.error('[Admin] accounting stripe:', stripeRows.reason?.message);
    const s = settled(stripeRows) || noStripe;
    const expenses = settled(expenseRows) || [];
    const expensesError = expenseRows.status === 'rejected'
      ? (needsMigration(expenseRows.reason) ? MIGRATION_HINT : expenseRows.reason?.message || 'Failed') : null;
    const summary = accountingSummary({ transactions: s.transactions, expenses, from, to, now });
    const invoices = s.invoices
      .filter(i => i.paidAt && i.paidAt.slice(0, 10) >= from && i.paidAt.slice(0, 10) <= to)
      .sort((a, b) => b.paidAt.localeCompare(a.paidAt))
      .map(({ id, number, amount, subtotal, tax, currency, paidAt, email, name, country, reason, pdf, url }) =>
        ({ id, number, amount, subtotal, tax, currency, paidAt, email, name, country, reason, pdf, url }));
    const firstYear = Math.min(
      new Date(now).getUTCFullYear(),
      ...s.transactions.map(t => Number(String(t.created).slice(0, 4))).filter(Number.isFinite),
      ...expenses.map(e => Number(String(e.date).slice(0, 4))).filter(Number.isFinite),
    );
    const years = [];
    for (let y = new Date(now).getUTCFullYear(); y >= firstYear; y--) years.push(String(y));
    // Every balance movement of the period, for the CSV the accountant gets
    const ledger = s.transactions
      .filter(t => t.created && t.created.slice(0, 10) >= from && t.created.slice(0, 10) <= to)
      .sort((a, b) => a.created.localeCompare(b.created))
      .map(({ id, created, category, amount, fee, net, currency }) => ({ id, created, category, amount, fee, net, currency }));
    res.json({
      generatedAt: new Date(now).toISOString(),
      period, years,
      stripe: isStripeEnabled(), stripeError: failure(stripeRows),
      ...summary,
      invoices,
      ledger,
      expenses: expenses.sort((a, b) => b.date.localeCompare(a.date)),
      expensesError,
      categories: EXPENSE_CATEGORIES,
    });
  });

  router.post('/api/admin/expenses', requireAdmin, async (req, res) => {
    const v = validateExpense(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    try {
      res.json({ expense: await insertExpense(v.expense) });
    } catch (err) { dbFailure(res, err, 'save the expense'); }
  });

  router.put('/api/admin/expenses/:id', requireAdmin, async (req, res) => {
    if (!ROW_ID.test(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
    const v = validateExpense(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    try {
      const expense = await updateExpense(Number(req.params.id), v.expense);
      if (!expense) return res.status(404).json({ error: 'No such expense' });
      res.json({ expense });
    } catch (err) { dbFailure(res, err, 'save the expense'); }
  });

  router.delete('/api/admin/expenses/:id', requireAdmin, async (req, res) => {
    if (!ROW_ID.test(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
    try {
      if (!(await deleteExpense(Number(req.params.id)))) return res.status(404).json({ error: 'No such expense' });
      res.json({ ok: true });
    } catch (err) { dbFailure(res, err, 'delete the expense'); }
  });

  // ── Projections: today's figures and recent pace (the page projects) ─────
  router.get('/api/admin/projections', requireAdmin, async (req, res) => {
    if (!isStripeEnabled()) return res.status(503).json({ error: 'Payments not configured' });
    try {
      const [s, expenses] = await Promise.all([
        stripeData({ fresh: req.query.fresh === '1' }),
        dbEnabled() ? listExpenses().catch(() => []) : [],
      ]);
      res.json(projectionBaseline({ subscriptions: s.subscriptions, transactions: s.transactions, expenses }));
    } catch (err) {
      console.error('[Admin] projections error:', err.message);
      res.status(500).json({ error: 'Failed to load the figures' });
    }
  });

  // ── Analytics: accounts, logins, conversion, cohorts, cancellations ──────
  router.get('/api/admin/analytics', requireAdmin, async (req, res) => {
    const days = ANALYTICS_DAYS.has(Number(req.query.days)) ? Number(req.query.days) : 90;
    const fresh = req.query.fresh === '1';
    try {
      const [accounts, s] = await Promise.all([
        accountsData({ fresh }),
        isStripeEnabled() ? stripeData({ fresh }).catch(() => noStripe) : noStripe,
      ]);
      res.json({ stripe: isStripeEnabled(), ...accountAnalytics({ ...accounts, subscriptions: s.subscriptions, days }) });
    } catch (err) {
      console.error('[Admin] analytics error:', err.message);
      res.status(500).json({ error: 'Failed to load accounts' });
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
