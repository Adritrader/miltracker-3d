// Admin tools: accounting, projections, account analytics, email (rendering,
// signed links, sending in batches, audiences), newsletter and feedback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lw3d-tools-'));
for (const k of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'STRIPE_SECRET_KEY',
  'RESEND_API_KEY', 'EMAIL_FROM', 'EMAIL_REPLY_TO', 'PUBLIC_BACKEND_URL', 'EMAIL_LINK_SECRET']) delete process.env[k];
process.env.ADMIN_EMAILS = 'admin@example.com';
process.env.ADMIN_SECRET = 'test-secret-123';

const { validateExpense, expandExpenses, addMonths, accountingSummary, balanceTotals, projectionBaseline, recurringPerMonth } = await import('../services/accounting.js');
const { accountAnalytics } = await import('../services/accountAnalytics.js');
const { formatBody, renderEmail, linkToken, linkTokenValid, emailLink, sendEmails, unsubscribeHeaders } = await import('../services/mailer.js');
const { pickAudience, parseEmailList, validateMessage, newsletterSummary, validateFeedback, validateFeedbackUpdate, feedbackSummary } = await import('../services/outreach.js');
const { project, scenario, monthsToReach, addMonth } = await import('../../frontend/src/admin/projection.js');
const { createAdminRouter, lifetimeBilled } = await import('../routes/admin.js');
const { createMessagingRouter } = await import('../routes/messaging.js');
const express = (await import('express')).default;

const NOW = Date.parse('2026-12-07T12:00:00Z');
const DAY = 86400_000;
const iso = (t) => new Date(t).toISOString();

// ── Accounting ──────────────────────────────────────────────────────────────

test('expense form: real dates, a vendor, a positive amount; recurring end after start', () => {
  assert.match(validateExpense({ date: '2026-02-30', vendor: 'x', amount: 1 }).error, /real day/);
  assert.match(validateExpense({ date: '2026-02-03', vendor: ' ', amount: 1 }).error, /vendor/);
  assert.match(validateExpense({ date: '2026-02-03', vendor: 'Railway', amount: 0 }).error, /above 0/);
  assert.match(validateExpense({ date: '2026-02-03', vendor: 'Railway', amount: 5, currency: 'euro' }).error, /3-letter/);
  assert.match(validateExpense({ date: '2026-02-03', vendor: 'Railway', amount: 5, recurring: 'monthly', endsOn: '2026-01-01' }).error, /before/);
  const ok = validateExpense({ date: '2026-02-03', vendor: '  Railway\n', amount: '5.005', currency: 'USD', recurring: 'monthly', category: 'hosting' });
  assert.deepEqual(ok.expense, {
    date: '2026-02-03', vendor: 'Railway', amount: 5.01, currency: 'usd', recurring: 'monthly', ends_on: null, category: 'hosting', description: null,
  });
  assert.equal(validateExpense({ date: '2026-02-03', vendor: 'x', amount: 1, category: 'yachts', recurring: 'weekly' }).expense.category, 'other');
});

test('expenses repeat monthly (31st → last day of short months) and yearly, until they end', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-01-31', 2), '2026-03-31');
  const lines = expandExpenses([
    { id: 1, date: '2026-01-31', vendor: 'Railway', amount: 5, currency: 'eur', recurring: 'monthly', ends_on: '2026-04-15' },
    { id: 2, date: '2025-03-10', vendor: 'Domain', amount: 12, currency: 'eur', recurring: 'yearly' },
    { id: 3, date: '2026-02-14', vendor: 'Logo', amount: 40, currency: 'eur', recurring: 'once' },
    { id: 4, date: '2027-01-01', vendor: 'Future', amount: 1, currency: 'eur', recurring: 'once' },
  ], '2026-01-01', '2026-12-31');
  assert.deepEqual(lines.map(l => `${l.date} ${l.vendor}`), [
    '2026-01-31 Railway', '2026-02-14 Logo', '2026-02-28 Railway', '2026-03-10 Domain', '2026-03-31 Railway',
  ]);
  assert.deepEqual(recurringPerMonth([
    { date: '2026-01-01', amount: 5, currency: 'eur', recurring: 'monthly' },
    { date: '2026-01-01', amount: 120, currency: 'eur', recurring: 'yearly' },
    { date: '2026-01-01', amount: 9, currency: 'usd', recurring: 'monthly', ends_on: '2026-06-01' },   // ended
  ], '2026-12-07'), { eur: 15 });
});

test('profit and loss per month: net income from Stripe minus expenses; other currencies apart', () => {
  const transactions = [
    { created: '2026-11-03T10:00:00Z', category: 'charge', amount: 79.99, fee: 1.37, net: 78.62, currency: 'eur' },
    { created: '2026-11-20T10:00:00Z', category: 'refund', amount: -9.99, fee: 0, net: -9.99, currency: 'eur' },
    { created: '2026-12-02T10:00:00Z', category: 'charge', amount: 9.99, fee: 0.59, net: 9.40, currency: 'eur' },
    { created: '2026-12-02T11:00:00Z', category: 'fee', amount: -0.5, fee: 0, net: -0.5, currency: 'eur' },
    { created: '2026-10-02T11:00:00Z', category: 'charge', amount: 50, fee: 1, net: 49, currency: 'eur' },   // before the period
  ];
  const expenses = [
    { id: 1, date: '2026-11-01', vendor: 'Railway', amount: 5, currency: 'eur', recurring: 'monthly', category: 'hosting' },
    { id: 2, date: '2026-11-15', vendor: 'OpenAI', amount: 20, currency: 'usd', recurring: 'once', category: 'ai' },
    { id: 3, date: '2026-12-25', vendor: 'Later', amount: 99, currency: 'eur', recurring: 'once' },   // after today: not counted yet
  ];
  const a = accountingSummary({ transactions, expenses, from: '2026-11-01', to: '2026-12-31', now: NOW });
  assert.equal(a.currency, 'eur');
  assert.deepEqual(a.months.map(m => m.month), ['2026-11', '2026-12']);
  const [nov, dec] = a.months;
  assert.deepEqual([nov.gross, nov.fees, nov.refunds, nov.net, nov.expenses, nov.profit], [79.99, 1.37, 9.99, 68.63, 5, 63.63]);
  assert.deepEqual([dec.gross, dec.fees, dec.net, dec.expenses, dec.profit], [9.99, 1.09, 8.9, 5, 3.9]);
  assert.equal(a.totals.profit, 67.53);
  assert.equal(a.totals.margin, Math.round((67.53 / 77.53) * 1000) / 10);
  assert.deepEqual(a.expensesOtherCurrencies, [{ currency: 'usd', amount: 20 }]);
  assert.deepEqual(a.byCategory, [{ category: 'hosting', amount: 10 }]);
  const life = balanceTotals(transactions, 'eur');
  assert.deepEqual([life.gross, life.payments, life.refunds, life.first.slice(0, 10)], [139.98, 3, 9.99, '2026-10-02']);
});

test('billed all time: paid invoices in the main currency, with tax and the first date', () => {
  const b = lifetimeBilled({ invoices: [
    { amount: 9.99, tax: 1.73, currency: 'usd', paidAt: '2026-05-01T00:00:00Z' },
    { amount: 79.99, tax: null, currency: 'usd', paidAt: '2026-03-01T00:00:00Z' },
    { amount: 10, currency: 'eur', paidAt: '2026-01-01T00:00:00Z' },
  ] });
  assert.deepEqual(b, { currency: 'usd', total: 89.98, tax: 1.73, invoices: 2, first: '2026-03-01T00:00:00Z' });
});

test('projection baseline: pace from complete months, costs, renewals already scheduled', () => {
  const m = (t) => iso(Date.parse(t));
  const subscriptions = [
    { status: 'active', interval: 'month', amount: 10, currency: 'usd', created: m('2026-06-10T00:00:00Z'), periodEnd: m('2026-12-10T00:00:00Z') },
    { status: 'active', interval: 'year', amount: 120, currency: 'usd', created: m('2026-08-10T00:00:00Z'), periodEnd: m('2027-08-10T00:00:00Z') },
    { status: 'active', interval: 'month', amount: 10, currency: 'usd', created: m('2026-11-05T00:00:00Z'), periodEnd: m('2026-12-05T00:00:00Z'), cancelAtPeriodEnd: true },
    { status: 'canceled', interval: 'month', amount: 10, currency: 'usd', created: m('2026-07-01T00:00:00Z'), endedAt: m('2026-10-15T00:00:00Z') },
  ];
  const b = projectionBaseline({
    subscriptions,
    transactions: [{ created: m('2026-11-01T00:00:00Z'), category: 'charge', amount: 100, fee: 3, net: 97, currency: 'usd' }],
    expenses: [{ date: '2026-01-01', vendor: 'Railway', amount: 6, currency: 'usd', recurring: 'monthly' }],
    now: NOW,
  });
  assert.equal(b.currency, 'usd');
  assert.equal(b.startMonth, '2026-12');
  assert.deepEqual([b.now.paying, b.now.mrr, b.now.arpu], [3, 30, 10]);
  const oct = b.history.find(h => h.month === '2026-10');
  assert.deepEqual([oct.payingStart, oct.ended, oct.started], [3, 1, 0]);
  // Sep–Nov: 3+3+2 paying at the start, 1 ended → 12.5 %
  assert.equal(b.rates.churnPct3, 12.5);
  assert.equal(b.rates.newPerMonth3, Math.round((1 / 3) * 10) / 10);
  assert.equal(b.rates.feePct, 3);
  assert.equal(b.costs.recurringPerMonth, 6);
  assert.equal(b.costs.avgPerMonth6m, 6);
  // Monthly sub renews on the 10th of each month (Dec … Nov), the annual one in Aug 2027; the cancelling one never
  const dec = b.contracted.find(c => c.month === '2026-12');
  const aug = b.contracted.find(c => c.month === '2027-08');
  assert.deepEqual([dec.amount, dec.renewals], [10, 1]);
  assert.deepEqual([aug.amount, aug.renewals], [130, 2]);
  assert.equal(b.contracted.length, 12);
});

// ── Projection math (frontend/src/admin/projection.js) ──────────────────────

test('projection: churn, new subscriptions, costs, ceiling, break-even and target', () => {
  assert.equal(addMonth('2026-12', 1), '2027-01');
  const inputs = { startMonth: '2026-12', months: 3, subs: 10, arpu: 10, newPerMonth: 2, churnPct: 10, feePct: 5, costs: 100 };
  const p = project(inputs);
  // 10 → 11 → 11.9 → 12.71
  assert.deepEqual(p.rows.map(r => Math.round(r.subs * 100) / 100), [11, 11.9, 12.71]);
  assert.equal(p.rows[0].month, '2027-01');
  assert.equal(Math.round(p.rows[0].profit * 100) / 100, 110 - 5.5 - 100);
  assert.equal(p.profitableFrom, 1);
  assert.deepEqual(p.ceiling, { subs: 20, mrr: 200 });
  assert.equal(monthsToReach(inputs, 100), 0);
  assert.equal(monthsToReach(inputs, 150), 7);   // subs = 20 − 10 × 0.9ⁿ ≥ 15 from n = 7
  assert.equal(monthsToReach(inputs, 1000), null);
  const low = scenario(inputs, 'low');
  const high = scenario(inputs, 'high');
  assert.ok(low.end.mrr < p.end.mrr && p.end.mrr < high.end.mrr);
  // Growing new subscriptions: no ceiling
  assert.equal(project({ ...inputs, growthPct: 5 }).ceiling, null);
});

// ── Account analytics ───────────────────────────────────────────────────────

test('account analytics: sign-ups, logins, conversion, cohorts and cancellations', () => {
  const users = [
    { id: 'a', email: 'A@x.com', created_at: iso(NOW - 2 * DAY), email_confirmed_at: iso(NOW - 2 * DAY), last_sign_in_at: iso(NOW - 3600_000), provider: 'google' },
    { id: 'b', email: 'b@x.com', created_at: iso(NOW - 10 * DAY), last_sign_in_at: iso(NOW - 10 * DAY), provider: 'email' },
    { id: 'c', email: 'c@x.com', created_at: iso(NOW - 40 * DAY), email_confirmed_at: iso(NOW - 40 * DAY), last_sign_in_at: iso(NOW - 100 * DAY) },
    { id: 'd', email: 'd@x.com', created_at: iso(NOW - 45 * DAY) },
  ];
  const subscriptions = [
    { status: 'active', email: 'a@x.com', created: iso(NOW - 2 * DAY + 3600_000), interval: 'month', amount: 10, currency: 'usd' },
    { status: 'canceled', email: 'c@x.com', created: iso(NOW - 38 * DAY), endedAt: iso(NOW - 8 * DAY), interval: 'month', amount: 10, currency: 'usd' },
    { status: 'active', email: 'ghost@x.com', created: iso(NOW - 60 * DAY), interval: 'year', amount: 120, currency: 'usd' },
  ];
  const r = accountAnalytics({ users, profiles: [], subscriptions, now: NOW, days: 30 });
  assert.equal(r.signups.length, 30);
  assert.deepEqual([r.totals.signups, r.totals.signupsPrev, r.totals.verifiedPct], [2, 2, 50]);
  assert.deepEqual(r.totals.providers, { google: 1, email: 1 });
  assert.deepEqual([r.active.d1, r.active.d7, r.active.d30, r.active.never, r.active.dormant90], [1, 1, 2, 1, 1]);
  assert.deepEqual([r.conversion.everSubscribed, r.conversion.payingNow, r.conversion.periodConverted, r.conversion.subscribersWithoutAccount], [2, 1, 1, 1]);
  assert.equal(r.conversion.medianDaysToSubscribe, 1);   // a: same day (0), c: 2 days
  const nov = r.cohorts.find(c => c.month === '2026-10');
  assert.ok(nov);
  assert.equal(r.retention.ended, 1);
  assert.equal(r.retention.medianTenureDays, 30);
  const novChurn = r.retention.churn.find(c => c.month === '2026-11');
  assert.deepEqual([novChurn.payingStart, novChurn.ended], [2, 1]);
});

// ── Email ───────────────────────────────────────────────────────────────────

test('email body: escaped text, headings, bullets, bold and safe links only', () => {
  const { html, text } = formatBody('# Big <news>\n\nHello **there** & <script>alert(1)</script>\nsee https://livewar3d.com/pro.\n\n- one\n- [two](https://x.com/a?b=1&c=2)\n\n[bad](javascript:alert(1))');
  assert.match(html, /<h2[^>]*>Big &lt;news&gt;<\/h2>/);
  assert.match(html, /<strong>there<\/strong> &amp; &lt;script&gt;/);
  assert.match(html, /<a href="https:\/\/livewar3d.com\/pro"[^>]*>https:\/\/livewar3d.com\/pro<\/a>\./);
  assert.match(html, /<li[^>]*><a href="https:\/\/x.com\/a\?b=1&amp;c=2"[^>]*>two<\/a><\/li>/);
  assert.doesNotMatch(html, /<script|href="javascript/);
  assert.match(text, /BIG <NEWS>/);
  assert.match(text, /• two \(https:\/\/x.com\/a\?b=1&c=2\)/);
  const e = renderEmail({ subject: 'Hi "you"', body: 'x', footer: { reason: 'Because.', unsubscribeUrl: 'https://api/email/unsubscribe?l=a&e=b' } });
  assert.match(e.html, /<title>Hi &quot;you&quot;<\/title>/);
  assert.match(e.html, /href="https:\/\/api\/email\/unsubscribe\?l=a&amp;e=b"/);
  assert.match(e.text, /Unsubscribe: https:\/\/api\/email\/unsubscribe\?l=a&e=b/);
  assert.doesNotMatch(renderEmail({ subject: 's', body: 'x' }).html, /Unsubscribe/);
  assert.deepEqual(unsubscribeHeaders('https://u'), { 'List-Unsubscribe': '<https://u>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
});

test('signed links: valid for that address and list only', () => {
  const key = Buffer.from('k'.repeat(32));
  const t = linkToken('newsletter', 'A@B.com', key);
  assert.ok(linkTokenValid('newsletter', 'a@b.com', t, key));
  assert.ok(!linkTokenValid('announcements', 'a@b.com', t, key));
  assert.ok(!linkTokenValid('newsletter', 'c@b.com', t, key));
  assert.ok(!linkTokenValid('newsletter', 'a@b.com', t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A'), key));
  assert.ok(!linkTokenValid('other', 'a@b.com', t, key));
  // With the process key (from ADMIN_SECRET here)
  const url = new URL(emailLink('https://api.example.com/', 'unsubscribe', 'newsletter', 'Me@Example.com'));
  assert.equal(url.pathname, '/email/unsubscribe');
  assert.equal(url.searchParams.get('e'), 'me@example.com');
  assert.ok(linkTokenValid('newsletter', 'me@example.com', url.searchParams.get('t')));
});

test('sending: batches of 100, one address per email, failed batch counted, needs setup', async () => {
  await assert.rejects(sendEmails([{ to: 'a@b.com' }]), /not set up/);
  process.env.RESEND_API_KEY = 're_test';
  process.env.EMAIL_FROM = 'LiveWar3D <news@example.com>';
  try {
    const calls = [];
    const fake = async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push({ url, n: Array.isArray(body) ? body.length : 1, body });
      const fail = calls.length === 2;
      return { ok: !fail, status: fail ? 422 : 200, json: async () => (fail ? { message: 'bad batch' } : { data: [] }) };
    };
    const messages = Array.from({ length: 250 }, (_, i) => ({ to: `u${i}@x.com`, subject: 's', html: 'h', text: 't', headers: { 'List-Unsubscribe': '<https://u>' } }));
    const progress = [];
    const r = await sendEmails(messages, { fetchImpl: fake, pauseMs: 0, onProgress: (p) => progress.push(p.sent + p.failed) });
    assert.deepEqual(calls.map(c => [c.url.endsWith('/emails/batch'), c.n]), [[true, 100], [true, 100], [true, 50]]);
    assert.deepEqual(calls[0].body[0].to, ['u0@x.com']);
    assert.equal(calls[0].body[0].from, 'LiveWar3D <news@example.com>');
    assert.deepEqual([r.sent, r.failed, r.errors], [150, 100, ['Resend: bad batch']]);
    assert.deepEqual(progress, [100, 200, 250]);
  } finally {
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
  }
});

test('audiences: verified accounts per segment, unsubscribed left out, typed addresses checked', () => {
  const users = [
    { id: '1', email: 'paid@x.com', email_confirmed_at: iso(NOW), created_at: iso(NOW - 100 * DAY), last_sign_in_at: iso(NOW - DAY) },
    { id: '2', email: 'free@x.com', email_confirmed_at: iso(NOW), created_at: iso(NOW - 5 * DAY), last_sign_in_at: iso(NOW - 40 * DAY) },
    { id: '3', email: 'gift@x.com', email_confirmed_at: iso(NOW), created_at: iso(NOW - 100 * DAY) },
    { id: '4', email: 'new@x.com', created_at: iso(NOW - DAY) },                                  // not verified
    { id: '5', email: 'gone@x.com', email_confirmed_at: iso(NOW), created_at: iso(NOW - 100 * DAY), last_sign_in_at: iso(NOW) },
  ];
  const profiles = [
    { id: '1', plan: 'pro', subscription_status: 'active', stripe_subscription_id: 'sub_1' },
    { id: '3', plan: 'pro', subscription_status: 'active', plan_expires_at: iso(NOW + 9 * DAY) },
  ];
  const suppressed = new Set(['gone@x.com']);
  const who = (segment) => pickAudience({ users, profiles, segment, suppressed, now: NOW }).recipients.map(r => r.email);
  assert.deepEqual(who('verified'), ['paid@x.com', 'free@x.com', 'gift@x.com']);
  assert.equal(pickAudience({ users, profiles, segment: 'verified', suppressed, now: NOW }).suppressed, 1);
  assert.deepEqual(who('free'), ['free@x.com']);
  assert.deepEqual(who('pro'), ['paid@x.com', 'gift@x.com']);
  assert.deepEqual(who('paying'), ['paid@x.com']);
  assert.deepEqual(who('manual'), ['gift@x.com']);
  assert.deepEqual(who('new30'), ['free@x.com']);
  assert.deepEqual(who('inactive30'), ['free@x.com', 'gift@x.com']);
  assert.deepEqual(who('unverified'), ['new@x.com']);
  assert.match(pickAudience({ segment: 'everyone' }).error, /Unknown/);
  const custom = pickAudience({ users, segment: 'custom', emails: 'Paid@x.com, someone@else.org;paid@x.com', suppressed });
  assert.deepEqual(custom.recipients, [{ email: 'paid@x.com', userId: '1' }, { email: 'someone@else.org', userId: null }]);
  assert.match(pickAudience({ segment: 'custom', emails: 'a@b.com nope' }).error, /nope/);
  assert.deepEqual(parseEmailList('<a@b.com>\nc@d.io').emails, ['a@b.com', 'c@d.io']);
  assert.match(validateMessage({ subject: '', body: 'x' }).error, /subject/);
  assert.deepEqual(validateMessage({ subject: ' Hi\nthere ', body: ' line 1\nline 2 ' }), { subject: 'Hi there', body: 'line 1\nline 2' });
});

test('newsletter figures: by status, last 30 days, per week', () => {
  const rows = [
    { email: 'a', status: 'active', subscribed_at: iso(NOW - 3 * DAY) },
    { email: 'b', status: 'pending', subscribed_at: iso(NOW - 2 * DAY) },
    { email: 'c', status: 'unsubscribed', subscribed_at: iso(NOW - 50 * DAY), unsubscribed_at: iso(NOW - DAY) },
    { email: 'd', subscribed_at: iso(NOW - 200 * DAY) },   // before migration 008: no status
  ];
  const s = newsletterSummary(rows, { now: NOW, weeks: 4 });
  assert.deepEqual([s.total, s.active, s.pending, s.unsubscribed], [4, 2, 1, 1]);
  assert.deepEqual([s.joined30d, s.joinedPrev30d, s.left30d], [2, 1, 1]);
  assert.equal(s.byWeek.length, 4);
  const last = s.byWeek[3];   // week of Mon 2026-12-07
  assert.deepEqual([last.week, last.joined, last.left, last.size], ['2026-12-07', 0, 0, 2]);
  const prev = s.byWeek[2];   // week of Nov 30: a and b joined, c left
  assert.deepEqual([prev.joined, prev.left, prev.size], [2, 1, 2]);
});

test('feedback: message required, kind and rating checked, only the page path kept', () => {
  assert.match(validateFeedback({ message: 'ok' }).error, /few words/);
  assert.match(validateFeedback({ message: 'Nice map', rating: 6 }).error, /1 to 5/);
  assert.match(validateFeedback({ message: 'Nice map', email: 'nope' }).error, /email/);
  const v = validateFeedback({ message: '  Ships vanish\nafter zoom \u0007', kind: 'bug', rating: '2', email: 'Me@X.com', page: 'https://livewar3d.com/?ship=123#x' });
  assert.deepEqual(v.feedback, { kind: 'bug', rating: 2, message: 'Ships vanish\nafter zoom', email: 'me@x.com', page: '/' });
  assert.equal(validateFeedback({ message: 'Hello there', kind: 'rant' }).feedback.kind, 'other');
  assert.deepEqual(validateFeedbackUpdate({ status: 'done', adminNote: ' fixed ' }).fields, { status: 'done', admin_note: 'fixed' });
  assert.match(validateFeedbackUpdate({ status: 'closed' }).error, /status/);
  const s = feedbackSummary([
    { kind: 'bug', status: 'new', rating: 2, created_at: iso(NOW - DAY) },
    { kind: 'idea', status: 'done', rating: 5, created_at: iso(NOW - 40 * DAY) },
    { kind: 'idea', status: 'new', rating: null, created_at: iso(NOW - 2 * DAY) },
  ], { now: NOW });
  assert.deepEqual([s.total, s.byStatus.new, s.byKind.idea, s.avgRating, s.ratings, s.last30d], [3, 2, 2, 3.5, 2, 2]);
  assert.deepEqual(s.ratingCounts, [0, 1, 0, 0, 1]);
});

// ── Routes ──────────────────────────────────────────────────────────────────

test('new admin routes are closed without login; public forms check their input', async () => {
  const app = express();
  app.use(express.json());
  app.use(createAdminRouter({ getAlerts: () => [] }));
  app.use(createMessagingRouter());
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const [method, p] of [
      ['GET', '/api/admin/accounting'], ['POST', '/api/admin/expenses'], ['PUT', '/api/admin/expenses/1'], ['DELETE', '/api/admin/expenses/1'],
      ['GET', '/api/admin/projections'], ['GET', '/api/admin/analytics'], ['GET', '/api/admin/finance?range=7d'],
      ['GET', '/api/admin/email/status'], ['POST', '/api/admin/email/audience'], ['POST', '/api/admin/email/preview'],
      ['POST', '/api/admin/email/send'], ['GET', '/api/admin/email/campaigns'], ['GET', '/api/admin/newsletter'],
      ['PATCH', '/api/admin/newsletter/1'], ['DELETE', '/api/admin/newsletter/1'], ['GET', '/api/admin/feedback'],
      ['PATCH', '/api/admin/feedback/1'], ['POST', '/api/admin/feedback/1/reply'], ['GET', '/api/admin/email/suppressions'],
    ]) {
      const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
      assert.equal(r.status, 401, `${method} ${p}`);
    }
    const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post('/api/newsletter/subscribe', { email: 'not-an-email' })).status, 400);
    assert.equal((await post('/api/newsletter/subscribe', { email: 'ok@example.com' })).status, 200);   // no database: accepted, not stored
    assert.equal((await post('/api/feedback', { message: 'x' })).status, 400);
    assert.equal((await post('/api/feedback', { message: 'bot text', website: 'spam.example' })).status, 200);   // honeypot
    assert.equal((await post('/api/feedback', { message: 'A real message' })).status, 503);              // no database
    // Unsigned or tampered links never unsubscribe anyone
    const bad = await fetch(`${base}/email/unsubscribe?l=newsletter&e=a%40b.com&t=forged`, { method: 'POST' });
    assert.equal(bad.status, 400);
    assert.match(await bad.text(), /Link not valid/);
    const good = new URL(emailLink(base, 'unsubscribe', 'newsletter', 'a@b.com'));
    const page = await fetch(good);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<form method="post">/);   // a button, not an automatic unsubscribe
  } finally {
    server.close();
  }
});
