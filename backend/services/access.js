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

import { supabaseClient, getProfile, upsertProfile, isEnabled as supabaseEnabled } from './supabaseStore.js';
import { isStripeEnabled, findPaidSubscriptionByEmail, linkSubscriptionToUser, planFromSubscription } from './stripeService.js';
import { profileIsPro } from './plan.js';

const TOKEN_TTL_MS = 5 * 60_000;
const PLAN_TTL_MS = 60_000;
const STRIPE_RECHECK_MS = 10 * 60_000;   // a free user is looked up in Stripe at most every 10 min
const MAX_ENTRIES = 5000;

const tokenCache = new Map(); // token → { user, at }
const planCache = new Map();  // userId → { isPro, at }
const stripeChecked = new Map(); // userId → { at }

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

// Email ownership must be proven before a subscription is matched by email:
// otherwise anyone could sign up with a customer's address and inherit Pro.
const emailVerified = (user) => !!(user?.email_confirmed_at || user?.confirmed_at);

/** Admin = an ADMIN_EMAILS address whose ownership Supabase has verified. */
export const isAdminUser = (user) => isAdminEmail(user?.email) && emailVerified(user);

/**
 * A logged-in user without a Pro profile who nevertheless pays: restore the
 * profile from Stripe (by verified email) and point the subscription at this
 * account. Covers webhooks that failed (the profiles table was missing in
 * production until 2026-12-01) and customers who signed up in the previous
 * Supabase project and registered again. Returns true when Pro was restored.
 * Dependencies can be injected for tests.
 */
export async function syncFromStripe(user, deps = {}) {
  const {
    enabled = isStripeEnabled, find = findPaidSubscriptionByEmail,
    upsert = upsertProfile, link = linkSubscriptionToUser,
  } = deps;
  if (!enabled() || !user?.id || !user.email || !emailVerified(user)) return false;
  const last = stripeChecked.get(user.id);
  if (last && Date.now() - last.at < STRIPE_RECHECK_MS) return false;
  remember(stripeChecked, user.id, {});

  const sub = await find(user.email);
  if (!sub) return false;
  const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  await upsert(user.id, { ...planFromSubscription(sub), stripe_subscription_id: sub.id, stripe_customer_id: customerId });
  if (sub.metadata?.supabase_user_id !== user.id) {
    try { await link(sub, user.id); } catch (err) { console.warn('[Access] could not relink subscription:', err.message); }
  }
  console.log(`[Access] Pro restored from Stripe for user ${user.id} (${sub.status})`);
  return true;
}

async function isProUser(user) {
  if (isAdminUser(user)) return true;
  const hit = planCache.get(user.id);
  if (hit && Date.now() - hit.at < PLAN_TTL_MS) return hit.isPro;
  let isPro = false;
  try {
    const p = await getProfile(user.id);
    isPro = profileIsPro(p);   // also false once plan_expires_at is well past (lost renewal webhook, expired manual grant)
  } catch {
    isPro = false;   // no profile row / database down → not Pro (admins are handled above)
  }
  if (!isPro) {
    try { isPro = await syncFromStripe(user); } catch (err) { console.warn('[Access] Stripe lookup failed:', err.message); }
  }
  remember(planCache, user.id, { isPro });
  return isPro;
}

/** Re-check a user's plan now (login / profile page): runs the Stripe fallback. */
export async function refreshPlan(user) {
  if (!user?.id) return false;
  planCache.delete(user.id);
  return isProUser(user);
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

/** Admin pages and actions: a logged-in user whose email is in ADMIN_EMAILS. */
export async function requireAdmin(req, res, next) {
  await resolve(req);
  if (!req.user) return res.status(401).json({ error: 'Log in first', code: 'AUTH_REQUIRED' });
  if (!isAdminUser(req.user)) return res.status(403).json({ error: 'Admins only', code: 'ADMIN_REQUIRED' });
  res.set('Cache-Control', 'private, no-store');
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
