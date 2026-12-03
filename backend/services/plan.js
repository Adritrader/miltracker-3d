/**
 * plan.js — when does a profile row mean "Pro"? Shared by the access checks
 * (services/access.js) and the admin statistics (services/adminStats.js).
 */

export const ACTIVE_STATUSES = new Set(['active', 'trialing', 'past_due']);

// A Stripe renewal moves plan_expires_at forward through the webhook. If that
// webhook is lost, the profile looks expired: after this grace period it stops
// counting as Pro, and access.js asks Stripe again (which restores it if the
// customer still pays). Manual grants from the admin panel expire the same way.
export const EXPIRY_GRACE_MS = 3 * 86400_000;

export function profileIsPro(profile, now = Date.now()) {
  if (!profile || profile.plan !== 'pro') return false;
  if (!ACTIVE_STATUSES.has(profile.subscription_status || '')) return false;
  if (profile.plan_expires_at) {
    const t = Date.parse(profile.plan_expires_at);
    if (Number.isFinite(t) && t + EXPIRY_GRACE_MS < now) return false;
  }
  return true;
}

/** 'stripe' (paid), 'manual' (granted in the admin panel) or null (free). */
export function planSource(profile, now = Date.now()) {
  if (!profileIsPro(profile, now)) return null;
  return profile.stripe_subscription_id ? 'stripe' : 'manual';
}
