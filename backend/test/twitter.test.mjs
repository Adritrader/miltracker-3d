// X posting only from the deployed backend (services/twitterService.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const KEYS = ['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_TOKEN_SECRET'];
const DEPLOY = ['RAILWAY_ENVIRONMENT_NAME', 'RAILWAY_ENVIRONMENT', 'RAILWAY_PROJECT_ID', 'NODE_ENV', 'ALLOW_TWEETS'];
for (const k of [...KEYS, ...DEPLOY]) delete process.env[k];

const { tweetingStatus } = await import('../services/twitterService.js');
const withEnv = (vars, fn) => {
  Object.assign(process.env, vars);
  try { return fn(); } finally { for (const k of Object.keys(vars)) delete process.env[k]; }
};
const keys = Object.fromEntries(KEYS.map(k => [k, 'x']));

test('no keys → no-keys', () => {
  assert.equal(tweetingStatus(), 'no-keys');
});

test('keys on a local machine → disabled (never posts from a dev run)', () => {
  withEnv(keys, () => assert.equal(tweetingStatus(), 'disabled-local'));
});

test('keys on Railway → on; ALLOW_TWEETS overrides either way', () => {
  withEnv({ ...keys, RAILWAY_PROJECT_ID: 'p' }, () => assert.equal(tweetingStatus(), 'on'));
  withEnv({ ...keys, ALLOW_TWEETS: '1' }, () => assert.equal(tweetingStatus(), 'on'));
  withEnv({ ...keys, RAILWAY_PROJECT_ID: 'p', ALLOW_TWEETS: '0' }, () => assert.equal(tweetingStatus(), 'disabled-local'));
});
