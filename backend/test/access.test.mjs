// Server-side Pro checks (services/access.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lw3d-test-'));
for (const k of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) delete process.env[k];
process.env.ADMIN_EMAILS = 'Admin@Example.com, other@example.com';

const { requirePro, attachViewer, isAdminEmail, viewerFromToken, syncFromStripe } = await import('../services/access.js');

function mockRes() {
  return {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

test('requirePro: no token → 401 AUTH_REQUIRED, handler not reached', async () => {
  const res = mockRes();
  let reached = false;
  await requirePro({ headers: {} }, res, () => { reached = true; });
  assert.equal(reached, false);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, 'AUTH_REQUIRED');
});

test('requirePro: a token that cannot be verified is rejected (no auth backend)', async () => {
  const res = mockRes();
  let reached = false;
  await requirePro({ headers: { authorization: 'Bearer not-a-real-token' } }, res, () => { reached = true; });
  assert.equal(reached, false);
  assert.equal(res.statusCode, 401);
});

test('attachViewer never blocks and marks anonymous callers as not Pro', async () => {
  const req = { headers: {} };
  let reached = false;
  await attachViewer(req, mockRes(), () => { reached = true; });
  assert.equal(reached, true);
  assert.equal(req.user, null);
  assert.equal(req.isPro, false);
});

test('viewerFromToken (socket events): missing, malformed or unverifiable tokens are never Pro', async () => {
  for (const token of [undefined, null, '', 42, { evil: true }, 'not-a-real-token']) {
    const v = await viewerFromToken(token);
    assert.equal(v.isPro, false);
    assert.equal(v.user, null);
  }
});

test('admin emails come from the server env, case-insensitive', () => {
  assert.equal(isAdminEmail('admin@example.com'), true);
  assert.equal(isAdminEmail('OTHER@example.com'), true);
  assert.equal(isAdminEmail('someone@example.com'), false);
  assert.equal(isAdminEmail(''), false);
});

test('syncFromStripe: restores Pro for a verified paying email, never for an unverified one', async () => {
  const calls = { find: 0, upsert: [], link: [] };
  const sub = { id: 'sub_1', status: 'active', customer: 'cus_1', created: 1, current_period_end: 2_000_000_000,
    items: { data: [{ price: { id: 'price_annual' } }] }, metadata: { supabase_user_id: 'old-project-id' } };
  const deps = {
    enabled: () => true,
    find: async () => { calls.find++; return sub; },
    upsert: async (id, fields) => { calls.upsert.push({ id, fields }); },
    link: async (s, id) => { calls.link.push(id); },
  };
  // Unverified email: no lookup at all (anyone could sign up with a customer's address)
  assert.equal(await syncFromStripe({ id: 'u-unverified', email: 'customer@example.com' }, deps), false);
  assert.equal(calls.find, 0);
  // Verified: profile written as Pro and the subscription re-pointed to the new account
  const user = { id: 'u-new', email: 'customer@example.com', email_confirmed_at: '2026-12-01T00:00:00Z' };
  assert.equal(await syncFromStripe(user, deps), true);
  assert.equal(calls.upsert[0].id, 'u-new');
  assert.equal(calls.upsert[0].fields.plan, 'pro');
  assert.equal(calls.upsert[0].fields.subscription_status, 'active');
  assert.equal(calls.upsert[0].fields.stripe_customer_id, 'cus_1');
  assert.deepEqual(calls.link, ['u-new']);
  // Looked up at most every 10 min per user
  assert.equal(await syncFromStripe(user, deps), false);
  assert.equal(calls.find, 1);
  // No paid subscription → stays free
  const none = { ...deps, find: async () => null };
  assert.equal(await syncFromStripe({ id: 'u-free', email: 'free@example.com', confirmed_at: 'x' }, none), false);
  // Stripe not configured → nothing
  assert.equal(await syncFromStripe({ ...user, id: 'u-other' }, { ...deps, enabled: () => false }), false);
});
