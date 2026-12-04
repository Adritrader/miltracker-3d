/**
 * AdBanner — Monetag ads, shown ONLY to free-tier users who allowed
 * advertising cookies in the cookie banner (utils/consent.js). Without that
 * choice no ad script is loaded (EU ePrivacy/GDPR).
 *
 * The script is injected dynamically here so Pro users never load it.
 * This component is only rendered when !isPro (see App.jsx).
 *
 * Extra ad formats are configured without code changes through the
 * VITE_MONETAG_TAGS env var (Vercel), a JSON array, e.g.
 *   [{"src":"https://nap5k.com/tag.min.js","zone":"11485282"},
 *    {"src":"https://<vignette-domain>/vignette.min.js","zone":"1234567"},
 *    {"src":"https://<onclick-domain>/tag.min.js","zone":"7654321","desktopOnly":true}]
 * Each Monetag format has its own script URL and zone id (Monetag dashboard →
 * Sites → Zones → "Get code"). `desktopOnly` keeps a format off phones: the
 * Onclick/Popunder format backgrounded the tab on mobile and correlated with the
 * Cesium render crash, so never enable it there.
 */

import { useEffect, useState } from 'react';
import { hasAdConsent, CONSENT_EVENT } from '../utils/consent.js';

const DEFAULT_TAGS = [
  { src: 'https://nap5k.com/tag.min.js', zone: '11485282' }, // In-Page Push
];

function configuredTags() {
  const raw = import.meta.env.VITE_MONETAG_TAGS;
  if (!raw) return DEFAULT_TAGS;
  try {
    const list = JSON.parse(raw);
    const ok = Array.isArray(list) && list.filter(t => /^https:\/\//.test(t?.src || '') && /^\d+$/.test(String(t?.zone || '')));
    return ok && ok.length ? ok : DEFAULT_TAGS;
  } catch {
    return DEFAULT_TAGS;
  }
}

const isMobileDevice = () =>
  typeof window !== 'undefined' && (window.matchMedia?.('(max-width: 767px)').matches || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent));

export default function AdBanner() {
  const [allowed, setAllowed] = useState(hasAdConsent);

  // The visitor can answer (or change) the cookie banner at any time
  useEffect(() => {
    const onChoice = (e) => setAllowed(e.detail?.ads === true);
    window.addEventListener(CONSENT_EVENT, onChoice);
    return () => window.removeEventListener(CONSENT_EVENT, onChoice);
  }, []);

  useEffect(() => {
    if (!allowed) return undefined;
    const tags = configuredTags().filter(t => !(t.desktopOnly && isMobileDevice()));
    const timer = setTimeout(() => {
      for (const { src, zone } of tags) {
        if (document.querySelector(`script[data-zone="${zone}"]`)) continue;
        try {
          const script = document.createElement('script');
          script.src = src;
          script.setAttribute('data-zone', String(zone));
          script.setAttribute('data-cfasync', 'false');
          script.async = true;
          document.head.appendChild(script);
        } catch (_) { /* ignore ad script injection failures */ }
      }
    }, 3000); // delay so ad scripts don't compete with Cesium's WebGL init

    return () => {
      clearTimeout(timer);
      // Remove scripts if the user upgrades to Pro or withdraws consent mid-session
      for (const { zone } of tags) {
        const el = document.querySelector(`script[data-zone="${zone}"]`);
        if (el) el.remove();
      }
    };
  }, [allowed]);

  // Monetag manages its own ad placement — no DOM node needed here
  return null;
}
