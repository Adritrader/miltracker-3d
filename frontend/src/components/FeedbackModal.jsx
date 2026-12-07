/**
 * FeedbackModal — "Send feedback" from the live map: a bug, an idea, praise
 * or anything else, with an optional 1–5 rating and email for a reply.
 * POSTs to /api/feedback (the admin reads it in /admin → Feedback). Sends
 * the login token when there is one, so the message is tied to the account.
 */

import React, { useEffect, useRef, useState } from 'react';
import { useDialog } from '../hooks/useDialog.js';
import { authFetch } from '../utils/authFetch.js';
import { BACKEND } from '../utils/config.js';

const KINDS = [
  { id: 'bug', label: 'Something is broken' },
  { id: 'idea', label: 'An idea' },
  { id: 'praise', label: 'I like it' },
  { id: 'other', label: 'Other' },
];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function FeedbackModal({ onClose, userEmail = '' }) {
  const dialogRef = useDialog(onClose);
  const [kind, setKind] = useState('idea');
  const [rating, setRating] = useState(0);
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState(userEmail || '');
  const [website, setWebsite] = useState('');   // honeypot: people never see it
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const textRef = useRef(null);

  useEffect(() => {
    const t = setTimeout(() => textRef.current?.focus(), 80);
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (message.trim().length < 3) { setError('Please write a few words.'); return; }
    if (email.trim() && !EMAIL_RE.test(email.trim())) { setError('That email address does not look right.'); return; }
    setLoading(true);
    try {
      const res = await authFetch(`${BACKEND}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind, rating: rating || null, message: message.trim(), email: email.trim() || null,
          page: window.location.pathname, website,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setDone(true);
    } catch (err) {
      setError(err.message || 'Could not send. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center p-4"
      style={{ background: 'rgba(5,8,16,0.85)', backdropFilter: 'blur(4px)' }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Send feedback"
        tabIndex={-1}
        className="w-full max-w-md rounded-xl border border-hud-border/60 overflow-hidden outline-none"
        style={{ background: 'rgba(8,14,26,0.98)', boxShadow: '0 0 40px rgba(0,229,255,0.06)' }}
      >
        <div className="px-6 pt-5 pb-4 border-b border-hud-border/30 flex items-start justify-between">
          <div>
            <div className="hud-title text-base">FEEDBACK</div>
            <div className="text-hud-text text-xs font-sans mt-1 leading-relaxed max-w-[300px]">
              Tell us what works, what doesn't, and what you'd like to see. We read every message.
            </div>
          </div>
          <button onClick={onClose} className="text-hud-text hover:text-hud-green text-xl leading-none ml-4 mt-0.5 transition-colors" aria-label="Close">✕</button>
        </div>

        <div className="px-6 py-5">
          {done ? (
            <div className="text-center py-4 space-y-3">
              <div className="text-hud-green text-3xl">✓</div>
              <div className="text-hud-green text-sm font-sans tracking-wider">THANK YOU</div>
              <div className="text-hud-text text-xs font-sans">
                {email.trim() ? `We got it. If it needs an answer we'll write to ${email.trim()}.` : 'We got it.'}
              </div>
              <button onClick={onClose}
                className="mt-2 px-6 py-2 rounded border border-hud-green/40 text-hud-green text-xs font-sans tracking-widest hover:bg-hud-green/10 transition-colors">
                CLOSE
              </button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4 font-sans" noValidate>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="What is it about">
                {KINDS.map(k => (
                  <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} onClick={() => setKind(k.id)}
                    className={`px-3 py-1.5 rounded-full border text-xs transition-colors ${kind === k.id
                      ? 'border-hud-green/60 bg-hud-green/10 text-hud-green' : 'border-white/10 text-hud-text hover:border-white/25'}`}>
                    {k.label}
                  </button>
                ))}
              </div>

              <textarea
                ref={textRef}
                value={message}
                onChange={e => setMessage(e.target.value)}
                maxLength={2000}
                rows={5}
                placeholder={kind === 'bug' ? 'What happened, and what did you expect? Which aircraft or ship, if any?' : 'Your message'}
                aria-label="Your message"
                className="w-full bg-white/5 border border-hud-border/50 rounded px-3 py-2.5 text-white text-sm placeholder-hud-text/50 focus:outline-none focus:border-hud-green transition-colors resize-y"
              />

              <div className="flex items-center gap-3">
                <span className="text-hud-text text-xs">Rating (optional)</span>
                <div className="flex" role="radiogroup" aria-label="Rating from 1 to 5">
                  {[1, 2, 3, 4, 5].map(n => (
                    <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} of 5`}
                      onClick={() => setRating(r => (r === n ? 0 : n))}
                      className={`text-xl leading-none px-0.5 transition-colors ${n <= rating ? 'text-hud-amber' : 'text-white/20 hover:text-white/40'}`}>
                      ★
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="Your email, if you'd like an answer (optional)"
                aria-label="Your email (optional)"
                className="w-full bg-white/5 border border-hud-border/50 rounded px-3 py-2.5 text-white text-sm placeholder-hud-text/50 focus:outline-none focus:border-hud-green transition-colors"
              />
              {/* Honeypot for bots: hidden from people and screen readers */}
              <input type="text" name="website" value={website} onChange={e => setWebsite(e.target.value)}
                tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />

              {error && <p className="text-red-400 text-xs">{error}</p>}

              <button type="submit" disabled={loading}
                className="w-full py-2.5 rounded bg-hud-green/10 border border-hud-green/50 hover:bg-hud-green/20 hover:border-hud-green text-hud-green text-sm tracking-widest transition-all duration-150 disabled:opacity-50">
                {loading ? 'SENDING…' : 'SEND FEEDBACK'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
