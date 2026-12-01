/**
 * Client-side news geocoder
 * Matches news headlines to known conflict locations.
 *
 * Same rules as the backend (backend/services/textUtils.js):
 *  - list ordered most specific first (landmarks/cities → regions → countries);
 *  - whole-word matches only ("women" ≠ Oman, "Nigeria" ≠ Niger, "Indian" ≠ India);
 *  - a keyword that only appears inside a longer matched one is ignored
 *    ("South China Sea" never resolves to China);
 *  - stable offset per headline, so a pin does not jump between renders.
 */

const KNOWN_LOCATIONS = [
  // Landmarks / cities
  { kw: 'azadi stadium', lat: 35.731, lon: 51.332 },
  { kw: 'azadi', lat: 35.731, lon: 51.332 },          // Azadi Tower/Stadium, Tehran
  { kw: 'natanz', lat: 33.720, lon: 51.727 },
  { kw: 'fordow', lat: 34.884, lon: 49.986 },
  { kw: 'bushehr', lat: 28.920, lon: 50.840 },
  { kw: 'tehran', lat: 35.69, lon: 51.39 },
  { kw: 'rafah', lat: 31.297, lon: 34.251 },
  { kw: 'khan yunis', lat: 31.343, lon: 34.304 },
  { kw: 'khan younis', lat: 31.343, lon: 34.304 },
  { kw: 'tel aviv', lat: 32.08, lon: 34.78 },
  { kw: 'beirut', lat: 33.89, lon: 35.50 },
  { kw: 'kyiv', lat: 50.45, lon: 30.52 },
  { kw: 'kharkiv', lat: 49.99, lon: 36.23 },
  { kw: 'kherson', lat: 46.64, lon: 32.62 },
  { kw: 'zaporizhzhia', lat: 47.84, lon: 35.14 },
  { kw: 'odesa', lat: 46.47, lon: 30.73 },
  { kw: 'odessa', lat: 46.47, lon: 30.73 },
  { kw: 'mariupol', lat: 47.10, lon: 37.56 },
  { kw: 'donetsk', lat: 48.02, lon: 37.80 },
  { kw: 'moscow', lat: 55.75, lon: 37.62 },
  { kw: 'belgorod', lat: 50.60, lon: 36.62 },
  { kw: 'kursk', lat: 51.73, lon: 36.19 },
  { kw: 'baghdad', lat: 33.34, lon: 44.40 },
  { kw: 'damascus', lat: 33.51, lon: 36.29 },
  { kw: 'aleppo', lat: 36.20, lon: 37.16 },
  { kw: 'sanaa', lat: 15.37, lon: 44.19 },
  { kw: 'beijing', lat: 39.91, lon: 116.39 },
  { kw: 'pyongyang', lat: 39.02, lon: 125.75 },
  { kw: 'khartoum', lat: 15.55, lon: 32.53 },
  { kw: 'mogadishu', lat: 2.04, lon: 45.34 },
  { kw: 'tripoli', lat: 32.89, lon: 13.19 },
  // Regions / waterways
  { kw: 'southern lebanon', lat: 33.200, lon: 35.350 },
  { kw: 'eastern syria', lat: 34.600, lon: 40.800 },
  { kw: 'gaza', lat: 31.35, lon: 34.35 },
  { kw: 'west bank', lat: 32.00, lon: 35.25 },
  { kw: 'taiwan strait', lat: 24.50, lon: 119.50 },
  { kw: 'south china sea', lat: 14.00, lon: 115.00 },
  { kw: 'red sea', lat: 20.00, lon: 38.00 },
  { kw: 'persian gulf', lat: 26.50, lon: 53.00 },
  { kw: 'strait of hormuz', lat: 26.57, lon: 56.25 },
  { kw: 'black sea', lat: 43.00, lon: 34.00 },
  { kw: 'mediterranean', lat: 35.00, lon: 18.00 },
  { kw: 'kashmir', lat: 34.08, lon: 74.80 },
  { kw: 'tigray', lat: 14.04, lon: 38.37 },
  { kw: 'sahel', lat: 14.49, lon: 0.22 },
  { kw: 'balkans', lat: 44.02, lon: 21.00 },
  { kw: 'arctic', lat: 78.00, lon: 20.00 },
  // Armed groups → where they operate
  { kw: 'hezbollah', lat: 33.85, lon: 35.86 },
  { kw: 'houthi', lat: 15.55, lon: 48.52 },
  { kw: 'houthis', lat: 15.55, lon: 48.52 },
  // Countries last
  { kw: 'ukraine', lat: 48.38, lon: 31.17 },
  { kw: 'russia', lat: 55.75, lon: 37.62 },
  { kw: 'israel', lat: 31.77, lon: 35.22 },
  { kw: 'lebanon', lat: 33.85, lon: 35.86 },
  { kw: 'iran', lat: 32.43, lon: 53.69 },
  { kw: 'iraq', lat: 33.22, lon: 43.68 },
  { kw: 'syria', lat: 34.80, lon: 38.99 },
  { kw: 'yemen', lat: 15.55, lon: 48.52 },
  { kw: 'taiwan', lat: 23.69, lon: 120.96 },
  { kw: 'china', lat: 35.86, lon: 104.19 },
  { kw: 'north korea', lat: 40.34, lon: 127.51 },
  { kw: 'south korea', lat: 37.57, lon: 126.98 },
  { kw: 'myanmar', lat: 19.75, lon: 96.08 },
  { kw: 'south sudan', lat: 7.86, lon: 29.69 },
  { kw: 'sudan', lat: 12.86, lon: 30.22 },
  { kw: 'somalia', lat: 5.15, lon: 46.20 },
  { kw: 'mali', lat: 17.57, lon: -4.00 },
  { kw: 'niger', lat: 17.61, lon: 8.08 },
  { kw: 'nigeria', lat: 9.08, lon: 8.68 },
  { kw: 'burkina faso', lat: 12.36, lon: -1.53 },
  { kw: 'afghanistan', lat: 33.93, lon: 67.71 },
  { kw: 'pakistan', lat: 30.38, lon: 69.35 },
  { kw: 'india', lat: 20.59, lon: 78.96 },
  { kw: 'libya', lat: 26.34, lon: 17.23 },
  { kw: 'ethiopia', lat: 9.14, lon: 40.49 },
  { kw: 'venezuela', lat: 6.42, lon: -66.59 },
  // "nato" (→ Brussels) removed: an alliance is not a place, it pinned unrelated
  // stories (Baltic air policing, summits elsewhere) on Belgium
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const COMPILED = KNOWN_LOCATIONS.map(p => ({
  ...p,
  re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(p.kw)}(?![\\p{L}\\p{N}])`, 'u'),
}));

function matchPlace(text) {
  const t = String(text || '').toLowerCase();
  const hits = COMPILED.filter(p => p.re.test(t));
  if (hits.length === 0) return null;
  const own = hits.filter(h => !hits.some(o => o !== h && o.kw.length > h.kw.length && o.kw.includes(h.kw)));
  return own[0] || hits[0];
}

function stableJitter(seed, range) {
  let h = 0x12345678;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x9e3779b9) | 0;
  return ((h >>> 0) / 0xFFFFFFFF - 0.5) * range;
}

export function geocodeNewsItem(item) {
  if (item.lat != null && item.lon != null) return item;
  // Title first: descriptions often mention background places
  const place = matchPlace(item.title) || matchPlace(item.description);

  if (place) {
    const seed = String(item.url || item.title || '') + place.kw;
    return {
      ...item,
      lat: place.lat + stableJitter(seed + 'lat', 0.3),
      lon: place.lon + stableJitter(seed + 'lon', 0.3),
      geocoded: true,
      geocodedFrom: place.kw,
    };
  }

  // §0.11: mark ungeocodable items so callers can distinguish "no keyword match"
  // from a successfully geocoded item. Also emit a dev-mode debug log so missing
  // pins can be diagnosed without guessing which articles weren't matched.
  if (import.meta.env.DEV) {
    console.debug('[newsGeocoder] no keyword match — item will not appear on globe:', item.title?.slice(0, 80));
  }
  return { ...item, _noGeocode: true }; // will be filtered out by NewsLayer (.filter(n => n.lat && n.lon))
}
