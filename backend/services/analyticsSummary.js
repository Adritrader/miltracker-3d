/**
 * analyticsSummary — turns one-row-per-entity history (analytics_entities RPC)
 * into the numbers the analytics dashboard shows. Pure: no database access,
 * so it is unit-tested directly.
 */
import { icaoCountry } from './icaoCountry.js';

const POSITION_INTERVAL_MIN = 10; // supabaseStore samples each moving entity every 10 min
// ADS-B type codes that are not aircraft (ground transmitters, service vehicles)
const NOT_AIRCRAFT = new Set(['TWR', 'GND', 'SERV']);

const countBy = (items, key) => {
  const m = new Map();
  for (const it of items) { const k = key(it); m.set(k, (m.get(k) || 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

/**
 * @param {Array<{entity_id, entity_type, callsign, name, flag, aircraft_type, positions, first_seen, last_seen}>} rows
 * @param {{ topLimit?: number }} opts
 */
export function summarizeEntities(rows = [], { topLimit = 25 } = {}) {
  const aircraft = [];
  const ships = [];
  for (const r of rows) {
    if (!r || !r.entity_id) continue;
    const positions = Number(r.positions) || 0;
    if (r.entity_type === 'ship') { ships.push({ ...r, positions }); continue; }
    if (NOT_AIRCRAFT.has(String(r.aircraft_type || '').toUpperCase())) continue;
    // Country: the feed's value when present (ISO-2 or name), else the ICAO block
    const country = (r.flag && String(r.flag).trim()) || icaoCountry(r.entity_id) || '';
    aircraft.push({ ...r, positions, country, aircraft_type: r.aircraft_type || '' });
  }

  const countries = countBy(aircraft, a => a.country || 'Unknown').map(([code, n]) => ({ code, aircraft: n }));
  const types = countBy(aircraft, a => a.aircraft_type || 'Unknown').map(([type, n]) => ({ type, aircraft: n }));

  const top = [...aircraft]
    .sort((a, b) => b.positions - a.positions || String(a.entity_id).localeCompare(String(b.entity_id)))
    .slice(0, topLimit)
    .map(a => ({
      entity_id: a.entity_id,
      callsign: a.callsign || null,
      country: a.country || null,
      aircraft_type: a.aircraft_type || null,
      positions: a.positions,
      // Positions are logged every ~10 min while the aircraft moves, so this
      // approximates how long it was seen in flight during the window
      minutes_observed: a.positions * POSITION_INTERVAL_MIN,
      first_seen: a.first_seen || null,
      last_seen: a.last_seen || null,
    }));

  return {
    totals: {
      aircraft: aircraft.length,
      ships: ships.length,
      countries: countries.filter(c => c.code !== 'Unknown').length,
    },
    countries,
    types,
    top,
  };
}
