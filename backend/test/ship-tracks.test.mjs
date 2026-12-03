// Ship routes from AIS reports (services/shipTracks.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lw3d-tracks-'));
const { appendPoint, lastSegment, recordShipTracks, getShipTracks, _resetShipTracks, GAP_MS } = await import('../services/shipTracks.js');

const T0 = Date.parse('2026-12-03T10:00:00Z');
const MIN = 60_000;

test('points only go forward in time; jitter at anchor is not a new point', () => {
  const track = [];
  assert.equal(appendPoint(track, [T0, 60.0, 5.0]), true);
  assert.equal(appendPoint(track, [T0 - MIN, 60.1, 5.0]), false);          // older report (other feed)
  assert.equal(appendPoint(track, [T0, 60.1, 5.0]), false);                // same time
  assert.equal(appendPoint(track, [T0 + MIN, 60.0005, 5.0]), false);       // ~55 m: jitter
  assert.equal(appendPoint(track, [T0 + 11 * MIN, 60.0005, 5.0]), true);   // still, but 10 min passed
  assert.equal(appendPoint(track, [T0 + 12 * MIN, 60.01, 5.0]), true);     // ~1 km: moved
  assert.equal(track.length, 3);
});

test('the route served starts after the last gap or impossible jump', () => {
  // 12 kn northwards: 0.2 nm per minute ≈ 0.0033° latitude per minute
  const steady = (i, base = T0) => [base + i * 5 * MIN, 60 + i * 5 * 0.0033, 5.0];
  const track = [steady(0), steady(1), steady(2)];
  assert.equal(lastSegment(track).length, 3);
  // Gap longer than GAP_MS → only the points after it
  const afterGap = T0 + 10 * MIN + GAP_MS + MIN;
  const gapped = [...track, [afterGap, 60.2, 5.0], [afterGap + 5 * MIN, 60.2165, 5.0]];
  assert.deepEqual(lastSegment(gapped).map(p => p[0]), [afterGap, afterGap + 5 * MIN]);
  // Jump of 100 km in 5 minutes (reused MMSI / bad fix) → cut there
  const jump = [...track, [T0 + 15 * MIN, 61.0, 5.0]];
  assert.equal(lastSegment(jump).length, 1);
});

test('recordShipTracks + getShipTracks: compact output, only routes with two points', () => {
  _resetShipTracks();
  const now = T0 + 30 * MIN;
  recordShipTracks([{ mmsi: '257000001', lat: 60.0, lon: 5.0, lastSeen: new Date(T0).toISOString() },
    { mmsi: '257000002', lat: 59.0, lon: 10.0, lastSeen: new Date(T0).toISOString() }], now);
  recordShipTracks([{ mmsi: '257000001', lat: 60.02, lon: 5.0, lastSeen: new Date(T0 + 10 * MIN).toISOString() },
    { mmsi: '257000003', lat: 59.0, lon: 10.0 }], now);   // no report time → ignored
  const out = getShipTracks(['257000001', '257000002', '257000003']);
  assert.deepEqual(Object.keys(out), ['257000001']);
  assert.deepEqual(out['257000001'], [[T0 / 1000, 60, 5], [(T0 + 10 * MIN) / 1000, 60.02, 5]]);
  // Points older than 6 h are dropped
  recordShipTracks([], T0 + 7 * 3600_000);
  assert.deepEqual(getShipTracks(), {});
});
