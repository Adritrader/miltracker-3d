/**
 * mailer.js — email from the admin panel (announcements to accounts, the
 * newsletter, replies to feedback) and the newsletter's confirmation email,
 * sent through Resend's HTTP API (no SDK).
 *
 * Setup (Railway → backend → Variables):
 *   RESEND_API_KEY      re_… from resend.com → API Keys
 *   EMAIL_FROM          "LiveWar3D <news@livewar3d.com>" — on a domain verified in Resend
 *   EMAIL_REPLY_TO      optional: where replies go (e.g. your own inbox)
 *   PUBLIC_BACKEND_URL  optional: this server's public https address, for the
 *                       unsubscribe / confirm links (else the address the admin used)
 *   EMAIL_LINK_SECRET   optional: key that signs those links (else derived from
 *                       SUPABASE_SERVICE_ROLE_KEY); changing it breaks old links
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

const API = 'https://api.resend.com';
const BATCH = 100;                 // Resend's batch limit
const PAUSE_MS = 600;              // stay under Resend's default 2 requests a second
const SITE = 'https://livewar3d.com';

export function mailConfigured() {
  return !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export function mailStatus() {
  return {
    configured: mailConfigured(),
    provider: 'resend',
    from: process.env.EMAIL_FROM || null,
    replyTo: process.env.EMAIL_REPLY_TO || null,
    linksSigned: !!linkKey(),
  };
}

// ── Signed links (unsubscribe, confirm) ─────────────────────────────────────
// The token proves the link was made here for that address and list, so no
// token has to be stored per subscriber.

function linkKey() {
  const base = process.env.EMAIL_LINK_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.ADMIN_SECRET || '';
  return base ? createHmac('sha256', base).update('livewar3d email links v1').digest() : null;
}

export const LISTS = new Set(['newsletter', 'announcements']);

export function linkToken(list, email, key = linkKey()) {
  if (!key) throw new Error('No key to sign email links: set EMAIL_LINK_SECRET');
  return createHmac('sha256', key).update(`${list}\n${String(email).trim().toLowerCase()}`).digest('base64url').slice(0, 32);
}

export function linkTokenValid(list, email, token, key = linkKey()) {
  if (!key || !LISTS.has(list) || typeof token !== 'string' || typeof email !== 'string') return false;
  const expected = Buffer.from(linkToken(list, email, key));
  const given = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** https://backend/email/<action>?l=<list>&e=<email>&t=<token> */
export function emailLink(base, action, list, email) {
  const q = new URLSearchParams({ l: list, e: String(email).trim().toLowerCase(), t: linkToken(list, email) });
  return `${String(base).replace(/\/+$/, '')}/email/${action}?${q}`;
}

/** Public address of this server for links in emails. */
export function publicBase(req) {
  const env = (process.env.PUBLIC_BACKEND_URL || '').trim();
  if (env) return env.replace(/\/+$/, '');
  const host = req?.get?.('host') || 'localhost:3001';
  const local = /^(localhost|127\.|\[::1\])/.test(host);
  return `${local ? req.protocol || 'http' : 'https'}://${host}`;
}

// ── Body: plain text with a little markdown → safe HTML ─────────────────────
//   blank line   new paragraph          # Title / ## Subtitle   headings
//   - item       bullet list            **bold**                bold
//   [text](https://…) and bare https://… links. Everything else is escaped.

const escapeHtml = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const LINK_STYLE = 'color:#0b6bcb;text-decoration:underline';
const INLINE = /\[([^\]\n]+)\]\((https?:\/\/[^\s)<>"']+)\)|(https?:\/\/[^\s<>()"']*[^\s<>().,;:!?"'])|\*\*([^*\n]+)\*\*/g;

/** Markup found by INLINE becomes tags; every piece of text is escaped. */
function inlineHtml(text) {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const [whole, label, href, bare, bold] = m;
    out += escapeHtml(text.slice(last, m.index));
    if (bare) out += `<a href="${escapeHtml(bare)}" style="${LINK_STYLE}">${escapeHtml(bare)}</a>`;
    else if (bold) out += `<strong>${escapeHtml(bold)}</strong>`;
    else out += `<a href="${escapeHtml(href)}" style="${LINK_STYLE}">${escapeHtml(label)}</a>`;
    last = m.index + whole.length;
  }
  return out + escapeHtml(text.slice(last));
}

function inlineText(text) {
  return text.replace(INLINE, (m, label, href, bare, bold) => (bare || bold || `${label} (${href})`));
}

const P = 'margin:0 0 16px;font-size:15px;line-height:1.6;color:#1f2937';

export function formatBody(body) {
  const blocks = String(body || '').replace(/\r\n?/g, '\n').trim().split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  const html = [];
  const text = [];
  for (const b of blocks) {
    const lines = b.split('\n');
    if (/^##?\s+/.test(b) && lines.length === 1) {
      const level = b.startsWith('## ') ? 3 : 2;
      const t = b.replace(/^##?\s+/, '');
      html.push(`<h${level} style="margin:24px 0 12px;font-size:${level === 2 ? 20 : 17}px;line-height:1.3;color:#0f172a">${inlineHtml(t)}</h${level}>`);
      text.push(inlineText(t).toUpperCase());
    } else if (lines.every(l => /^[-*]\s+/.test(l))) {
      const items = lines.map(l => l.replace(/^[-*]\s+/, ''));
      html.push(`<ul style="margin:0 0 16px;padding-left:22px;font-size:15px;line-height:1.6;color:#1f2937">${items.map(i => `<li style="margin:0 0 6px">${inlineHtml(i)}</li>`).join('')}</ul>`);
      text.push(items.map(i => `• ${inlineText(i)}`).join('\n'));
    } else {
      html.push(`<p style="${P}">${lines.map(inlineHtml).join('<br>')}</p>`);
      text.push(lines.map(inlineText).join('\n'));
    }
  }
  return { html: html.join('\n'), text: text.join('\n\n') };
}

/**
 * The whole email: header, body, footer. footer: { reason, unsubscribeUrl } —
 * without unsubscribeUrl (a direct reply) there is no unsubscribe line.
 */
export function renderEmail({ subject, body, footer = {}, preheader = '' }) {
  const b = formatBody(body);
  const unsub = footer.unsubscribeUrl
    ? `<a href="${escapeHtml(footer.unsubscribeUrl)}" style="color:#64748b;text-decoration:underline">Unsubscribe</a>`
    : '';
  const reason = footer.reason ? escapeHtml(footer.reason) : '';
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light">
<title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif">
<tr><td style="background:#0a0e1a;padding:16px 24px"><a href="${SITE}" style="font-family:Consolas,Menlo,monospace;font-size:16px;letter-spacing:2px;color:#00e5ff;text-decoration:none">LIVEWAR3D</a></td></tr>
<tr><td style="padding:28px 24px 12px">${b.html}</td></tr>
<tr><td style="padding:16px 24px 24px;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.5;color:#64748b">
${reason ? `${reason}<br>` : ''}<a href="${SITE}" style="color:#64748b">livewar3d.com</a>${unsub ? ` · ${unsub}` : ''}
</td></tr></table></td></tr></table></body></html>`;
  const textFooter = [footer.reason, footer.unsubscribeUrl ? `Unsubscribe: ${footer.unsubscribeUrl}` : '', SITE].filter(Boolean).join('\n');
  return { subject, html, text: `${b.text}\n\n—\n${textFooter}\n` };
}

/** Headers that let mail apps show their own "Unsubscribe" button (RFC 8058). */
export function unsubscribeHeaders(url) {
  return url ? { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {};
}

// ── Sending ─────────────────────────────────────────────────────────────────

const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function post(path, payload, fetchImpl) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetchImpl(`${API}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok) return data;
    if (r.status === 429 && attempt < 2) { await wait(1500 * (attempt + 1)); continue; }
    throw new Error(`Resend: ${data.message || data.error || `HTTP ${r.status}`}`);
  }
}

/**
 * Send messages ({ to, subject, html, text, headers? }) in batches of 100.
 * Returns { sent, failed, errors } — a failed batch counts all its messages.
 * onProgress({ sent, failed }) after each batch.
 */
export async function sendEmails(messages, { fetchImpl = fetch, pauseMs = PAUSE_MS, onProgress = null } = {}) {
  if (!mailConfigured()) throw new Error('Email is not set up: RESEND_API_KEY and EMAIL_FROM are needed');
  const from = process.env.EMAIL_FROM;
  const replyTo = process.env.EMAIL_REPLY_TO || undefined;
  let sent = 0, failed = 0;
  const errors = [];
  for (let i = 0; i < messages.length; i += BATCH) {
    const chunk = messages.slice(i, i + BATCH).map(m => ({
      from, to: [m.to], subject: m.subject, html: m.html, text: m.text,
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(m.headers && Object.keys(m.headers).length ? { headers: m.headers } : {}),
    }));
    try {
      if (chunk.length === 1) await post('/emails', chunk[0], fetchImpl);
      else await post('/emails/batch', chunk, fetchImpl);
      sent += chunk.length;
    } catch (err) {
      failed += chunk.length;
      if (errors.length < 5) errors.push(err.message);
    }
    onProgress?.({ sent, failed });
    if (i + BATCH < messages.length) await wait(pauseMs);
  }
  return { sent, failed, errors };
}
