// Live AIS warship detection, camera status parsing and the compact timeline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lw3d-test-'));
const { mmsiCountry, isShipMmsi } = await import('../services/mmsiCountry.js');
const { classifyVessel, cleanAisText, parseAisTime, ingest, getAisShips } = await import('../services/aisLive.js');
const { aisTime } = await import('../services/vesselFinder.js');
const { parseWatchPage, getCameras, CAMERAS } = await import('../services/cameraService.js');
const { recordSnapshot, getReplay } = await import('../services/positionTracker.js');

test('mmsiCountry: flag state from the MID, including prefixed station types', () => {
  assert.equal(mmsiCountry('232035462'), 'GB');   // HMS DAGGER
  assert.equal(mmsiCountry('245939000'), 'NL');   // HNLMS LUYMES
  assert.equal(mmsiCountry('369952000'), 'US');
  assert.equal(mmsiCountry('263000000'), 'PT');   // NATO WARSHIP F334
  assert.equal(mmsiCountry('985631234'), 'SG');   // craft associated with a parent ship (98 + MID)
  assert.equal(mmsiCountry('12345'), '');
  assert.equal(isShipMmsi('992351234'), false);   // aid to navigation
  assert.equal(isShipMmsi('970123456'), false);   // SART
  assert.equal(isShipMmsi('232035462'), true);
});

test('classifyVessel: type 35, generic names, and hull prefixes only on their own flag', () => {
  assert.equal(classifyVessel('211211450', 'GERMAN WARSHIP A50'), 'name');
  assert.equal(classifyVessel('263000000', 'NATO WARSHIP F334'), 'name');
  assert.equal(classifyVessel('232035462', 'HMS DAGGER'), 'name');
  assert.equal(classifyVessel('245939000', 'HNLMS LUYMES'), 'name');
  assert.equal(classifyVessel('219002067', 'ALSIN', 35), 'declared');
  // false positives seen on the live feed
  assert.equal(classifyVessel('578001300', 'LE BOUGAINVILLE'), null);  // Ponant cruise ship, not Irish Navy
  assert.equal(classifyVessel('226010960', 'LE BOURGOGNE'), null);     // French river cruiser
  assert.equal(classifyVessel('244690632', 'HS COBUS'), null);         // Dutch barge, not Hellenic Navy
  assert.equal(classifyVessel('352005007', 'NAVE PERSEUS'), null);     // Panama-flagged merchant
  assert.equal(classifyVessel('219005313', 'ARA'), null);
  assert.equal(classifyVessel('636015834', 'MAERSK OHIO', 70), null);
});

test('aisstream helpers: padded names and timestamps', () => {
  assert.equal(cleanAisText('HMS DAGGER@@@@@  '), 'HMS DAGGER');
  assert.equal(parseAisTime('2026-12-01 17:09:59.535809692 +0000 UTC'), '2026-12-01T17:09:59.000Z');
  assert.equal(aisTime('2026-12-01T19:32:45'), '2026-12-01T19:32:45.000Z');   // Kystverket: UTC without zone
  assert.equal(aisTime(1796153578400), new Date(1796153578400).toISOString());
});

test('ingest: a declared warship keeps its identity, position and report time', () => {
  const now = new Date();
  const t = `${now.toISOString().slice(0, 10)} ${now.toISOString().slice(11, 19)}.1 +0000 UTC`;
  // Static data first (type 35), then a position report with no name
  ingest({ MessageType: 'ShipStaticData', MetaData: { MMSI: 211210280, ShipName: 'GORCH FOCK@@', latitude: 54.32, longitude: 10.14, time_utc: t },
    Message: { ShipStaticData: { Type: 35, Destination: 'KIEL@@', CallSign: 'DRAX' } } });
  const ship = ingest({ MessageType: 'PositionReport', MetaData: { MMSI: 211210280, ShipName: '', latitude: 54.4, longitude: 10.2, time_utc: t },
    Message: { PositionReport: { Sog: 7.4, Cog: 45.2, TrueHeading: 511 } } });
  assert.equal(ship.name, 'GORCH FOCK');
  assert.equal(ship.flag, 'DE');
  assert.equal(ship.detection, 'declared');
  assert.equal(ship.heading, 45.2);              // TrueHeading 511 = not available → course
  assert.equal(ship.velocity, 7.4);
  assert.equal(ship.destination, 'KIEL');
  assert.ok(getAisShips().some(s => s.mmsi === '211210280'));
  // A merchant ship is ignored
  assert.equal(ingest({ MessageType: 'PositionReport', MetaData: { MMSI: 636015834, ShipName: 'MAERSK OHIO', latitude: 1, longitude: 2, time_utc: t },
    Message: { PositionReport: { Sog: 12 } } }), null);
});

test('parseWatchPage: live, ended, unavailable and bot-check pages', () => {
  const page = (status, extra = '') => `..."playabilityStatus":{"status":"${status}","x":1}...${extra}`;
  assert.deepEqual(parseWatchPage(page('OK', '"isLiveNow":true')), { exists: true, live: true, embeddable: true });
  assert.deepEqual(parseWatchPage(page('OK', '"isLiveNow":false')), { exists: true, live: false, embeddable: true });
  assert.equal(parseWatchPage(page('OK', '"isLiveNow":true,"playableInEmbed":false')).embeddable, false);
  assert.equal(parseWatchPage(page('ERROR')).exists, false);
  assert.equal(parseWatchPage(page('LOGIN_REQUIRED', "Sign in to confirm you're not a bot")), null);
  assert.equal(parseWatchPage('<html>consent</html>'), null);
});

test('cameras: every entry has an id, coordinates and a YouTube source; served as nocookie embeds', () => {
  const ids = new Set();
  for (const c of CAMERAS) {
    assert.ok(!ids.has(c.id), `duplicate ${c.id}`); ids.add(c.id);
    assert.ok(Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180, c.id);
    assert.match(c.youtube.video, /^[\w-]{11}$/, c.id);
    assert.match(c.youtube.channel, /^UC[\w-]{22}$/, c.id);
    assert.ok(['webcam', 'multicam', 'tv'].includes(c.kind), c.id);
  }
  const served = getCameras();
  assert.equal(served.length, CAMERAS.length);   // nothing checked yet → all 'unknown', all served
  assert.ok(served.every(c => c.feedUrl.startsWith('https://www.youtube-nocookie.com/embed/') && c.watchUrl && !('youtube' in c)));
});

test('timeline: compact frames keep altitude, type and country, and are far smaller', () => {
  const aircraft = Array.from({ length: 300 }, (_, i) => ({
    id: `ae${String(i).padStart(4, '0')}`, lat: 50 + i / 1000, lon: 10 + i / 1000, heading: 90, altitudeFt: 31000, altitude: 9449,
    velocity: 440, on_ground: false, callsign: `RCH${i}`, aircraftType: 'C17', country: 'US', registration: `05-${i}`,
    squadron: 'x'.repeat(40), source: 'adsb.fi', military: true,
  }));
  const ships = [{ id: '211210280', lat: 54.4, lon: 10.2, heading: 45, velocity: 7.4, name: 'GORCH FOCK', flag: 'DE' }];
  for (let i = 0; i < 10; i++) recordSnapshot(aircraft, ships);
  const replay = getReplay();
  assert.equal(replay.v, 2);
  assert.equal(replay.frames.length, 10);
  assert.deepEqual(replay.frames[0].a[0], ['ae0000', 50, 10, 90, 31000, 440, 0]);
  assert.deepEqual(replay.meta.a.ae0000, ['RCH0', 'C17', 'US', '05-0']);
  assert.deepEqual(replay.meta.s['211210280'], ['GORCH FOCK', 'DE']);
  const perFrame = JSON.stringify(replay).length / 10;
  assert.ok(perFrame < 15_000, `~${Math.round(perFrame)} bytes per frame`);
});
