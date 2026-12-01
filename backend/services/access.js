/**
 * access.js — who is calling, and are they Pro?
 *
 * Pro features used to be hidden only in the browser: history, analytics,
 * cameras and on-demand AI intel were open to anyone with curl. These
 * middlewares check the Supabase access token and the plan on the server.
 *
 *   attachViewer — sets req.user (or null) and req.isPro; never rejects
 *   requirePro   — 401 without a valid login, 403 without an active Pro plan
 *
 * Tokens and plans are cached briefly so a dashboard opening a dozen analytics
 * requests does not hit Supabase a dozen times.
 */

import { supabaseClient, getProfile, isEnabled as supabaseEnabled } from './supabaseStore.js';

const TOKEN_TTL_MS = 5 * 60_000;
const PLAN_TTL_MS = 60_000;
const MAX_ENTRIES = 5000;
const ACTIVE_STATUSES = new Set(['active', 'trialing', 'past_due']);

const tokenCache = new Map(); // token → { user, at }
const planCache = new Map();  // userId → { isPro, at }

function remember(map, key, value) {
  if (map.size >= MAX_ENTRIES) map.delete(map.keys().next().value);
  map.set(key, { ...value, at: Date.now() });
}

/** Admins (permanent Pro), configured server-side only (ADMIN_EMAILS). */
export const isAdminEmail = (email) => !!email && (process.env.ADMIN_EMAILS || '')
  .split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
  .includes(String(email).toLowerCase());

async function userFromToken(token) {
  const hit = tokenCache.get(token);
  if (hit && Date.now() - hit.at < TOKEN_TTL_MS) return hit.user;
  if (!supabaseEnabled() || !supabaseClient) return null;
  const { data, error } = await supabaseClient.auth.getUser(token);
  const user = !error && data?.user ? data.user : null;
  remember(tokenCache, token, { user });
  return user;
}

async function isProUser(user) {
  if (isAdminEmail(user.email)) return true;
  const hit = planCache.get(user.id);
  if (hit && Date.now() - hit.at < PLAN_TTL_MS) return hit.isPro;
  let isPro = false;
  try {
    const p = await getProfile(user.id);
    isPro = p?.plan === 'pro' && ACTIVE_STATUSES.has(p?.subscription_status || '');
  } catch {
    isPro = false;   // no profile row / database down → not Pro (admins are handled above)
  }
  remember(planCache, user.id, { isPro });
  return isPro;
}

/** Resolve the caller once per request. */
async function resolve(req) {
  if (req._viewerResolved) return;
  req._viewerResolved = true;
  req.user = null;
  req.isPro = false;
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return;
  try {
    const user = await userFromToken(token);
    if (!user) return;
    req.user = user;
    req.isPro = await isProUser(user);
  } catch (err) {
    console.warn('[Access] token check failed:', err.message);
  }
}

export async function attachViewer(req, res, next) {
  await resolve(req);
  next();
}

export async function requirePro(req, res, next) {
  await resolve(req);
  if (!req.user) return res.status(401).json({ error: 'Log in with a Pro account to use this feature', code: 'AUTH_REQUIRED' });
  if (!req.isPro) return res.status(403).json({ error: 'This feature is part of LiveWar3D Pro', code: 'PRO_REQUIRED' });
  next();
}

/** Plan check for socket events, where there are no HTTP headers: the client
 *  sends its access token in the event payload. Never throws. */
export async function viewerFromToken(token) {
  const req = { headers: { authorization: typeof token === 'string' && token ? `Bearer ${token}` : '' } };
  await resolve(req);
  return { user: req.user, isPro: req.isPro };
}

/** Drop a user's cached plan (call after a Stripe webhook changes it). */
export function forgetPlan(userId) {
  if (userId) planCache.delete(userId);
}
