#!/usr/bin/env node
/**
 * generate-briefings.mjs — daily, sourced conflict briefings for SEO / AI citation.
 *
 * Reads the live data the backend already serves (news, alerts, aircraft, ships,
 * conflict reports, region activity), asks a local Ollama model for a short factual
 * summary per conflict zone — citing only the headlines it is given — and writes
 * static HTML into frontend/public:
 *
 *   conflicts/<zone>.html   "Latest situation" block between LIVE-BRIEF markers,
 *                           visible "Updated" date and JSON-LD dateModified
 *   briefings/<date>.html   the day's briefing (all zones), linked to the previous day
 *   briefings/index.html    archive
 *   sitemap.xml             regenerated with real lastmod dates
 *
 * Usage (from the repo root):
 *   node scripts/generate-briefings.mjs              # write files
 *   node scripts/generate-briefings.mjs --dry-run    # print, write nothing
 *   node scripts/generate-briefings.mjs --no-ai      # data-only (no Ollama)
 *   node scripts/generate-briefings.mjs --date 2026-12-01
 *
 * Env: BACKEND_URL (default: VITE_BACKEND_URL from frontend/.env, else production),
 *      OLLAMA_URL (default http://localhost:11434), OLLAMA_MODEL (default qwen3.5:9b),
 *      OLLAMA_NUM_CTX (default 8192).
 * Then: git add frontend/public && git commit -m "Daily briefing" && git push
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Same headline rules as the live alerts: drops opinion, sponsored and off-topic items
import { classifySeverity } from '../backend/services/aiDanger.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'frontend', 'public');
const SITE = 'https://livewar3d.com';

// ─── CLI / config ────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const NO_AI = args.includes('--no-ai');
const dateArg = args.includes('--date') ? args[args.indexOf('--date') + 1] : null;
const DATE = dateArg && /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? dateArg : new Date().toISOString().slice(0, 10);

function readFrontendEnv(key) {
  try {
    const txt = fs.readFileSync(path.join(ROOT, 'frontend', '.env'), 'utf8');
    const m = txt.match(new RegExp(`^${key}=(.*)$`, 'm'));
    return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
  } catch { return ''; }
}
const BACKEND = (process.env.BACKEND_URL || readFrontendEnv('VITE_BACKEND_URL') || 'https://miltracker-3d-production.up.railway.app').replace(/\/+$/, '');
const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/+$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'qwen3.5:9b';
const OLLAMA_NUM_CTX = parseInt(process.env.OLLAMA_NUM_CTX, 10) || 8192;

// ─── Zones ───────────────────────────────────────────────────────────────────
// `page`: the static conflict page that gets a "Latest situation" block (null = briefing only)
const ZONES = [
  {
    id: 'ukraine-russia', name: 'Ukraine–Russia War', page: 'conflicts/ukraine-russia.html',
    terms: /\b(ukrain\w*|kyiv|kharkiv|kherson|zaporizh\w*|odesa|odessa|donetsk|donbas|luhansk|crimea\w*|sevastopol|pokrovsk|belgorod|kursk|zelensk\w*|black sea fleet)\b/i,
    bbox: [44, 22, 53, 41],   // north edge below Moscow: Moscow diplomacy is not front-line news
  },
  {
    id: 'israel-gaza', name: 'Israel–Gaza Conflict', page: 'conflicts/israel-gaza.html',
    terms: /\b(gaza\w*|israel\w*|idf|hamas|hezbollah|west bank|leban(on|ese)|jerusalem|tel aviv|rafah|khan y[o]?unis|iron dome|netanyahu)\b/i,
    bbox: [29, 33, 34.6, 36.7],
  },
  {
    id: 'iran-gulf', name: 'Iran & the Persian Gulf', page: null,
    terms: /\b(iran\w*|tehran|irgc|hormuz|persian gulf|kuwait\w*|bahrain\w*|qatar\w*|emirat\w*|uae)\b/i,
    bbox: [23, 44, 40, 63],
  },
  {
    id: 'red-sea', name: 'Red Sea & Yemen', page: 'conflicts/red-sea.html',
    terms: /\b(red sea|houthi\w*|yemen\w*|hodeidah|sanaa|bab[- ]el[- ]mandeb|gulf of aden|ansarallah)\b/i,
    bbox: [11, 32, 28, 51],
  },
  {
    id: 'taiwan-strait', name: 'Taiwan Strait', page: 'conflicts/taiwan-strait.html',
    terms: /\b(taiwan\w*|taipei|plaaf|pla navy|taiwan strait)\b/i,
    bbox: [21, 117, 27.5, 123],
  },
  {
    id: 'korean-dmz', name: 'Korean Peninsula', page: 'conflicts/korean-dmz.html',
    terms: /\b(north korea\w*|south korea\w*|pyongyang|seoul|dmz|kim jong[- ]un|korean peninsula)\b/i,
    bbox: [33, 124, 43, 131],
  },
  {
    id: 'south-china-sea', name: 'South China Sea', page: 'conflicts/south-china-sea.html',
    // Not "Philippines"/"Manila" alone: that pulled in unrelated domestic news (e.g. court cases)
    terms: /\b(south china sea|spratly|paracel|scarborough|second thomas shoal|ayungin|reed bank|west philippine sea|(philippine|china|chinese) coast guard)\b/i,
    bbox: [0, 105, 23, 122],
  },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : null);
const inBox = (lat, lon, [s, w, n, e]) => lat != null && lon != null && lat >= s && lat <= n && lon >= w && lon <= e;
const fmtDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const headlineKey = (t) => String(t || '').toLowerCase().replace(/,?\s+and other [a-z\s-]{0,30} news$/i, '')
  .replace(/\s+[-–—|]\s+[^-–—|]{2,40}$/u, '').replace(/[^a-z0-9]+/g, ' ').trim();
const SPONSORED = /\b(sponsored( content)?|advertorial|partner content)\b/i;

async function getJSON(url, timeoutMs = 30_000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

// ─── Data ────────────────────────────────────────────────────────────────────
async function loadData() {
  const get = (p) => getJSON(`${BACKEND}${p}`).catch(err => { console.warn(`  ! ${p}: ${err.message}`); return []; });
  const [news, alerts, aircraft, ships, conflicts, activity] = await Promise.all([
    get('/api/news'), get('/api/alerts'), get('/api/aircraft'), get('/api/ships'), get('/api/conflicts'), get('/api/activity/regions'),
  ]);
  return { news, alerts, aircraft, ships, conflicts, activity };
}

const SEVERITY_RANK = { critical: 3, high: 2, medium: 1, low: 0 };

/** Relevant, de-duplicated headlines for a zone within the last `hours`. */
function zoneHeadlines(zone, news, hours) {
  const since = Date.now() - hours * 3600_000;
  const seen = new Set();
  return news
    .filter(n => n.title && !SPONSORED.test(n.title))
    .filter(n => Date.parse(n.publishedAt || n.firstSeenAt || 0) >= since)
    .filter(n => zone.terms.test(n.title) || inBox(n.lat, n.lon, zone.bbox))
    .map(n => ({ ...n, severity: classifySeverity(n.title, n.description) }))
    .filter(n => n.severity !== 'low')   // opinion pieces, sponsored, off-topic
    .filter(n => { const k = headlineKey(n.title); if (!k || seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .slice(0, 8);
}

function zoneData(zone, data) {
  // 24 h when the zone is busy; quiet zones fall back to the 72 h the backend keeps
  let hours = 24;
  let headlines = zoneHeadlines(zone, data.news, hours);
  if (headlines.length < 3) {
    hours = 72;
    headlines = zoneHeadlines(zone, data.news, hours);
  }

  const aircraft = data.aircraft.filter(a => a.military !== false && inBox(a.lat, a.lon, zone.bbox));
  const liveShips = data.ships.filter(s => !s.isBaseline && inBox(s.lat, s.lon, zone.bbox));
  const firms = data.conflicts.filter(c => c.source === 'NASA FIRMS' && inBox(c.lat, c.lon, zone.bbox));
  const types = {};
  for (const a of aircraft) if (a.aircraftType) types[a.aircraftType] = (types[a.aircraftType] || 0) + 1;
  const topTypes = Object.entries(types).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t, n]) => `${t}×${n}`);
  return { headlines, hours, stats: { aircraft: aircraft.length, topTypes, liveShips: liveShips.length, firms: firms.length } };
}

// ─── Ollama ──────────────────────────────────────────────────────────────────
const SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    developments: {
      type: 'array',
      items: { type: 'object', properties: { text: { type: 'string' }, ref: { type: 'integer' } }, required: ['text', 'ref'] },
    },
  },
  required: ['summary', 'developments'],
};

async function ollamaAvailable() {
  try {
    const { models = [] } = await getJSON(`${OLLAMA_URL}/api/tags`, 5_000);
    return models.some(m => m.name === OLLAMA_MODEL || m.model === OLLAMA_MODEL);
  } catch { return false; }
}

async function summarise(zone, { headlines, stats, hours }) {
  const list = headlines.map((h, i) =>
    `[${i}] ${h.title} — ${h.source || 'unknown'}, ${String(h.publishedAt || '').slice(0, 16).replace('T', ' ')} UTC`).join('\n');
  const prompt = `Zone: ${zone.name}. Date: ${fmtDate(DATE)}.

Headlines from the last ${hours} hours (numbered):
${list}

Public tracking data right now: ${stats.aircraft} military aircraft broadcasting ADS-B in the area${stats.topTypes.length ? ` (types: ${stats.topTypes.join(', ')})` : ''}; ${stats.liveShips} ships with live AIS; ${stats.firms} NASA FIRMS thermal detections in the last 72 h.

Write:
- summary: 2-3 sentences (max 80 words) on what the headlines report. Neutral, factual, past tense. Attribute claims ("X said", "according to Y") when the headline does.
- developments: up to 4 items, each one short sentence (max 25 words) based on exactly one headline; ref = that headline's number.

Rules: use ONLY the headlines and numbers above. Do not add casualty figures, places, dates or causes that are not in them. Do not speculate or predict. No opinions.`;

  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: OLLAMA_MODEL, stream: false, think: false, keep_alive: '2m', format: SUMMARY_SCHEMA,
      options: { temperature: 0.2, num_predict: 700, num_ctx: OLLAMA_NUM_CTX },
      messages: [
        { role: 'system', content: 'You are a careful OSINT editor. You summarise only what the given headlines say, citing them by number. You never invent facts.' },
        { role: 'user', content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(300_000),
  });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  const out = JSON.parse(data?.message?.content || '{}');
  const developments = (Array.isArray(out.developments) ? out.developments : [])
    .filter(d => Number.isInteger(d.ref) && headlines[d.ref] && typeof d.text === 'string' && d.text.trim())
    .slice(0, 4)
    .map(d => ({ text: d.text.trim(), ref: d.ref }));
  const summary = typeof out.summary === 'string' ? out.summary.trim() : '';
  if (!summary) throw new Error('empty summary');
  return { summary, developments, model: OLLAMA_MODEL };
}

/** Deterministic text when there is no model or nothing to summarise. */
function fallback(zone, { headlines, hours }) {
  if (headlines.length === 0) {
    return { summary: `No new reports about the ${zone.name} reached our news feeds in the last ${hours} hours.`, developments: [], model: null };
  }
  return {
    summary: `${headlines.length} report${headlines.length > 1 ? 's' : ''} about the ${zone.name} in the last ${hours} hours. Latest headlines:`,
    developments: headlines.slice(0, 4).map((h, i) => ({ text: h.title, ref: i })),
    model: null,
  };
}

// ─── HTML ────────────────────────────────────────────────────────────────────
function statsLine({ stats }) {
  const parts = [`<strong>${stats.aircraft}</strong> military aircraft broadcasting ADS-B`];
  if (stats.topTypes.length) parts[0] += ` (${esc(stats.topTypes.join(', '))})`;
  parts.push(`<strong>${stats.liveShips}</strong> ships with live AIS`);
  parts.push(`<strong>${stats.firms}</strong> NASA FIRMS thermal detections (72 h)`);
  return parts.join(' · ');
}

function sourcesList({ headlines }, brief) {
  const used = new Set(brief.developments.map(d => d.ref));
  const ordered = [...used, ...headlines.map((_, i) => i).filter(i => !used.has(i))];
  return ordered.map(i => {
    const h = headlines[i];
    const url = safeUrl(h.url);
    const title = url ? `<a href="${esc(url)}" rel="noopener" target="_blank">${esc(h.title)}</a>` : esc(h.title);
    return `<li>${title} <span class="src">— ${esc(h.source || '')}, ${esc(String(h.publishedAt || '').slice(0, 10))}</span></li>`;
  }).join('\n');
}

function zoneBlock(zone, zd, brief, { headingTag = 'h2', withPageLink = false } = {}) {
  const dev = brief.developments.map(d => {
    const h = zd.headlines[d.ref];
    const url = safeUrl(h?.url);
    const cite = url ? ` <a class="cite" href="${esc(url)}" rel="noopener" target="_blank">[${esc(h.source || 'source')}]</a>` : '';
    return `<li>${esc(d.text)}${cite}</li>`;
  }).join('\n');
  const disclosure = brief.model
    ? `Machine-assisted summary of the dated headlines listed above (model: ${esc(brief.model)}), each point links to its source. Cite the original outlets for specific claims.`
    : 'Compiled automatically from the dated headlines listed above.';
  return `<${headingTag} id="${zone.id}">${esc(zone.name)}${withPageLink && zone.page ? ` <a class="more" href="/${zone.page}">background →</a>` : ''}</${headingTag}>
<p>${esc(brief.summary)}</p>
${dev ? `<ul class="dev">\n${dev}\n</ul>` : ''}
<p class="stats">Live tracking snapshot: ${statsLine(zd)}.</p>
${zd.headlines.length ? `<details><summary>Sources (${zd.headlines.length}, last ${zd.hours} h)</summary><ul class="sources">\n${sourcesList(zd, brief)}\n</ul></details>` : ''}
<p class="note">${disclosure}</p>`;
}

const PAGE_CSS = `*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Segoe UI',system-ui,-apple-system,sans-serif;background:#050810;color:#c0cfe0;line-height:1.7}
a{color:#00e5ff;text-decoration:none}a:hover{text-decoration:underline}
header{background:rgba(0,229,255,0.04);border-bottom:1px solid rgba(0,229,255,0.12);padding:14px 24px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px}
header .logo{font-size:1.15rem;font-weight:800;color:#00e5ff;letter-spacing:.06em}
header nav a{margin-left:18px;color:#a8b8cc;font-size:.85rem}
.hero{padding:44px 24px 24px;max-width:800px;margin:0 auto}
.hero .tag{font-family:monospace;font-size:.72rem;color:#ff6b35;letter-spacing:.2em;text-transform:uppercase;margin-bottom:12px}
.hero h1{font-size:clamp(1.5rem,4vw,2.2rem);font-weight:900;color:#fff;line-height:1.2;margin-bottom:12px}
.hero p{color:#a8b8cc}
main{max-width:800px;margin:0 auto;padding:0 24px 80px}
h2{font-size:1.1rem;font-weight:700;color:#00ff88;margin:36px 0 14px;padding-bottom:8px;border-bottom:1px solid rgba(0,255,136,0.2)}
h2 .more{font-size:.78rem;font-weight:400;margin-left:8px}
p{margin-bottom:12px;font-size:.95rem}
ul{margin:8px 0 14px 22px}li{margin-bottom:6px;font-size:.93rem}
.stats{font-size:.85rem;color:#a8b8cc}
.note{font-size:.78rem;color:#8a9bb0;font-style:italic}
.cite{font-size:.78rem;white-space:nowrap}
.src{color:#8a9bb0;font-size:.82rem}
details{margin:8px 0 12px}summary{cursor:pointer;color:#a8b8cc;font-size:.85rem}
.cta-box{background:rgba(0,229,255,.05);border:1px solid rgba(0,229,255,.2);border-radius:8px;padding:24px;text-align:center;margin:32px 0}
.cta-box a{background:#00e5ff;color:#050810;font-weight:700;padding:10px 28px;border-radius:5px;display:inline-block}
.pager{display:flex;justify-content:space-between;margin-top:28px;font-size:.9rem}
footer{border-top:1px solid rgba(255,255,255,.07);padding:22px;text-align:center;color:#8a9bb0;font-size:.82rem}
footer a{color:#a8b8cc;margin:0 7px}`;

const HEADER = `<header>
  <a class="logo" href="/">LiveWar3D</a>
  <nav>
    <a href="/">Live Map</a>
    <a href="/briefings/">Briefings</a>
    <a href="/pro">Pro</a>
    <a href="/about.html">About</a>
  </nav>
</header>`;

const FOOTER = `<footer>
  <p>&copy; ${DATE.slice(0, 4)} LiveWar3D — independent OSINT, public data only. Not affiliated with any government or military.</p>
  <p style="margin-top:8px"><a href="/conflicts/ukraine-russia.html">Ukraine</a><a href="/conflicts/israel-gaza.html">Israel–Gaza</a><a href="/conflicts/red-sea.html">Red Sea</a><a href="/conflicts/taiwan-strait.html">Taiwan</a><a href="/conflicts/korean-dmz.html">Korea</a><a href="/conflicts/south-china-sea.html">South China Sea</a><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a></p>
</footer>`;

// Monetag In-Page Push (same zone as the app's free tier). Static pages carry no
// WebGL, so the mobile render-crash concern that keeps Popunder out of the app
// does not apply here. Override with MONETAG_ZONE / MONETAG_SRC; MONETAG_ZONE=off removes it.
// The ad loads only after the visitor allows advertising: /consent.js shows the
// cookie choice and injects the Monetag tag (EU ePrivacy/GDPR).
const AD_ZONE = process.env.MONETAG_ZONE ?? '11485282';
const AD_SRC = process.env.MONETAG_SRC || 'https://nap5k.com/tag.min.js';
const AD_TAG = AD_ZONE && AD_ZONE !== 'off'
  ? `<script src="/consent.js" data-ad-src="${AD_SRC}" data-ad-zone="${AD_ZONE}" defer></script>`
  : '<script src="/consent.js" defer></script>';
// Pages generated before the cookie choice loaded Monetag directly
const DIRECT_AD_RE = /\n?[ \t]*<script src="https:\/\/[^"]+" data-zone="\d+" data-cfasync="false" async><\/script>/g;

function pageShell({ title, description, canonical, jsonLd, body }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  <link rel="canonical" href="${canonical}" />
  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large" />
  <meta property="og:type" content="article" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:url" content="${canonical}" />
  <meta property="og:image" content="${SITE}/og-preview.jpg" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />
  <script type="application/ld+json">
${JSON.stringify(jsonLd, null, 2).replace(/</g, '\\u003c')}
  </script>
  <style>
${PAGE_CSS}
  </style>
  ${AD_TAG}
</head>
<body>
${HEADER}
${body}
${FOOTER}
</body>
</html>
`;
}

function listBriefings() {
  const dir = path.join(PUBLIC, 'briefings');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => /^\d{4}-\d{2}-\d{2}\.html$/.test(f)).map(f => f.slice(0, 10)).sort();
}

function dailyPage(results, totals, prevDate) {
  const canonical = `${SITE}/briefings/${DATE}.html`;
  const withNews = results.filter(r => r.zd.headlines.length > 0);
  const lead = withNews.slice(0, 3).map(r => r.zone.name).join(', ');
  const title = `Military & Conflict Briefing — ${fmtDate(DATE)} | LiveWar3D`;
  const description = `Daily OSINT briefing for ${fmtDate(DATE)}: ${lead || 'conflict zones worldwide'}. Sourced headlines, live military aircraft and AIS ship counts per zone.`;
  const toc = results.map(r => `<li><a href="#${r.zone.id}">${esc(r.zone.name)}</a> <span class="src">(${r.zd.headlines.length} reports)</span></li>`).join('\n');
  const body = `<div class="hero">
  <div class="tag">● Daily briefing</div>
  <h1>Military &amp; Conflict Briefing<br>${esc(fmtDate(DATE))}</h1>
  <p>Snapshot at ${esc(new Date().toISOString().slice(11, 16))} UTC: <strong>${totals.aircraft}</strong> military aircraft broadcasting ADS-B worldwide, <strong>${totals.liveShips}</strong> warships with live AIS, <strong>${totals.critical}</strong> critical and <strong>${totals.high}</strong> high-severity alerts from the last 72 hours of news.</p>
</div>
<main>
<ul>
${toc}
</ul>
${results.map(r => zoneBlock(r.zone, r.zd, r.brief, { withPageLink: true })).join('\n\n')}
<div class="cta-box"><p>See every aircraft and ship from this briefing live on the 3D globe.</p><a href="/">Open the live map</a></div>
<div class="pager">${prevDate ? `<a href="/briefings/${prevDate}.html">← ${esc(fmtDate(prevDate))}</a>` : '<span></span>'}<a href="/briefings/">All briefings</a></div>
</main>`;
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'NewsArticle',
    headline: `Military & Conflict Briefing — ${fmtDate(DATE)}`,
    description, image: `${SITE}/og-preview.jpg`,
    datePublished: `${DATE}T${new Date().toISOString().slice(11, 19)}Z`,
    dateModified: new Date().toISOString(),
    author: { '@type': 'Organization', name: 'LiveWar3D', url: SITE },
    publisher: { '@type': 'Organization', name: 'LiveWar3D', logo: { '@type': 'ImageObject', url: `${SITE}/icon-512.png` } },
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
    isAccessibleForFree: true,
  };
  return pageShell({ title, description, canonical, jsonLd, body });
}

function indexPage(dates, latestSummaries) {
  const canonical = `${SITE}/briefings/`;
  const title = 'Daily Military & Conflict Briefings | LiveWar3D';
  const description = 'Archive of daily OSINT briefings: sourced headlines and live military aircraft and warship activity for Ukraine, Israel–Gaza, Iran and the Gulf, the Red Sea, Taiwan, Korea and the South China Sea.';
  const items = [...dates].reverse().map(d => `<li><a href="/briefings/${d}.html">${esc(fmtDate(d))}</a></li>`).join('\n');
  const body = `<div class="hero">
  <div class="tag">● Archive</div>
  <h1>Daily Military &amp; Conflict Briefings</h1>
  <p>One page per day, built from that day's dated headlines and the live tracking data on LiveWar3D.</p>
</div>
<main>
<h2>Latest — ${esc(fmtDate(dates.at(-1)))}</h2>
<ul>
${latestSummaries.map(s => `<li><strong>${esc(s.name)}:</strong> ${esc(s.summary)}</li>`).join('\n')}
</ul>
<p><a href="/briefings/${dates.at(-1)}.html">Read the full briefing →</a></p>
<h2>All briefings</h2>
<ul>
${items}
</ul>
</main>`;
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, description, url: canonical,
    mainEntity: { '@type': 'ItemList', itemListElement: [...dates].reverse().slice(0, 60).map((d, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/briefings/${d}.html` })) },
  };
  return pageShell({ title, description, canonical, jsonLd, body });
}

// Conflict page: "Latest situation" block between markers, updated dates
const BRIEF_CSS = `.live-brief{background:rgba(0,255,136,.04);border:1px solid rgba(0,255,136,.18);border-radius:8px;padding:6px 20px 14px;margin:24px 0}.live-brief h2{margin-top:18px}.live-brief .stats{font-size:.85rem;color:#a8b8cc}.live-brief .note{font-size:.78rem;color:#8a9bb0;font-style:italic}.live-brief .cite{font-size:.78rem;white-space:nowrap}.live-brief .src{color:#8a9bb0;font-size:.82rem}.live-brief details{margin:8px 0 12px}.live-brief summary{cursor:pointer;color:#a8b8cc;font-size:.85rem}`;

function updateConflictPage(html, zone, zd, brief) {
  const block = `<!-- LIVE-BRIEF:START (generated by scripts/generate-briefings.mjs — edits here are overwritten) -->
<section class="live-brief" id="latest">
${zoneBlock({ ...zone, name: `Latest situation — ${fmtDate(DATE)}` }, zd, brief)}
<p><a href="/briefings/${DATE}.html">Full daily briefing for all zones →</a></p>
</section>
<!-- LIVE-BRIEF:END -->`;
  let out = html;
  if (/<!-- LIVE-BRIEF:START[\s\S]*?<!-- LIVE-BRIEF:END -->/.test(out)) {
    out = out.replace(/<!-- LIVE-BRIEF:START[\s\S]*?<!-- LIVE-BRIEF:END -->/, () => block);
  } else if (out.includes('<h2>Overview</h2>')) {
    out = out.replace('<h2>Overview</h2>', () => `${block}\n\n  <h2>Overview</h2>`);
  } else {
    out = out.replace('<main>', () => `<main>\n${block}\n`);
  }
  if (!out.includes('.live-brief{')) out = out.replace('</style>', () => `    ${BRIEF_CSS}\n  </style>`);
  out = out.replace(DIRECT_AD_RE, '');
  if (!out.includes('src="/consent.js"')) out = out.replace('</head>', () => `  ${AD_TAG}\n</head>`);
  out = out.replace(/"dateModified":\s*"[^"]*"/, `"dateModified": "${DATE}"`);
  out = out.replace(/<span>Updated:[^<]*<\/span>/, `<span>Updated: ${esc(fmtDate(DATE))}</span>`);
  // The old pages still carry dead Ezoic/AdSense placeholder comments
  out = out.replace(/\n\s*<!-- AdSense -->\n\s*<!-- Ezoic placeholder:[^>]*-->\n/, '\n');
  out = out.replace(/\n\s*<!-- Ezoic ads load via site-wide script in <head> -->/, '');
  return out;
}

function sitemap(dates) {
  const url = (loc, lastmod, changefreq, priority, extra = '') =>
    `  <url>\n    <loc>${SITE}${loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>${extra}\n  </url>`;
  const fileDate = (rel, fallback) => {
    try { return fs.statSync(path.join(PUBLIC, rel)).mtime.toISOString().slice(0, 10); } catch { return fallback; }
  };
  const img = `\n    <image:image>\n      <image:loc>${SITE}/og-preview.jpg</image:loc>\n      <image:title>LiveWar3D — Live 3D Military Tracking Globe</image:title>\n    </image:image>`;
  const rows = [
    url('/', DATE, 'hourly', '1.0', img),
    url('/briefings/', DATE, 'daily', '0.9'),
    ...ZONES.filter(z => z.page).map(z => url(`/${z.page}`, DATE, 'daily', '0.9')),
    url('/pro', fileDate('pro.html', '2026-12-03'), 'monthly', '0.8'),
    url('/about.html', fileDate('about.html', '2026-07-29'), 'monthly', '0.6'),
    url('/privacy.html', fileDate('privacy.html', '2026-07-29'), 'yearly', '0.3'),
    url('/terms.html', fileDate('terms.html', '2026-07-29'), 'yearly', '0.3'),
    ...[...dates].reverse().map(d => url(`/briefings/${d}.html`, d, 'never', '0.6')),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${rows.join('\n')}
</urlset>
`;
}

// ─── Main ────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`Briefing for ${DATE} — backend ${BACKEND}${DRY ? ' (dry run)' : ''}`);
  const data = await loadData();
  console.log(`  data: ${data.news.length} news, ${data.alerts.length} alerts, ${data.aircraft.length} aircraft, ${data.ships.length} ships`);
  if (data.news.length === 0) throw new Error('No news from the backend — refusing to publish an empty briefing');

  const useAI = !NO_AI && await ollamaAvailable();
  console.log(`  AI: ${useAI ? `Ollama ${OLLAMA_MODEL}` : NO_AI ? 'disabled (--no-ai)' : `Ollama/${OLLAMA_MODEL} not reachable — data-only briefings`}`);

  const results = [];
  for (const zone of ZONES) {
    const zd = zoneData(zone, data);
    let brief = fallback(zone, zd);
    if (useAI && zd.headlines.length > 0) {
      const t0 = Date.now();
      try {
        brief = await summarise(zone, zd);
        console.log(`  ✔ ${zone.id}: ${zd.headlines.length} headlines / ${zd.hours} h, AI summary in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
      } catch (err) {
        console.warn(`  ! ${zone.id}: AI failed (${err.message}) — using headline list`);
      }
    } else {
      console.log(`  · ${zone.id}: ${zd.headlines.length} headlines / ${zd.hours} h${zd.headlines.length ? ' (no AI)' : ''}`);
    }
    results.push({ zone, zd, brief });
  }

  const totals = {
    aircraft: data.aircraft.filter(a => a.military !== false).length,
    liveShips: data.ships.filter(s => !s.isBaseline).length,
    critical: data.alerts.filter(a => a.severity === 'critical').length,
    high: data.alerts.filter(a => a.severity === 'high').length,
  };

  const existing = listBriefings().filter(d => d !== DATE);
  const prevDate = existing.filter(d => d < DATE).at(-1) || null;
  const dates = [...existing, DATE].sort();
  const outputs = new Map();
  outputs.set(`briefings/${DATE}.html`, dailyPage(results, totals, prevDate));
  outputs.set('briefings/index.html', indexPage(dates, results.filter(r => r.zd.headlines.length).map(r => ({ name: r.zone.name, summary: r.brief.summary }))));
  for (const r of results.filter(x => x.zone.page)) {
    const file = path.join(PUBLIC, r.zone.page);
    outputs.set(r.zone.page, updateConflictPage(fs.readFileSync(file, 'utf8'), r.zone, r.zd, r.brief));
  }
  outputs.set('sitemap.xml', sitemap(dates));

  if (DRY) {
    for (const r of results) console.log(`\n## ${r.zone.name}\n${r.brief.summary}\n${r.brief.developments.map(d => `- ${d.text}`).join('\n')}`);
    console.log(`\nWould write: ${[...outputs.keys()].join(', ')}`);
    return;
  }
  for (const [rel, content] of outputs) {
    const file = path.join(PUBLIC, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  console.log(`\nWrote ${outputs.size} files under frontend/public. Next: git add frontend/public && git commit -m "Daily briefing ${DATE}" && git push`);
}

main().catch(err => { console.error('Briefing failed:', err.message); process.exit(1); });
