/**
 * News Service – GDELT Project API (free, no key) + NewsAPI (free tier)
 * 
 * GDELT: https://api.gdeltproject.org
 * NewsAPI: https://newsapi.org (free: 100 req/day, requires free API key)
 */

import fetch from 'node-fetch';
import { cleanHeadline, createPlaceMatcher, stableJitter } from './textUtils.js';
import { gdeltMany } from './gdeltClient.js';


// ─── GDELT ───────────────────────────────────────────────────────────────────
// GDELT DOC syntax: space = AND, OR only inside parentheses, phrases in quotes.
// The old 19 queries were all-words-AND ("military ukraine russia war airstrike")
// and were fired at once — far over GDELT's 1 request / 5 s, so most got 429.
// Four OR-grouped queries through the shared queue (gdeltClient.js) cover more.
export const GDELT_NEWS_QUERIES = [
  '(airstrike OR "air strike" OR "missile strike" OR "drone strike" OR "drone attack" OR shelling OR "ballistic missile" OR "cruise missile") (Ukraine OR Russia OR Israel OR Gaza OR Lebanon OR Iran OR Syria OR Iraq OR Yemen)',
  '(Houthi OR "Red Sea" OR "Strait of Hormuz" OR IRGC OR Hezbollah OR "Persian Gulf") (attack OR strike OR missile OR drone OR seized OR intercepted)',
  '("North Korea" OR Taiwan OR "South China Sea" OR "Korean Peninsula" OR PLA) (missile OR military OR warship OR "coast guard" OR drills OR incursion)',
  '(Sudan OR Somalia OR Sahel OR Mali OR "Burkina Faso" OR Niger OR Myanmar OR Ethiopia OR "Al-Shabaab" OR RSF) (attack OR killed OR airstrike OR military OR clashes)',
];

export async function fetchGDELTNews() {
  const results = await gdeltMany('doc/doc', GDELT_NEWS_QUERIES.map(q => ({
    query: `${q} sourcelang:english`, mode: 'artlist', maxrecords: '75', sort: 'DateDesc', timespan: '24h',
  })), 'news');
  const allArticles = results.flatMap(d => d?.articles || []);

  if (allArticles.length === 0) {
    console.warn('[GDELT-NEWS] All queries failed — returning empty');
    return [];
  }
  console.log(`[GDELT-NEWS] Got ${allArticles.length} raw articles from GDELT`);

  return allArticles.map(a => ({
    id: `gdelt-${encodeURIComponent(a.url || a.title || '').slice(0, 60)}`,
    source: a.domain || 'GDELT',
    title: cleanHeadline(a.title) || 'No title',
    url: a.url || '',
    description: a.seendate ? `Reported: ${a.seendate}` : '',
    publishedAt: a.seendate
      ? new Date(a.seendate.replace(/(.{4})(.{2})(.{2})T(.{2})(.{2})(.{2})Z/, '$1-$2-$3T$4:$5:$6Z')).toISOString()
      : new Date().toISOString(),
    domain: a.domain || '',
    lat: null, lon: null,
    imageUrl: a.socialimage || null,
    tone: null,
    type: 'news',
  })).filter(a => a.url && isEnglishText(a.title));
}

// ─── RSS Feeds (free, no key – via rss2json.com) ─────────────────────────────
const RSS_SOURCES = [
  // Global / NATO
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml',                          label: 'BBC World' },
  // BBC Middle East — dedicated feed, extremely active during Iran war
  { url: 'https://feeds.bbci.co.uk/news/world/middle_east/rss.xml',              label: 'BBC Middle East' },
  // BBC Europe / Ukraine
  { url: 'https://feeds.bbci.co.uk/news/world/europe/rss.xml',                   label: 'BBC Europe' },
  { url: 'https://www.aljazeera.com/xml/rss/all.xml',                             label: 'Al Jazeera' },
  { url: 'https://news.usni.org/feed',                                            label: 'USNI News' },
  { url: 'https://breakingdefense.com/feed/',                                     label: 'Breaking Defense' },
  { url: 'https://www.thedrive.com/the-war-zone/rss',                             label: 'The War Zone' },
  { url: 'https://kyivindependent.com/feed/',                                     label: 'Kyiv Independent' },
  { url: 'https://defensenews.com/arc/outboundfeeds/rss/?outputType=xml',         label: 'Defense News' },
  // Middle East / Iran / Israel
  { url: 'https://www.timesofisrael.com/feed/',                                   label: 'Times of Israel' },
  { url: 'https://www.jpost.com/rss/rssfeedsheadlines.aspx',                      label: 'Jerusalem Post' },
  // Iran International (fixed URL)
  { url: 'https://www.iranintl.com/rss',                                          label: 'Iran International' },
  { url: 'https://www.middleeasteye.net/rss',                                     label: 'Middle East Eye' },
  { url: 'https://warontherocks.com/feed/',                                       label: 'War on the Rocks' },
  { url: 'https://feeds.reuters.com/reuters/worldNews',                           label: 'Reuters' },
  { url: 'https://www.al-monitor.com/rss',                                        label: 'Al-Monitor' },
  { url: 'https://www.i24news.tv/en/rss',                                         label: 'i24 News' },
  { url: 'https://www.atlanticcouncil.org/feed/',                                 label: 'Atlantic Council' },
  // Additional English-language military & conflict sources
  { url: 'https://www.militarytimes.com/rss/news/',                               label: 'Military Times' },
  { url: 'https://taskandpurpose.com/feed/',                                       label: 'Task & Purpose' },
  { url: 'https://www.stripes.com/arc/outboundfeeds/rss/?outputType=xml',         label: 'Stars and Stripes' },
  { url: 'https://www.theguardian.com/world/rss',                                  label: 'The Guardian' },
  { url: 'https://foreignpolicy.com/feed/',                                        label: 'Foreign Policy' },
  { url: 'https://www.bellingcat.com/feed/',                                       label: 'Bellingcat' },
  { url: 'https://feeds.skynews.com/feeds/rss/world.xml',                          label: 'Sky News World' },
  { url: 'https://www.cbsnews.com/latest/rss/world',                               label: 'CBS News World' },
  { url: 'https://sofrep.com/feed/',                                                label: 'SOFREP' },
  { url: 'https://www.understandingwar.org/feed',                                   label: 'ISW' },
];

// Military-relevance keywords — at least one must appear in title/description
const MIL_KEYWORDS = [
  'military', 'missile', 'airstrike', 'strike', 'drone', 'warship', 'navy', 'naval',
  'soldiers', 'troops', 'combat', 'attack', 'bomb', 'explosion', 'killed', 'war',
  'conflict', 'pentagon', 'nato', 'weapon', 'aircraft', 'fighter', 'tank', 'artillery',
  'rocket', 'houthi', 'ukraine', 'russia', 'israel', 'gaza', 'iran', 'taiwan',
  'north korea', 'china sea', 'submarine', 'carrier', 'air force', 'battalion',
  // Iran / Israel specifics
  'irgc', 'idf', 'mossad', 'hezbollah', 'hamas', 'iron dome', 'david\'s sling',
  'ballistic', 'hypersonic', 'cruise missile', 'intercept', 'nuclear', 'uranium',
  'natanz', 'fordow', 'tehran', 'tel aviv', 'haifa', 'beirut', 'damascus',
  'strait of hormuz', 'persian gulf', 'red sea', 'indian ocean', 'mediterranean',
  'proxy', 'militia', 'Wagner', 'mobiliz', 'offensive', 'ceasefire', 'escalat',
  'hostage', 'siege', 'blockade', 'evacuat', 'casualt', 'dead', 'wounded',
];

// Whole-word matching: "war" no longer matches "award"/"software", "dead" no longer
// "deadline", "tank" no longer "think tank". Stems keep only the left boundary.
const MIL_STEMS = new Set(['mobiliz', 'escalat', 'evacuat', 'casualt']);
const MIL_PATTERNS = MIL_KEYWORDS.map(kw => {
  const k = kw.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(MIL_STEMS.has(kw) ? `(?<![a-z])${k}` : `(?<![a-z])${k}(?:s|es|ed|ing)?(?![a-z])`);
});

function isMilitaryRelevant(title, description) {
  const text = `${title} ${description}`.toLowerCase().replace(/think[- ]tanks?/g, '');
  return MIL_PATTERNS.some(re => re.test(text));
}

// Reject articles whose title contains non-Latin scripts (Cyrillic, Arabic, CJK, Hebrew,
// Devanagari, Thai, Greek, Hangul). GDELT sourcelang=eng is not always reliable.
// Also rejects if >12% of characters are non-ASCII (catches Italian/French/etc. slipping through).
function isEnglishText(text) {
  if (!text) return true;
  if (/[\u0400-\u04FF\u0600-\u06FF\u4E00-\u9FFF\u3040-\u30FF\u0590-\u05FF\u0900-\u097F\u0E00-\u0E7F\u0370-\u03FF\uAC00-\uD7AF]/.test(text)) return false;
  const nonAscii = (text.match(/[^\u0000-\u007F]/g) || []).length;
  return text.length === 0 || nonAscii / text.length < 0.12;
}

function extractRSSImage(item) {
  // B6: only accept https:// URLs — http:// causes mixed-content warnings in the browser
  // thumbnail field (rss2json)
  if (item.thumbnail && item.thumbnail.startsWith('https://')) return item.thumbnail;
  // enclosure
  if (item.enclosure?.link?.startsWith('https://') &&
      (item.enclosure.type?.startsWith('image') || /\.(jpg|jpeg|png|webp)/i.test(item.enclosure.link))) {
    return item.enclosure.link;
  }
  // og:image scraped from content/description HTML
  const html = item.content || item.description || '';
  const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (m && m[1].startsWith('https://')) return m[1];
  return null;
}

export async function fetchRSSFeeds() {
  const results = [];
  await Promise.allSettled(RSS_SOURCES.map(async (src) => {
    try {
      const apiUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(src.url)}`;
      const res = await fetch(apiUrl, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) { console.warn(`[RSS] ${res.status} for ${src.label}`); return; }
      const data = await res.json();
      if (data.status !== 'ok' || !Array.isArray(data.items)) return;

      for (const item of data.items) {
        if (!item.title || !item.link) continue;
        if (!isMilitaryRelevant(item.title, item.description || '')) continue;
        if (!isEnglishText(item.title)) continue;
        const imageUrl = extractRSSImage(item);
        results.push({
          id: `rss-${src.label.replace(/\s/g,'-')}-${encodeURIComponent(item.link).slice(0, 40)}`,
          source: src.label,
          title: cleanHeadline(item.title),
          url: item.link,
          description: cleanHeadline(item.description?.replace(/<[^>]+>/g, ' ') || '').slice(0, 200),
          publishedAt: item.pubDate ? new Date(item.pubDate).toISOString() : new Date().toISOString(),
          imageUrl,
          lat: null, lon: null,
          type: 'news',
        });
      }
    } catch (e) { console.warn(`[RSS] Error fetching ${src.label}:`, e.message); }
  }));
  return results;
}

// ─── NewsAPI ──────────────────────────────────────────────────────────────────
export async function fetchNewsAPI() {
  if (!process.env.NEWSAPI_KEY) return [];

  const query = encodeURIComponent('military war airstrike missile attack warship');
  const url = `https://newsapi.org/v2/everything?q=${query}&language=en&sortBy=publishedAt&pageSize=30&apiKey=${process.env.NEWSAPI_KEY}`;

  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`NewsAPI ${res.status}: ${res.statusText}`);

  const data = await res.json();

  return (data?.articles || []).map(a => ({
    id: `newsapi-${encodeURIComponent(a.url || '').slice(0, 40)}`,
    source: a.source?.name || 'NewsAPI',
    title: cleanHeadline(a.title) || 'No title',
    url: a.url || '',
    description: a.description || '',
    publishedAt: a.publishedAt || new Date().toISOString(),
    imageUrl: a.urlToImage || null,
    lat: null,
    lon: null,
    type: 'news',
  })).filter(a => a.url && !a.title?.includes('[Removed]'));
}

// ─── Conflict zone news geocoding (best-effort) ───────────────────────────────
// Ordered most specific first: cities/landmarks → regions/waterways → countries.
// Matching is whole-word (see createPlaceMatcher): "women" no longer maps to Oman,
// "Nigeria" to Niger, "South China Sea" to mainland China.
const KNOWN_LOCATIONS = [
  // Ukraine / Russia
  { kw: 'kyiv', lat: 50.45, lon: 30.52 }, { kw: 'kherson', lat: 46.64, lon: 32.62 },
  { kw: 'kharkiv', lat: 49.99, lon: 36.23 }, { kw: 'zaporizhzhia', lat: 47.84, lon: 35.14 },
  { kw: 'mariupol', lat: 47.10, lon: 37.54 }, { kw: 'odesa', lat: 46.48, lon: 30.72 },
  { kw: 'odessa', lat: 46.48, lon: 30.72 }, { kw: 'donetsk', lat: 48.02, lon: 37.80 },
  { kw: 'pokrovsk', lat: 48.28, lon: 37.18 }, { kw: 'moscow', lat: 55.75, lon: 37.62 },
  { kw: 'belgorod', lat: 50.60, lon: 36.62 }, { kw: 'kursk', lat: 51.73, lon: 36.19 },
  { kw: 'crimea', lat: 44.95, lon: 34.10 }, { kw: 'sevastopol', lat: 44.62, lon: 33.53 },
  // Israel / Palestine / Lebanon
  { kw: 'tel aviv', lat: 32.08, lon: 34.78 }, { kw: 'jerusalem', lat: 31.78, lon: 35.22 },
  { kw: 'haifa', lat: 32.82, lon: 34.99 }, { kw: 'beit shemesh', lat: 31.74, lon: 34.99 },
  { kw: 'ashkelon', lat: 31.67, lon: 34.57 }, { kw: 'ben gurion', lat: 31.99, lon: 34.89 },
  { kw: 'negev', lat: 30.85, lon: 34.79 }, { kw: 'golan', lat: 33.12, lon: 35.78 },
  { kw: 'rafah', lat: 31.28, lon: 34.25 }, { kw: 'khan younis', lat: 31.34, lon: 34.31 },
  { kw: 'khan yunis', lat: 31.34, lon: 34.31 }, { kw: 'gaza', lat: 31.35, lon: 34.35 },
  { kw: 'west bank', lat: 31.96, lon: 35.30 }, { kw: 'beirut', lat: 33.89, lon: 35.50 },
  { kw: 'southern lebanon', lat: 33.20, lon: 35.40 }, { kw: 'south lebanon', lat: 33.10, lon: 35.45 },
  // Iran / Gulf
  { kw: 'tehran', lat: 35.69, lon: 51.39 }, { kw: 'natanz', lat: 33.72, lon: 51.73 },
  { kw: 'fordow', lat: 34.88, lon: 50.00 }, { kw: 'isfahan', lat: 32.66, lon: 51.68 },
  { kw: 'tabriz', lat: 38.08, lon: 46.30 }, { kw: 'bandar abbas', lat: 27.18, lon: 56.27 },
  { kw: 'kharg island', lat: 29.25, lon: 50.32 }, { kw: 'kuwait city', lat: 29.37, lon: 47.98 },
  { kw: 'ali al salem', lat: 29.45, lon: 47.52 }, { kw: 'dubai', lat: 25.20, lon: 55.27 },
  { kw: 'abu dhabi', lat: 24.45, lon: 54.37 }, { kw: 'riyadh', lat: 24.69, lon: 46.72 },
  { kw: 'dhahran', lat: 26.29, lon: 50.21 }, { kw: 'jeddah', lat: 21.49, lon: 39.19 },
  { kw: 'doha', lat: 25.28, lon: 51.53 }, { kw: 'muscat', lat: 23.61, lon: 58.59 },
  { kw: 'manama', lat: 26.22, lon: 50.59 }, { kw: 'akrotiri', lat: 34.58, lon: 32.97 },
  // Syria / Iraq / Yemen
  { kw: 'damascus', lat: 33.51, lon: 36.29 }, { kw: 'aleppo', lat: 36.20, lon: 37.16 },
  { kw: 'deir ez-zor', lat: 35.33, lon: 40.14 }, { kw: 'baghdad', lat: 33.34, lon: 44.40 },
  { kw: 'mosul', lat: 36.34, lon: 43.13 }, { kw: 'erbil', lat: 36.19, lon: 44.01 },
  { kw: 'sanaa', lat: 15.35, lon: 44.20 }, { kw: 'hodeidah', lat: 14.80, lon: 42.95 },
  { kw: 'aden', lat: 12.79, lon: 45.04 },
  // Asia / Africa cities
  { kw: 'pyongyang', lat: 39.02, lon: 125.75 }, { kw: 'taipei', lat: 25.04, lon: 121.51 },
  { kw: 'khartoum', lat: 15.55, lon: 32.53 }, { kw: 'el fasher', lat: 13.63, lon: 25.35 },
  { kw: 'mogadishu', lat: 2.04, lon: 45.34 },
  // Regions / waterways
  { kw: 'strait of hormuz', lat: 26.57, lon: 56.28 }, { kw: 'persian gulf', lat: 26.50, lon: 53.00 },
  { kw: 'south china sea', lat: 14.0, lon: 115.0 }, { kw: 'taiwan strait', lat: 24.5, lon: 119.5 },
  { kw: 'gulf of aden', lat: 12.0, lon: 46.0 }, { kw: 'red sea', lat: 20.0, lon: 38.0 },
  { kw: 'black sea', lat: 43.0, lon: 34.0 }, { kw: 'baltic', lat: 57.0, lon: 20.0 },
  { kw: 'mediterranean', lat: 35.0, lon: 18.0 }, { kw: 'sahel', lat: 14.49, lon: 0.22 },
  { kw: 'darfur', lat: 13.5, lon: 24.0 }, { kw: 'kordofan', lat: 12.5, lon: 29.5 },
  // Countries last
  { kw: 'ukraine', lat: 48.3794, lon: 31.1656 }, { kw: 'russia', lat: 55.75, lon: 37.62 },
  { kw: 'israel', lat: 31.05, lon: 34.85 }, { kw: 'lebanon', lat: 33.85, lon: 35.86 },
  { kw: 'iran', lat: 32.43, lon: 53.69 }, { kw: 'kuwait', lat: 29.37, lon: 47.98 },
  { kw: 'bahrain', lat: 26.07, lon: 50.55 }, { kw: 'qatar', lat: 25.35, lon: 51.18 },
  { kw: 'oman', lat: 21.00, lon: 57.00 }, { kw: 'cyprus', lat: 35.12, lon: 33.43 },
  { kw: 'syria', lat: 34.80, lon: 38.99 }, { kw: 'iraq', lat: 33.22, lon: 43.68 },
  { kw: 'yemen', lat: 15.55, lon: 48.52 }, { kw: 'saudi arabia', lat: 23.89, lon: 45.08 },
  { kw: 'north korea', lat: 40.34, lon: 127.51 }, { kw: 'taiwan', lat: 23.69, lon: 120.96 },
  { kw: 'china', lat: 35.86, lon: 104.19 }, { kw: 'south sudan', lat: 7.86, lon: 29.69 },
  { kw: 'sudan', lat: 12.86, lon: 30.22 }, { kw: 'somalia', lat: 5.15, lon: 46.20 },
  { kw: 'mali', lat: 17.57, lon: -4.0 }, { kw: 'niger', lat: 17.61, lon: 8.08 },
  { kw: 'nigeria', lat: 9.08, lon: 8.68 }, { kw: 'myanmar', lat: 19.15, lon: 96.12 },
];
const matchPlace = createPlaceMatcher(KNOWN_LOCATIONS);

export function geocodeNewsItem(newsItem) {
  // Title first: descriptions often mention background places ("…since the war in Ukraine")
  const place = matchPlace(newsItem.title) || matchPlace(newsItem.description);
  if (!place) return newsItem;
  const seed = String(newsItem.url || newsItem.title || '') + place.kw;
  return {
    ...newsItem,
    // Stable offset: the pin stays put across polls instead of jumping (was Math.random)
    lat: place.lat + stableJitter(seed + 'lat', 0.5),
    lon: place.lon + stableJitter(seed + 'lon', 0.5),
    geocodedFrom: place.kw,
  };
}
