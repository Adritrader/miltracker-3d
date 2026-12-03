// Admin finance figures (adminStats.financeSummary) and the GA4 client helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { financeSummary, dayRange } from '../services/adminStats.js';
import { signedAssertion, rowsOf, fillDays } from '../services/ga4.js';

const NOW = Date.parse('2026-12-03T12:00:00Z');

test('dayRange covers every UTC day, both ends included', () => {
  assert.deepEqual(dayRange(Date.parse('2026-11-29T23:00:00Z'), NOW), ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03']);
});

test('financeSummary: gross, fees, refunds and net per day; payouts are not revenue', () => {
  const transactions = [
    { created: '2026-12-01T10:00:00Z', category: 'charge', amount: 9.99, fee: 0.59, net: 9.40, currency: 'eur' },
    { created: '2026-12-01T18:00:00Z', category: 'charge', amount: 79.99, fee: 1.37, net: 78.62, currency: 'eur' },
    { created: '2026-12-02T09:00:00Z', category: 'refund', amount: -9.99, fee: 0, net: -9.99, currency: 'eur' },
    { created: '2026-12-02T09:30:00Z', category: 'fee', amount: -0.45, fee: 0, net: -0.45, currency: 'eur' },   // Stripe Billing
    { created: '2026-12-03T08:00:00Z', category: 'charge', amount: 10, fee: 0.5, net: 9.5, currency: 'usd' },    // other currency
  ];
  const f = financeSummary({ transactions, subscriptions: [], start: Date.parse('2026-12-01T00:00:00Z'), now: NOW });
  assert.equal(f.currency, 'eur');
  assert.deepEqual(f.otherCurrencies, ['usd']);
  assert.equal(f.days.length, 3);
  const [d1, d2, d3] = f.days;
  assert.deepEqual([d1.gross, d1.fees, d1.net, d1.payments], [89.98, 1.96, 88.02, 2]);
  assert.deepEqual([d2.refunds, d2.fees, d2.net], [9.99, 0.45, -10.44]);
  assert.equal(d3.gross, 0);
  // net = gross − fees − refunds − disputes + other
  const t = f.totals;
  assert.equal(t.net, Math.round((t.gross - t.fees - t.refunds - t.disputes + t.other) * 100) / 100);
  assert.equal(f.averages.payment, 44.99);
  assert.equal(f.averages.netPerDay, Math.round((77.58 / 3) * 100) / 100);
});

test('financeSummary: new, cancelled and paying subscriptions per day', () => {
  const subscriptions = [
    { status: 'active', created: '2026-11-15T10:00:00Z' },
    { status: 'active', created: '2026-12-02T10:00:00Z' },
    { status: 'canceled', created: '2026-11-20T10:00:00Z', canceledAt: '2026-12-01T09:00:00Z', endedAt: '2026-12-02T09:00:00Z' },
    { status: 'incomplete_expired', created: '2026-12-01T10:00:00Z' },   // checkout never paid: not a subscriber
  ];
  const f = financeSummary({ transactions: [], subscriptions, start: Date.parse('2026-12-01T00:00:00Z'), now: NOW });
  assert.deepEqual(f.days.map(d => d.activeSubs), [2, 2, 2]);
  assert.deepEqual(f.days.map(d => d.newSubs), [0, 1, 0]);
  assert.deepEqual(f.days.map(d => d.cancellations), [0, 1, 0]);   // counted the day it ended
  assert.equal(f.totals.newSubs, 1);
});

test('GA4: the service-account JWT is RS256 and verifies with the public key', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const jwt = signedAssertion({ email: 'reader@example.iam.gserviceaccount.com', key }, 1_800_000_000);
  const [h, c, s] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/analytics.readonly');
  assert.equal(claims.exp - claims.iat, 3600);
  const v = createVerify('RSA-SHA256');
  v.update(`${h}.${c}`);
  assert.equal(v.verify(publicKey, Buffer.from(s, 'base64url')), true);
});

test('GA4: report rows are named, and missing days come back as zeros', () => {
  const report = { rows: [{ dimensionValues: [{ value: '/pro' }], metricValues: [{ value: '42' }, { value: '30' }] }] };
  assert.deepEqual(rowsOf(report, ['path'], ['views', 'users']), [{ path: '/pro', views: 42, users: 30 }]);
  assert.deepEqual(rowsOf({}, ['x'], ['y']), []);
  const filled = fillDays([{ day: '2026-12-01', users: 5, newUsers: 1, sessions: 6, pageViews: 9 },
    { day: '2026-12-03', users: 7, newUsers: 2, sessions: 8, pageViews: 12 }]);
  assert.deepEqual(filled.map(d => [d.day, d.users]), [['2026-12-01', 5], ['2026-12-02', 0], ['2026-12-03', 7]]);
});
