/**
 * AdBanner — Monetag ads, shown ONLY to free-tier users.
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

import { useEffect } from 'react';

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
  useEffect(() => {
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
      // Remove scripts if user upgrades to Pro mid-session
      for (const { zone } of tags) {
        const el = document.querySelector(`script[data-zone="${zone}"]`);
        if (el) el.remove();
      }
    };
  }, []);

  // Monetag manages its own ad placement — no DOM node needed here
  return null;
}
