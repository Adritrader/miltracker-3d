// Data-quality rules: geocoding, story de-duplication, headline severity, carrier ops.
// Run: npm test (from backend/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lw3d-test-'));
for (const k of ['OLLAMA_URL', 'GEMINI_API_KEY', 'SUPABASE_URL']) delete process.env[k];

const { createPlaceMatcher, headlineKey, cleanHeadline, decodeEntities } = await import('../services/textUtils.js');
const { geocodeNewsItem } = await import('../services/newsService.js');
const { classifySeverity, alertsFromNews } = await import('../services/aiDanger.js');
const { enrichWithCarrierOps } = await import('../services/carrierAirWing.js');

test('place matcher: whole words, most specific wins', () => {
  const match = createPlaceMatcher([
    { kw: 'kherson' }, { kw: 'south china sea' }, { kw: 'southern lebanon' },
    { kw: 'ukraine' }, { kw: 'china' }, { kw: 'lebanon' }, { kw: 'oman' }, { kw: 'niger' }, { kw: 'nigeria' }, { kw: 'aden' },
  ]);
  assert.equal(match('UN warns women and children face famine'), null, '"women" is not Oman');
  assert.equal(match('Nigeria army kills militants')?.kw, 'nigeria');
  assert.equal(match('Bin Laden son sanctioned'), null, '"Laden" is not Aden');
  assert.equal(match('China sends warships into the South China Sea')?.kw, 'south china sea');
  assert.equal(match('Israeli strikes in southern Lebanon')?.kw, 'southern lebanon');
  assert.equal(match('Drones hit Kherson, Ukraine says')?.kw, 'kherson');
});

test('news geocoding is stable between polls', () => {
  const a = geocodeNewsItem({ title: 'Drones hit Kherson overnight', url: 'https://x/1' });
  const b = geocodeNewsItem({ title: 'Drones hit Kherson overnight', url: 'https://x/1' });
  assert.equal(a.geocodedFrom, 'kherson');
  assert.deepEqual([a.lat, a.lon], [b.lat, b.lon]);
});

test('headline key merges syndicated copies of one story', () => {
  const k = headlineKey('Doctors Without Borders condemns Israeli strike that killed 2 Gaza staff');
  assert.equal(headlineKey('Doctors Without Borders condemns Israeli strike that killed 2 Gaza staff , and other Mideast news'), k);
  assert.equal(headlineKey('Doctors Without Borders condemns Israeli strike that killed 2 Gaza staff - Reuters'), k);
  assert.notEqual(headlineKey('Israeli strike kills 5 in Rafah'), k);
});

test('headline cleanup: GDELT spacing and HTML entities', () => {
  assert.equal(cleanHeadline('Drones Strike Plant in Tolyatti , Nizhnekamsk'), 'Drones Strike Plant in Tolyatti, Nizhnekamsk');
  assert.equal(cleanHeadline('Yemen war can end  tomorrow  if Houthis come'), 'Yemen war can end tomorrow if Houthis come');
  assert.equal(decodeEntities('Russia&#8217;s &amp; Ukraine&#x2019;s'), 'Russia’s & Ukraine’s');
});

test('severity: kinetic events are critical, commentary and politics are not', () => {
  const cases = [
    ['At least 10 killed across Ukraine; Russia downs over 1,200 drones overnight', 'critical'],
    ["Yemen's Houthis say they attacked Saudi Arabia's Jeddah port", 'critical'],
    ['Explosion rocks Beirut port', 'critical'],
    ['Palestinian man killed, IDF officer hurt in West Bank altercation', 'high'],
    ['‘A betrayal of his nation’: Hamas blasts Ra’am’s Abbas over stance', 'high'],
    ['As UN picks new leader, Israel sees Guterres’s exit as chance to restore ties', 'medium'],
    ['The Iran war is squeezing British households. It must be ended', 'low'],
    ['Bold Abroad, Guarded at Home: Understanding the Two Zelenskys', 'low'],
    ['Hippo kills tourist as she walked back to lodge in South Africa', 'low'],
    ['Israel is home. Be part of its future. - Sponsored Content', 'low'],
  ];
  for (const [title, want] of cases) assert.equal(classifySeverity(title), want, title);
});

test('credibility: only combat or surveillance aircraft nearby count, not transports', () => {
  const news = [{ title: 'Russian strike kills 3 in Kyiv', url: 'https://example.com/a', source: 'Example', publishedAt: '2026-12-04T10:00:00Z' }];
  const near = (aircraftType) => ({ lat: 50.45, lon: 30.52, aircraftType, on_ground: false });
  const reasons = (aircraft) => alertsFromNews(news, { aircraft })[0].credibilityReasons.join(' | ');
  assert.doesNotMatch(reasons([near('C17'), near('H60'), near('TEX2')]), /aircraft nearby/);
  assert.match(reasons([near('F16'), near('C17')]), /1 combat\/ISR aircraft nearby/);
  assert.doesNotMatch(reasons([{ ...near('F16'), on_ground: true }]), /aircraft nearby/);
});

test('severity: defence news is not a conflict alert; the war as background is not an event', () => {
  // Live headlines the old rules made critical or high (2026-12-04)
  const cases = [
    ['4 killed as Kyiv mall takes a direct Russian hit', 'critical'],
    ['Ukraine war latest: Russia bombards Kyiv Oblast with drones on third day of terror, kills 6 people', 'critical'],
    ['Zelensky: Ukraine needs more F-16s to shoot down jet-powered Shahed drones', 'high'],
    ['US-led military coalition is deploying to Gaza, Army general says', 'high'],
    ['Five ways European defense has changed since Russia’s invasion of Ukraine', 'low'],
    ['Norway Officially Selects AW101 Merlin Anti-Submarine Warfare Helicopters', 'medium'],
    ['Department of Air Force Updates Sexual Assault Policy to Improve Protections', 'medium'],
    ['Ukrainian heavy ground robot LOKO approved for military use – photos', 'medium'],
    ['2 soldiers killed in noncombat vehicle accident in Jordan', 'medium'],
    ['Senegal navy rescues 1,350 migrants from nine boats', 'medium'],
    // Figurative, or not war: an attack word needs a military or conflict context
    ['Eisenkot on cusp of new Israel government after torpedo attempt backfires', 'medium'],
    ["Vatican report finds 'explosion' of cases where nuns and friars are abused by superiors", 'low'],
    ['Argentina: Massive fire and explosions at petrochemical plant', 'low'],
    ['Ukraine says naval drone torpedoed a Russian landing ship', 'critical'],
    ['UK jobs and security boost as Norway chooses British helicopters to hunt Russian submarines', 'medium'],
    ['Americans’ Confidence in Military Slumps amid Iran War: Survey', 'medium'],
  ];
  for (const [title, want] of cases) assert.equal(classifySeverity(title), want, title);
});

test('alerts: one alert per syndicated story', () => {
  const t = 'Doctors Without Borders condemns Israeli strike that killed 2 Gaza staff';
  const news = [
    { title: t, url: 'https://a/1', source: 'chicagotribune.com', publishedAt: new Date().toISOString() },
    { title: `${t} , and other Mideast news`, url: 'https://b/2', source: 'goskagit.com', publishedAt: new Date().toISOString() },
    { title: `${t} - AP`, url: 'https://c/3', source: 'inquirer.com', publishedAt: new Date().toISOString() },
  ];
  const alerts = alertsFromNews(news, {});
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].classifiedBy, 'rules');
});

test('zone activity counts place-level reports only, over 72 h', async () => {
  const { analyzeLocalDanger } = await import('../services/aiDanger.js');
  const now = new Date().toISOString();
  const old = new Date(Date.now() - 80 * 3600_000).toISOString();
  const news = [
    geocodeNewsItem({ title: 'Israeli strike in Rafah', url: 'u1', publishedAt: now }),
    geocodeNewsItem({ title: 'Israel cabinet meets on budget', url: 'u2', publishedAt: now }),   // country centroid
    geocodeNewsItem({ title: 'Shelling in Khan Younis', url: 'u3', publishedAt: old }),          // too old
  ];
  const gaza = analyzeLocalDanger([], [], news).dangerZones.find(z => z.id === 'gaza');
  assert.equal(gaza.recentReports, 1);
  assert.ok(gaza.lastReportAt);
  // Large zones covering a whole country do count country-level reports
  const ua = analyzeLocalDanger([], [], [geocodeNewsItem({ title: 'Ukraine reports drone attacks', url: 'u4', publishedAt: now })])
    .dangerZones.find(z => z.id === 'ukraine');
  assert.equal(ua.recentReports, 1);
  assert.ok(!/under attack/i.test(analyzeLocalDanger([], [], []).dangerZones.map(z => z.name).join(' ')));
});

test('carrier ops: never from home-port baselines, needs real evidence', () => {
  const carrier = { name: 'USS GEORGE WASHINGTON CVN-73', lat: 35.29, lon: 139.67, type: 'Carrier' };
  const nearby = { callsign: 'RCH123', icao24: 'ae07e1', aircraftType: 'C17', lat: 35.4, lon: 139.4, altitudeFt: 2000, on_ground: false };
  // Baseline (home port) carrier: no link, even for a low aircraft next to it
  assert.equal(enrichWithCarrierOps([nearby], [{ ...carrier, isBaseline: true }])[0].carrierOps, undefined);
  // US military hex alone is not naval evidence any more
  assert.equal(enrichWithCarrierOps([{ ...nearby, lat: 50, lon: 8 }], [carrier])[0].carrierOps, undefined);
  // Live carrier + low airborne shipborne type within 50 km → proximity
  const hornet = { ...nearby, callsign: 'XYZ1', aircraftType: 'F18S' };
  assert.equal(enrichWithCarrierOps([hornet], [carrier])[0].carrierOps?.matchType, 'proximity');
  // Not for a C-17 at the same spot
  assert.equal(enrichWithCarrierOps([nearby], [carrier])[0].carrierOps, undefined);
  // Squadron callsign: prefix + digits on a shipborne type; not EAGLEX7, not a tanker
  assert.equal(enrichWithCarrierOps([{ ...hornet, callsign: 'EAGLE01', lat: 10, lon: 10 }], [])[0].carrierOps?.matchType, 'callsign');
  assert.equal(enrichWithCarrierOps([{ ...hornet, callsign: 'EAGLEX7', lat: 10, lon: 10 }], [])[0].carrierOps, undefined);
  assert.equal(enrichWithCarrierOps([{ ...hornet, callsign: 'EAGLE01', aircraftType: 'K35R', lat: 10, lon: 10 }], [])[0].carrierOps, undefined);
});

test('carrier names: exact hulls and names only, not any vessel with the word', async () => {
  const { enrichWithCarrierOps } = await import('../services/carrierAirWing.js');
  const hornet = { callsign: 'XYZ1', icao24: 'ae07e1', aircraftType: 'F18S', lat: 35.4, lon: 139.4, altitudeFt: 2000, on_ground: false };
  const at = (name) => enrichWithCarrierOps([hornet], [{ name, lat: 35.29, lon: 139.67 }])[0].carrierOps?.matchType;
  for (const n of ['USS GERALD R FORD', 'USS GERALD R. FORD (CVN 78)', 'HMS QUEEN ELIZABETH', 'ITS CAVOUR', 'USS WASP LHD-1', 'JUAN CARLOS I', 'FS CHARLES DE GAULLE'])
    assert.equal(at(n), 'proximity', n);
  for (const n of ['FORD TRANSIT', 'LINCOLN', 'WASP', 'CANBERRA EXPRESS', 'KNM THOR HEYERDAHL'])
    assert.equal(at(n), undefined, n);
});
