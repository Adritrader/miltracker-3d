// Admin panel: statistics, plan rules, announcement bar and route protection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lw3d-admin-'));
for (const k of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'STRIPE_SECRET_KEY',
  'X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_TOKEN_SECRET']) delete process.env[k];
process.env.ADMIN_EMAILS = 'admin@example.com';
process.env.ADMIN_SECRET = 'test-secret-123';

const { profileIsPro, planSource, EXPIRY_GRACE_MS } = await import('../services/plan.js');
const { monthlyValue, revenueSummary, userSummary, userRows, parseProChange, lastMonths } = await import('../services/adminStats.js');
const { validateBanner, publicBanner, safeLink } = await import('../services/siteBanner.js');
const { requireAdmin, isAdminUser } = await import('../services/access.js');
const { createAdminRouter } = await import('../routes/admin.js');
const express = (await import('express')).default;

const NOW = Date.parse('2026-12-03T12:00:00Z');
const DAY = 86400_000;
const iso = (t) => new Date(t).toISOString();

test('plan: Pro needs plan=pro, a paying status and an end date not long past', () => {
  const base = { plan: 'pro', subscription_status: 'active', plan_expires_at: null };
  assert.equal(profileIsPro(base, NOW), true);
  assert.equal(profileIsPro({ ...base, subscription_status: 'canceled' }, NOW), false);
  assert.equal(profileIsPro({ ...base, plan: 'free' }, NOW), false);
  assert.equal(profileIsPro(null, NOW), false);
  // Within the grace period after the end date: still Pro (renewal webhook may be late)
  assert.equal(profileIsPro({ ...base, plan_expires_at: iso(NOW - EXPIRY_GRACE_MS + DAY) }, NOW), true);
  // Well past it: not Pro (access.js then asks Stripe)
  assert.equal(profileIsPro({ ...base, plan_expires_at: iso(NOW - EXPIRY_GRACE_MS - DAY) }, NOW), false);
  assert.equal(planSource({ ...base, stripe_subscription_id: 'sub_1' }, NOW), 'stripe');
  assert.equal(planSource(base, NOW), 'manual');
  assert.equal(planSource({ ...base, plan: 'free' }, NOW), null);
});

test('admin needs an ADMIN_EMAILS address AND a verified email', () => {
  assert.equal(isAdminUser({ email: 'admin@example.com', email_confirmed_at: 'x' }), true);
  assert.equal(isAdminUser({ email: 'admin@example.com' }), false);
  assert.equal(isAdminUser({ email: 'someone@example.com', email_confirmed_at: 'x' }), false);
});

test('revenue: MRR from list prices, monthly revenue from invoices minus refunds', () => {
  assert.equal(monthlyValue({ amount: 79.99, interval: 'year' }).toFixed(4), (79.99 / 12).toFixed(4));
  assert.equal(monthlyValue({ amount: 9.99, interval: 'month' }), 9.99);
  const sub = (o) => ({ currency: 'usd', intervalCount: 1, cancelAtPeriodEnd: false, ...o });
  const subscriptions = [
    sub({ subscriptionId: 'a', status: 'active', interval: 'month', amount: 9.99, periodEnd: iso(NOW + 5 * DAY), email: 'm1@example.com' }),
    sub({ subscriptionId: 'b', status: 'active', interval: 'month', amount: 9.99, periodEnd: iso(NOW + 20 * DAY), cancelAtPeriodEnd: true }),
    sub({ subscriptionId: 'c', status: 'active', interval: 'year', amount: 79.99, periodEnd: iso(NOW + 200 * DAY) }),
    sub({ subscriptionId: 'd', status: 'past_due', interval: 'year', amount: 79.99, periodEnd: iso(NOW + 2 * DAY) }),
    sub({ subscriptionId: 'e', status: 'canceled', interval: 'month', amount: 9.99, endedAt: iso(NOW - 10 * DAY) }),
    sub({ subscriptionId: 'f', status: 'canceled', interval: 'month', amount: 9.99, endedAt: iso(NOW - 90 * DAY) }),
    sub({ subscriptionId: 'g', status: 'trialing', interval: 'month', amount: 9.99, periodEnd: iso(NOW + 3 * DAY) }),
  ];
  const invoices = [
    { amount: 9.99, currency: 'usd', paidAt: '2026-12-01T10:00:00Z' },
    { amount: 79.99, currency: 'usd', paidAt: '2026-11-28T10:00:00Z' },
    { amount: 9.99, currency: 'usd', paidAt: '2026-11-06T10:00:00Z' },
    { amount: 9.99, currency: 'usd', paidAt: '2025-01-06T10:00:00Z' },   // outside the 12-month window
    { amount: 5, currency: 'eur', paidAt: '2026-11-06T10:00:00Z' },      // other currency: left out
  ];
  const refunds = [{ amount: 9.99, currency: 'usd', created: '2026-11-07T10:00:00Z' }];
  const r = revenueSummary({ subscriptions, invoices, refunds, now: NOW, months: 12 });
  assert.equal(r.currency, 'usd');
  assert.deepEqual(r.otherCurrencies, ['eur']);
  // active + past_due count; trialing and canceled do not
  assert.equal(r.activeSubscriptions, 4);
  assert.equal(r.mrr, Math.round((9.99 * 2 + 79.99 * 2 / 12) * 100) / 100);
  assert.equal(r.arr, Math.round((9.99 * 2 + 79.99 * 2 / 12) * 12 * 100) / 100);   // from the unrounded MRR
  assert.deepEqual(r.byInterval, { month: 2, year: 2 });
  assert.equal(r.pastDue, 1);
  assert.equal(r.cancelling, 1);
  assert.equal(r.churned30d, 1);
  // Renewals in the next 30 days: not the one that cancels at period end
  assert.deepEqual(r.renewalsNext30d.map(x => x.date), [iso(NOW + 2 * DAY), iso(NOW + 3 * DAY), iso(NOW + 5 * DAY)]);
  assert.equal(r.revenueByMonth.length, 12);
  assert.equal(r.revenueByMonth.at(-1).month, '2026-12');
  assert.equal(r.revenueByMonth.at(-1).gross, 9.99);
  const nov = r.revenueByMonth.find(m => m.month === '2026-11');
  assert.deepEqual([nov.gross, nov.refunds, nov.net, nov.payments], [89.98, 9.99, 79.99, 2]);
  assert.equal(r.windowGross, 99.97);
  assert.equal(r.last30dGross, 99.97);   // 6 Nov is within 30 days of 3 Dec
});

test('revenue trend: MRR at each month end and 30 days ago, previous 30 days charged', () => {
  const sub = (o) => ({ currency: 'usd', intervalCount: 1, cancelAtPeriodEnd: false, interval: 'month', amount: 10, ...o });
  const subscriptions = [
    sub({ subscriptionId: 'a', status: 'active', created: '2026-09-15T00:00:00Z' }),
    sub({ subscriptionId: 'b', status: 'active', created: '2026-11-25T00:00:00Z' }),                       // new in the last 30 days
    sub({ subscriptionId: 'c', status: 'canceled', created: '2026-08-01T00:00:00Z', endedAt: '2026-10-10T00:00:00Z' }),
    sub({ subscriptionId: 'd', status: 'active', created: '2026-10-01T00:00:00Z', interval: 'year', amount: 120 }),
    sub({ subscriptionId: 'e', status: 'incomplete_expired', created: '2026-11-30T00:00:00Z' }),            // never paid
  ];
  const invoices = [
    { amount: 10, currency: 'usd', paidAt: '2026-11-25T00:00:00Z' },     // last 30 days
    { amount: 10, currency: 'usd', paidAt: '2026-10-20T00:00:00Z' },     // 30–60 days ago
    { amount: 120, currency: 'usd', paidAt: '2026-10-05T00:00:00Z' },    // 59 days ago
  ];
  const r = revenueSummary({ subscriptions, invoices, now: NOW, months: 6 });
  assert.deepEqual(r.mrrByMonth.map(m => m.month), ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  // Aug: c · Sep: a + c · Oct: a + d (c ended on the 10th) · Nov: a + b + d · Dec (now): same
  assert.deepEqual(r.mrrByMonth.map(m => m.mrr), [0, 10, 20, 20, 30, 30]);
  assert.deepEqual(r.mrrByMonth.map(m => m.subscriptions), [0, 1, 2, 2, 3, 3]);
  assert.equal(r.mrrByMonth.at(-1).mrr, r.mrr, 'this month ends at the current MRR');
  assert.equal(r.mrr30dAgo, 20);
  assert.equal(r.activeSubscriptions30dAgo, 2);
  assert.equal(r.newSubs30d, 1);
  assert.equal(r.arpu, 10);
  assert.deepEqual([r.last30dGross, r.last30dPayments, r.prev30dGross], [10, 1, 130]);
});

test('attention: failing payments, cancellations, payers without account or Pro, unverified, hand-given Pro ending', async () => {
  const { attentionItems } = await import('../services/adminStats.js');
  const subscriptions = [
    { email: 'late@example.com', status: 'past_due', periodEnd: iso(NOW + 2 * DAY) },
    { email: 'leaving@example.com', status: 'active', cancelAtPeriodEnd: true, periodEnd: iso(NOW + 9 * DAY) },
    { email: 'Nobody@Example.com', status: 'active', periodEnd: iso(NOW + 20 * DAY) },
    { email: 'ok@example.com', status: 'active', periodEnd: iso(NOW + 20 * DAY) },
    { email: 'gone@example.com', status: 'canceled', endedAt: iso(NOW - DAY) },
  ];
  const users = [
    { id: 'u1', email: 'late@example.com', email_confirmed_at: 'x', created_at: '2026-01-01T00:00:00Z' },
    { id: 'u2', email: 'leaving@example.com', email_confirmed_at: 'x', created_at: '2026-01-01T00:00:00Z' },
    { id: 'u3', email: 'ok@example.com', email_confirmed_at: 'x', created_at: '2026-01-01T00:00:00Z' },
    { id: 'u4', email: 'new@example.com', created_at: iso(NOW - 2 * DAY) },          // unverified, counts
    { id: 'u5', email: 'fresh@example.com', created_at: iso(NOW - 600_000) },        // 10 min old: not yet
    { id: 'u6', email: 'press@example.com', email_confirmed_at: 'x', created_at: '2026-06-01T00:00:00Z' },
  ];
  const profiles = [
    { id: 'u1', plan: 'pro', subscription_status: 'past_due', stripe_subscription_id: 's1' },
    { id: 'u2', plan: 'pro', subscription_status: 'active', stripe_subscription_id: 's2' },
    { id: 'u6', plan: 'pro', subscription_status: 'active', plan_expires_at: iso(NOW + 3 * DAY) },
  ];
  const a = attentionItems({ subscriptions, users, profiles, now: NOW });
  assert.deepEqual(a.pastDue.map(x => x.email), ['late@example.com']);
  assert.deepEqual(a.cancelling.map(x => x.email), ['leaving@example.com']);
  assert.deepEqual(a.payingWithoutAccount.map(x => x.email), ['Nobody@Example.com']);
  assert.deepEqual(a.payingWithoutPro.map(x => x.email), ['ok@example.com']);
  assert.equal(a.unverified, 1);
  assert.deepEqual(a.manualProEnding.map(x => x.email), ['press@example.com']);
  // Without the account list only the Stripe checks are made
  assert.deepEqual(Object.keys(attentionItems({ subscriptions, users: null, now: NOW })), ['pastDue', 'cancelling']);
});

test('activity: newest first; a first payment is part of its subscription; old events left out', async () => {
  const { activityFeed } = await import('../services/adminStats.js');
  const subscriptions = [
    { subscriptionId: 's1', email: 'm@example.com', status: 'active', interval: 'month', amount: 9.99, currency: 'usd', created: iso(NOW - 40 * DAY) },
    { subscriptionId: 's2', email: 'n@example.com', status: 'active', interval: 'year', amount: 79.99, currency: 'usd', created: iso(NOW - 2 * DAY),
      cancelAtPeriodEnd: true, canceledAt: iso(NOW - DAY), periodEnd: iso(NOW + 363 * DAY) },
    { subscriptionId: 's3', email: 'x@example.com', status: 'incomplete_expired', created: iso(NOW - 3 * DAY) },
  ];
  const invoices = [
    { subscriptionId: 's1', email: 'm@example.com', amount: 9.99, currency: 'usd', paidAt: iso(NOW - 10 * DAY) },        // renewal
    { subscriptionId: 's2', email: 'n@example.com', amount: 79.99, currency: 'usd', paidAt: iso(NOW - 2 * DAY + 5000) }, // first payment
  ];
  const users = [{ id: 'u1', email: 'n@example.com', created_at: iso(NOW - 2 * DAY - 60_000), email_confirmed_at: 'x' }];
  const feed = activityFeed({ users, subscriptions, invoices, refunds: [{ amount: 9.99, currency: 'usd', created: iso(NOW - 5 * DAY) }], now: NOW });
  assert.deepEqual(feed.map(e => e.kind), ['cancelling', 'subscribed', 'signup', 'refund', 'payment']);
  assert.equal(feed[0].until, iso(NOW + 363 * DAY));
  assert.equal(feed.at(-1).interval, 'month');
});

test('months: twelve keys ending in the current month, across a year boundary', () => {
  assert.deepEqual(lastMonths(Date.parse('2026-02-15T00:00:00Z'), 3), ['2025-12', '2026-01', '2026-02']);
});

test('users: totals, Pro by source and sign-ups per Monday-based week', () => {
  const users = [
    { id: 'u1', email: 'a@example.com', email_confirmed_at: 'x', created_at: '2026-12-01T09:00:00Z', last_sign_in_at: '2026-12-02T09:00:00Z' },
    { id: 'u2', email: 'b@example.com', created_at: '2026-11-29T23:00:00Z' },               // Sunday → previous week
    { id: 'u3', email: 'c@example.com', confirmed_at: 'x', created_at: '2026-10-01T00:00:00Z', last_sign_in_at: '2026-11-01T00:00:00Z' },
  ];
  const profiles = [
    { id: 'u1', plan: 'pro', subscription_status: 'active', stripe_subscription_id: 'sub_1' },
    { id: 'u3', plan: 'pro', subscription_status: 'active' },
  ];
  const s = userSummary({ users, profiles, now: NOW, weeks: 4 });
  assert.deepEqual([s.total, s.verified, s.pro, s.proStripe, s.proManual, s.signups7d, s.signedIn7d], [3, 2, 2, 1, 1, 2, 1]);
  assert.equal(userSummary({ users: [{ id: 'x', created_at: iso(NOW - 10 * DAY) }], now: NOW }).signupsPrev7d, 1);
  assert.deepEqual(s.signupsByWeek.map(w => w.week), ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
  assert.deepEqual(s.signupsByWeek.map(w => w.count), [0, 0, 1, 1]);

  const rows = userRows({ users, profiles, query: 'B@EXAMPLE', now: NOW });
  assert.equal(rows.total, 1);
  assert.equal(rows.rows[0].id, 'u2');
  assert.equal(rows.rows[0].plan, 'free');
  const all = userRows({ users, profiles, now: NOW, isAdmin: (e) => e === 'a@example.com' });
  assert.deepEqual(all.rows.map(r => r.id), ['u1', 'u2', 'u3']);   // newest first
  assert.deepEqual(all.rows.map(r => r.source), ['stripe', null, 'manual']);
  assert.equal(all.rows[0].admin, true);
});

test('plan change body: grant with optional days, revoke; anything else refused', () => {
  assert.deepEqual(parseProChange({ action: 'grant' }), { action: 'grant', days: null });
  assert.deepEqual(parseProChange({ action: 'grant', days: 30 }), { action: 'grant', days: 30 });
  assert.deepEqual(parseProChange({ action: 'revoke' }), { action: 'revoke' });
  for (const bad of [{}, { action: 'delete' }, { action: 'grant', days: 0 }, { action: 'grant', days: 1.5 }, { action: 'grant', days: '9999' }]) {
    assert.ok(parseProChange(bad).error, JSON.stringify(bad));
  }
});

test('banner: one clean line, safe links only, new id when the text changes', () => {
  assert.equal(safeLink('/pro'), '/pro');
  assert.equal(safeLink('https://example.com/x'), 'https://example.com/x');
  assert.equal(safeLink(''), '');
  for (const bad of ['javascript:alert(1)', '//evil.example', 'http://example.com', 'data:text/html,x']) {
    assert.equal(safeLink(bad), null, bad);
  }
  const v = validateBanner({ active: true, text: '  New:\n live   TV\u0007 ', link: '/pro', level: 'success', audience: 'free' }, null, NOW);
  assert.equal(v.banner.text, 'New: live TV');
  assert.equal(v.banner.level, 'success');
  assert.equal(v.banner.audience, 'free');
  assert.ok(validateBanner({ active: true, text: '' }).error);
  assert.ok(validateBanner({ active: true, text: 'x', link: 'javascript:alert(1)' }).error);
  // Same text → same id (a visitor who closed it does not see it again)
  const same = validateBanner({ active: true, text: 'New: live TV', link: '/pro', level: 'success', audience: 'pro' }, v.banner, NOW + 1000);
  assert.equal(same.banner.id, v.banner.id);
  const changed = validateBanner({ active: true, text: 'Other', link: '/pro', level: 'success' }, v.banner, NOW + 1000);
  assert.notEqual(changed.banner.id, v.banner.id);
  // Unknown level/audience fall back; inactive → nothing public
  const odd = validateBanner({ active: false, text: 'x', level: 'evil', audience: 'evil' }, null, NOW);
  assert.equal(odd.banner.level, 'info');
  assert.equal(odd.banner.audience, 'all');
  assert.equal(publicBanner(odd.banner), null);
  assert.equal(publicBanner(v.banner).text, 'New: live TV');
});

function mockRes() {
  return {
    statusCode: 200, body: null, headers: {},
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    set(k, v) { this.headers[k] = v; return this; },
  };
}

test('requireAdmin: no token → 401, unverifiable token → 401', async () => {
  for (const headers of [{}, { authorization: 'Bearer not-a-real-token' }]) {
    const res = mockRes();
    let reached = false;
    await requireAdmin({ headers }, res, () => { reached = true; });
    assert.equal(reached, false);
    assert.equal(res.statusCode, 401);
  }
});

test('admin routes: closed without login; public banner open; tweet accepts the admin secret', async () => {
  const app = express();
  app.use(express.json());
  app.use(createAdminRouter({ getAlerts: () => [] }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const [method, p] of [['GET', '/api/admin/overview'], ['GET', '/api/admin/users'], ['POST', '/api/admin/users/00000000-0000-0000-0000-000000000000/pro'],
      ['GET', '/api/admin/subscribers'], ['GET', '/api/admin/system'], ['PUT', '/api/admin/banner'], ['GET', '/api/admin/tweet']]) {
      const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
      assert.equal(r.status, 401, `${method} ${p}`);
    }
    const b = await fetch(`${base}/api/banner`);
    assert.equal(b.status, 200);
    assert.deepEqual(await b.json(), { banner: null });
    // Wrong secret → 401; right secret → reaches the handler (no X keys here → 500 with the reason)
    const wrong = await fetch(`${base}/api/admin/tweet`, { method: 'POST', headers: { 'x-admin-secret': 'nope' } });
    assert.equal(wrong.status, 401);
    const right = await fetch(`${base}/api/admin/tweet`, { method: 'POST', headers: { 'x-admin-secret': 'test-secret-123' } });
    assert.equal(right.status, 500);
    assert.match((await right.json()).error, /credentials/i);
  } finally {
    server.close();
  }
});
