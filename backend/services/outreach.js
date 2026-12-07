/**
 * outreach.js — who an email from the admin panel goes to, the newsletter's
 * figures, and the feedback sent from the live map. Pure functions over plain
 * rows (Supabase users, profiles, newsletter and feedback rows), so they are
 * tested without a database.
 */

import { planSource } from './plan.js';

const DAY = 86400_000;
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/;
const isVerified = (u) => !!(u.email_confirmed_at || u.confirmed_at);
export const MAX_CUSTOM_RECIPIENTS = 50;

export const isEmail = (s) => typeof s === 'string' && s.length <= 254 && EMAIL.test(s.trim());

/** One line, no control characters, at most `max` characters. */
const oneLine = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** Keeps line breaks, drops other control characters. */
const multiLine = (s, max) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, max);

// Account segments for emails to registered users. Every one but
// 'unverified' and 'custom' leaves out unconfirmed addresses (typos, bounces).
export const SEGMENTS = [
  { id: 'verified', label: 'Every account', hint: 'with a verified email' },
  { id: 'free', label: 'Free accounts', hint: 'not Pro' },
  { id: 'pro', label: 'Pro accounts', hint: 'paying or given by hand' },
  { id: 'paying', label: 'Paying subscribers', hint: 'Pro through Stripe' },
  { id: 'manual', label: 'Pro given by hand', hint: '' },
  { id: 'new30', label: 'New accounts', hint: 'signed up in the last 30 days' },
  { id: 'inactive30', label: 'Inactive accounts', hint: 'no login in 30 days' },
  { id: 'unverified', label: 'Email not verified', hint: 'never confirmed the address' },
  { id: 'custom', label: 'Specific addresses', hint: `up to ${MAX_CUSTOM_RECIPIENTS}` },
];
const SEGMENT_IDS = new Set(SEGMENTS.map(s => s.id));

/** Addresses typed by hand (comma, semicolon, space or line separated) → { emails, invalid }. */
export function parseEmailList(text) {
  const parts = String(text || '').split(/[\s,;]+/).map(s => s.trim().replace(/^<|>$/g, '')).filter(Boolean);
  const emails = [];
  const invalid = [];
  const seen = new Set();
  for (const p of parts) {
    if (!isEmail(p)) { invalid.push(p); continue; }
    const e = p.toLowerCase();
    if (!seen.has(e)) { seen.add(e); emails.push(e); }
  }
  return { emails, invalid };
}

/**
 * Recipients of an email to accounts → { recipients: [{ email, userId }],
 * suppressed, error? }. suppressed: addresses that unsubscribed from
 * announcements (left out of segments; a 'custom' list is a direct message
 * and goes to everyone typed).
 */
export function pickAudience({ users = [], profiles = [], segment, emails = '', suppressed = new Set(), now = Date.now() } = {}) {
  if (!SEGMENT_IDS.has(segment)) return { error: 'Unknown audience', recipients: [], suppressed: 0 };
  if (segment === 'custom') {
    const { emails: list, invalid } = parseEmailList(emails);
    if (invalid.length) return { error: `Not an email address: ${invalid.slice(0, 3).join(', ')}`, recipients: [], suppressed: 0 };
    if (!list.length) return { error: 'Type at least one address', recipients: [], suppressed: 0 };
    if (list.length > MAX_CUSTOM_RECIPIENTS) return { error: `At most ${MAX_CUSTOM_RECIPIENTS} addresses`, recipients: [], suppressed: 0 };
    const byEmail = new Map(users.filter(u => u.email).map(u => [u.email.toLowerCase(), u.id]));
    return { recipients: list.map(e => ({ email: e, userId: byEmail.get(e) || null })), suppressed: 0 };
  }
  const byId = new Map(profiles.map(p => [p.id, p]));
  const match = (u) => {
    const verified = isVerified(u);
    if (segment === 'unverified') return !verified;
    if (!verified) return false;
    const src = planSource(byId.get(u.id), now);
    switch (segment) {
      case 'free': return !src;
      case 'pro': return !!src;
      case 'paying': return src === 'stripe';
      case 'manual': return src === 'manual';
      case 'new30': return Date.parse(u.created_at || '') >= now - 30 * DAY;
      case 'inactive30': {
        const last = Date.parse(u.last_sign_in_at || '');
        return !Number.isFinite(last) || last < now - 30 * DAY;
      }
      default: return true;   // verified
    }
  };
  const seen = new Set();
  const recipients = [];
  let dropped = 0;
  for (const u of users) {
    if (!u.email || !isEmail(u.email) || !match(u)) continue;
    const e = u.email.toLowerCase();
    if (seen.has(e)) continue;
    seen.add(e);
    if (suppressed.has(e)) { dropped++; continue; }
    recipients.push({ email: e, userId: u.id });
  }
  return { recipients, suppressed: dropped };
}

/** Subject and body of an email from the panel → { subject, body } or { error }. */
export function validateMessage(input = {}) {
  const subject = oneLine(input.subject, 150);
  const body = multiLine(input.body, 20_000);
  if (!subject) return { error: 'The email needs a subject' };
  if (!body) return { error: 'The email needs a text' };
  return { subject, body };
}

// ── Newsletter ──────────────────────────────────────────────────────────────

function mondayOf(t) {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
}

/**
 * Newsletter figures: by status, joined in the last 30 days vs the 30 before,
 * and per Monday-based week: joined, left, and the size at the end of the week.
 */
export function newsletterSummary(rows = [], { now = Date.now(), weeks = 26 } = {}) {
  const count = (s) => rows.filter(r => (r.status || 'active') === s).length;
  const joined = (r) => Date.parse(r.subscribed_at || '');
  const left = (r) => (r.status === 'unsubscribed' ? Date.parse(r.unsubscribed_at || '') : NaN);
  const thisWeek = mondayOf(now);
  const keys = Array.from({ length: weeks }, (_, i) => thisWeek - (weeks - 1 - i) * 7 * DAY);
  const byWeek = keys.map(k => {
    const end = k + 7 * DAY;
    return {
      week: new Date(k).toISOString().slice(0, 10),
      joined: rows.filter(r => joined(r) >= k && joined(r) < end).length,
      left: rows.filter(r => left(r) >= k && left(r) < end).length,
      // Subscribed (any status but left) at the end of the week; pending ones count once they joined
      size: rows.filter(r => joined(r) < end && (r.status === 'pending' ? false : !(left(r) < end))).length,
    };
  });
  const inLast = (t0, t1) => rows.filter(r => joined(r) >= t0 && joined(r) < t1).length;
  return {
    total: rows.length,
    active: count('active'),
    pending: count('pending'),
    unsubscribed: count('unsubscribed'),
    joined30d: inLast(now - 30 * DAY, now + 1),
    joinedPrev30d: inLast(now - 60 * DAY, now - 30 * DAY),
    left30d: rows.filter(r => left(r) >= now - 30 * DAY).length,
    byWeek,
  };
}

// ── Feedback ────────────────────────────────────────────────────────────────

export const FEEDBACK_KINDS = ['bug', 'idea', 'praise', 'other'];
export const FEEDBACK_STATUSES = ['new', 'in_progress', 'done', 'archived'];

/** What the site sends to POST /api/feedback → { feedback } or { error }. */
export function validateFeedback(input = {}) {
  const message = multiLine(input.message, 2000);
  if (message.length < 3) return { error: 'Please write a few words' };
  const kind = FEEDBACK_KINDS.includes(input.kind) ? input.kind : 'other';
  let rating = null;
  if (input.rating != null && input.rating !== '') {
    rating = Number(input.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { error: 'Rating must be 1 to 5' };
  }
  const email = oneLine(input.email, 254);
  if (email && !isEmail(email)) return { error: 'That email address does not look right' };
  // Only the path of the page, never a full URL with someone's query string
  let page = oneLine(input.page, 300);
  try { if (page) page = new URL(page, 'https://livewar3d.com').pathname.slice(0, 200); } catch { page = ''; }
  return { feedback: { kind, rating, message, email: email ? email.toLowerCase() : null, page: page || null } };
}

/** Admin change to a feedback row → { fields } or { error }. */
export function validateFeedbackUpdate(input = {}) {
  const fields = {};
  if (input.status !== undefined) {
    if (!FEEDBACK_STATUSES.includes(input.status)) return { error: `status must be one of ${FEEDBACK_STATUSES.join(', ')}` };
    fields.status = input.status;
  }
  if (input.adminNote !== undefined) fields.admin_note = multiLine(input.adminNote, 2000) || null;
  if (!Object.keys(fields).length) return { error: 'Nothing to change' };
  return { fields };
}

/** Counts by status and kind, average rating, last 30 days, per week. */
export function feedbackSummary(rows = [], { now = Date.now(), weeks = 12 } = {}) {
  const by = (k, list) => Object.fromEntries(list.map(v => [v, rows.filter(r => r[k] === v).length]));
  const rated = rows.filter(r => Number.isInteger(r.rating));
  const thisWeek = mondayOf(now);
  const keys = Array.from({ length: weeks }, (_, i) => thisWeek - (weeks - 1 - i) * 7 * DAY);
  const at = (r) => Date.parse(r.created_at || '');
  return {
    total: rows.length,
    byStatus: by('status', FEEDBACK_STATUSES),
    byKind: by('kind', FEEDBACK_KINDS),
    ratings: rated.length,
    avgRating: rated.length ? Math.round((rated.reduce((t, r) => t + r.rating, 0) / rated.length) * 10) / 10 : null,
    ratingCounts: [1, 2, 3, 4, 5].map(n => rated.filter(r => r.rating === n).length),
    last30d: rows.filter(r => at(r) >= now - 30 * DAY).length,
    byWeek: keys.map(k => ({ week: new Date(k).toISOString().slice(0, 10), count: rows.filter(r => at(r) >= k && at(r) < k + 7 * DAY).length })),
  };
}
