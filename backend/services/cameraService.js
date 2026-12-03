/**
 * cameraService.js — live cameras and live news TV, all embedded from YouTube.
 *
 * Every stream below was checked by hand on 2026-12-01: it was live and could be
 * embedded. The previous list (49 cameras) had none working — most video ids
 * never existed, two pointed at other places (Namibia, Wyoming), the Kyiv ones
 * were finished broadcasts. Public city webcams in Ukraine were largely switched
 * off in 2022 for security reasons, so Ukraine and the Middle East are covered by
 * multi-camera re-broadcasts and labelled as such.
 *
 * Streams die and restart with new ids, so a background check (startCameraHealth)
 * re-verifies them every 30 min:
 *   - with YOUTUBE_API_KEY: YouTube Data API videos.list (1 quota unit per call,
 *     up to 50 ids — ~50 units/day of the free 10 000);
 *   - without it: the public watch page.
 * Live TV entries (resolve: 'channel') follow the channel's current broadcast via
 * youtube.com/channel/<id>/live, so a restarted stream is picked up on its own.
 * Webcam channels that run several cameras keep a fixed id (the channel's /live
 * could be a different camera) and are marked offline when it ends.
 *
 * kind: 'webcam' (one fixed view) | 'multicam' (rotates between cities) | 'tv'
 */

const yt = (video, channel, source) => ({ video, channel, source });

export const CAMERAS = [
  // ── Ukraine ──────────────────────────────────────────────────────────────
  { id: 'ua-multicam', kind: 'multicam', conflictZone: 'ukraine', country: 'UA',
    name: 'Ukraine – city cameras', location: 'Kyiv, Kharkiv, Sumy, Donetsk and more (rotating)',
    lat: 50.4501, lon: 30.5234, youtube: yt('IcZ-7sFi1HM', 'UCper-NWj8xdXacSpFtF4Mgg', 'Intel Cams | OSINT') },
  { id: 'ua-multicam-2', kind: 'multicam', conflictZone: 'ukraine', country: 'UA',
    name: 'Ukraine – city cameras (2)', location: 'Kyiv, Odesa, Kharkiv, Kramatorsk, Dnipro and more (rotating)',
    lat: 48.4647, lon: 35.0462, youtube: yt('e2gC37ILQmk', 'UCzpQxPIFPy4PgpULtRsE-nA', 'TVL Trzcianka') },

  // ── Middle East ──────────────────────────────────────────────────────────
  { id: 'il-western-wall', kind: 'webcam', conflictZone: 'lebanon', country: 'IL',
    name: 'Jerusalem – Western Wall', location: 'Jerusalem, Israel',
    lat: 31.7767, lon: 35.2345, youtube: yt('77akujLn4k8', 'UC6qrG3W8SMK0jior2olka3g', 'EarthCam') },
  { id: 'me-multicam', kind: 'multicam', conflictZone: 'persiangulf', country: '',
    name: 'Middle East – city cameras', location: 'Iran, Israel, Qatar and more (rotating)',
    lat: 32.5, lon: 44.4, youtube: yt('q1NR5q9tZd0', 'UCper-NWj8xdXacSpFtF4Mgg', 'Intel Cams | OSINT') },

  // ── Mediterranean & Atlantic chokepoints, naval ports ────────────────────
  { id: 'mt-grand-harbour', kind: 'webcam', conflictZone: 'med', country: 'MT',
    name: 'Malta – Grand Harbour', location: 'Valletta, Malta (central Mediterranean shipping)',
    lat: 35.8930, lon: 14.5170, youtube: yt('1o23sdh8J9U', 'UCOaftBNU_PWVFLkR2LY3LPg', 'Grand Harbour Live') },
  { id: 'es-ceuta-strait', kind: 'webcam', conflictZone: 'med', country: 'ES',
    name: 'Strait of Gibraltar – Ceuta port', location: 'Ceuta, Spain (ship traffic in the strait)',
    lat: 35.8894, lon: -5.3155, youtube: yt('ro-Hzvmlb08', 'UCKCw1qKElfcxE6A1KefdG5A', 'meteo365es') },
  { id: 'gb-portsmouth', kind: 'webcam', conflictZone: 'atlantic', country: 'GB',
    name: 'Portsmouth Harbour – HMS Warrior', location: 'Portsmouth, UK (Royal Navy home port)',
    lat: 50.7985, lon: -1.1090, youtube: yt('RVssQaFXeNI', 'UC3ppRbUdj-XrSIn-6YHGP3w', 'Royal Navy Museums') },
  { id: 'us-san-diego', kind: 'webcam', conflictZone: 'pacific', country: 'US',
    name: 'San Diego Bay – Harbor Island', location: 'San Diego, USA (US Pacific Fleet ports)',
    lat: 32.7245, lon: -117.1960, youtube: yt('iaBfYxbmwXA', 'UC88QpAaX8sdqm1fWYSjzbSQ', 'San Diego Web Cam') },

  // ── Baltic & Black Sea (NATO eastern flank) ──────────────────────────────
  { id: 'fi-helsinki-port', kind: 'webcam', conflictZone: 'baltic', country: 'FI',
    name: 'Helsinki – South Harbour', location: 'Helsinki, Finland (Port of Helsinki camera)',
    lat: 60.1650, lon: 24.9550, youtube: yt('CvOB-Is_yYU', 'UCuaFFNhZkcEg2JjEPvzjzzw', 'Port of Helsinki') },
  { id: 'ee-tallinn', kind: 'webcam', conflictZone: 'baltic', country: 'EE',
    name: 'Tallinn – city', location: 'Tallinn, Estonia',
    lat: 59.4370, lon: 24.7450, youtube: yt('VhVgZi2lGv0', 'UCQVre66peaZxhdvfIE1Ahxw', '360PANO') },
  { id: 'ro-mamaia', kind: 'webcam', conflictZone: 'black_sea', country: 'RO',
    name: 'Black Sea – Mamaia (Constanța)', location: 'Constanța, Romania',
    lat: 44.2420, lon: 28.6290, youtube: yt('uz7EnXT_MLw', 'UCIN4PXb4H-G0Pi4R2A_ZEgA', 'Webcam Romania') },

  // ── Taiwan, Hong Kong ────────────────────────────────────────────────────
  { id: 'tw-taipei', kind: 'webcam', conflictZone: 'taiwan_strait', country: 'TW',
    name: 'Taipei – skyline from Xiangshan', location: 'Taipei, Taiwan',
    lat: 25.0270, lon: 121.5760, youtube: yt('z_fY1pj1VBw', 'UCJLjpq7pTJRbP3vtx0LxB9Q', 'Taipei Travel Live Cam') },
  { id: 'tw-keelung', kind: 'webcam', conflictZone: 'taiwan_strait', country: 'TW',
    name: 'Keelung – harbour', location: 'Keelung, Taiwan (naval and commercial port)',
    lat: 25.1310, lon: 121.7410, youtube: yt('UUVq4gSu8SE', 'UCCvQqg1UKGP1Wshak1078hw', 'CNS News') },
  { id: 'tw-kaohsiung', kind: 'webcam', conflictZone: 'taiwan_strait', country: 'TW',
    name: 'Kaohsiung – harbour (360°)', location: 'Kaohsiung, Taiwan',
    lat: 22.6200, lon: 120.2800, youtube: yt('nDxJ7sWfG_E', 'UCLLSFZWVFKf0bIph0x9vTjg', 'KW2') },
  { id: 'hk-victoria', kind: 'webcam', conflictZone: 'south_cs', country: 'HK',
    name: 'Hong Kong – Victoria Harbour', location: 'Hong Kong (eastern harbour)',
    lat: 22.3000, lon: 114.2100, youtube: yt('xg7S_YgXkX4', 'UCAyQys2w6IkGrqkJyHe-4sQ', 'Eric Lau') },

  // ── Korea, Japan ─────────────────────────────────────────────────────────
  { id: 'kr-seoul', kind: 'webcam', conflictZone: 'korea', country: 'KR',
    name: 'Seoul – Han River', location: 'Seoul, South Korea',
    lat: 37.5300, lon: 126.9300, youtube: yt('vk5BHoDxXf0', 'UC4ueDZiC-xHAwql4QxVNQZg', 'RIVERWORKER') },
  { id: 'kr-busan', kind: 'webcam', conflictZone: 'korea', country: 'KR',
    name: 'Busan – Gwangan Bridge', location: 'Busan, South Korea',
    lat: 35.1500, lon: 129.1200, youtube: yt('GZ8MwCX_n14', 'UCzetiqmyTCv30R_GSCLY_9g', 'Busan Live Cam') },
  { id: 'jp-yokosuka', kind: 'webcam', conflictZone: 'pacific', country: 'JP',
    name: 'Yokosuka – Verny Park', location: 'Yokosuka, Japan (US 7th Fleet & JMSDF base; city camera)',
    lat: 35.2820, lon: 139.6670, youtube: yt('n63yRhCRvHg', 'UCQDVaWThh91v2lgtCCqio5w', 'Yokosuka City') },

  // ── Live news TV (pinned at the newsroom) ────────────────────────────────
  { id: 'tv-aljazeera', kind: 'tv', resolve: 'channel', conflictZone: 'tv', country: 'QA',
    name: 'Al Jazeera English', location: 'Doha, Qatar', lat: 25.2867, lon: 51.5333,
    youtube: yt('gCNeDWCI0vo', 'UCNye-wNBqNL5ZzHSJj3l8Bg', 'Al Jazeera English') },
  { id: 'tv-dw', kind: 'tv', resolve: 'channel', conflictZone: 'tv', country: 'DE',
    name: 'DW News', location: 'Berlin, Germany', lat: 52.5200, lon: 13.4050,
    youtube: yt('LuKwFajn37U', 'UCknLrEdhRCp1aegoMqRaCZg', 'DW News') },
  { id: 'tv-france24', kind: 'tv', resolve: 'channel', conflictZone: 'tv', country: 'FR',
    name: 'France 24 English', location: 'Paris, France', lat: 48.8300, lon: 2.2700,
    youtube: yt('HvZt-nh9sGg', 'UCQfwfsi5VrQ8yKZ-UWmAEFg', 'FRANCE 24 English') },
  { id: 'tv-euronews', kind: 'tv', resolve: 'channel', conflictZone: 'tv', country: 'FR',
    name: 'Euronews', location: 'Lyon, France', lat: 45.7400, lon: 4.8200,
    youtube: yt('-WfXsH5imcc', 'UCSrZ3UV4jOidv8ppoVuvW9Q', 'euronews') },
  { id: 'tv-trt', kind: 'tv', resolve: 'channel', conflictZone: 'tv', country: 'TR',
    name: 'TRT World', location: 'Istanbul, Türkiye (state broadcaster)', lat: 41.0600, lon: 29.0100,
    youtube: yt('inJSphFFhaw', 'UC7fWeaHhqgM4Ry-RMpM2YYw', 'TRT World') },
  { id: 'tv-i24', kind: 'tv', resolve: 'channel', conflictZone: 'tv', country: 'IL',
    name: 'i24NEWS English', location: 'Tel Aviv, Israel', lat: 32.0700, lon: 34.7800,
    youtube: yt('iFMHKzMSnDw', 'UCvHDpsWKADrDia0c99X37vg', 'i24NEWS English') },
  { id: 'tv-cna', kind: 'tv', resolve: 'channel', conflictZone: 'tv', country: 'SG',
    name: 'CNA', location: 'Singapore', lat: 1.2900, lon: 103.8500,
    youtube: yt('-PWMxjBgr0k', 'UC83jt4dlz1Gjl58fzQrrKZg', 'CNA') },
  { id: 'tv-abc-au', kind: 'tv', resolve: 'channel', conflictZone: 'tv', country: 'AU',
    name: 'ABC News Australia', location: 'Sydney, Australia', lat: -33.8700, lon: 151.2000,
    youtube: yt('vOTiJkg1voo', 'UCVgO39Bk5sMo66-6o6Spn6Q', 'ABC News (Australia)') },
  { id: 'tv-nbc', kind: 'tv', resolve: 'channel', conflictZone: 'tv', country: 'US',
    name: 'NBC News NOW', location: 'New York, USA', lat: 40.7590, lon: -73.9790,
    youtube: yt('zC06mPdXEVk', 'UCeY0bbntWzzVIaj2z3QigXg', 'NBC News') },
];

// ── Status ───────────────────────────────────────────────────────────────────
// id → { videoId, status: 'live' | 'offline' | 'unknown', checkedAt, reason }
const state = new Map(CAMERAS.map(c => [c.id, { videoId: c.youtube.video, status: 'unknown', checkedAt: null, reason: '' }]));

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const PAGE_HEADERS = { 'user-agent': UA, 'accept-language': 'en', cookie: 'SOCS=CAI; CONSENT=YES+1' };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * Read a watch page into { live, embeddable, exists } or null when the page is
 * not conclusive (consent or bot-check page, network error).
 * Exported for tests.
 */
export function parseWatchPage(html) {
  if (typeof html !== 'string') return null;
  const status = (html.match(/"playabilityStatus":\{"status":"([A-Z_]+)"/) || [])[1];
  if (!status) return null;
  if (status === 'LOGIN_REQUIRED' && /confirm you.{0,10}re not a bot/i.test(html)) return null;
  return {
    exists: status === 'OK' || status === 'LIVE_STREAM_OFFLINE',
    live: status === 'OK' && /"isLiveNow":true/.test(html),
    embeddable: !/"playableInEmbed":false/.test(html),
  };
}

async function pageCheck(videoId) {
  try {
    const r = await fetch(`https://www.youtube.com/watch?v=${videoId}`, { headers: PAGE_HEADERS, signal: AbortSignal.timeout(12_000) });
    if (!r.ok) return null;
    return parseWatchPage(await r.text());
  } catch { return null; }
}

/** YouTube Data API: { [id]: { live, embeddable, exists } } for up to 50 ids, or null. */
async function apiCheck(ids, key) {
  try {
    const u = `https://www.googleapis.com/youtube/v3/videos?part=snippet,status&id=${ids.join(',')}&key=${encodeURIComponent(key)}`;
    const r = await fetch(u, { signal: AbortSignal.timeout(12_000) });
    if (!r.ok) { console.warn(`[Cameras] YouTube API HTTP ${r.status}`); return null; }
    const data = await r.json();
    const out = Object.fromEntries(ids.map(id => [id, { exists: false, live: false, embeddable: false }]));
    for (const it of data.items || []) {
      out[it.id] = {
        exists: true,
        live: it.snippet?.liveBroadcastContent === 'live',
        embeddable: it.status?.embeddable !== false && it.status?.privacyStatus !== 'private',
      };
    }
    return out;
  } catch (err) { console.warn('[Cameras] YouTube API error:', err.message); return null; }
}

/**
 * Current broadcast of a channel (youtube.com/channel/<id>/live): its video id,
 * null when the page loaded but shows no broadcast, undefined when the page
 * could not be read (network error, consent or bot-check page).
 */
async function channelLiveId(channelId) {
  try {
    const r = await fetch(`https://www.youtube.com/channel/${channelId}/live`, { headers: PAGE_HEADERS, signal: AbortSignal.timeout(12_000) });
    if (!r.ok) return undefined;
    const html = await r.text();
    const id = (html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/) || [])[1];
    if (id) return id;
    return /<link rel="canonical" href="https:\/\/www\.youtube\.com\/(channel\/|@)/.test(html) ? null : undefined;
  } catch { return undefined; }
}

function verdict(check) {
  if (!check) return { status: null, reason: 'inconclusive' };   // keep the previous status
  if (!check.exists) return { status: 'offline', reason: 'video unavailable' };
  if (!check.embeddable) return { status: 'offline', reason: 'embedding disabled' };
  if (!check.live) return { status: 'offline', reason: 'broadcast ended' };
  return { status: 'live', reason: '' };
}

let sweeping = false;

/** One pass over every camera. Returns a summary { live, offline, unknown }. */
export async function checkCameras({ spacingMs = 1500, log = true } = {}) {
  if (sweeping) return cameraSummary();
  sweeping = true;
  try {
    const key = process.env.YOUTUBE_API_KEY;
    // Live TV: follow the channel's current broadcast first
    for (const cam of CAMERAS.filter(c => c.resolve === 'channel')) {
      const id = await channelLiveId(cam.youtube.channel);
      if (id) state.get(cam.id).videoId = id;
      await sleep(spacingMs);
    }

    const ids = CAMERAS.map(c => state.get(c.id).videoId);
    let results = key ? await apiCheck(ids.slice(0, 50), key) : null;
    if (key && results && ids.length > 50) Object.assign(results, await apiCheck(ids.slice(50, 100), key) || {});

    const now = new Date().toISOString();
    for (const cam of CAMERAS) {
      const s = state.get(cam.id);
      let check = results ? results[s.videoId] : undefined;
      if (check === undefined) { check = await pageCheck(s.videoId); await sleep(spacingMs); }
      const v = verdict(check);
      if (v.status) { s.status = v.status; s.reason = v.reason; s.checkedAt = now; }
    }
    const sum = cameraSummary();
    if (log) console.log(`[Cameras] ${sum.live} live, ${sum.offline} offline, ${sum.unknown} unknown (${key ? 'YouTube API' : 'watch pages'})`);
    for (const cam of CAMERAS) {
      const s = state.get(cam.id);
      if (log && s.status === 'offline') console.log(`[Cameras]   offline: ${cam.id} (${s.videoId}) — ${s.reason}`);
    }
    return sum;
  } finally { sweeping = false; }
}

export function cameraSummary() {
  const sum = { live: 0, offline: 0, unknown: 0 };
  for (const s of state.values()) sum[s.status]++;
  return sum;
}

let timer = null;
/** Background re-check every 30 min (CAMERA_CHECK=0 disables it). */
export function startCameraHealth({ firstDelayMs = 20_000, everyMs = 30 * 60_000 } = {}) {
  if (timer || process.env.CAMERA_CHECK === '0') return;
  const run = () => checkCameras().catch(err => console.warn('[Cameras] check failed:', err.message));
  setTimeout(run, firstDelayMs);
  timer = setInterval(run, everyMs);
  timer.unref?.();
}

/**
 * Cameras for the client. Offline streams are left out; 'unknown' ones are kept
 * (the check may be blocked from a datacenter IP — the viewer falls back to a
 * YouTube link).
 */
export function getCameras() {
  return CAMERAS.flatMap((cam) => {
    const s = state.get(cam.id);
    if (s.status === 'offline') return [];
    const { youtube, resolve: _resolve, ...rest } = cam;
    return [{
      ...rest,
      feedType: 'IFRAME',
      videoId: s.videoId,
      feedUrl: `https://www.youtube-nocookie.com/embed/${s.videoId}?autoplay=1&mute=1&playsinline=1&rel=0`,
      watchUrl: `https://www.youtube.com/watch?v=${s.videoId}`,
      source: youtube.source,
      status: s.status,
      checkedAt: s.checkedAt,
    }];
  });
}

// ── Our own channel ──────────────────────────────────────────────────────────
// LiveWar3D News on YouTube. Not a Pro camera: everyone sees a "LIVE" button
// while it broadcasts, and a link to the channel otherwise. Checked every 5 min
// (one page request; one API unit while a broadcast is found).
export const OWN_CHANNEL = {
  id: 'UC8yy4C12UOxf2vVkfBKpopA',
  name: 'LiveWar3D News',
  url: 'https://www.youtube.com/@LiveWar3DNews',
};
const own = { live: false, videoId: null, checkedAt: null };

export async function checkOwnChannel() {
  const id = await channelLiveId(OWN_CHANNEL.id);
  if (id === undefined) return ownChannelStatus();          // page not readable: keep the last answer
  if (id === null) {
    Object.assign(own, { live: false, videoId: null, checkedAt: new Date().toISOString() });
    return ownChannelStatus();
  }
  // /live also points at a scheduled (not yet started) broadcast: confirm it is on air
  const key = process.env.YOUTUBE_API_KEY;
  const check = key ? (await apiCheck([id], key))?.[id] : await pageCheck(id);
  if (!check) return ownChannelStatus();
  const v = verdict(check);
  Object.assign(own, { live: v.status === 'live', videoId: v.status === 'live' ? id : null, checkedAt: new Date().toISOString() });
  return ownChannelStatus();
}

export function ownChannelStatus() {
  return {
    name: OWN_CHANNEL.name,
    channelUrl: OWN_CHANNEL.url,
    live: own.live,
    videoId: own.videoId,
    feedUrl: own.live ? `https://www.youtube-nocookie.com/embed/${own.videoId}?autoplay=1&mute=1&playsinline=1&rel=0` : null,
    watchUrl: own.live ? `https://www.youtube.com/watch?v=${own.videoId}` : null,
    checkedAt: own.checkedAt,
  };
}

let ownTimer = null;
export function startOwnChannelCheck({ firstDelayMs = 5_000, everyMs = 5 * 60_000 } = {}) {
  if (ownTimer || process.env.CAMERA_CHECK === '0') return;
  const run = () => checkOwnChannel().catch(err => console.warn('[Channel] check failed:', err.message));
  setTimeout(run, firstDelayMs);
  ownTimer = setInterval(run, everyMs);
  ownTimer.unref?.();
}
