// The data behind the "Military strength" layer (frontend/public/data/military-strength.json,
// built by scripts/build-military-strength.mjs): complete, plausible and with its sources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const data = JSON.parse(fs.readFileSync(new URL('../../frontend/public/data/military-strength.json', import.meta.url), 'utf8'));
const byIso = Object.fromEntries(data.countries.map(c => [c.iso3, c]));
const whole = (v) => v == null || (Number.isInteger(v) && v >= 0);

test('every figure names its source, year and licence', () => {
  const ids = data.sources.map(s => s.id);
  for (const id of ['spending', 'personnel', 'equipment', 'nuclear', 'position']) assert.ok(ids.includes(id), id);
  for (const s of data.sources) {
    assert.match(s.url, /^https:\/\//, s.id);
    assert.ok(s.licence && s.name && s.covers, s.id);
  }
  // Wikipedia figures are pinned to the revision they were read from
  for (const s of data.sources.filter(x => x.url.includes('wikipedia.org'))) assert.match(s.url, /oldid=\d+/, s.id);
});

test('the main powers are there, each placed inside its own country', () => {
  assert.ok(data.countries.length >= 40);
  for (const iso3 of ['USA', 'CHN', 'RUS', 'IND', 'GBR', 'FRA', 'DEU', 'JPN', 'KOR', 'ISR', 'IRN', 'UKR', 'TUR', 'PAK', 'PRK', 'TWN', 'ESP']) {
    assert.ok(byIso[iso3], iso3);
  }
  assert.equal(new Set(data.countries.map(c => c.iso3)).size, data.countries.length, 'no duplicates');
  for (const c of data.countries) {
    assert.ok(c.lat >= -60 && c.lat <= 75 && c.lon >= -180 && c.lon <= 180, c.iso3);
    assert.match(c.iso2 || '', /^[A-Z]{2}$/, c.iso3);
  }
  // A few positions, roughly: the label point of each country
  const near = (c, lat, lon) => Math.abs(c.lat - lat) < 12 && Math.abs(c.lon - lon) < 25;
  assert.ok(near(byIso.USA, 39, -98) && near(byIso.ESP, 40, -3.5) && near(byIso.TWN, 23.7, 121) && near(byIso.ISR, 31, 35));
});

test('figures are whole, non-negative and plausible', () => {
  for (const c of data.countries) {
    if (c.spending) {
      assert.ok(c.spending.usd > 1e8 && c.spending.usd < 5e12, `${c.iso3} spending`);
      assert.ok(c.spending.year >= 2020, `${c.iso3} spending year`);
      assert.ok(c.spending.pctGdp == null || (c.spending.pctGdp > 0 && c.spending.pctGdp < 60), `${c.iso3} % of GDP`);
    }
    if (c.personnel) for (const k of ['active', 'reserve', 'paramilitary']) assert.ok(whole(c.personnel[k]), `${c.iso3} ${k}`);
    if (c.equipment) for (const [k, v] of Object.entries(c.equipment)) if (k !== 'notes') assert.ok(whole(v), `${c.iso3} ${k}`);
    if (c.nuclear) assert.ok(c.nuclear.total > 0 && c.nuclear.deployed <= c.nuclear.total, `${c.iso3} warheads`);
  }
  // The ranking follows spending
  const ranked = data.countries.filter(c => c.rank).sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < ranked.length; i++) assert.ok(ranked[i - 1].spending.usd >= ranked[i].spending.usd);
  assert.equal(byIso.USA.rank, 1);
});

test('the nine nuclear-armed states, and only those, have warheads', () => {
  const armed = data.countries.filter(c => c.nuclear).map(c => c.iso3).sort();
  assert.deepEqual(armed, ['CHN', 'FRA', 'GBR', 'IND', 'ISR', 'PAK', 'PRK', 'RUS', 'USA']);
});

test('the main powers have personnel and equipment figures', () => {
  for (const iso3 of ['USA', 'CHN', 'RUS', 'IND', 'GBR', 'FRA', 'DEU', 'JPN', 'KOR', 'ISR', 'IRN', 'UKR', 'TUR', 'PRK', 'TWN']) {
    const c = byIso[iso3];
    assert.ok(c.personnel?.active > 0, `${iso3} personnel`);
    assert.ok(c.equipment && c.equipment.combatAircraft > 0, `${iso3} equipment`);
  }
  // Countries at war carry a note that the equipment counts predate it
  assert.match(byIso.RUS.note, /2022/);
  assert.match(byIso.UKR.note, /2022/);
});

test('card rankings: largest figure, places with ties, nothing for zero', async () => {
  const { rankings, forcesCards, formatCompact } = await import('../../frontend/src/utils/militaryStrength.js');
  const r = rankings([
    { iso3: 'A', equipment: { tanks: 10, carriers: 0 } },
    { iso3: 'B', equipment: { tanks: 30, carriers: 2 } },
    { iso3: 'C', equipment: { tanks: 10, carriers: 0 } },
  ]);
  assert.equal(r.tanks.max, 30);
  assert.equal(r.tanks.leader, 'B');
  assert.deepEqual(r.tanks.rank, { B: 1, A: 2, C: 2 });
  assert.deepEqual(r.carriers.rank, { B: 1 });
  const cards = forcesCards(data);
  assert.equal(cards.USA.stats.spending.rank, 1);
  assert.equal(cards.RUS.stats.warheads.rank, 1);
  assert.equal(cards.ESP.stats.warheads.rank, null);
  assert.equal(cards.ESP.countryCount, data.countries.length);
  assert.deepEqual([1134000, 13800, 122200, 5750].map(formatCompact), ['1.13M', '13.8k', '122k', '5,750']);
});

test('every silhouette the card uses is drawn', async () => {
  const { SILHOUETTES, silhouetteSvg } = await import('../../frontend/src/utils/forceSilhouettes.js');
  for (const k of ['fighter', 'helicopter', 'tank', 'carrier', 'destroyer', 'frigate', 'corvette', 'submarine', 'amphibious', 'soldier', 'nuclear']) {
    assert.ok(SILHOUETTES[k]?.paths.length, k);
    assert.ok(SILHOUETTES[k].paths.every(d => /^M[\d.,\s\-A-Za-z]+$/.test(d) && !d.includes('NaN')), k);
    assert.match(silhouetteSvg(k), /^<svg [^>]*viewBox="0 0 \d+ \d+"/);
  }
});
