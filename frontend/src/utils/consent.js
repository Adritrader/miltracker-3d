/**
 * consent.js — the visitor's cookie choice (CookieBanner.jsx).
 *
 * Stored in localStorage as { v, essential, analytics, ads, timestamp }.
 * Version 2 added advertising (Monetag): a choice saved by the first banner
 * never covered ads, so it is asked again. index.html reads `analytics` from
 * the same record before Google Analytics starts (Consent Mode).
 */

export const CONSENT_KEY = 'lw3d_cookie_consent';
export const CONSENT_VERSION = 2;
/** Fired on window after the visitor saves a choice. */
export const CONSENT_EVENT = 'lw3d:consent';
/** Fired on window to show the banner again (Cookie Policy → "Change my choice"). */
export const OPEN_SETTINGS_EVENT = 'lw3d:cookie-settings';

/** The current choice, or null if the visitor has not answered this version of the banner. */
export function readConsent() {
  try {
    const c = JSON.parse(localStorage.getItem(CONSENT_KEY) || 'null');
    return c && c.v === CONSENT_VERSION ? c : null;
  } catch {
    return null;
  }
}

export function saveConsent({ analytics, ads }) {
  const record = { v: CONSENT_VERSION, essential: true, analytics: !!analytics, ads: !!ads, timestamp: Date.now() };
  try { localStorage.setItem(CONSENT_KEY, JSON.stringify(record)); } catch { /* storage blocked */ }
  // Google Analytics (Consent Mode default is "denied", see index.html)
  try { window.gtag?.('consent', 'update', { analytics_storage: record.analytics ? 'granted' : 'denied' }); } catch { /* no gtag */ }
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: record }));
  return record;
}

export const hasAdConsent = () => readConsent()?.ads === true;

export const openCookieSettings = () => window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
