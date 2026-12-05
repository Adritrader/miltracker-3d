/**
 * AI Danger Detection Service
 *
 * 1. Rule-based local analysis (no API required)
 * 2. LLM threat assessment via llm.js — self-hosted Ollama first, Google Gemini
 *    as fallback (free key: https://aistudio.google.com/app/apikey)
 */

import { resolveGeminiModel } from './geminiModel.js';
import { generateJSON, aiEnabled } from './llm.js';
import { cleanHeadline, headlineKey, hashId, createPlaceMatcher, stableJitter } from './textUtils.js';
import { getClassification } from './newsClassifier.js';

/** Call this at startup to log the selected model immediately (see geminiModel.js). */
export async function probeGeminiModel(key) {
  try { await resolveGeminiModel(key); } catch (e) { console.error('[AI] Probe failed:', e.message); }
}

// ─── Static conflict / restricted zones ────────────────────────────────────────
// NOTE (I2): These are circular threat zones (lat/lon/radius) used for danger zone
// visualisation and alert generation on the backend.
// Different purpose from OPERATIONAL_ZONES in frontend/src/utils/militaryFilter.js,
// which are rectangular bounding boxes used only to filter aircraft display on the map.
// When adding/removing a major conflict area, update BOTH lists.
const CONFLICT_ZONES = [
  { id: 'ukraine',       name: 'Ukraine Conflict Zone',          lat: 48.38, lon: 31.17, radius: 600, severity: 'critical', color: '#ff0000' },
  { id: 'gaza',          name: 'Gaza Strip Operations',          lat: 31.35, lon: 34.35, radius: 80,  severity: 'critical', color: '#ff0000' },
  // Israel/Lebanon: single zone covers both fronts (north front folded into Lebanon zone)
  { id: 'lebanon',       name: 'Israel–Lebanon–Gaza Ops',       lat: 33.20, lon: 35.50, radius: 200, severity: 'critical', color: '#ff0000' },
  // Iran: single zone covers airspace + nuclear sites (iran_nuclear sub-zone removed)
  { id: 'iran_airspace', name: 'Iran Restricted Airspace',      lat: 32.43, lon: 53.69, radius: 700, severity: 'critical', color: '#ff0000' },
  // Persian Gulf + Hormuz together (strait_hormuz + bahrain sub-zones removed)
  { id: 'persiangulf',   name: 'Persian Gulf / Strait of Hormuz', lat: 26.50, lon: 53.00, radius: 450, severity: 'critical', color: '#ff0000' },
  { id: 'red_sea',       name: 'Red Sea (Houthi Zone)',          lat: 20.00, lon: 38.00, radius: 500, severity: 'critical', color: '#ff0000' },
  { id: 'iraq_syria',    name: 'Iraq-Syria Border Ops',          lat: 34.00, lon: 40.00, radius: 350, severity: 'high',     color: '#ff6600' },
  // Added Mar 2026 after Iranian missile/drone attacks on coalition bases. Names are
  // neutral on purpose ("Under Attack" stayed on the map for months): current
  // activity comes from recentReports (see analyzeLocalDanger). Last reviewed 2026-12-01.
  { id: 'kuwait',        name: 'Kuwait / US Bases',              lat: 29.37, lon: 47.98, radius: 150, severity: 'critical', color: '#ff0000' },
  { id: 'cyprus',        name: 'Cyprus / RAF Akrotiri',          lat: 34.72, lon: 33.05, radius: 120, severity: 'critical', color: '#ff0000' },
  { id: 'taiwan_strait', name: 'Taiwan Strait Tensions',               lat: 24.50, lon: 119.50,radius: 300, severity: 'high',     color: '#ff6600' },
  { id: 'south_cs',      name: 'South China Sea',                lat: 14.00, lon: 115.00,radius: 800, severity: 'high',     color: '#ff6600' },
  { id: 'uae_op_zone',   name: 'UAE Operational Zone',           lat: 24.50, lon: 54.50, radius: 200, severity: 'high',     color: '#ff6600' },
  { id: 'north_korea',   name: 'Korean Peninsula',               lat: 38.00, lon: 127.00,radius: 300, severity: 'high',     color: '#ff6600' },
  { id: 'syria',         name: 'Syrian Airspace',                lat: 34.80, lon: 38.99, radius: 250, severity: 'high',     color: '#ff6600' },
  { id: 'somalia',       name: 'Gulf of Aden / Somalia',         lat: 11.00, lon: 49.00, radius: 400, severity: 'medium',   color: '#ffaa00' },
  { id: 'russia_border', name: 'NATO-Russia Border',             lat: 57.00, lon: 27.00, radius: 500, severity: 'medium',   color: '#ffaa00' },
  { id: 'sahel',         name: 'Sahel Region',                   lat: 14.49, lon: 0.22,  radius: 800, severity: 'medium',   color: '#ffaa00' },
];

const SEVERITY_ORDER = { critical: 4, high: 3, medium: 2, low: 1 };

// ─── Location keyword → coordinates (used to geocode text-only alerts) ────────
// Ordered by specificity (more specific first — city/landmark before country)
const ALERT_LOCATIONS = [
  // Specific stadiums / landmarks
  { kw: 'azadi stadium',    lat: 35.731, lon: 51.332 },
  { kw: 'azadi',            lat: 35.731, lon: 51.332 },  // Azadi Tower / Stadium, Tehran
  // Cities — sorted roughly most-conflict-relevant first
  { kw: 'kyiv',             lat: 50.450, lon: 30.520 },
  { kw: 'kharkiv',          lat: 49.993, lon: 36.230 },
  { kw: 'zaporizhzhia',     lat: 47.840, lon: 35.140 },
  { kw: 'odessa',           lat: 46.470, lon: 30.730 },
  { kw: 'mariupol',         lat: 47.100, lon: 37.560 },
  { kw: 'donetsk',          lat: 48.020, lon: 37.800 },
  { kw: 'kherson',          lat: 46.640, lon: 32.620 },
  { kw: 'belgorod',         lat: 50.600, lon: 36.620 },
  { kw: 'kursk',            lat: 51.730, lon: 36.190 },
  { kw: 'tel aviv',         lat: 32.080, lon: 34.780 },
  { kw: 'haifa',            lat: 32.819, lon: 34.999 },
  { kw: 'jerusalem',        lat: 31.768, lon: 35.214 },
  { kw: 'tel-aviv',         lat: 32.080, lon: 34.780 },
  { kw: 'gaza',             lat: 31.350, lon: 34.350 },
  { kw: 'rafah',            lat: 31.297, lon: 34.251 },
  { kw: 'khan yunis',       lat: 31.343, lon: 34.304 },
  { kw: 'west bank',        lat: 32.000, lon: 35.250 },
  { kw: 'ramallah',         lat: 31.900, lon: 35.200 },
  { kw: 'beirut',           lat: 33.888, lon: 35.495 },
  { kw: 'southern lebanon', lat: 33.200, lon: 35.350 },
  { kw: 'tehran',           lat: 35.690, lon: 51.390 },
  { kw: 'isfahan',          lat: 32.660, lon: 51.660 },
  { kw: 'natanz',           lat: 33.720, lon: 51.727 },
  { kw: 'fordow',           lat: 34.884, lon: 49.986 },
  { kw: 'bushehr',          lat: 28.920, lon: 50.840 },
  { kw: 'bahrain',          lat: 26.070, lon: 50.550 },
  { kw: 'manama',           lat: 26.215, lon: 50.586 },
  { kw: 'sitra',            lat: 26.090, lon: 50.650 },  // BAPCO refinery island
  { kw: 'damascus',         lat: 33.510, lon: 36.290 },
  { kw: 'aleppo',           lat: 36.200, lon: 37.160 },
  { kw: 'deir ez-zor',      lat: 35.340, lon: 40.140 },
  { kw: 'baghdad',          lat: 33.340, lon: 44.400 },
  { kw: 'mosul',            lat: 36.340, lon: 43.130 },
  { kw: 'erbil',            lat: 36.190, lon: 44.010 },
  { kw: 'eastern syria',    lat: 34.600, lon: 40.800 },
  { kw: 'sanaa',            lat: 15.370, lon: 44.190 },
  { kw: 'aden',             lat: 12.780, lon: 45.030 },
  { kw: 'hodeidah',         lat: 14.800, lon: 42.954 },
  { kw: 'pyongyang',        lat: 39.020, lon: 125.750 },
  { kw: 'taipei',           lat: 25.040, lon: 121.510 },
  { kw: 'moscow',           lat: 55.750, lon: 37.620 },
  { kw: 'minsk',            lat: 53.900, lon: 27.570 },
  { kw: 'tripoli',          lat: 32.890, lon: 13.190 },
  { kw: 'khartoum',         lat: 15.550, lon: 32.530 },
  { kw: 'mogadishu',        lat: 2.040,  lon: 45.340 },
  // Regions / waterways last (broad match)
  { kw: 'strait of hormuz', lat: 26.570, lon: 56.280 },
  { kw: 'persian gulf',     lat: 26.500, lon: 53.000 },
  { kw: 'red sea',          lat: 20.000, lon: 38.000 },
  { kw: 'gulf of aden',     lat: 12.000, lon: 46.000 },
  { kw: 'black sea',        lat: 43.000, lon: 34.000 },
  { kw: 'south china sea',  lat: 14.000, lon: 115.000 },
  { kw: 'taiwan strait',    lat: 24.500, lon: 119.500 },
  { kw: 'ukraine',          lat: 48.380, lon: 31.170 },
  { kw: 'israel',           lat: 31.770, lon: 35.220 },
  { kw: 'lebanon',          lat: 33.850, lon: 35.860 },
  { kw: 'iran',             lat: 32.430, lon: 53.690 },
  { kw: 'iraq',             lat: 33.220, lon: 43.680 },
  { kw: 'syria',            lat: 34.800, lon: 38.990 },
  { kw: 'yemen',            lat: 15.550, lon: 48.520 },
  { kw: 'taiwan',           lat: 23.690, lon: 120.960 },
  { kw: 'north korea',      lat: 40.340, lon: 127.510 },
  { kw: 'russia',           lat: 55.750, lon: 37.620 },
  { kw: 'china',            lat: 35.860, lon: 104.190 },
  { kw: 'afghanistan',      lat: 33.930, lon: 67.710 },
  { kw: 'pakistan',         lat: 30.380, lon: 69.350 },
  { kw: 'sudan',            lat: 12.860, lon: 30.220 },
  { kw: 'somalia',          lat: 5.150,  lon: 46.200 },
  { kw: 'libya',            lat: 26.340, lon: 17.230 },
  { kw: 'mali',             lat: 17.570, lon: -4.000 },
  { kw: 'niger',            lat: 17.610, lon: 8.080 },
  { kw: 'myanmar',          lat: 19.750, lon: 96.080 },
  { kw: 'venezuela',        lat: 6.420,  lon: -66.590 },
  { kw: 'kashmir',          lat: 34.080, lon: 74.800 },
];

// Whole-word, most-specific-first matching (textUtils.createPlaceMatcher):
// plain substring search mapped "bin Laden" to Aden and "Nigeria" to Niger.
const matchAlertLocation = createPlaceMatcher(ALERT_LOCATIONS);

/**
 * Try to assign lat/lon to an alert by keyword-matching its title, then message.
 * Returns { lat, lon, geocodedFrom } or null if no match.
 */
function geocodeAlert(title = '', message = '') {
  const loc = matchAlertLocation(title) || matchAlertLocation(message);
  if (!loc) return null;
  // Stable jitter based on title+keyword so the same alert never changes position
  const seed = title.slice(0, 40) + loc.kw;
  return {
    lat: loc.lat + stableJitter(seed + 'lat', 0.15),
    lon: loc.lon + stableJitter(seed + 'lon', 0.15),
    geocodedFrom: loc.kw,
  };
}

// ── Haversine distance in km ──────────────────────────────────────────────────
// Exported so carrierAirWing.js can share the same implementation (T7).
export function distKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ─── Severity classification from news headline (+description) ───────────────
// "critical" means something was fired, struck, blew up or invaded. The previous
// rules fired on words such as "war", "nuclear", "Hamas" or a country name, which
// made 44 of 79 live alerts critical — opinion pieces and politics included.

// Specific kinetic events
// ("invasion" alone is not here: "since Russia's invasion" is background, not an event)
const KINETIC_RE = /\b(air ?strikes?|missile (strikes?|attacks?|barrage|salvo|launch(es)?|fire)|ballistic missiles?|cruise missiles?|hypersonic missiles?|drone (strikes?|attacks?|swarms?)|kamikaze drones?|shaheds?|rocket (fire|attacks?|barrage)|rockets? (fired|launched)|bomb(ing|ings|ed)|bombard(s|ed|ing|ment)?|shell(ing|ed)|artillery (fire|strikes?|barrage)|explosions?|blasts? (at|in|near|on|hits?|kills?|rocks?)|direct (\w+ )?hit|intercept(ed|s|ion)?|shot down|(downs?|downed) (over )?[\d,]+|launch(es|ed)? (an? )?invasion|invad(ed|es|ing)|ground (offensive|assault|incursion)|naval battle|sank|sunk|torpedo(ed|es)? (attacks?|strikes?|hits?)|torpedoed (an? |the )?(\w+ ){0,2}(ship|vessel|warship|submarine|tanker|frigate|destroyer|cruiser|boat))\b/i;
// Generic attack verbs: only kinetic together with a military actor/asset or casualties
const ATTACK_VERB_RE = /\b(attack(ed|s|ing)?|strikes?|struck|stormed|raid(ed|s)?|ambush(ed)?|fired on|opened fire)\b/i;
const CASUALTY_RE = /\b(killed|kills|dead|deaths?|died|casualties|fatalities|wounded|injured|death toll)\b/i;
const MILITARY_RE = /\b(military|troops|soldiers|army|navy|naval|air force|marines|warships?|destroyers?|frigates?|carriers?|submarines?|fighter jets?|jets|bombers?|drones?|uavs?|missiles?|rockets?|artillery|tanks?|idf|irgc|hezbollah|hamas|houthis?|militants?|militias?|forces|bases?|frontline|front line|brigades?|battalions?|special forces|quds force|wagner)\b/i;
const MEDIUM_RE = /\b(drills?|exercises?|sanctions?|tensions?|standoff|mobiliz\w*|reinforce\w*|deploy(s|ed|ment)?|patrols?|surveillance|warns?|warning|buildup|escalat\w*|clash(es)?|incursions?|provocat\w*|ceasefire|hostages?|blockade|siege|nuclear)\b/i;
const HOT_PLACE_RE = /\b(iran(ian)?s?|israel(i)?s?|gaza(ns?)?|leban(on|ese)|syrian?s?|iraq(i)?s?|yemen(i)?s?|hormuz|persian gulf|red sea|ukrain(e|ian)s?|russian?s?|kremlin|taiwan(ese)?|north korean?s?|sudan(ese)?|west bank|crimea|donbas|beirut|kyiv|kiev|kharkiv|odesa|odessa|zaporizhzhia|donetsk|luhansk|sevastopol|belgorod|tehran|damascus|aleppo|baghdad|sanaa|aden|tel aviv|jerusalem|rafah|khan younis|khartoum|darfur|el fasher|pyongyang|taipei)\b/i;
// Commentary, explainers, politics: lower by one level / cap at medium
const OPINION_RE = /^(opinion|analysis|explainer|editorial|commentary|podcast|watch|video|in pictures|interview|letters?)\b|\b(op-ed|opinion)\b|\?\s*$|\b(must|should) (be|end|stop|not)\b|\bunderstanding\b|\blessons\b|\bthe case (for|against)\b|^(why|how|what) /i;
const NON_KINETIC_RE = /\b(talks|negotiat\w*|elections?|vote[sd]?|summit|diplomat\w*|meets?|meeting|visits?|budget|contracts?|procurement|lawmakers?|bill|court|trial|arrest(s|ed)?|sentenced|appoint\w*|resign\w*|nominat\w*|says he|says she|survey|polls?)\b/i;
// A military headline is "high" only inside a conflict: a hot place, an armed
// group, or escalation. Otherwise it is defence news (a navy picks a
// helicopter, an air force updates a policy) and stays medium.
const ARMED_GROUP_RE = /\b(idf|irgc|hezbollah|hamas|houthis?|quds force|wagner|militants?|militias?|insurgents?|rebels?|jihadists?|isis|al-shabaab)\b/i;
const ESCALATION_RE = /\b(deploy(s|ed|ing|ment)?|clash(es|ed)?|incursions?|intrusions?|build-?up|mobiliz\w*|blockade|siege|hostages?|threat(s|en|ens|ened)?|ultimatum|standoff|violat\w*|seiz(e|ed|es|ure)|captur(e|ed|es)|scrambl\w*|airspace)\b/i;
// The means of war rather than an event: requests, purchases, programmes
const CAPABILITY_RE = /\b(needs?|wants?|asks? for|calls? for|seeks?|requests?|approv(ed|es)|selects?|chooses|chose|picks|orders?|purchases?|buys?|acquires?|jobs|unveils?|showcases?|prototypes?|concepts?|programs?|programmes?|production|deliveries|recruit\w*|polic(y|ies)|establish(es|ed)?)\b/i;
const ACCIDENT_RE = /\b(non-?combat|accident(al|ally|s)?|mishap)\b/i;
// The war as background or a listicle: "since Russia's invasion", "Five ways …"
const BACKGROUND_RE = /\b(since|after|years? (of|into))\b.{0,40}\b(invasion|war)\b|^(\d+|two|three|four|five|six|seven|eight|nine|ten) (ways|things|reasons|takeaways|lessons|charts|maps)\b/i;

const SPONSORED_RE = /\b(sponsored( content)?|advertorial|partner content|paid post)\b/i;

const DOWNGRADE = { critical: 'high', high: 'medium', medium: 'low', low: 'low' };

export function classifySeverity(title = '', description = '') {
  const t = String(title);
  const full = `${t} ${description || ''}`;
  if (SPONSORED_RE.test(t)) return 'low';

  // Deaths only count as conflict news with a military or conflict-zone context
  // ("Hippo kills tourist" passed the old rules as critical)
  const conflictContext = MILITARY_RE.test(full) || HOT_PLACE_RE.test(full);
  const casualty = CASUALTY_RE.test(t) && conflictContext;
  const inConflict = HOT_PLACE_RE.test(t) || ARMED_GROUP_RE.test(t);

  let level;
  // An attack word needs a military or conflict-zone context ("explosion of cases", a refinery fire)
  const kineticInTitle = (KINETIC_RE.test(t) && conflictContext) || (ATTACK_VERB_RE.test(t) && (MILITARY_RE.test(t) || casualty));
  if (kineticInTitle) level = 'critical';
  else if (casualty) level = ACCIDENT_RE.test(t) ? 'medium' : 'high';
  else if (MILITARY_RE.test(t) && (inConflict || ESCALATION_RE.test(t))) level = 'high';
  else if (KINETIC_RE.test(full) && inConflict) level = 'high';
  else if (MILITARY_RE.test(t) || MEDIUM_RE.test(t) || HOT_PLACE_RE.test(t) || MILITARY_RE.test(full)) level = 'medium';
  else level = 'low';

  if (OPINION_RE.test(t) || BACKGROUND_RE.test(t)) level = DOWNGRADE[level];
  if (!casualty && CAPABILITY_RE.test(t)) {
    if (level === 'critical') level = 'high';            // "Ukraine needs more F-16s to shoot down Shaheds"
    else if (level === 'high') level = 'medium';         // "robot approved for military use"
  }
  if (!kineticInTitle && NON_KINETIC_RE.test(t) && (level === 'critical' || level === 'high')) level = 'medium';
  return level;
}

// ─── Cross-Reference Credibility Engine ──────────────────────────────────────
// Computes a 0–95% credibility score for each alert by cross-referencing
// multiple independent data sources. OSINT is never 100% certain.
const SEVERITY_BASE = { critical: 40, high: 30, medium: 20, low: 10 };

// Fighters, bombers, ISR/AEW, drones and tankers by ICAO type code — the same
// lists as ROLE_PATTERNS in frontend/src/utils/militaryFilter.js (keep in step).
const OPS_AIRCRAFT_RES = [
  /^(K35[ERT]|KC135|KC10|KC46|K46|KC767|IL78|A310MRTT|MRTT|KC30|KC2|KC390|KC130|K130|VC10)$/,
  /^(E3[A-Z]{0,2}|E2|E2[CD]|E6|E6B|E7|E737|E8|E4|E4B|R135|RC135|RC35|P8|P8A|P3|P3C|EP3|U2|U2S|A50|IL20|IL38|TU142|TU214R|EC130|E390|GLF5|GL5T|SENT|B350|DH8E|EP3E|C12|MC12|ATLA|ATL2|P1|SH60R?)$/,
  /^(Q1|Q4|Q9|MQ1|MQ9|RQ4|RQ4B|MQ4|MQ4C|HRON|TB2|AKNC|MQ25|RQ170|Q25|WK45|UAV)$/,
  /^(B52H?|B1B?|B2A?|B21|TU95|TU160|T160|TU22|T22M|H6K?|H6N|SU24|SU34)$/,
  /^(F5|F14|F15[A-Z]{0,2}|F16[A-Z]?|F18[A-Z]?|FA18|F22|F35[ABC]?|F117|A10C?|AV8B?|HAR|EUFI|EF19|TPHR|TYPH|RFAL|RAFA|GRIF|JAS3|JAS39|GRPE|TOR|TORN|M2000|MIR2|MG29|MIG29|MG31|MIG31|SU25|SU27|SU30|SU33|SU35|SU57|J10|J11|J15|J16|J20|J31|JF17|KF21|EA18|EA18G|EA6B)$/,
];
export function isOpsAircraft(a) {
  if (!a || a.on_ground) return false;
  const code = String(a.aircraftType || '').trim().toUpperCase().replace(/[-\s]/g, '');
  return !!code && OPS_AIRCRAFT_RES.some(re => re.test(code));
}

function computeCredibility(alert, { allAlerts = [], aircraft = [], ships = [], conflicts = [] } = {}) {
  let score = SEVERITY_BASE[alert.severity] || 10;
  const reasons = [];

  // Skip alerts without geolocation — can only score on keywords
  if (alert.lat == null || alert.lon == null) {
    return { credibility: Math.min(score, 50), credibilityReasons: ['No geolocation — keyword-only assessment'] };
  }

  // +15 — Located inside an active conflict zone
  for (const zone of CONFLICT_ZONES) {
    if (distKm(alert.lat, alert.lon, zone.lat, zone.lon) <= zone.radius) {
      score += 15;
      reasons.push(`Inside ${zone.name}`);
      break; // only count once
    }
  }

  // +20 — Multiple independent sources report similar event within 100km
  const corroborating = allAlerts.filter(a =>
    a.id !== alert.id &&
    a.source !== alert.source &&
    a.lat != null &&
    distKm(alert.lat, alert.lon, a.lat, a.lon) < 100 &&
    Math.abs(new Date(a.timestamp) - new Date(alert.timestamp)) < 6 * 3600_000 // within 6h
  );
  if (corroborating.length >= 2) {
    score += 20;
    reasons.push(`${corroborating.length} corroborating reports`);
  } else if (corroborating.length === 1) {
    score += 10;
    reasons.push('1 corroborating report');
  }

  // +15 — FIRMS thermal anomaly / conflict event within 100km
  const nearbyFirms = conflicts.filter(c =>
    c.lat != null && c.lon != null &&
    (c.source === 'NASA FIRMS' || c.type === 'explosion' || c.type === 'airstrike') &&
    distKm(alert.lat, alert.lon, c.lat, c.lon) < 100
  );
  if (nearbyFirms.length > 0) {
    score += 15;
    reasons.push(`${nearbyFirms.length} thermal/conflict events nearby`);
  }

  // +10 — Combat or surveillance aircraft airborne within 150km (a transport
  // or trainer passing by says nothing about an attack)
  const nearbyAC = aircraft.filter(a =>
    a.lat != null && a.lon != null && isOpsAircraft(a) &&
    distKm(alert.lat, alert.lon, a.lat, a.lon) < 150
  );
  if (nearbyAC.length > 0) {
    score += 10;
    reasons.push(`${nearbyAC.length} combat/ISR aircraft nearby`);
  }

  // +10 — Warships within 100km
  const nearbyShips = ships.filter(s =>
    s.lat != null && s.lon != null &&
    distKm(alert.lat, alert.lon, s.lat, s.lon) < 100
  );
  if (nearbyShips.length > 0) {
    score += 10;
    reasons.push(`${nearbyShips.length} warships nearby`);
  }

  return { credibility: Math.min(score, 95), credibilityReasons: reasons };
}

// ─── Hotspots Generator ─────────────────────────────────────────────────────
// Clusters all geolocated activity (alerts + aircraft + ships + FIRMS/conflicts)
// into geographic cells and returns the top hotspot zones ranked by density.
export function computeHotspots({ alerts = [], aircraft = [], ships = [], conflicts = [] } = {}) {
  const CELL_DEG = 3; // ~330km cells
  const cells = {};

  function addToCell(lat, lon, type, label) {
    if (lat == null || lon == null) return;
    const key = `${Math.round(lat / CELL_DEG) * CELL_DEG},${Math.round(lon / CELL_DEG) * CELL_DEG}`;
    if (!cells[key]) cells[key] = { lat: 0, lon: 0, count: 0, aircraft: 0, ships: 0, news: 0, firms: 0, labels: new Set() };
    const c = cells[key];
    c.lat += lat; c.lon += lon; c.count++;
    if (type === 'aircraft') c.aircraft++;
    else if (type === 'ship') c.ships++;
    else if (type === 'firms') c.firms++;
    else c.news++;
    if (label) c.labels.add(label);
  }

  for (const a of alerts)    addToCell(a.lat, a.lon, 'news', a.geocodedFrom);
  for (const a of aircraft)  addToCell(a.lat, a.lon, 'aircraft');
  for (const s of ships)     addToCell(s.lat, s.lon, 'ship');
  for (const c of conflicts) {
    const type = c.source === 'NASA FIRMS' ? 'firms' : 'news';
    addToCell(c.lat, c.lon, type);
  }

  // Reverse-geocode: find nearest named location for cells with no labels
  function nearestLabel(lat, lon) {
    let best = null, bestD = Infinity;
    for (const z of CONFLICT_ZONES) {
      const d = distKm(lat, lon, z.lat, z.lon);
      if (d < bestD) { bestD = d; best = z.name; }
    }
    for (const loc of ALERT_LOCATIONS) {
      const d = distKm(lat, lon, loc.lat, loc.lon);
      if (d < bestD) { bestD = d; best = loc.kw.replace(/\b\w/g, c => c.toUpperCase()); }
    }
    return bestD < 500 ? best : `${lat.toFixed(1)}°, ${lon.toFixed(1)}°`;
  }

  return Object.values(cells)
    .filter(c => c.count >= 3) // only meaningful clusters
    .map(c => {
      const avgLat = +(c.lat / c.count).toFixed(2);
      const avgLon = +(c.lon / c.count).toFixed(2);
      return {
        lat: avgLat,
        lon: avgLon,
        total: c.count,
        aircraft: c.aircraft,
        ships: c.ships,
        news: c.news,
        firms: c.firms,
        label: [...c.labels].filter(Boolean).slice(0, 2).join(', ') || nearestLabel(avgLat, avgLon),
      };
    })
    // Only keep hotspots that fall inside (or near) a known conflict zone
    .filter(h => CONFLICT_ZONES.some(z => distKm(h.lat, h.lon, z.lat, z.lon) <= z.radius * 1.2))
    .sort((a, b) => b.total - a.total)
    .slice(0, 8);
}

/**
 * Convert news items into alert objects with credibility scoring.
 * Only items that match at least medium severity are converted.
 * Pass optional context ({ aircraft, ships, conflicts }) for cross-referencing.
 */
export function alertsFromNews(newsItems = [], context = {}) {
  const alerts = [];
  const seenStories = new Set();
  for (const item of newsItems) {
    // Same story syndicated by many outlets → one alert
    const storyKey = headlineKey(item.title);
    if (storyKey) {
      if (seenStories.has(storyKey)) continue;
      seenStories.add(storyKey);
    }

    // LLM review (newsClassifier.js) overrides the keyword rules when available
    const ai = getClassification(item);
    let severity = classifySeverity(item.title, item.description);
    if (ai) {
      if (!ai.relevant) continue;
      severity = ai.severity;
      if (ai.kind === 'opinion' || ai.kind === 'analysis') severity = DOWNGRADE[severity];
      if (ai.kind === 'politics' && severity === 'critical') severity = 'high';
    }
    if (severity === 'low') continue; // skip low-relevance items
    // Hash of the full URL — the old base64 prefix (18 bytes) gave every alert of a site the same id
    const id = hashId('news', item.url || item.title || '');

    // Prefer the place the model read from context; fall back to keyword geocoding
    const aiPlace = ai && (matchAlertLocation(ai.place) || matchAlertLocation(ai.country));
    let geo;
    if (aiPlace) {
      const seed = String(item.title || '').slice(0, 40) + aiPlace.kw;
      geo = { lat: aiPlace.lat + stableJitter(seed + 'lat', 0.15), lon: aiPlace.lon + stableJitter(seed + 'lon', 0.15), geocodedFrom: aiPlace.kw };
    } else if (item.lat != null && item.lon != null) {
      geo = { lat: item.lat, lon: item.lon, geocodedFrom: item.geocodedFrom };
    } else {
      geo = geocodeAlert(item.title, item.description) ?? { lat: null, lon: null };
    }
    alerts.push({
      id,
      type: 'news_alert',
      severity,
      title: item.title || 'Breaking News',
      message: item.description || item.title || '',
      source: item.source,
      url: item.url,
      image: item.image || null,
      timestamp: item.publishedAt || new Date().toISOString(),
      lat: geo.lat,
      lon: geo.lon,
      geocodedFrom: geo.geocodedFrom || null,
      classifiedBy: ai ? 'ai' : 'rules',
    });
  }

  // Cross-reference: compute credibility for each alert
  const ctx = { allAlerts: alerts, aircraft: context.aircraft || [], ships: context.ships || [], conflicts: context.conflicts || [] };
  for (const alert of alerts) {
    const { credibility, credibilityReasons } = computeCredibility(alert, ctx);
    alert.credibility = credibility;
    alert.credibilityReasons = credibilityReasons;
  }

  // Sort critical first, then by credibility, then by newest
  return alerts
    .sort((a, b) => {
      const sev = { critical: 4, high: 3, medium: 2, low: 1 };
      if (sev[b.severity] !== sev[a.severity]) return sev[b.severity] - sev[a.severity];
      if (b.credibility !== a.credibility) return b.credibility - a.credibility;
      return new Date(b.timestamp) - new Date(a.timestamp);
    })
    .slice(0, 100);
}

// ─── Local rule-based analysis (zones only — no alert generation) ─────────────
const ZONE_WINDOW_MS = 72 * 3600_000;

export function analyzeLocalDanger(aircraft, ships, news = []) {
  // Static zones for the globe overlay, each with the number of geolocated news
  // reports inside it over the last 72 h, so the map shows current evidence
  // instead of a fixed label. Alerts come exclusively from news (alertsFromNews).
  const since = Date.now() - ZONE_WINDOW_MS;
  const recent = (news || []).filter(n =>
    n.lat != null && n.lon != null && n.geoPrecision
    && Date.parse(n.publishedAt || n.firstSeenAt || 0) >= since);
  const dangerZones = CONFLICT_ZONES.map(z => {
    // A country-level match sits on the country centroid: it counts for zones that
    // cover a whole country (Ukraine 600 km, Iran 700 km) but not for small ones
    // ("Israel" would otherwise land inside the 80 km Gaza zone)
    const inside = recent.filter(n =>
      (n.geoPrecision === 'place' || z.radius >= 300)
      && distKm(z.lat, z.lon, n.lat, n.lon) <= z.radius);
    const last = inside.reduce((m, n) => Math.max(m, Date.parse(n.publishedAt || n.firstSeenAt || 0) || 0), 0);
    return { ...z, recentReports: inside.length, lastReportAt: last ? new Date(last).toISOString() : null };
  });
  return { dangerZones, alerts: [] };
}

// ─── AI threat analysis (Ollama → Gemini, see llm.js) ───────────────────────────
const THREAT_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const THREAT_SCHEMA = {
  type: 'object',
  properties: {
    threatLevel: { type: 'string', enum: THREAT_LEVELS },
    summary: { type: 'string' },
    hotspots: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          location: { type: 'string' },
          lat: { type: 'number' },
          lon: { type: 'number' },
          reason: { type: 'string' },
        },
        required: ['location', 'lat', 'lon', 'reason'],
      },
    },
    recommendations: { type: 'array', items: { type: 'string' } },
  },
  required: ['threatLevel', 'summary', 'hotspots', 'recommendations'],
};

const validCoord = (lat, lon) =>
  Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
  && !(lat === 0 && lon === 0);

/**
 * Global threat assessment from the latest headlines + a sample of live tracks.
 * Returns null when no AI provider is configured; throws when all providers fail.
 */
export async function analyzeThreats(newsItems, aircraft, ships) {
  if (!aiEnabled()) return null;

  const headlines = newsItems.slice(0, 15).map(n =>
    `- ${cleanHeadline(n.title)} (${n.source || 'unknown source'}${n.publishedAt ? `, ${String(n.publishedAt).slice(0, 16)}Z` : ''})`
  ).join('\n');
  const acSummary = aircraft.slice(0, 10).map(a =>
    `${a.callsign || a.icao24} (${a.country || '?'}, ${a.aircraftType || 'type ?'}) near ${a.lat?.toFixed(1)},${a.lon?.toFixed(1)}`
  ).join('; ');
  const shipSummary = ships.filter(s => !s.isBaseline).slice(0, 5).map(s => `${s.name} (${s.flag})`).join('; ');

  const system = 'You are a careful open-source intelligence (OSINT) analyst. You only state what the provided data supports. You never invent events, numbers, places or casualties.';
  const prompt = `Write a brief global military threat assessment from this real-time data.

LATEST NEWS HEADLINES:
${headlines || '(none)'}

LIVE MILITARY AIRCRAFT (sample): ${acSummary || 'no data'}
LIVE WARSHIPS WITH AIS (sample): ${shipSummary || 'no data'}

Rules:
- threatLevel: overall level for the world right now (LOW, MEDIUM, HIGH or CRITICAL).
- summary: 2-3 factual sentences based only on the headlines above.
- hotspots: up to 4 places named in the headlines, with approximate coordinates of that place and a short reason.
- recommendations: 2-3 short items to watch.
- Aircraft/ship positions are routine unless a headline links them to an event.`;

  const { data, provider, model } = await generateJSON({
    task: 'threat-analysis', system, prompt, schema: THREAT_SCHEMA,
    temperature: 0.3, maxTokens: 700, timeoutMs: { ollama: 150_000 },
  });

  const hotspots = (Array.isArray(data.hotspots) ? data.hotspots : [])
    .map(h => ({ ...h, lat: Number(h.lat), lon: Number(h.lon) }))
    .filter(h => h.location && validCoord(h.lat, h.lon))
    .slice(0, 4);
  return {
    threatLevel: THREAT_LEVELS.includes(String(data.threatLevel).toUpperCase()) ? String(data.threatLevel).toUpperCase() : 'MEDIUM',
    summary: String(data.summary || '').trim(),
    hotspots,
    recommendations: (Array.isArray(data.recommendations) ? data.recommendations : []).map(String).slice(0, 3),
    model,
    source: provider,
    timestamp: new Date().toISOString(),
  };
}
