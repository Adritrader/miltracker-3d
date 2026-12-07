#!/usr/bin/env node
/**
 * Builds frontend/public/data/military-strength.json: the approximate
 * military strength of the main countries, for the "Military strength" layer.
 * Every figure keeps its source and year; nothing is estimated here.
 *
 *   node scripts/build-military-strength.mjs
 *
 * Sources (fetched on each run, the Wikipedia revisions are recorded):
 *  - Military spending and % of GDP: SIPRI, via the World Bank API (CC BY 4.0)
 *  - Personnel (active, reserve, paramilitary): IISS The Military Balance,
 *    via Wikipedia's list of countries by military personnel (CC BY-SA 4.0)
 *  - Equipment (tanks, ships, combat aircraft, attack helicopters): IISS The
 *    Military Balance 2020 and Flight Global World Air Forces 2023, via
 *    Wikipedia's list of countries by military equipment (CC BY-SA 4.0).
 *    Approximate and dated: losses in current wars are not reflected.
 *  - Nuclear warheads: SIPRI Yearbook, via Wikipedia's list of states with
 *    nuclear weapons (CC BY-SA 4.0)
 *  - Map position: Natural Earth label points (public domain)
 *
 * Countries: the TOP spenders plus EXTRA ones with large forces but no World
 * Bank spending figure. Run it again to refresh; check the warnings it prints.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'frontend/public/data/military-strength.json');
const UA = 'military-strength-data-build/1.0';
const TOP = 40;
const EXTRA = ['PRK', 'TWN', 'EGY', 'ARE'];

// ISO3 → [display name, name in the personnel list, code in the equipment list, name in the nuclear list]
const COUNTRIES = {
  USA: ['United States', 'United States', 'US', 'United States'],
  CHN: ['China', 'China', 'PRC', 'China'],
  RUS: ['Russia', 'Russia', 'RUS', 'Russian Federation'],
  DEU: ['Germany', 'Germany', 'GER'],
  IND: ['India', 'India', 'IND', 'India'],
  GBR: ['United Kingdom', 'United Kingdom', 'UK', 'United Kingdom'],
  UKR: ['Ukraine', 'Ukraine', 'UKR'],
  SAU: ['Saudi Arabia', 'Saudi Arabia', 'SAU'],
  FRA: ['France', 'France', 'FRA', 'France'],
  JPN: ['Japan', 'Japan', 'JPN'],
  ISR: ['Israel', 'Israel', 'ISR', 'Israel'],
  ITA: ['Italy', 'Italy', 'ITA'],
  KOR: ['South Korea', 'South Korea', 'ROK'],
  POL: ['Poland', 'Poland', 'POL'],
  ESP: ['Spain', 'Spain', 'ESP'],
  CAN: ['Canada', 'Canada', 'CAN'],
  AUS: ['Australia', 'Australia', 'AUS'],
  TUR: ['Turkey', 'Turkey', 'TUR'],
  NLD: ['Netherlands', 'Netherlands', 'NLD'],
  DZA: ['Algeria', 'Algeria', 'ALG'],
  BRA: ['Brazil', 'Brazil', 'BRA'],
  SGP: ['Singapore', 'Singapore', 'SGP'],
  NOR: ['Norway', 'Norway', 'NOR'],
  SWE: ['Sweden', 'Sweden', 'SWE'],
  IDN: ['Indonesia', 'Indonesia', 'IDN'],
  DNK: ['Denmark', 'Denmark', 'DNK'],
  BEL: ['Belgium', 'Belgium', 'BEL'],
  COL: ['Colombia', 'Colombia', 'COL'],
  MEX: ['Mexico', 'Mexico', 'MEX'],
  PAK: ['Pakistan', 'Pakistan', 'PAK', 'Pakistan'],
  VNM: ['Vietnam', 'Vietnam', 'VNM'],
  ROU: ['Romania', 'Romania', 'ROM'],
  GRC: ['Greece', 'Greece', 'GRC'],
  KWT: ['Kuwait', 'Kuwait', 'KWT'],
  FIN: ['Finland', 'Finland', 'FIN'],
  CHE: ['Switzerland', 'Switzerland', 'CHE'],
  IRN: ['Iran', 'Iran', 'IRN'],
  CZE: ['Czechia', 'Czech Republic', 'CZE'],
  IRQ: ['Iraq', 'Iraq', 'IRQ'],
  PHL: ['Philippines', 'Philippines', 'PHL'],
  AUT: ['Austria', 'Austria', 'AUT'],
  MAR: ['Morocco', 'Morocco', 'MAR'],
  OMN: ['Oman', 'Oman', 'OMN'],
  THA: ['Thailand', 'Thailand', 'THA'],
  PRT: ['Portugal', 'Portugal', 'PRT'],
  CHL: ['Chile', 'Chile', 'CHL'],
  HUN: ['Hungary', 'Hungary', 'HUN'],
  AZE: ['Azerbaijan', 'Azerbaijan', 'AZE'],
  MYS: ['Malaysia', 'Malaysia', 'MYS'],
  ARG: ['Argentina', 'Argentina', 'ARG'],
  BGD: ['Bangladesh', 'Bangladesh', 'BGD'],
  ZAF: ['South Africa', 'South Africa', 'RSA'],
  PRK: ['North Korea', 'North Korea', 'DPRK', 'North Korea'],
  TWN: ['Taiwan', 'Taiwan', 'ROC'],
  EGY: ['Egypt', 'Egypt', 'EGY'],
  ARE: ['United Arab Emirates', 'United Arab Emirates', 'UAE'],
  QAT: ['Qatar', 'Qatar', 'QAT'],
  NGA: ['Nigeria', 'Nigeria', 'NGA'],
};
// Not in the World Bank's country list
const ISO2 = { TWN: 'TW' };
// Shown under the equipment of countries whose stocks changed a lot since the source year
const NOTES = {
  RUS: 'Equipment counts predate the 2022 invasion of Ukraine and do not reflect losses since.',
  UKR: 'Equipment counts predate the 2022 invasion and do not reflect losses or Western deliveries since.',
};
// Equipment columns, in the order of the Wikipedia table (after the budget)
const EQUIPMENT = ['tanks', 'carriers', 'amphibious', 'cruisers', 'destroyers', 'frigates', 'corvettes', 'subsNuclear', 'subsOther', 'combatAircraft', 'attackHelicopters'];

const warnings = [];
const warn = (m) => { warnings.push(m); console.warn(`! ${m}`); };

async function getJson(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA } });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return res.json();
}

async function worldBank(indicator) {
  const [, rows] = await getJson(`https://api.worldbank.org/v2/country/all/indicator/${indicator}?format=json&mrnev=1&per_page=400`);
  return Object.fromEntries((rows || []).filter(r => r.value != null).map(r => [r.countryiso3code, { value: r.value, year: Number(r.date) }]));
}

async function wikipedia(title) {
  const d = await getJson(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=wikitext|revid&format=json&formatversion=2&redirects=1`);
  if (!d.parse) throw new Error(`Wikipedia: no page ${title}`);
  return { text: d.parse.wikitext, url: `https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(d.parse.title.replace(/ /g, '_'))}&oldid=${d.parse.revid}` };
}

/** Wikitext cell → plain text: no references, notes, templates' markup or links. */
function plain(s) {
  return String(s)
    .replace(/<ref[^>]*\/>/g, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '')
    .replace(/\{\{efn[\s\S]*?\}\}(\}\})?/g, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .trim();
}
/** Leading whole number of a cell ("1,517", "2 (Helicopter)"); null when there is none. */
function count(s) {
  const m = plain(s).match(/^(\d[\d,]*)/);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}
/** Text in brackets after the number, kept as a note ("inactive", "Helicopter"). */
function aside(s) {
  const m = plain(s).match(/^\d[\d,]*\s*\(([^)]+)\)/);
  return m ? m[1].trim() : null;
}

function parsePersonnel(text) {
  const out = {};
  const parts = text.split('{{Number of soldiers').slice(1);
  for (const p of parts) {
    const field = (k) => (p.match(new RegExp(`\\|\\s*${k}\\s*=\\s*([^|}]*)`)) || [])[1]?.trim();
    const country = field('country');
    if (!country) continue;
    const year = (p.match(/IISS\s*(\d{4})/) || [])[1];
    const n = (k) => { const v = Number(String(field(k) || '').replace(/[,\s]/g, '')); return Number.isFinite(v) ? v : null; };
    out[country] = { active: n('active'), reserve: n('reserve'), paramilitary: n('paramilitary'), year: year ? Number(year) : null, wiki: field('military') || null };
  }
  return out;
}

function parseEquipment(text) {
  const start = text.indexOf('{|class="sortable');
  const end = text.indexOf('\n|}', start);
  if (start < 0 || end < 0) throw new Error('equipment table not found');
  const out = {};
  for (const raw of text.slice(start, end).split(/\n\|-[^\n]*/).slice(2)) {
    const cells = raw.replace(/^\s*\|/, '').replace(/\n\s*\|\|?/g, '||').split('||');
    const code = (cells[0].match(/\{\{([A-Za-z]+)\}\}/) || [])[1];
    if (!code) continue;
    const values = cells.slice(2, 2 + EQUIPMENT.length);
    const row = {}; const notes = {};
    EQUIPMENT.forEach((k, i) => { row[k] = count(values[i] ?? ''); const a = aside(values[i] ?? ''); if (a) notes[k] = a; });
    out[code] = { ...row, ...(Object.keys(notes).length ? { notes } : {}) };
  }
  return out;
}

function parseNuclear(text) {
  const start = text.indexOf('Overview of nuclear states');
  const end = text.indexOf('\n|}', start);
  if (start < 0 || end < 0) throw new Error('nuclear table not found');
  const table = text.slice(start, end);
  const year = Number((table.match(/!\s*Total<ref[\s\S]*?\|date=[^|}]*?(\d{4})/) || [])[1]) || null;
  const out = {};
  for (const raw of table.split(/\n\|-[^\n]*/).slice(1)) {
    const cells = raw.replace(/^\s*\|/, '').replace(/\n\s*[|!]\|?/g, '||').split('||');
    const name = (cells[0].match(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/) || [])[1];
    const total = count(cells[1] ?? ''); const deployed = count(cells[2] ?? '');
    if (name && total != null) out[name.trim()] = { total, deployed, year };
  }
  return out;
}

async function main() {
  console.log('Fetching sources…');
  const [spend, share, wbCountries, pers, eqp, nuc, ne] = await Promise.all([
    worldBank('MS.MIL.XPND.CD'),
    worldBank('MS.MIL.XPND.GD.ZS'),
    getJson('https://api.worldbank.org/v2/country?format=json&per_page=400').then(([, rows]) => Object.fromEntries(rows.map(c => [c.id, c]))),
    wikipedia('List of countries by number of military and paramilitary personnel'),
    wikipedia('List of countries by level of military equipment'),
    wikipedia('List of states with nuclear weapons'),
    getJson('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson'),
  ]);
  const personnel = parsePersonnel(pers.text);
  const equipment = parseEquipment(eqp.text);
  const nuclear = parseNuclear(nuc.text);
  const labels = {};
  for (const f of ne.features) {
    const p = f.properties;
    for (const k of [p.ADM0_A3, p.ISO_A3, p.ISO_A3_EH]) if (k && k !== '-99' && !labels[k]) labels[k] = [p.LABEL_Y, p.LABEL_X];
  }

  // Countries: the top spenders (real countries only, not regions) and the extra ones
  const ranked = Object.entries(spend)
    .filter(([iso3]) => wbCountries[iso3] && wbCountries[iso3].region?.id !== 'NA')
    .sort((a, b) => b[1].value - a[1].value)
    .map(([iso3], i) => [iso3, i + 1]);
  const rank = Object.fromEntries(ranked);
  const chosen = [...ranked.slice(0, TOP).map(([iso3]) => iso3), ...EXTRA.filter(c => !rank[c] || rank[c] > TOP)];

  const countries = [];
  for (const iso3 of chosen) {
    const names = COUNTRIES[iso3];
    if (!names) { warn(`${iso3} is in the top ${TOP} but not in COUNTRIES: add its names to include it`); continue; }
    const [name, persName, eqCode, nucName] = names;
    const wb = wbCountries[iso3];
    const at = labels[iso3] || (wb?.latitude ? [Number(wb.latitude), Number(wb.longitude)] : null);
    if (!at) { warn(`${iso3}: no position`); continue; }
    const p = personnel[persName];
    if (!p) warn(`${iso3}: no personnel row "${persName}"`);
    const e = equipment[eqCode];
    if (!e) warn(`${iso3}: no equipment row {{${eqCode}}}`);
    const n = nucName ? nuclear[nucName] : null;
    if (nucName && !n) warn(`${iso3}: no nuclear row "${nucName}"`);
    countries.push({
      iso3,
      iso2: ISO2[iso3] || wb?.iso2Code || null,
      name,
      lat: Math.round(at[0] * 1000) / 1000,
      lon: Math.round(at[1] * 1000) / 1000,
      rank: rank[iso3] || null,
      spending: spend[iso3] ? {
        usd: Math.round(spend[iso3].value),
        year: spend[iso3].year,
        pctGdp: share[iso3] ? Math.round(share[iso3].value * 100) / 100 : null,
      } : null,
      personnel: p ? { active: p.active, reserve: p.reserve, paramilitary: p.paramilitary, year: p.year } : null,
      equipment: e || null,
      nuclear: n ? { total: n.total, deployed: n.deployed, year: n.year } : null,
      wiki: p?.wiki || null,
      ...(NOTES[iso3] ? { note: NOTES[iso3] } : {}),
    });
  }
  const nucYear = Object.values(nuclear)[0]?.year;
  const spendYear = Math.max(...countries.map(c => c.spending?.year || 0));
  const sources = [
    { id: 'spending', covers: 'Military spending and share of GDP', name: `SIPRI Military Expenditure Database, via the World Bank (${spendYear})`, url: 'https://data.worldbank.org/indicator/MS.MIL.XPND.CD', licence: 'CC BY 4.0' },
    { id: 'personnel', covers: 'Active, reserve and paramilitary personnel', name: 'IISS The Military Balance, via Wikipedia', url: pers.url, licence: 'CC BY-SA 4.0' },
    { id: 'equipment', covers: 'Tanks, ships, combat aircraft and attack helicopters (approximate)', name: 'IISS The Military Balance 2020 and Flight Global World Air Forces 2023, via Wikipedia', url: eqp.url, licence: 'CC BY-SA 4.0' },
    { id: 'nuclear', covers: 'Nuclear warheads (stockpile and deployed)', name: `SIPRI Yearbook${nucYear ? ` ${nucYear}` : ''}, via Wikipedia`, url: nuc.url, licence: 'CC BY-SA 4.0' },
    { id: 'position', covers: 'Position on the map', name: 'Natural Earth label points', url: 'https://www.naturalearthdata.com/', licence: 'Public domain' },
  ];
  const head = {
    generatedAt: new Date().toISOString(),
    licence: 'CC BY-SA 4.0 (contains data from Wikipedia); see each source',
    sources,
  };
  // One country per line: readable diffs when the data is refreshed
  const json = `${JSON.stringify(head, null, 1).replace(/\n}$/, '')},\n "countries": [\n${countries.map(c => `  ${JSON.stringify(c)}`).join(',\n')}\n ]\n}\n`;
  JSON.parse(json);
  fs.writeFileSync(OUT, json);
  console.log(`Wrote ${countries.length} countries to ${path.relative(ROOT, OUT)}${warnings.length ? ` with ${warnings.length} warning(s)` : ''}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
