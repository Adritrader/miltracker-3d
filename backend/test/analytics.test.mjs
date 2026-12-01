// ICAO address → country, and the analytics overview aggregation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { icaoCountry } from '../services/icaoCountry.js';
import { summarizeEntities } from '../services/analyticsSummary.js';

test('icaoCountry: state of registry from real military addresses', () => {
  const cases = {
    ae1233: 'US', '43c208': 'GB', '3f6087': 'DE', '3ea541': 'DE', '33fd0a': 'IT', '3b7568': 'FR',
    '44f643': 'BE', '48d844': 'PL', '3532cb': 'ES', c2b5c1: 'CA', '4d03c6': 'LU', // NATO E-3A
    '718123': 'KR', '738c00': 'IL', '4a0123': 'RO', '4a8123': 'SE', '7cf800': 'AU', '789123': 'HK', '780123': 'CN',
  };
  for (const [hex, code] of Object.entries(cases)) assert.equal(icaoCountry(hex), code, hex);
});

test('icaoCountry: invalid or non-ICAO ids give no country', () => {
  for (const v of ['', null, undefined, 'xyz', '~1234ab', '1234567', 'b9c2cf']) assert.equal(icaoCountry(v), '', String(v));
});

test('summarizeEntities: counts unique aircraft, not positions', () => {
  const rows = [
    { entity_id: 'ae1233', entity_type: 'aircraft', aircraft_type: 'C17', positions: 30 },
    { entity_id: 'ae0811', entity_type: 'aircraft', aircraft_type: 'C17', positions: 2 },
    { entity_id: '43c208', entity_type: 'aircraft', aircraft_type: 'A400', positions: '12' },
    { entity_id: '3f6087', entity_type: 'aircraft', aircraft_type: '', positions: 5, flag: '' },
    { entity_id: '211234567', entity_type: 'ship', positions: 40 },
  ];
  const s = summarizeEntities(rows);
  assert.deepEqual(s.totals, { aircraft: 4, ships: 1, countries: 3 });
  assert.deepEqual(s.countries[0], { code: 'US', aircraft: 2 });
  assert.deepEqual(s.types.find(t => t.type === 'C17'), { type: 'C17', aircraft: 2 });
  assert.equal(s.types.find(t => t.type === 'Unknown').aircraft, 1);
  // Most-observed first, with time ≈ positions × 10 min; ships excluded
  assert.equal(s.top[0].entity_id, 'ae1233');
  assert.equal(s.top[0].minutes_observed, 300);
  assert.equal(s.top.length, 4);
});

test('summarizeEntities: ground transmitters (TWR) are not counted as aircraft', () => {
  const s = summarizeEntities([{ entity_id: 'ae1233', entity_type: 'aircraft', aircraft_type: 'TWR', positions: 9 }]);
  assert.equal(s.totals.aircraft, 0);
});

test('summarizeEntities: feed country wins over the ICAO block', () => {
  const s = summarizeEntities([{ entity_id: 'ae1233', entity_type: 'aircraft', flag: 'NATO', positions: 1 }]);
  assert.equal(s.countries[0].code, 'NATO');
});
