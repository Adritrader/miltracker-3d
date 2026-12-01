/**
 * News Service – GDELT Project API (free, no key) + NewsAPI (free tier)
 * 
 * GDELT: https://api.gdeltproject.org
 * NewsAPI: https://newsapi.org (free: 100 req/day, requires free API key)
 */

import fetch from 'node-fetch';
import { cleanHeadline, hashId, createPlaceMatcher, stableJitter } from './textUtils.js';
import { parseFeed } from './rssParser.js';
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
    id: hashId('gdelt', a.url || a.title),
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

// ─── RSS Feeds (read directly; rss2json.com only as a fallback) ───────────────
// `general: true` = general-news outlet: an item needs a military/security term,
// a place name alone is not enough ("Taiwan's exports rise", "Israel's oldest
// actress"). Topical defence/conflict outlets keep the broader filter.
// Checked 2026-12-01: Reuters' feed no longer exists, Stars and Stripes and the
// old Kyiv Independent URL answer 404, ISW 403, the old Jerusalem Post feed
// stopped in June 2025; Military Times (bot challenge), Iran International, i24
// and The Defense Post now serve HTML pages instead of RSS — replaced or removed.
// getFeedHealth() (in /api/status) lists failing and stale feeds.
// kind: 'official' (governments, armed forces, UN), 'specialist' (defence and
// military press), 'analysis' (think tanks, OSINT); press when unset. Shown next
// to the source name so a reader can tell a ministry statement from a report.
// Added 2026-12-01 after checking each feed answers with fresh items: NPR, NYT,
// Washington Post, FT, Euronews, Le Monde, The National, Africanews, Moscow
// Times, Meduza, Ukrinform, RFA, UK MoD, US DoD, Defense One, Air & Space Forces
// Magazine, UK Defence Journal, The Aviationist.
const RSS_SOURCES = [
  // General world news
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml',                    label: 'BBC World',        general: true },
  { url: 'https://feeds.bbci.co.uk/news/world/middle_east/rss.xml',        label: 'BBC Middle East',  general: true },
  { url: 'https://feeds.bbci.co.uk/news/world/europe/rss.xml',             label: 'BBC Europe',       general: true },
  { url: 'https://www.aljazeera.com/xml/rss/all.xml',                       label: 'Al Jazeera',       general: true },
  { url: 'https://www.theguardian.com/world/rss',                           label: 'The Guardian',     general: true },
  { url: 'https://feeds.skynews.com/feeds/rss/world.xml',                   label: 'Sky News World',   general: true },
  { url: 'https://www.cbsnews.com/latest/rss/world',                        label: 'CBS News World',   general: true },
  { url: 'https://rss.dw.com/rdf/rss-en-world',                             label: 'DW',               general: true },
  { url: 'https://www.france24.com/en/rss',                                 label: 'France 24',        general: true },
  { url: 'https://feeds.npr.org/1004/rss.xml',                            label: 'NPR World',        general: true },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml',          label: 'New York Times',   general: true },
  { url: 'https://feeds.washingtonpost.com/rss/world',                      label: 'Washington Post',  general: true },
  { url: 'https://www.ft.com/world?format=rss',                             label: 'Financial Times',  general: true },
  { url: 'https://www.euronews.com/rss?level=theme&name=news',              label: 'Euronews',         general: true },
  { url: 'https://www.lemonde.fr/en/international/rss_full.xml',            label: 'Le Monde',         general: true },
  // Official sources
  { url: 'https://www.gov.uk/government/organisations/ministry-of-defence.atom', label: 'UK Ministry of Defence', kind: 'official' },
  { url: 'https://www.defense.gov/DesktopModules/ArticleCS/RSS.ashx?ContentType=1&Site=945&max=10', label: 'US Department of Defense', kind: 'official' },
  { url: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml',          label: 'UN News',          general: true, kind: 'official' },
  // Defence / conflict outlets
  { url: 'https://news.usni.org/feed',                                      label: 'USNI News',        kind: 'specialist' },
  { url: 'https://breakingdefense.com/feed/',                               label: 'Breaking Defense', kind: 'specialist' },
  { url: 'https://www.thedrive.com/the-war-zone/rss',                       label: 'The War Zone',     kind: 'specialist' },
  { url: 'https://defensenews.com/arc/outboundfeeds/rss/?outputType=xml',   label: 'Defense News',     kind: 'specialist' },
  { url: 'https://taskandpurpose.com/feed/',                                label: 'Task & Purpose',   kind: 'specialist' },
  { url: 'https://sofrep.com/feed/',                                        label: 'SOFREP',           kind: 'specialist' },
  { url: 'https://www.navalnews.com/feed/',                                 label: 'Naval News',       kind: 'specialist' },
  { url: 'https://defence-blog.com/feed/',                                  label: 'Defence Blog',     kind: 'specialist' },
  { url: 'https://www.longwarjournal.org/feed',                             label: 'Long War Journal', kind: 'analysis' },
  { url: 'https://warontherocks.com/feed/',                                 label: 'War on the Rocks', kind: 'analysis' },
  { url: 'https://foreignpolicy.com/feed/',                                 label: 'Foreign Policy' },
  { url: 'https://www.atlanticcouncil.org/feed/',                           label: 'Atlantic Council', kind: 'analysis' },
  { url: 'https://www.defenseone.com/rss/all/',                            label: 'Defense One',      kind: 'specialist' },
  { url: 'https://www.airandspaceforces.com/feed/',                         label: 'Air & Space Forces Magazine', kind: 'specialist' },
  { url: 'https://ukdefencejournal.org.uk/feed/',                           label: 'UK Defence Journal', kind: 'specialist' },
  { url: 'https://theaviationist.com/feed/',                                label: 'The Aviationist',  kind: 'specialist' },
  { url: 'https://www.bellingcat.com/feed/',                                label: 'Bellingcat',       kind: 'analysis' },
  // Ukraine / Russia
  { url: 'https://kyivindependent.com/news-archive/rss/',                   label: 'Kyiv Independent' },
  { url: 'https://www.ukrinform.net/rss/block-lastnews',                    label: 'Ukrinform' },
  { url: 'https://www.themoscowtimes.com/rss/news',                         label: 'The Moscow Times' },
  { url: 'https://meduza.io/rss/en/all',                                    label: 'Meduza' },
  { url: 'https://www.pravda.com.ua/eng/rss/',                              label: 'Ukrainska Pravda' },
  // Middle East / Iran / Israel
  { url: 'https://www.timesofisrael.com/feed/',                             label: 'Times of Israel',  general: true },
  { url: 'https://www.jpost.com/rss/rssfeedsfrontpage.aspx',                label: 'Jerusalem Post',   general: true },
  { url: 'https://www.thenationalnews.com/arc/outboundfeeds/rss/?outputType=xml', label: 'The National', general: true },
  { url: 'https://www.middleeasteye.net/rss',                               label: 'Middle East Eye' },
  { url: 'https://www.al-monitor.com/rss',                                  label: 'Al-Monitor' },
  // Asia-Pacific (Korea, Taiwan, South China Sea had zero coverage before)
  { url: 'https://en.yna.co.kr/RSS/nk.xml',                                 label: 'Yonhap' },
  { url: 'https://www.nknews.org/feed/',                                    label: 'NK News' },
  { url: 'https://www.koreaherald.com/rss/newsAll',                         label: 'Korea Herald',     general: true },
  { url: 'https://www.taipeitimes.com/xml/index.rss',                       label: 'Taipei Times',     general: true },
  { url: 'https://www.rfa.org/english/RSS',                                label: 'Radio Free Asia' },
  { url: 'https://thediplomat.com/feed/',                                   label: 'The Diplomat' },
  { url: 'https://www.scmp.com/rss/4/feed',                                 label: 'SCMP',             general: true },
  { url: 'https://globalnation.inquirer.net/feed',                          label: 'Inquirer',         general: true },
  { url: 'https://www.japantimes.co.jp/feed/',                              label: 'Japan Times',      general: true },
  // Africa
  { url: 'https://www.africanews.com/feed/rss',                             label: 'Africanews',       general: true },
  { url: 'https://www.dabangasudan.org/en/feed',                            label: 'Radio Dabanga' },
];

// Military-relevance keywords — at least one must appear in title/description
const MIL_TERMS = [
  'military', 'missile', 'airstrike', 'strike', 'drone', 'warship', 'navy', 'naval',
  'soldiers', 'troops', 'combat', 'attack', 'bomb', 'explosion', 'killed', 'war',
  'conflict', 'pentagon', 'nato', 'weapon', 'aircraft', 'fighter', 'tank', 'artillery',
  'rocket', 'houthi', 'submarine', 'carrier', 'air force', 'battalion', 'coast guard',
  'irgc', 'idf', 'pla', 'mossad', 'hezbollah', 'hamas', 'iron dome', 'david\'s sling',
  'ballistic', 'hypersonic', 'cruise missile', 'intercept', 'nuclear', 'uranium',
  'proxy', 'militia', 'Wagner', 'mobiliz', 'offensive', 'ceasefire', 'escalat',
  'hostage', 'siege', 'blockade', 'evacuat', 'casualt', 'dead', 'wounded', 'militants',
  'insurgent', 'defence', 'defense', 'drills', 'incursion',
];
// Place names count only for topical outlets
const MIL_PLACES = [
  'ukraine', 'russia', 'israel', 'gaza', 'iran', 'taiwan', 'north korea', 'china sea',
  'natanz', 'fordow', 'tehran', 'tel aviv', 'haifa', 'beirut', 'damascus',
  'strait of hormuz', 'persian gulf', 'red sea',
];

// Whole-word matching: "war" no longer matches "award"/"software", "dead" no longer
// "deadline", "tank" no longer "think tank". Stems keep only the left boundary.
const MIL_STEMS = new Set(['mobiliz', 'escalat', 'evacuat', 'casualt']);
const toPattern = (kw) => {
  const k = kw.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(MIL_STEMS.has(kw) ? `(?<![a-z])${k}` : `(?<![a-z])${k}(?:s|es|ed|ing)?(?![a-z])`);
};
const TERM_PATTERNS = MIL_TERMS.map(toPattern);
const PLACE_PATTERNS = MIL_PLACES.map(toPattern);

function isMilitaryRelevant(title, description, { general = false } = {}) {
  const text = `${title} ${description}`.toLowerCase().replace(/think[- ]tanks?/g, '');
  if (TERM_PATTERNS.some(re => re.test(text))) return true;
  return !general && PLACE_PATTERNS.some(re => re.test(text));
}

// Reject articles whose title contains non-Latin scripts (Cyrillic, Arabic, CJK, Hebrew,
// Devanagari, Thai, Greek, Hangul). GDELT sourcelang=eng is not always reliable.
// Also rejects if >12% of characters are non-ASCII (catches Italian/French/etc. slipping through).
function isEnglishText(text) {
  if (!text) return true;
  if (/[Ѐ-ӿ؀-ۿ一-鿿぀-ヿ֐-׿ऀ-ॿ฀-๿Ͱ-Ͽ가-힯]/.test(text)) return false;
  const nonAscii = (text.match(/[^\u0000-\u007F]/g) || []).length;
  return text.length === 0 || nonAscii / text.length < 0.12;
}

const RSS_UA = 'Mozilla/5.0 (compatible; LiveWar3D-news/1.0; +https://livewar3d.com/about.html)';
const RSS_MAX_AGE_MS = 72 * 3600_000;   // same as the news store TTL
const RSS_MAX_ITEMS = 40;               // per feed and poll (NK News lists 300)
const feedState = new Map();            // url → { etag, lastModified, items, via, ok, error, newest, at }

/** Direct fetch with conditional request: a 304 reuses the items parsed last time. */
async function readFeedDirect(url) {
  const prev = feedState.get(url);
  const headers = { 'User-Agent': RSS_UA, Accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5' };
  if (prev?.via === 'direct' && prev.items?.length) {
    if (prev.etag) headers['If-None-Match'] = prev.etag;
    if (prev.lastModified) headers['If-Modified-Since'] = prev.lastModified;
  }
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(12000), redirect: 'follow' });
  if (res.status === 304 && prev?.items?.length) return { items: prev.items, etag: prev.etag, lastModified: prev.lastModified };
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const items = parseFeed(await res.text());
  if (items.length === 0) throw new Error('no items');
  return { items, etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified') };
}

/** Fallback for feeds that block direct requests. */
async function readFeedViaRss2json(url) {
  const res = await fetch(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`rss2json HTTP ${res.status}`);
  const data = await res.json();
  if (data.status !== 'ok' || !Array.isArray(data.items)) throw new Error('rss2json: no items');
  return {
    items: data.items.filter(i => i.title && i.link).map(i => {
      // rss2json dates are UTC without a zone ("2026-11-30 19:15:37")
      const d = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(i.pubDate || '') ? `${i.pubDate.replace(' ', 'T')}Z` : i.pubDate;
      const ts = Date.parse(d);
      const img = [i.thumbnail, i.enclosure?.link].find(u => typeof u === 'string' && u.startsWith('https://'));
      return {
        title: cleanHeadline(i.title),
        link: i.link,
        description: cleanHeadline(String(i.description || '').replace(/<[^>]+>/g, ' ')).slice(0, 300),
        publishedAt: Number.isFinite(ts) ? new Date(ts).toISOString() : null,
        image: img || null,
      };
    }),
  };
}

export async function fetchRSSFeeds() {
  const results = [];
  const cutoff = Date.now() - RSS_MAX_AGE_MS;
  await Promise.allSettled(RSS_SOURCES.map(async (src) => {
    let feed;
    let via = 'direct';
    try {
      feed = await readFeedDirect(src.url);
    } catch (direct) {
      try {
        feed = await readFeedViaRss2json(src.url);
        via = 'rss2json';
      } catch (fallback) {
        feedState.set(src.url, { ...feedState.get(src.url), ok: false, error: `${direct.message}; ${fallback.message}`, at: new Date().toISOString() });
        console.warn(`[RSS] ${src.label} unavailable (${direct.message}; ${fallback.message})`);
        return;
      }
    }
    const dated = feed.items.map(i => Date.parse(i.publishedAt)).filter(Number.isFinite);
    const newest = dated.length ? Math.max(...dated) : null;
    feedState.set(src.url, {
      ...feed, via, ok: true, error: null, label: src.label,
      newest: newest ? new Date(newest).toISOString() : null, at: new Date().toISOString(),
    });

    const recent = feed.items
      .filter(i => !i.publishedAt || Date.parse(i.publishedAt) >= cutoff)
      .slice(0, RSS_MAX_ITEMS);
    for (const item of recent) {
      if (!isEnglishText(item.title)) continue;
      if (!isMilitaryRelevant(item.title, item.description, { general: src.general })) continue;
      results.push({
        id: hashId('rss', item.link),
        source: src.label,
        sourceKind: src.kind || 'press',
        title: cleanHeadline(item.title),
        url: item.link,
        description: cleanHeadline(item.description).slice(0, 200),
        // Undated items get "now" (rare); so do dates in the future: some feeds
        // (e.g. Inquirer) stamp local time as UTC, which showed as "just now" for hours
        publishedAt: item.publishedAt && Date.parse(item.publishedAt) <= Date.now() + 10 * 60_000
          ? item.publishedAt
          : new Date().toISOString(),
        imageUrl: item.image,
        lat: null, lon: null,
        type: 'news',
      });
    }
  }));
  return results;
}

/**
 * Per-feed health for /api/status — a dead or frozen feed used to go unnoticed
 * for months (Reuters' feed was gone, the Jerusalem Post one stopped in 2025).
 */
export function getFeedHealth() {
  const staleMs = 7 * 24 * 3600_000;
  const rows = RSS_SOURCES.map(s => ({ label: s.label, ...(feedState.get(s.url) || {}) }));
  return {
    total: rows.length,
    ok: rows.filter(r => r.ok).length,
    viaFallback: rows.filter(r => r.ok && r.via === 'rss2json').map(r => r.label),
    failing: rows.filter(r => r.ok === false).map(r => r.label),
    stale: rows.filter(r => r.ok && r.newest && Date.now() - Date.parse(r.newest) > staleMs).map(r => r.label),
  };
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
    id: hashId('newsapi', a.url),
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
// Country-level matches are pinned on the country centroid: fine for the news
// layer, too coarse to count as a report inside a small conflict zone
const COUNTRY_KW = new Set(KNOWN_LOCATIONS.slice(KNOWN_LOCATIONS.findIndex(p => p.kw === 'ukraine')).map(p => p.kw));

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
    geoPrecision: COUNTRY_KW.has(place.kw) ? 'country' : 'place',
  };
}
