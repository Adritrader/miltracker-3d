/**
 * track — GA4 event helper. Never throws; a no-op when gtag is blocked.
 * Consent is handled by Consent Mode in index.html (analytics_storage), so
 * calling this before the visitor accepts cookies only sends cookieless pings.
 *
 * Funnel events (GA4 recommended names where one exists):
 *   select_content  — an entity card is opened (content_type: aircraft/ship/news…)
 *   open_pricing    — the Pro pricing modal is shown
 *   begin_checkout  — Stripe Checkout is requested
 *   purchase        — back from Stripe with checkout=success
 *   sign_up / login — account created / signed in
 *   share, export_csv, sitrep_capture, open_analytics — feature usage
 */
export function track(name, params = {}) {
  try { window.gtag?.('event', name, params); } catch { /* analytics optional */ }
}

// Plan chosen before the redirect to Stripe, read back on return for `purchase`
const CHECKOUT_KEY = 'lw3d_checkout';
export const PLAN_VALUES = { monthly: 9.99, annual: 79.99 };   // the Stripe prices

export function rememberCheckout(plan) {
  try { sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify({ plan, ts: Date.now() })); } catch { /* storage blocked */ }
}

export function takeCheckout() {
  try {
    const raw = sessionStorage.getItem(CHECKOUT_KEY);
    sessionStorage.removeItem(CHECKOUT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
