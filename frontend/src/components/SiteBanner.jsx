// Announcement bar set by the admin (/admin → Announcements). Fetched from
// /api/banner on load and every 5 minutes; a visitor who closes it does not see
// that banner again (its id changes when the admin changes the text).
import { useEffect, useState } from 'react';
import { BACKEND } from '../utils/config.js';

const CLOSED_KEY = 'lw3d_banner_closed';
const REFRESH_MS = 5 * 60_000;
const LEVELS = {
  info:    { color: '#00aaff', icon: 'i' },
  success: { color: '#0aac23', icon: '✓' },
  warning: { color: '#fbb315', icon: '▲' },
};

/** Same-site path or https URL only (the server checks this too). */
export function safeHref(link) {
  const l = String(link || '').trim();
  if (/^\/(?!\/)/.test(l)) return l;
  return /^https:\/\//i.test(l) ? l : null;
}

export function BannerView({ banner, onClose, preview = false }) {
  const lvl = LEVELS[banner.level] || LEVELS.info;
  const href = safeHref(banner.link);
  const external = href && /^https:/i.test(href);
  return (
    <div role="status"
      className={`${preview ? 'relative' : 'fixed top-4 left-1/2 -translate-x-1/2 z-[390]'} max-w-[92vw] w-max flex items-center gap-3 rounded-lg border bg-[#0b1220]/95 px-4 py-2.5 shadow-xl backdrop-blur font-sans text-[13px] text-slate-100`}
      style={{ borderColor: `${lvl.color}66` }}>
      <span aria-hidden="true" className="font-bold" style={{ color: lvl.color }}>{lvl.icon}</span>
      <span className="leading-snug">{banner.text}</span>
      {href && (
        <a href={href} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          className="whitespace-nowrap font-semibold underline underline-offset-2 hover:opacity-80" style={{ color: lvl.color }}>
          {banner.linkText || 'Learn more'} →
        </a>
      )}
      <button onClick={onClose} aria-label="Close announcement" className="ml-1 text-slate-400 hover:text-slate-100">×</button>
    </div>
  );
}

export default function SiteBanner({ isPro = false, hidden = false }) {
  const [banner, setBanner] = useState(null);
  const [closed, setClosed] = useState(() => {
    try { return localStorage.getItem(CLOSED_KEY) || ''; } catch { return ''; }
  });

  useEffect(() => {
    let stop = false;
    const load = () => fetch(`${BACKEND}/api/banner`)
      .then(r => (r.ok ? r.json() : null))
      .then(body => { if (!stop) setBanner(body?.banner || null); })
      .catch(() => { /* offline: keep the last one */ });
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => { stop = true; clearInterval(t); };
  }, []);

  if (hidden || !banner || banner.id === closed) return null;
  if (banner.audience === 'free' && isPro) return null;
  if (banner.audience === 'pro' && !isPro) return null;

  const close = () => {
    setClosed(banner.id);
    try { localStorage.setItem(CLOSED_KEY, banner.id); } catch { /* storage blocked */ }
  };
  return <BannerView banner={banner} onClose={close} />;
}
