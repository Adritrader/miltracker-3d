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
