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

// Statuses of a subscription that was (or still is) paid for; incomplete and
// abandoned checkouts never were
export const COUNTS_AS_SUBSCRIBER = new Set(['active', 'trialing', 'past_due', 'unpaid', 'canceled']);
export const endOf = (s) => s.endedAt || (s.status === 'canceled' ? s.canceledAt : null);

/**
 * Was the subscription paying at instant t? Active and past-due ones from
 * their start; ended ones from their start until they ended. Trials, unpaid
 * and incomplete ones do not count, as in the MRR.
 */
export function payingAt(s, t) {
  const start = Date.parse(s.created || '');
  if (Number.isFinite(start) && start > t) return false;
  if (s.status === 'active' || s.status === 'past_due') return true;
  if (s.status !== 'canceled') return false;
  const end = Date.parse(endOf(s) || '');
  return Number.isFinite(end) && end > t;
}

export function mainCurrency(rows) {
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
  const paidIn = (t0, t1 = Infinity) => invoices.filter(i => {
    const t = Date.parse(i.paidAt);
    return same(i) && t >= t0 && t < t1;
  });
  const total = (list) => round2(list.reduce((t, i) => t + (Number(i.amount) || 0), 0));

  // MRR and paying subscriptions at an instant, at today's list prices
  const sameSubs = subscriptions.filter(same);
  const mrrAt = (t) => {
    const paying = sameSubs.filter(s => payingAt(s, t));
    return { mrr: round2(paying.reduce((x, s) => x + monthlyValue(s), 0)), subscriptions: paying.length };
  };
  const monthEnd = (k) => Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)), 1) - 1;
  const mrrByMonth = keys.map(k => ({ month: k, ...mrrAt(Math.min(now, monthEnd(k))) }));
  const before = mrrAt(now - 30 * DAY);
  const newSubs30d = subscriptions.filter(s => {
    const t = Date.parse(s.created || '');
    return COUNTS_AS_SUBSCRIBER.has(s.status) && t >= now - 30 * DAY && t <= now;
  }).length;

  return {
    currency,
    otherCurrencies,
    mrr: round2(mrr),
    arr: round2(mrr * 12),
    arpu: counting.length ? round2(mrr / counting.length) : 0,
    mrr30dAgo: before.mrr,
    activeSubscriptions30dAgo: before.subscriptions,
    newSubs30d,
    mrrByMonth,
    activeSubscriptions: counting.length,
    byInterval,
    pastDue: subscriptions.filter(s => s.status === 'past_due').length,
    cancelling: subscriptions.filter(s => PAID.has(s.status) && s.cancelAtPeriodEnd).length,
    churned30d,
    renewalsNext30d,
    revenueByMonth,
    last30dGross: total(paidIn(now - 30 * DAY)),
    last30dPayments: paidIn(now - 30 * DAY).length,
    prev30dGross: total(paidIn(now - 60 * DAY, now - 30 * DAY)),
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
  let verified = 0, proStripe = 0, proManual = 0, signups7d = 0, signupsPrev7d = 0, signedIn7d = 0;
  for (const u of users) {
    if (isVerified(u)) verified++;
    const src = planSource(byId.get(u.id), now);
    if (src === 'stripe') proStripe++;
    else if (src === 'manual') proManual++;
    const created = Date.parse(u.created_at || '');
    if (Number.isFinite(created)) {
      if (created >= now - 7 * DAY) signups7d++;
      else if (created >= now - 14 * DAY) signupsPrev7d++;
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
    signupsPrev7d,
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

// ── Overview: what needs a look, and what happened lately ───────────────────

/**
 * Things the owner may have to act on. Account checks need the user list;
 * pass users: null when it could not be loaded and they are left out.
 *   pastDue               renewal payment failing (Stripe retries)
 *   cancelling            paid until the period ends, then stops
 *   payingWithoutAccount  pays, but no account with that email (cannot use Pro)
 *   payingWithoutPro      pays, has an account, Pro not on it yet (restored at login)
 *   unverified            accounts from the last 30 days (older than 1 h) whose email is not confirmed
 *   manualProEnding       Pro given by hand that ends within 7 days
 */
export function attentionItems({ subscriptions = [], users = null, profiles = [], now = Date.now() } = {}) {
  const paying = subscriptions.filter(s => PAID.has(s.status));
  const who = (s) => ({ email: s.email || null, date: s.periodEnd || null });
  const byDate = (a, b) => String(a.date || '').localeCompare(String(b.date || ''));
  const out = {
    pastDue: paying.filter(s => s.status === 'past_due').map(who).sort(byDate),
    cancelling: paying.filter(s => s.cancelAtPeriodEnd).map(who).sort(byDate),
  };
  if (!users) return out;

  const byEmail = new Map(users.filter(u => u.email).map(u => [u.email.toLowerCase(), u]));
  const profileById = new Map(profiles.map(p => [p.id, p]));
  out.payingWithoutAccount = [];
  out.payingWithoutPro = [];
  for (const s of paying) {
    const u = s.email ? byEmail.get(s.email.toLowerCase()) : null;
    if (!u) out.payingWithoutAccount.push(who(s));
    else if (!planSource(profileById.get(u.id), now)) out.payingWithoutPro.push(who(s));
  }
  out.unverified = users.filter(u => {
    const t = Date.parse(u.created_at || '');
    return !isVerified(u) && t >= now - 30 * DAY && t <= now - 3600_000;
  }).length;
  const userById = new Map(users.map(u => [u.id, u]));
  out.manualProEnding = profiles
    .filter(p => planSource(p, now) === 'manual' && p.plan_expires_at)
    .filter(p => { const t = Date.parse(p.plan_expires_at); return t >= now && t <= now + 7 * DAY; })
    .map(p => ({ email: userById.get(p.id)?.email || null, date: p.plan_expires_at }))
    .sort(byDate);
  return out;
}

/**
 * The latest events, newest first: sign-ups, new subscriptions, renewal
 * payments, cancellations (asked for, and ended) and refunds. A
 * subscription's first payment is part of its 'subscribed' event.
 */
export function activityFeed({ users = [], subscriptions = [], invoices = [], refunds = [], now = Date.now(), days = 30, limit = 20 } = {}) {
  const since = now - days * DAY;
  const out = [];
  const add = (at, kind, fields) => {
    const t = Date.parse(at || '');
    if (Number.isFinite(t) && t >= since && t <= now + 60_000) out.push({ at: new Date(t).toISOString(), kind, ...fields });
  };
  for (const u of users || []) {
    add(u.created_at, 'signup', { email: u.email || null, verified: isVerified(u), provider: u.provider || null });
  }
  const subById = new Map();
  for (const s of subscriptions) {
    if (!COUNTS_AS_SUBSCRIBER.has(s.status)) continue;
    subById.set(s.subscriptionId, s);
    const plan = { email: s.email || null, amount: s.amount, currency: s.currency, interval: s.interval };
    add(s.created, 'subscribed', plan);
    const end = endOf(s);
    if (end) add(end, 'ended', plan);
    else if (s.cancelAtPeriodEnd && s.canceledAt) add(s.canceledAt, 'cancelling', { ...plan, until: s.periodEnd || null });
  }
  for (const inv of invoices) {
    const s = subById.get(inv.subscriptionId);
    if (s && Math.abs(Date.parse(inv.paidAt) - Date.parse(s.created)) < DAY) continue;
    add(inv.paidAt, 'payment', { email: inv.email || s?.email || null, amount: inv.amount, currency: inv.currency, interval: s?.interval || null });
  }
  for (const r of refunds) add(r.created, 'refund', { amount: r.amount, currency: r.currency });
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

// ── Finance ─────────────────────────────────────────────────────────────────
const dayKey = (t) => new Date(t).toISOString().slice(0, 10);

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
