/**
 * textUtils.js — headline cleanup, duplicate detection, stable ids and keyword
 * geocoding shared by newsService, conflictService and aiDanger.
 */

import { createHash } from 'crypto';

/**
 * Stable id from the FULL key (usually the article URL).
 * Ids used to be a truncated prefix of the URL — 40 chars of the encoded URL for
 * news, 18 bytes for alerts — so every article of a site (or of a year path such
 * as breakingdefense.com/2026/…) shared one id: new articles were dropped as
 * "already stored" and 22 Times of Israel alerts carried the same id.
 */
export function hashId(prefix, key) {
  return `${prefix}-${createHash('sha1').update(String(key || '')).digest('hex').slice(0, 16)}`;
}

const NAMED_ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };

/** Decode the HTML entities RSS feeds leave in titles (&amp; &#8217; &#x2019; …). */
export function decodeEntities(text = '') {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return NAMED_ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * Decode entities, fix the spacing artefacts GDELT leaves in titles
 * ("Strike … , Nizhnekamsk", "can end  tomorrow  if") and trim whitespace.
 */
export function cleanHeadline(title = '') {
  return decodeEntities(title)
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?%])/g, '$1')
    .replace(/([(\[“"‘'])\s+/g, '$1')
    .replace(/\s+([)\]”"’'])(?=\s|$|[,.;:!?])/g, '$1')
    .trim();
}

/**
 * Key that is identical for the same story syndicated by many outlets:
 *  - AP round-ups: "… killed 2 Gaza staff, and other Mideast news"
 *  - outlet suffixes: "Title - Reuters", "Title | Times of Israel"
 *  - punctuation/case/whitespace differences
 */
export function headlineKey(title = '') {
  let t = cleanHeadline(title).toLowerCase();
  t = t.replace(/,?\s+and other [a-z\s-]{0,30} news$/i, '');           // AP round-up suffix
  t = t.replace(/\s+[-–—|]\s+[^-–—|]{2,40}$/u, '');                      // " - Outlet" suffix
  t = t.normalize('NFKD').replace(/[̀-ͯ]/g, '');               // accents
  t = t.replace(/[^a-z0-9]+/g, ' ').trim();
  return t.length >= 12 ? t : '';
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Build a matcher over a list of { kw, ... } places, ordered most specific first
 * (cities/landmarks, then regions, then countries).
 * - whole-word match only ("women" no longer hits "oman", "Nigeria" no longer hits "niger");
 * - a keyword found only as part of a longer matched keyword is ignored
 *   ("south china sea" never resolves to "china", "southern lebanon" to "lebanon");
 * - among the remaining matches, the earliest in the list wins.
 */
export function createPlaceMatcher(places) {
  const compiled = places.map(p => ({
    ...p,
    re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(p.kw.toLowerCase())}(?![\\p{L}\\p{N}])`, 'u'),
  }));
  return (text = '') => {
    const t = String(text).toLowerCase();
    const hits = compiled.filter(p => p.re.test(t));
    if (hits.length === 0) return null;
    const own = hits.filter(h => !hits.some(o => o !== h && o.kw.length > h.kw.length && o.kw.includes(h.kw)));
    return own[0] || hits[0];
  };
}

/** Deterministic offset in [-range/2, range/2] — same seed, same position every poll. */
export function stableJitter(seed, range) {
  let h = 0x12345678;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x9e3779b9) | 0;
  return ((h >>> 0) / 0xFFFFFFFF - 0.5) * range;
}
