// X posting only from the deployed backend (services/twitterService.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const KEYS = ['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_TOKEN_SECRET'];
const DEPLOY = ['RAILWAY_ENVIRONMENT_NAME', 'RAILWAY_ENVIRONMENT', 'RAILWAY_PROJECT_ID', 'NODE_ENV', 'ALLOW_TWEETS'];
for (const k of [...KEYS, ...DEPLOY]) delete process.env[k];

const { tweetingStatus, buildTweetText, alertLink, INTRO_TWEET } = await import('../services/twitterService.js');

// X counts every link as 23 characters (t.co)
const xLength = (t) => t.replace(/https?:\/\/\S+/g, 'x'.repeat(23)).length;

test('alert post links to the live map over the event, tagged for Analytics, within 280', () => {
  const alert = { severity: 'critical', title: 'Houthi rebels strike central Riyadh for first time in years-long war '.repeat(3), lat: 24.6877, lon: 46.7219 };
  const text = buildTweetText(alert);
  assert.match(text, /https:\/\/livewar3d\.com\/\?fly=24\.69,46\.72,900000&utm_source=x&utm_medium=social&utm_campaign=alert/);
  assert.ok(xLength(text) <= 280, `X length ${xLength(text)}`);
  assert.match(text, /#LiveWar3D/);                  // the end of the post is never cut
  assert.match(text, /…/);                           // the headline is
  assert.equal(alertLink({ title: 'x' }), 'https://livewar3d.com/?utm_source=x&utm_medium=social&utm_campaign=alert');
  assert.match(INTRO_TWEET, /livewar3d\.com\/pro\?utm_source=x/);
});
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
