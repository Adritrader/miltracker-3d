/**
 * siteBanner.js — the announcement bar the admin sets from /admin
 * ("New: live TV", "Maintenance tonight"). Stored in the app_settings table
 * (migrations/007_app_settings.sql) and mirrored on disk, so it survives a
 * restart even before that migration is run (until the next deploy).
 */

import { loadCache, saveCache } from './diskCache.js';
import { getSetting, setSetting, isEnabled as dbEnabled } from './supabaseStore.js';

const KEY = 'site_banner';
const LEVELS = new Set(['info', 'warning', 'success']);
const AUDIENCES = new Set(['all', 'free', 'pro']);
const DB_RETRY_MS = 10 * 60_000;

let current = loadCache(KEY, null);
let dbLoaded = false;
let lastDbTry = 0;

const clean = (s, max) => String(s ?? '')
  .replace(/[\u0000-\u001f\u007f]/g, ' ')   // one line, no control characters
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max);

/** A same-site path ("/pro") or an https URL; anything else is refused. */
export function safeLink(link) {
  const l = String(link ?? '').trim();
  if (!l) return '';
  if (l.length > 300) return null;
  if (/^\/(?!\/)[^\s]*$/.test(l)) return l;
  try {
    const u = new URL(l);
    return u.protocol === 'https:' ? u.href : null;
  } catch { return null; }
}

/** Admin input → { banner } or { error }. A new id whenever the text changes,
 *  so visitors who closed the previous banner see the new one. */
export function validateBanner(input = {}, previous = null, now = Date.now()) {
  const active = input.active === true;
  const text = clean(input.text, 200);
  if (active && !text) return { error: 'The banner needs a text' };
  const link = safeLink(input.link);
  if (link === null) return { error: 'The link must be a path on this site (/pro) or an https:// address' };
  const level = LEVELS.has(input.level) ? input.level : 'info';
  const audience = AUDIENCES.has(input.audience) ? input.audience : 'all';
  const linkText = clean(input.linkText, 40);
  const same = previous && previous.text === text && previous.link === link && previous.level === level;
  return {
    banner: {
      id: same ? previous.id : now.toString(36),
      active, text, link, linkText, level, audience,
      updatedAt: new Date(now).toISOString(),
    },
  };
}

/** What visitors get: the banner when active, otherwise null. */
export function publicBanner(b) {
  if (!b || !b.active || !b.text) return null;
  const { id, text, link, linkText, level, audience } = b;
  return { id, text, link, linkText, level, audience };
}

export async function getBanner() {
  if (!dbLoaded && dbEnabled() && Date.now() - lastDbTry > DB_RETRY_MS) {
    lastDbTry = Date.now();
    try {
      const v = await getSetting(KEY);
      if (v !== undefined) current = v;
      dbLoaded = true;
    } catch (err) {
      console.warn('[Banner] app_settings not readable (run migration 007):', err.message);
    }
  }
  return current;
}

/** Save a validated banner. Returns where it was stored: 'database' or 'disk'. */
export async function saveBanner(banner) {
  current = banner;
  saveCache(KEY, banner);
  if (!dbEnabled()) return 'disk';
  try {
    await setSetting(KEY, banner);
    dbLoaded = true;
    return 'database';
  } catch (err) {
    console.warn('[Banner] could not store in app_settings (run migration 007):', err.message);
    return 'disk';
  }
}
