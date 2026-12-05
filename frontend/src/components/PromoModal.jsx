/**
 * PromoModal — Pricing modal shown to visitors and non-pro users.
 *
 * Shows automatically once, after the second entity card (see PromoModalTrigger).
 * Also opens when user clicks "Pricing" or "Upgrade to Pro".
 */

import React, { useState, useEffect } from 'react';
import { useDialog } from '../hooks/useDialog.js';
import { supabase } from '../utils/supabaseClient.js';
import { track, rememberCheckout, PLAN_VALUES } from '../utils/track.js';

import { BACKEND } from '../utils/config.js';
import { readConsent } from '../utils/consent.js';
const DELAY_MS   = 1500;   // short pause after the card closes
const STORAGE_KEY = 'milt_promo_seen';

const PRICE_MONTHLY  = import.meta.env.VITE_STRIPE_PRICE_MONTHLY || '';
const PRICE_ANNUAL   = import.meta.env.VITE_STRIPE_PRICE_ANNUAL  || '';

const COMPARE = [
  { label: 'Live military aircraft (ADS-B)',    free: '✓',           pro: '✓'            },
  { label: 'Live warship tracking',             free: '✓',           pro: '✓'            },
  { label: 'Conflict events on globe',          free: '✓',           pro: '✓'            },
  { label: 'News feed',                         free: '5 items',     pro: 'Unlimited'    },
  { label: 'Threat alerts',                     free: '3 alerts',    pro: 'Unlimited'    },
  { label: 'Tracked aircraft & ships',          free: '2 (account)', pro: 'Unlimited'    },
  { label: 'Country & mission filters',         free: '—',          pro: '✓'            },
  { label: 'Regional activity vs 24h',          free: '—',          pro: '✓'            },
  { label: 'AI threat analysis',       free: '—',          pro: '✓'            },
  { label: 'Historical flight & ship trails',   free: '—',          pro: '✓'            },
  { label: 'Timeline replay',                   free: '—',          pro: '✓'            },
  { label: 'Live cameras & 24/7 news TV',       free: '—',          pro: '✓'            },
  { label: 'SITREP report & capture',           free: '—',          pro: '✓'            },
  { label: 'Watch zones with live alerts',      free: '—',          pro: '✓'            },
  { label: 'CSV export (aircraft & ships)',     free: '—',          pro: '✓'            },
  { label: 'Advanced analytics dashboard',      free: '—',          pro: '✓'            },
];

export default function PromoModal({ authUser, onClose, onOpenAuth, initialPlan = 'annual', source }) {
  const [annual, setAnnual]   = useState(initialPlan !== 'monthly');
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState('');

  // Must match the Stripe prices (monthly 9.99, annual 79.99 — checked 2026-12-01)
  const monthlyPrice   = 9.99;
  const annualTotal    = PLAN_VALUES.annual.toFixed(2);
  const annualMonthly  = +(PLAN_VALUES.annual / 12).toFixed(2);
  const saving         = Math.round((1 - annualMonthly / monthlyPrice) * 100);
  const price          = annual ? annualMonthly : monthlyPrice;

  // Escape, focus trap and focus return
  const dialogRef = useDialog(onClose);

  useEffect(() => { track('open_pricing', { logged_in: !!authUser, ...(source ? { source } : {}) }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleUpgrade = async () => {
    if (!authUser) {
      track('upgrade_login_required');
      onClose();
      onOpenAuth?.();
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Not authenticated');
      const priceId = annual ? PRICE_ANNUAL : PRICE_MONTHLY;
      if (!priceId) throw new Error('Payments not configured yet');
      const plan = annual ? 'annual' : 'monthly';
      track('begin_checkout', {
        currency: 'USD', value: PLAN_VALUES[plan],
        items: [{ item_id: `pro_${plan}`, item_name: 'LiveWar3D Pro', price: PLAN_VALUES[plan], quantity: 1 }],
      });
      rememberCheckout(plan);
      const res = await fetch(`${BACKEND}/api/stripe/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ priceId }),
      });
      const data = await res.json();
      // Already paying (e.g. an older account with the same email): the server has
      // restored Pro, so reload instead of opening a second subscription
      if (res.status === 409 && data.code === 'ALREADY_SUBSCRIBED') {
        setError('Your Pro subscription is already active — reloading…');
        setTimeout(() => window.location.reload(), 1500);
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Checkout failed');
      window.location.href = data.url;
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      style={{ background: 'rgba(5,8,16,0.93)', backdropFilter: 'blur(12px)' }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="LiveWar3D plans and pricing"
        tabIndex={-1}
        className="relative w-full max-w-2xl rounded-2xl shadow-2xl animate-fade-in my-auto overflow-hidden outline-none"
        style={{ background: 'rgba(10,17,32,1)', border: '1px solid rgba(255,255,255,0.12)' }}
      >
        {/* Close */}
        <button
          onClick={onClose}
          className="absolute top-3 right-3 sm:top-4 sm:right-4 z-10 w-9 h-9 sm:w-8 sm:h-8 flex items-center justify-center rounded-full
                     text-white/50 hover:text-white hover:bg-white/10 transition-all text-base"
          aria-label="Close"
        >✕</button>

        {/* ── HERO ── */}
        <div className="px-5 sm:px-8 pt-6 sm:pt-7 pb-5 text-center"
             style={{ background: 'linear-gradient(180deg, rgba(0,255,136,0.07) 0%, transparent 100%)' }}>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full mb-4 sm:mb-5
                          bg-hud-green/10 border border-hud-green/30 text-hud-green text-[11px] font-sans tracking-widest uppercase">
            <span className="w-2 h-2 rounded-full bg-hud-green animate-pulse" />
            LiveWar3D
          </div>
          <h2 className="text-white text-2xl md:text-3xl font-sans font-bold tracking-wide mb-3">
            Real-Time Military Intelligence
          </h2>
          <p className="text-white/55 text-sm font-sans max-w-xl mx-auto leading-relaxed">
            Track live military aircraft, warships, AI threat analysis and global conflict events — all on one 3D globe.
          </p>

          {/* ── Billing toggle — pill style ── */}
          <div className="flex justify-center mt-5">
            <div className="relative flex rounded-xl p-1 gap-1"
                 style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)' }}>
              <button
                onClick={() => setAnnual(false)}
                className={`relative px-6 py-2 rounded-lg text-sm font-sans font-bold transition-all duration-200 ${
                  !annual
                    ? 'text-white shadow-sm'
                    : 'text-white/40 hover:text-white/70'
                }`}
                style={!annual ? { background: 'rgba(255,255,255,0.12)' } : {}}
              >
                Monthly
              </button>
              <button
                onClick={() => setAnnual(true)}
                className={`relative flex items-center gap-2.5 px-6 py-2 rounded-lg text-sm font-sans font-bold transition-all duration-200 ${
                  annual
                    ? 'text-white shadow-sm'
                    : 'text-white/40 hover:text-white/70'
                }`}
                style={annual ? { background: 'rgba(0,255,136,0.18)', border: '1px solid rgba(0,255,136,0.35)' } : {}}
              >
                Annual
                <span className="text-[11px] font-sans font-black px-2 py-0.5 rounded-md tracking-wider"
                      style={{ background: 'rgba(255,170,0,0.25)', color: '#ffbb00', border: '1px solid rgba(255,170,0,0.4)' }}>
                  -{saving}%
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* ── PLAN CARDS ── Phone: Pro first with its button under the price,
            the free plan in a few lines (the Pro list already compares) */}
        <div className="grid md:grid-cols-2 gap-6 md:gap-5 px-4 sm:px-7 pb-5 sm:pb-7">

          {/* FREE */}
          <div className="rounded-2xl p-4 md:p-6 flex flex-col"
               style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.12)' }}>
            <div className="md:mb-5">
              <div className="text-white/50 text-[11px] font-sans tracking-[0.3em] uppercase mb-2 md:mb-3">Free plan</div>
              <div className="flex items-end gap-1.5 mb-1">
                <span className="text-white text-3xl md:text-5xl font-mono font-black">$0</span>
              </div>
              <div className="text-white/40 text-xs font-sans">No credit card required — free forever</div>
              <p className="md:hidden mt-2 text-white/60 text-xs font-sans leading-relaxed">
                Live military aircraft, warships and conflict events on the globe, the latest 5 news items and 3 threat alerts.
              </p>
            </div>

            <div className="hidden md:block space-y-2 flex-1 mb-5">
              {COMPARE.map((f, i) => {
                const available = f.free !== '—';
                return (
                  <div key={i} className="flex items-center justify-between gap-3">
                    <span className={`text-xs font-sans ${available ? 'text-white/70' : 'text-white/30'}`}>
                      {f.label}
                    </span>
                    <span className={`text-xs font-sans font-bold shrink-0 ${
                      available ? 'text-white/70' : 'text-white/20'
                    }`}>
                      {f.free}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block py-3 rounded-xl text-center text-xs font-sans font-bold tracking-widest uppercase text-white/30"
                 style={{ border: '1px solid rgba(255,255,255,0.1)' }}>
              Current plan
            </div>
          </div>

          {/* PRO */}
          <div className="order-first md:order-none rounded-2xl p-5 md:p-6 flex flex-col relative"
               style={{
                 background: 'linear-gradient(135deg, rgba(0,255,136,0.08) 0%, rgba(0,200,100,0.04) 100%)',
                 border: '2px solid rgba(0,255,136,0.55)',
                 boxShadow: '0 0 40px rgba(0,255,136,0.08), inset 0 0 40px rgba(0,255,136,0.03)',
               }}>
            {/* Badge */}
            <div className="absolute -top-4 left-1/2 -translate-x-1/2">
              <span className="px-5 py-1.5 rounded-full text-[11px] font-sans font-black tracking-widest uppercase shadow-lg"
                    style={{ background: '#00ff88', color: '#050810' }}>
                MOST POPULAR
              </span>
            </div>

            <div className="mb-4 md:mb-5 mt-2">
              <div className="text-hud-green text-[11px] font-sans tracking-[0.3em] uppercase mb-3">Pro plan</div>
              <div className="flex items-end gap-2 mb-1">
                <span className="text-white text-4xl md:text-5xl font-mono font-black">${price.toFixed(2)}</span>
                <span className="text-white/50 text-sm font-sans mb-2">/month</span>
              </div>
              <div className="text-white/50 text-xs font-sans">
                {annual
                  ? `Billed $${annualTotal}/year · you save $${(monthlyPrice * 12 - parseFloat(annualTotal)).toFixed(2)}`
                  : 'Billed monthly - cancel anytime'}
              </div>
            </div>

            <div className="order-3 md:order-none space-y-2 flex-1 mt-5 md:mt-0 md:mb-5">
              {COMPARE.map((f, i) => (
                <div key={i} className="flex items-center justify-between gap-3">
                  <span className="text-xs font-sans text-white/80">{f.label}</span>
                  <span className="text-xs font-sans font-bold shrink-0 text-hud-green">{f.pro}</span>
                </div>
              ))}
            </div>

            <div>
              <button
                onClick={handleUpgrade}
                disabled={loading}
                className="w-full py-3.5 rounded-xl text-[15px] font-sans font-bold
                           transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
                style={{
                  background: loading ? 'rgba(0,255,136,0.15)' : 'rgba(0,255,136,0.2)',
                  border: '2px solid rgba(0,255,136,0.7)',
                  color: '#00ff88',
                  boxShadow: '0 0 20px rgba(0,255,136,0.15)',
                }}
                onMouseEnter={e => {
                  e.currentTarget.style.background = 'rgba(0,255,136,0.3)';
                  e.currentTarget.style.boxShadow = '0 0 32px rgba(0,255,136,0.3)';
                }}
                onMouseLeave={e => {
                  e.currentTarget.style.background = 'rgba(0,255,136,0.2)';
                  e.currentTarget.style.boxShadow = '0 0 20px rgba(0,255,136,0.15)';
                }}
              >
                {loading ? 'Redirecting to checkout...' :
                 authUser ? `Get Pro${annual ? ' — best value' : ''} →` :
                 'Create account & upgrade →'}
              </button>
              {error && <p className="text-red-400 text-[11px] font-sans mt-3 text-center">{error}</p>}
            </div>
          </div>

        </div>

        {/* ── TRUST ── */}
        <div className="px-4 sm:px-7 pb-5 sm:pb-6 border-t pt-4" style={{ borderColor: 'rgba(255,255,255,0.07)' }}>
          <div className="flex flex-wrap items-center justify-center gap-x-5 sm:gap-x-8 gap-y-1.5">
            {['🔒 Secure payment via Stripe', '✓ Cancel anytime', '✓ No hidden fees', '✓ Real data only'].map((t, i) => (
              <span key={i} className="text-white/35 text-[11px] font-sans">{t}</span>
            ))}
          </div>
        </div>

      </div>
    </div>
  );
}

/**
 * PromoModalTrigger — Opens the modal once per browser (localStorage), and only
 * after real interaction: `ready` comes from App (second entity card opened and
 * closed). It also waits for the cookie banner to be answered so the two never
 * stack on a first visit.
 */
export function PromoModalTrigger({ authUser, isPro, onOpenAuth, ready = false }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (isPro || !ready) return;
    // localStorage throws in some private modes / blocked-storage setups; an
    // uncaught throw here would unmount the whole app (no boundary above it)
    try {
      if (localStorage.getItem(STORAGE_KEY)) return;
      if (!readConsent()) return; // cookie banner still up
    } catch { return; }

    const timer = setTimeout(() => {
      setShow(true);
      try { localStorage.setItem(STORAGE_KEY, '1'); } catch { /* ignore */ }
    }, DELAY_MS);

    return () => clearTimeout(timer);
  }, [isPro, ready]);

  if (!show) return null;

  return (
    <PromoModal
      authUser={authUser}
      onClose={() => setShow(false)}
      onOpenAuth={onOpenAuth}
    />
  );
}
