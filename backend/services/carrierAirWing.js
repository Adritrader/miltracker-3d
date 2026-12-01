/**
 * carrierAirWing.js – Cross-reference aircraft against known Carrier Air Wings.
 *
 * Detection strategy (applied in order, first match wins):
 *  1. CALLSIGN PREFIX  – squadron tactical callsign (prefix + 1-3 digits) on an
 *                        aircraft type that can operate from a ship
 *  2. PROXIMITY        – airborne below 3 000 ft within 50 km of a carrier with a
 *                        LIVE AIS position (never a home-port baseline)
 *
 * Adds .carrierOps = { carrier, cvw, squadron, mmsi, distanceKm?, matchType } to
 * any aircraft that matches.  Returns enriched copy – does NOT mutate input.
 *
 * Sources: public USN/RN/MN squadron directories, Wikipedia CVW pages, NavalToday
 */

import { distKm as haversineKm } from './aiDanger.js';

// ── Carrier Air Wing databases ────────────────────────────────────────────────
// Each entry: callsign prefix (uppercase, 3-8 chars) → { carrier, cvw, squadron, mmsi }.
// Only cvw and squadron are used: wings rotate between carriers, and the carrier
// and mmsi columns (old catalog ids, not real MMSIs) are not shown to anyone.
const CVW_BY_CALLSIGN = {
  // ── CVW-1 → USS GERALD R FORD (CVN-78) ──────────────────────────────────
  'CHECKM':   { carrier:'USS GERALD R FORD CVN-78',         cvw:'CVW-1',  squadron:'VFA-211 CHECKMATES',      mmsi:'338234650' },
  'KNIGHT':   { carrier:'USS GERALD R FORD CVN-78',         cvw:'CVW-1',  squadron:'VFA-136 KNIGHTHAWKS',     mmsi:'338234650' },
  'REDRIP':   { carrier:'USS GERALD R FORD CVN-78',         cvw:'CVW-1',  squadron:'VFA-11 RED RIPPERS',      mmsi:'338234650' },
  'SWORD':    { carrier:'USS GERALD R FORD CVN-78',         cvw:'CVW-1',  squadron:'VFA-32 SWORDSMEN',        mmsi:'338234650' },
  'TIGER':    { carrier:'USS GERALD R FORD CVN-78',         cvw:'CVW-1',  squadron:'VAW-125 TIGERTAILS',      mmsi:'338234650' },
  'ROOK':     { carrier:'USS GERALD R FORD CVN-78',         cvw:'CVW-1',  squadron:'VAQ-137 ROOKS',           mmsi:'338234650' },
  'GRAND':    { carrier:'USS GERALD R FORD CVN-78',         cvw:'CVW-1',  squadron:'HSC-9 TRIDENTS',          mmsi:'338234650' },

  // ── CVW-3 → USS DWIGHT D EISENHOWER (CVN-69) ─────────────────────────────
  'BULLET':   { carrier:'USS DWIGHT D EISENHOWER CVN-69',   cvw:'CVW-3',  squadron:'VFA-37 RAGIN BULLS',      mmsi:'338234633' },
  'RAIDER':   { carrier:'USS DWIGHT D EISENHOWER CVN-69',   cvw:'CVW-3',  squadron:'VFA-32 SWORDSMEN',        mmsi:'338234633' },
  'CAMEL':    { carrier:'USS DWIGHT D EISENHOWER CVN-69',   cvw:'CVW-3',  squadron:'VFA-105 GUNSLINGERS',     mmsi:'338234633' },
  'ZAPPER':   { carrier:'USS DWIGHT D EISENHOWER CVN-69',   cvw:'CVW-3',  squadron:'VAQ-130 ZAPPERS',         mmsi:'338234633' },
  'SHADOW':   { carrier:'USS DWIGHT D EISENHOWER CVN-69',   cvw:'CVW-3',  squadron:'VAW-126 SEAHAWKS',        mmsi:'338234633' },

  // ── CVW-8 → USS HARRY S TRUMAN (CVN-75) ──────────────────────────────────
  'BLACKL':   { carrier:'USS HARRY S TRUMAN CVN-75',        cvw:'CVW-8',  squadron:'VFA-213 BLACKLIONS',      mmsi:'338234660' },
  'TOMCAT':   { carrier:'USS HARRY S TRUMAN CVN-75',        cvw:'CVW-8',  squadron:'VFA-31 TOMCATTERS',       mmsi:'338234660' },
  'GOLDENW':  { carrier:'USS HARRY S TRUMAN CVN-75',        cvw:'CVW-8',  squadron:'VFA-87 GOLDEN WARRIORS',  mmsi:'338234660' },
  'CYCLONE':  { carrier:'USS HARRY S TRUMAN CVN-75',        cvw:'CVW-8',  squadron:'VAW-124 BEAR ACES',       mmsi:'338234660' },
  'GAUNTO':   { carrier:'USS HARRY S TRUMAN CVN-75',        cvw:'CVW-8',  squadron:'VAQ-141 SHADOWHAWKS',     mmsi:'338234660' },

  // ── CVW-11 → USS THEODORE ROOSEVELT (CVN-71) ──────────────────────────────
  'IRON':     { carrier:'USS THEODORE ROOSEVELT CVN-71',    cvw:'CVW-11', squadron:'VFA-154 BLACK KNIGHTS',   mmsi:'338234640' },
  'STINGER':  { carrier:'USS THEODORE ROOSEVELT CVN-71',    cvw:'CVW-11', squadron:'VFA-147 ARGONAUTS',       mmsi:'338234640' },
  'EAGLEHK':  { carrier:'USS THEODORE ROOSEVELT CVN-71',    cvw:'CVW-11', squadron:'VFA-41 BLACK ACES',       mmsi:'338234640' },
  'SUNDOWN':  { carrier:'USS THEODORE ROOSEVELT CVN-71',    cvw:'CVW-11', squadron:'VFA-14 TOPHATTERS',       mmsi:'338234640' },
  'BEARTRAP': { carrier:'USS THEODORE ROOSEVELT CVN-71',    cvw:'CVW-11', squadron:'VAW-117 WALL BANGERS',    mmsi:'338234640' },
  'PROWL':    { carrier:'USS THEODORE ROOSEVELT CVN-71',    cvw:'CVW-11', squadron:'VAQ-142 GRAY WOLVES',     mmsi:'338234640' },

  // ── CVW-2 → USS ABRAHAM LINCOLN (CVN-72) ─────────────────────────────────
  'EAGLE':    { carrier:'USS ABRAHAM LINCOLN CVN-72',       cvw:'CVW-2',  squadron:'VFA-2 BOUNTY HUNTERS',    mmsi:'338234671' },
  'BOUNTY':   { carrier:'USS ABRAHAM LINCOLN CVN-72',       cvw:'CVW-2',  squadron:'VFA-2 BOUNTY HUNTERS',    mmsi:'338234671' },
  'WARPATH':  { carrier:'USS ABRAHAM LINCOLN CVN-72',       cvw:'CVW-2',  squadron:'VFA-137 KESTRELS',        mmsi:'338234671' },
  'KESTREL':  { carrier:'USS ABRAHAM LINCOLN CVN-72',       cvw:'CVW-2',  squadron:'VFA-137 KESTRELS',        mmsi:'338234671' },
  'TOPHAT':   { carrier:'USS ABRAHAM LINCOLN CVN-72',       cvw:'CVW-2',  squadron:'VFA-14 TOPHATTERS',       mmsi:'338234671' },

  // ── CVW-5 → USS RONALD REAGAN (CVN-76) – Yokosuka ────────────────────────
  'DIAMB':    { carrier:'USS RONALD REAGAN CVN-76',         cvw:'CVW-5',  squadron:'VFA-27 ROYAL MACES',      mmsi:'338234675' },
  'MACE':     { carrier:'USS RONALD REAGAN CVN-76',         cvw:'CVW-5',  squadron:'VFA-27 ROYAL MACES',      mmsi:'338234675' },
  'PUKIN':    { carrier:'USS RONALD REAGAN CVN-76',         cvw:'CVW-5',  squadron:'VFA-195 DAMBUSTERS',      mmsi:'338234675' },
  'DAMBUST':  { carrier:'USS RONALD REAGAN CVN-76',         cvw:'CVW-5',  squadron:'VFA-195 DAMBUSTERS',      mmsi:'338234675' },

  // ── Royal Navy – HMS QUEEN ELIZABETH (R08) ────────────────────────────────
  'CANOPY':   { carrier:'HMS QUEEN ELIZABETH R08',          cvw:'CSG-21', squadron:'617 SQN DAMBUSTERS F-35', mmsi:'232001000' },
  'TRIDENT':  { carrier:'HMS QUEEN ELIZABETH R08',          cvw:'CSG-21', squadron:'820 NAS MERLIN ASW',      mmsi:'232001000' },
  'LONGBOW':  { carrier:'HMS QUEEN ELIZABETH R08',          cvw:'CSG-21', squadron:'820 NAS',                 mmsi:'232001000' },

  // ── Royal Navy – HMS PRINCE OF WALES (R09) ───────────────────────────────
  'EMPIRE':   { carrier:'HMS PRINCE OF WALES R09',          cvw:'CSG-23', squadron:'809 NAS F-35B',           mmsi:'232001001' },
  'GRIFFIN':  { carrier:'HMS PRINCE OF WALES R09',          cvw:'CSG-23', squadron:'845 NAS COMMANDO',        mmsi:'232001001' },

  // ── French Navy – FS CHARLES DE GAULLE (R91) ────────────────────────────
  'RAFMAR':   { carrier:'FS CHARLES DE GAULLE R91',         cvw:'AWG-1',  squadron:'Flottille 12F Rafale M',  mmsi:'227123001' },
  'CRUSAD':   { carrier:'FS CHARLES DE GAULLE R91',         cvw:'AWG-1',  squadron:'Flottille 17F Rafale M',  mmsi:'227123001' },
  'ALIZE':    { carrier:'FS CHARLES DE GAULLE R91',         cvw:'AWG-1',  squadron:'Flottille 4F Hawkeye',    mmsi:'227123001' },

  // ── Italian Navy – ITS CAVOUR (CVH-550) ──────────────────────────────────
  'GRUPAE':   { carrier:'ITS CAVOUR CVH-550',               cvw:'2° Gruppo',squadron:'311° Gruppo F-35B',     mmsi:'247123001' },
  'GRIFO':    { carrier:'ITS CAVOUR CVH-550',               cvw:'2° Gruppo',squadron:'AV-8B+ Harrier GR3',    mmsi:'247123001' },
};

// Sorted prefixes (longest first, so "CHECKM" matches before "C")
const SORTED_PREFIXES = Object.keys(CVW_BY_CALLSIGN)
  .sort((a, b) => b.length - a.length);

// ── Carriers / amphibious ships among the live AIS ships ─────────────────────
// Exact hull designators or full ship names: a substring test ("FORD", "WASP",
// "LINCOLN") would match any vessel that happens to carry the word.
const CARRIER_NAME = new RegExp([
  /\b(CVN|CVH|LHD|LHA)[- ]?\d{1,3}\b/.source,
  /^USS (NIMITZ|DWIGHT D\.? EISENHOWER|CARL VINSON|THEODORE ROOSEVELT|ABRAHAM LINCOLN|GEORGE WASHINGTON|JOHN C\.? STENNIS|HARRY S\.? TRUMAN|RONALD REAGAN|GEORGE H\.? ?W\.? BUSH|GERALD R\.? FORD|WASP|ESSEX|KEARSARGE|BATAAN|IWO JIMA|MAKIN ISLAND|BOXER|AMERICA|TRIPOLI)\b/.source,
  /^HMS (QUEEN ELIZABETH|PRINCE OF WALES)\b/.source,
  /\bCHARLES DE GAULLE\b/.source, /\bJUAN CARLOS I\b/.source, /^(ITS |NAVE )?(CAVOUR|TRIESTE)$/.source,
  /^(INS )?(VIKRANT|VIKRAMADITYA)$/.source, /^(JS )?(IZUMO|KAGA)$/.source, /^(TCG )?ANADOLU$/.source,
  /^HMAS (CANBERRA|ADELAIDE)$/.source, /^(LIAONING|SHANDONG|FUJIAN)$/.source,
].join('|'));

function extractCarriers(ships) {
  return ships.filter(s => isValidPos(s.lat, s.lon) && CARRIER_NAME.test((s.name || '').toUpperCase().trim()));
}

function isValidPos(lat, lon) {
  return lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

// ── Main enrichment function ────────────────────────────────────────────────
// Aircraft types that actually fly from carriers / amphibious ships (ICAO codes).
// A callsign match on, say, a C-17 or a KC-135 is a coincidence, not a carrier wing.
const SHIPBORNE_TYPES = /^(F18[EFHS]?|FA18|EA18|E2|C2|F35|MV22|V22|CV22|H60|MH60|SH60|H53|CH53|MH53|AV8B|HARR|RFAL|RAFM|MRLN|EH10|NH90|LYNX|WILD|AS65|EC25|A109|AW10)/i;
const PROXIMITY_KM = 50;
const MAX_PROXIMITY_ALT_FT = 3000;

/**
 * Enrich an array of aircraft objects with carrier ops detection.
 *
 * Only LIVE carrier positions (real AIS) are used for any geographic link. The
 * catalogue "baseline" ships sit at their home ports, so linking aircraft to them
 * tagged every airborne plane near Norfolk or Yokosuka as flying from a carrier
 * (138 of 174 live aircraft in production, 2026-12-01). The ICAO-hex rule was
 * removed: AE0000–AFFFFF is the whole US military block (USAF/Army included),
 * and it was linked to the nearest carrier at any distance.
 *
 * @param {object[]} aircraft
 * @param {object[]} ships
 * @returns {object[]} enriched aircraft (new objects, input not mutated)
 */
export function enrichWithCarrierOps(aircraft, ships) {
  if (!aircraft || aircraft.length === 0) return aircraft;

  const liveCarriers = extractCarriers((ships || []).filter(s => !s.isBaseline));

  return aircraft.map(ac => {
    // Skip aircraft we can't geolocate
    if (!isValidPos(ac.lat, ac.lon)) return ac;

    const altFt = ac.altitudeFt ?? Math.round((ac.altitude || 0) * 3.28084);
    const callsign = (ac.callsign || '').toUpperCase().trim();
    const type = (ac.aircraftType || '').toUpperCase().trim();
    const shipborneType = !type || SHIPBORNE_TYPES.test(type);

    // ── 1. Squadron callsign: prefix + 1-3 digits only (EAGLE01, not EAGLEX7),
    //       and an aircraft type that can operate from a ship when the type is known
    for (const prefix of SORTED_PREFIXES) {
      if (callsign.startsWith(prefix) && /^\d{1,3}$/.test(callsign.slice(prefix.length)) && shipborneType) {
        const entry = CVW_BY_CALLSIGN[prefix];
        // Air wings move between carriers: a callsign identifies the squadron
        // and wing, not which ship it is flying from today.
        return {
          ...ac,
          carrierOps: {
            carrier:    null,
            cvw:        entry.cvw,
            squadron:   entry.squadron,
            mmsi:       null,
            matchType:  'callsign',
          },
        };
      }
    }

    // ── 2. Proximity: airborne, low (approach/departure) and near a LIVE carrier
    if (ac.on_ground !== true && altFt > 0 && altFt <= MAX_PROXIMITY_ALT_FT && shipborneType) {
      for (const c of liveCarriers) {
        const dist = haversineKm(ac.lat, ac.lon, c.lat, c.lon);
        if (dist <= PROXIMITY_KM) {
          return {
            ...ac,
            carrierOps: {
              carrier:    c.name,
              cvw:        'UNKNOWN CVW',
              squadron:   'CARRIER OPS',
              mmsi:       c.mmsi || c.id,
              distanceKm: Math.round(dist),
              matchType:  'proximity',
            },
          };
        }
      }
    }

    return ac;
  });
}
