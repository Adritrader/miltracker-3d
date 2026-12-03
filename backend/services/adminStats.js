/**
 * adminStats.js — figures for the admin panel (/admin), computed from plain
 * rows (Stripe subscriptions/invoices, Supabase users/profiles) so they can be
 * tested without either service.
 */

import { planSource } from './plan.js';

const DAY = 86400_000;
const PAID = new Set(['active', 'trialing', 'past_due']);
const round2 = (x) => Math.round(x * 100) / 100;
const monthKey = (iso) => String(iso).slice(0, 7);

/** Monthly value of a subscription's price (annual ÷ 12, etc.). */
export function monthlyValue(sub) {
  const amount = Number(sub?.amount) || 0;
  const n = Number(sub?.intervalCount) || 1;
  switch (sub?.interval) {
    case 'year':  return amount / (12 * n);
    case 'month': return amount / n;
    case 'week':  return (amount * 52) / (12 * n);
    case 'day':   return (amount * 365) / (12 * n);
    default:      return 0;
  }
}

/** 'YYYY-MM' of the last `count` months, oldest first, current month last. */
export function lastMonths(now, count) {
  const d = new Date(now);
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    out.push(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  }
  return out;
}

/** First instant of the oldest month in lastMonths(now, count). */
export function monthsAgoStart(now, count) {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (count - 1), 1));
}

function mainCurrency(rows) {
  const counts = new Map();
  for (const r of rows) if (r.currency) counts.set(r.currency, (counts.get(r.currency) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'usd';
}

/**
 * Revenue figures. MRR counts active and past_due subscriptions at their list
 * price (annual ÷ 12); trials are left out. Monthly revenue is what invoices
 * actually charged, minus refunds. Amounts in another currency than the main
 * one are left out and listed in otherCurrencies.
 */
export function revenueSummary({ subscriptions = [], invoices = [], refunds = [], now = Date.now(), months = 12 } = {}) {
  const currency = mainCurrency([...subscriptions, ...invoices]);
  const same = (r) => !r.currency || r.currency === currency;
  const otherCurrencies = [...new Set([...subscriptions, ...invoices, ...refunds]
    .map(r => r.currency).filter(c => c && c !== currency))];

  const counting = subscriptions.filter(s => (s.status === 'active' || s.status === 'past_due') && same(s));
  const mrr = counting.reduce((t, s) => t + monthlyValue(s), 0);
  const byInterval = {};
  for (const s of counting) {
    const k = s.interval || 'other';
    byInterval[k] = (byInterval[k] || 0) + 1;
  }

  const renewalsNext30d = subscriptions
    .filter(s => PAID.has(s.status) && !s.cancelAtPeriodEnd && s.periodEnd)
    .filter(s => { const t = Date.parse(s.periodEnd); return t >= now && t <= now + 30 * DAY; })
    .map(s => ({ email: s.email, amount: s.amount, currency: s.currency, interval: s.interval, date: s.periodEnd }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const churned30d = subscriptions.filter(s => {
    if (s.status !== 'canceled') return false;
    const t = Date.parse(s.endedAt || s.canceledAt || '');
    return Number.isFinite(t) && t >= now - 30 * DAY;
  }).length;

  const keys = lastMonths(now, months);
  const byMonth = new Map(keys.map(k => [k, { month: k, gross: 0, refunds: 0, payments: 0 }]));
  for (const inv of invoices) {
    if (!same(inv) || !inv.paidAt) continue;
    const m = byMonth.get(monthKey(inv.paidAt));
    if (m) { m.gross += Number(inv.amount) || 0; m.payments++; }
  }
  for (const r of refunds) {
    if (!same(r) || !r.created) continue;
    const m = byMonth.get(monthKey(r.created));
    if (m) m.refunds += Number(r.amount) || 0;
  }
  const revenueByMonth = [...byMonth.values()].map(m => ({
    ...m, gross: round2(m.gross), refunds: round2(m.refunds), net: round2(m.gross - m.refunds),
  }));
  const paidSince = (t0) => round2(invoices
    .filter(i => same(i) && Date.parse(i.paidAt) >= t0)
    .reduce((t, i) => t + (Number(i.amount) || 0), 0));

  return {
    currency,
    otherCurrencies,
    mrr: round2(mrr),
    arr: round2(mrr * 12),
    activeSubscriptions: counting.length,
    byInterval,
    pastDue: subscriptions.filter(s => s.status === 'past_due').length,
    cancelling: subscriptions.filter(s => PAID.has(s.status) && s.cancelAtPeriodEnd).length,
    churned30d,
    renewalsNext30d,
    revenueByMonth,
    last30dGross: paidSince(now - 30 * DAY),
    windowGross: round2(revenueByMonth.reduce((t, m) => t + m.gross, 0)),
    windowNet: round2(revenueByMonth.reduce((t, m) => t + m.net, 0)),
  };
}

/** Monday 00:00 UTC of the week containing t. */
function weekStart(t) {
  const d = new Date(t);
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday);
}

const isVerified = (u) => !!(u.email_confirmed_at || u.confirmed_at);

/** Account figures and sign-ups per week (Monday-based, UTC). */
export function userSummary({ users = [], profiles = [], now = Date.now(), weeks = 12 } = {}) {
  const byId = new Map(profiles.map(p => [p.id, p]));
  const thisWeek = weekStart(now);
  const keys = Array.from({ length: weeks }, (_, i) => thisWeek - (weeks - 1 - i) * 7 * DAY);
  const perWeek = new Map(keys.map(k => [k, 0]));
  let verified = 0, proStripe = 0, proManual = 0, signups7d = 0, signedIn7d = 0;
  for (const u of users) {
    if (isVerified(u)) verified++;
    const src = planSource(byId.get(u.id), now);
    if (src === 'stripe') proStripe++;
    else if (src === 'manual') proManual++;
    const created = Date.parse(u.created_at || '');
    if (Number.isFinite(created)) {
      if (created >= now - 7 * DAY) signups7d++;
      const w = weekStart(created);
      if (perWeek.has(w)) perWeek.set(w, perWeek.get(w) + 1);
    }
    const last = Date.parse(u.last_sign_in_at || '');
    if (Number.isFinite(last) && last >= now - 7 * DAY) signedIn7d++;
  }
  return {
    total: users.length,
    verified,
    pro: proStripe + proManual,
    proStripe,
    proManual,
    signups7d,
    signedIn7d,
    signupsByWeek: keys.map(k => ({ week: new Date(k).toISOString().slice(0, 10), count: perWeek.get(k) })),
  };
}

/** One row per account for the users table, newest first, filtered by email. */
export function userRows({ users = [], profiles = [], query = '', now = Date.now(), limit = 500, isAdmin = () => false } = {}) {
  const byId = new Map(profiles.map(p => [p.id, p]));
  const q = String(query || '').trim().toLowerCase();
  const rows = users
    .filter(u => !q || (u.email || '').toLowerCase().includes(q) || u.id === q)
    .map(u => {
      const p = byId.get(u.id);
      const source = planSource(p, now);
      return {
        id: u.id,
        email: u.email || null,
        createdAt: u.created_at || null,
        lastSignInAt: u.last_sign_in_at || null,
        verified: isVerified(u),
        provider: u.provider || null,
        admin: isAdmin(u.email),
        plan: source ? 'pro' : 'free',
        source,                                   // 'stripe' | 'manual' | null
        status: p?.subscription_status || null,
        expiresAt: p?.plan_expires_at || null,
      };
    })
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return { total: rows.length, rows: rows.slice(0, limit) };
}

/** Body of POST /api/admin/users/:id/pro → { action, days } or { error }. */
export function parseProChange(body = {}) {
  const action = body?.action;
  if (action === 'revoke') return { action };
  if (action !== 'grant') return { error: 'action must be "grant" or "revoke"' };
  if (body.days == null) return { action, days: null };
  const days = Number(body.days);
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    return { error: 'days must be a whole number from 1 to 3650, or null for no end date' };
  }
  return { action, days };
}

// ── Finance ─────────────────────────────────────────────────────────────────
const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
const COUNTS_AS_SUBSCRIBER = new Set(['active', 'trialing', 'past_due', 'unpaid', 'canceled']);

/** 'YYYY-MM-DD' of every UTC day from the day of `start` to the day of `end`. */
export function dayRange(start, end) {
  const out = [];
  const d = new Date(dayKey(start) + 'T00:00:00Z');
  const last = dayKey(end);
  while (out.length < 4000) {
    const k = dayKey(d);
    out.push(k);
    if (k >= last) break;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/**
 * Money and subscriptions per UTC day, from Stripe balance transactions (what
 * actually reaches the balance, after Stripe's fees) and subscriptions.
 *   gross     charges
 *   fees      Stripe's fee on each charge + Stripe's own invoices (Billing, Tax)
 *   refunds   money returned; disputes: chargebacks
 *   other     anything else that moved the balance (adjustments…)
 *   net       what is left: gross − fees − refunds − disputes + other
 *   activeSubs paying subscriptions at the end of the day
 * The client groups days into weeks or months.
 */
export function financeSummary({ transactions = [], subscriptions = [], start, now = Date.now() } = {}) {
  const currency = mainCurrency(transactions);
  const otherCurrencies = [...new Set(transactions.map(t => t.currency).filter(c => c && c !== currency))];
  const keys = dayRange(start, now);
  const byDay = new Map(keys.map(k => [k, {
    day: k, gross: 0, fees: 0, refunds: 0, disputes: 0, other: 0, net: 0, payments: 0,
    newSubs: 0, cancellations: 0, activeSubs: 0,
  }]));

  for (const t of transactions) {
    if (t.currency && t.currency !== currency) continue;
    const d = byDay.get(dayKey(t.created));
    if (!d) continue;
    const amount = Number(t.amount) || 0;
    const fee = Number(t.fee) || 0;
    d.net += Number(t.net) || 0;
    d.fees += fee;
    switch (t.category) {
      case 'charge': case 'payment':
        d.gross += amount; d.payments++; break;
      case 'refund': case 'payment_refund': case 'partial_capture_reversal': case 'refund_failure':
        d.refunds -= amount; break;
      case 'dispute': case 'dispute_reversal':
        d.disputes -= amount; break;
      case 'fee': case 'stripe_fee': case 'tax':
        d.fees -= amount; break;
      default:
        d.other += amount;
    }
  }

  // Subscriptions: new / cancelled per day, and how many were paying each day
  const subs = subscriptions.filter(s => COUNTS_AS_SUBSCRIBER.has(s.status) && s.created);
  for (const s of subs) {
    const created = byDay.get(dayKey(s.created));
    if (created) created.newSubs++;
    const endIso = s.endedAt || (s.status === 'canceled' ? s.canceledAt : null);
    if (endIso) {
      const ended = byDay.get(dayKey(endIso));
      if (ended) ended.cancellations++;
    }
  }
  for (const d of byDay.values()) {
    const endOfDay = Date.parse(d.day + 'T23:59:59.999Z');
    d.activeSubs = subs.filter(s => {
      if (Date.parse(s.created) > endOfDay) return false;
      const endIso = s.endedAt || (s.status === 'canceled' ? s.canceledAt : null);
      return !endIso || Date.parse(endIso) > endOfDay;
    }).length;
  }

  const days = [...byDay.values()].map(d => ({
    ...d,
    gross: round2(d.gross), fees: round2(d.fees), refunds: round2(d.refunds),
    disputes: round2(d.disputes), other: round2(d.other), net: round2(d.net),
  }));
  const sum = (k) => round2(days.reduce((t, d) => t + d[k], 0));
  const totals = {
    gross: sum('gross'), fees: sum('fees'), refunds: sum('refunds'), disputes: sum('disputes'),
    other: sum('other'), net: sum('net'), payments: days.reduce((t, d) => t + d.payments, 0),
    newSubs: days.reduce((t, d) => t + d.newSubs, 0), cancellations: days.reduce((t, d) => t + d.cancellations, 0),
  };
  return {
    currency,
    otherCurrencies,
    from: keys[0],
    to: keys[keys.length - 1],
    days,
    totals,
    averages: {
      netPerDay: round2(totals.net / Math.max(1, days.length)),
      payment: totals.payments ? round2(totals.gross / totals.payments) : 0,
      feeRate: totals.gross ? Math.round((totals.fees / totals.gross) * 1000) / 10 : 0,   // % of gross
    },
  };
}
