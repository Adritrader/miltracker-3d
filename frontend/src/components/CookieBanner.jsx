/**
 * CookieBanner – GDPR/CCPA cookie consent bar.
 * The choice is stored by utils/consent.js. Analytics (Google Analytics) and
 * advertising (Monetag, free accounts) only start after the visitor allows
 * them; "Change my choice" in the Cookie Policy opens the bar again.
 */

import { useState, useEffect } from 'react';
import { readConsent, saveConsent, OPEN_SETTINGS_EVENT } from '../utils/consent.js';

const CATEGORIES = [
  {
    id: 'essential',
    title: 'Essential',
    color: '#00ff88',
    desc: 'Needed for the site to work: your map settings, tracked aircraft and ships, sign-in and this choice. Always on.',
  },
  {
    id: 'analytics',
    title: 'Analytics',
    color: '#00e5ff',
    desc: 'Google Analytics: which pages and features are used, so we know what to improve. Google sets its own cookies.',
  },
  {
    id: 'ads',
    title: 'Advertising',
    color: '#ffb020',
    desc: 'Free accounts see ads from Monetag, which may use cookies or similar identifiers to show and count them. Pro has no ads.',
  },
];

const CookieBanner = ({ onOpenLegal }) => {
  const [visible, setVisible] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [choice, setChoice] = useState({ analytics: false, ads: false });

  useEffect(() => {
    if (!readConsent()) setVisible(true);
    const reopen = () => {
      const c = readConsent();
      setChoice({ analytics: !!c?.analytics, ads: !!c?.ads });
      setExpanded(true);
      setVisible(true);
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, reopen);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, reopen);
  }, []);

  const save = (c) => {
    saveConsent(c);
    setVisible(false);
    setExpanded(false);
  };

  if (!visible) return null;

  return (
    <div
      role="region"
      aria-label="Cookie choices"
      className="fixed bottom-0 left-0 right-0 z-[300] pointer-events-auto"
      style={{
        background: 'rgba(5,8,16,0.97)',
        borderTop: '1px solid rgba(0,255,136,0.2)',
        boxShadow: '0 -4px 32px rgba(0,229,255,0.06)',
        backdropFilter: 'blur(12px)',
      }}
    >
      {/* ── Main bar ──────────────────────────────────────────────────── */}
      <div className="max-w-7xl mx-auto px-4 py-3 flex flex-col sm:flex-row items-start sm:items-center gap-3">

        {/* Icon + Text */}
        <div className="flex items-start gap-3 flex-1 min-w-0">
          <span className="text-lg shrink-0 mt-0.5" style={{ color: '#00ff88' }}>⬡</span>
          <div className="min-w-0">
            <p className="font-sans text-[12.5px]" style={{ color: '#c0cfe0', lineHeight: '1.6' }}>
              <span className="font-semibold" style={{ color: '#00ff88' }}>LiveWar3D</span>
              {' '}uses essential storage to work. With your permission we also use analytics cookies and, on free accounts, advertising cookies.
              {' '}
              <button
                onClick={() => setExpanded(v => !v)}
                aria-expanded={expanded}
                className="underline transition-colors"
                style={{ color: '#00e5ff' }}
              >
                {expanded ? 'Show less ▴' : 'Choose ▾'}
              </button>
            </p>

            {/* Legal links */}
            <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1">
              {[
                { key: 'privacy',  label: 'Privacy Policy' },
                { key: 'cookies',  label: 'Cookie Policy'  },
                { key: 'terms',    label: 'Terms of Use'   },
              ].map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => onOpenLegal(key)}
                  className="font-sans text-[12.5px] underline transition-colors hover:opacity-100"
                  style={{ color: '#00e5ff', opacity: 0.7 }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* CTA buttons */}
        <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
          <button
            onClick={() => save({ analytics: false, ads: false })}
            className="flex-1 sm:flex-none font-sans text-[13px] font-medium px-4 py-2 rounded-lg border transition-all hover:opacity-80"
            style={{
              color: '#c0cfe0',
              borderColor: 'rgba(192,207,224,0.25)',
              background: 'transparent',
            }}
          >
            Essential only
          </button>
          <button
            onClick={() => save({ analytics: true, ads: true })}
            className="flex-1 sm:flex-none font-sans text-[13px] px-4 py-2 rounded-lg font-semibold transition-all hover:opacity-90"
            style={{
              background: '#00ff88',
              color: '#050810',
              border: 'none',
            }}
          >
            Accept all
          </button>
        </div>
      </div>

      {/* ── Per-category choice ───────────────────────────────────────── */}
      {expanded && (
        <div
          className="max-w-7xl mx-auto px-4 pb-3"
          style={{ borderTop: '1px solid rgba(0,255,136,0.1)' }}
        >
          <div className="grid sm:grid-cols-3 gap-2 mt-2">
            {CATEGORIES.map(({ id, title, color, desc }) => {
              const fixed = id === 'essential';
              const on = fixed || choice[id];
              return (
                <label
                  key={id}
                  className={`rounded p-2.5 flex gap-2.5 ${fixed ? '' : 'cursor-pointer'}`}
                  style={{ background: 'rgba(255,255,255,0.03)', border: `1px solid ${color}22` }}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 shrink-0"
                    style={{ accentColor: color }}
                    checked={on}
                    disabled={fixed}
                    onChange={e => setChoice(c => ({ ...c, [id]: e.target.checked }))}
                  />
                  <span>
                    <span className="block font-sans text-[12.5px] font-bold mb-1" style={{ color }}>
                      {title}{fixed ? ' (always on)' : ''}
                    </span>
                    <span className="block font-sans text-[12.5px]" style={{ color: '#8a9bb0', lineHeight: '1.5' }}>
                      {desc}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <div className="flex justify-end mt-2">
            <button
              onClick={() => save(choice)}
              className="font-sans text-[13px] font-medium px-4 py-2 rounded-lg border transition-all hover:opacity-80"
              style={{ color: '#e6edf5', borderColor: 'rgba(0,229,255,0.4)', background: 'rgba(0,229,255,0.08)' }}
            >
              Save my choice
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default CookieBanner;
