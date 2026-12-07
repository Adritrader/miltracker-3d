/**
 * Approximate military strength of the main countries, for the "Military
 * strength" layer. Built by scripts/build-military-strength.mjs into
 * /data/military-strength.json: every figure carries its source and year.
 */

/** The layer's colour: circles on the globe and the popup's border. */
export const FORCES_COLOR = '#a78bfa';

// Loaded once per page, shared by every mount; a failed load is retried next time
let dataPromise = null;
export function loadMilitaryStrength() {
  if (!dataPromise) {
    dataPromise = fetch('/data/military-strength.json')
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch(() => { dataPromise = null; return { sources: [], countries: [] }; });
  }
  return dataPromise;
}

/** $954B, $7.4B, $850M */
export function formatUsd(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v >= 1e12) return `$${(v / 1e12).toFixed(2)}T`;
  if (v >= 1e11) return `$${Math.round(v / 1e9)}B`;
  if (v >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  return `$${Math.round(v / 1e6)}M`;
}

export const formatCount = (v) => (v == null || !Number.isFinite(v) ? '—' : new Intl.NumberFormat('en-US').format(v));

/** Compact counts for big tiles: 1.13M, 569k, 13.8k, 4,400. */
export function formatCompact(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 1 : 2).replace(/\.?0+$/, '')}M`;
  if (v >= 1e5) return `${Math.round(v / 1e3)}k`;
  if (v >= 1e4) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}k`;
  return formatCount(v);
}

/** The figure of one metric for a country (null when unknown). */
export function metricValue(c, m) {
  const e = c.equipment;
  switch (m) {
    case 'spending': return c.spending?.usd ?? null;
    case 'active': return c.personnel?.active ?? null;
    case 'warheads': return c.nuclear?.total ?? null;
    case 'submarines': return e ? (e.subsNuclear || 0) + (e.subsOther || 0) : null;
    default: return e?.[m] ?? null;
  }
}
export const METRICS = ['spending', 'active', 'combatAircraft', 'attackHelicopters', 'tanks', 'carriers', 'cruisers', 'destroyers', 'frigates', 'corvettes', 'submarines', 'amphibious', 'warheads'];

/**
 * For every metric: the largest figure among these countries and each one's
 * place (1 = most; equal figures share it; none for 0 or unknown).
 * → { [metric]: { max, rank: { [iso3]: n } } }
 */
export function rankings(countries) {
  const out = {};
  for (const m of METRICS) {
    const rows = countries.map(c => [c.iso3, metricValue(c, m)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const rank = {};
    rows.forEach(([iso3, v], i) => { rank[iso3] = i && v === rows[i - 1][1] ? rank[rows[i - 1][0]] : i + 1; });
    out[m] = { max: rows[0]?.[1] || 0, leader: rows[0]?.[0] || null, rank };
  }
  return out;
}

/** What the popup card needs for each country (iso3 → entity): figures, sources, places and the largest figures. */
export function forcesCards(data) {
  const ranks = rankings(data.countries);
  const nameOf = Object.fromEntries(data.countries.map(c => [c.iso3, c.name]));
  return Object.fromEntries(data.countries.map(c => [c.iso3, {
    ...c,
    type: 'forces',
    id: c.iso3,
    sources: data.sources,
    countryCount: data.countries.length,
    stats: Object.fromEntries(METRICS.map(m => [m, {
      rank: ranks[m].rank[c.iso3] || null,
      max: ranks[m].max,
      leaderName: nameOf[ranks[m].leader] || null,
    }])),
  }]));
}
