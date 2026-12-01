// Server-side Pro checks (services/access.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lw3d-test-'));
for (const k of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) delete process.env[k];
process.env.ADMIN_EMAILS = 'Admin@Example.com, other@example.com';

const { requirePro, attachViewer, isAdminEmail, viewerFromToken } = await import('../services/access.js');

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
