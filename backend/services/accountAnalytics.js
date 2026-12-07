/**
 * accountAnalytics.js — the Analytics tab: how accounts grow, come back,
 * become paying customers and stay. Built from Supabase users/profiles and
 * Stripe subscriptions (website visits are the Traffic tab, from GA4).
 * Pure function over plain rows, tested without either service.
 */

import { COUNTS_AS_SUBSCRIBER, endOf, payingAt, mainCurrency, monthlyValue, lastMonths, dayRange } from './adminStats.js';
import { planSource } from './plan.js';

const DAY = 86400_000;
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const isVerified = (u) => !!(u.email_confirmed_at || u.confirmed_at);
const dayKey = (t) => new Date(t).toISOString().slice(0, 10);

function median(values) {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * days: the period for sign-ups per day and the period comparison.
 *   signups      per day in the period (new, of which verified)
 *   totals       sign-ups this period and the one before, verified share, by method
 *   active       accounts whose last login is within 1 / 7 / 30 days, never logged in
 *   conversion   accounts that ever subscribed (matched by email), those that
 *                signed up this period, days from sign-up to first subscription
 *   cohorts      per sign-up month: verified, ever subscribed, paying today, active in 30 days
 *   churn        per month: paying at the start, ended, rate; average, lifetime, value per customer
 */
export function accountAnalytics({ users = [], profiles = [], subscriptions = [], now = Date.now(), days = 90, cohortMonths = 12 } = {}) {
  const start = Date.parse(`${dayKey(now - (days - 1) * DAY)}T00:00:00Z`);
  const prevStart = start - days * DAY;
  const created = (u) => Date.parse(u.created_at || '');
  const byId = new Map(profiles.map(p => [p.id, p]));

  // ── Sign-ups per day ──
  const perDay = new Map(dayRange(start, now).map(d => [d, { day: d, signups: 0, verified: 0 }]));
  let inPeriod = 0, prevPeriod = 0, verifiedInPeriod = 0;
  const providers = {};
  for (const u of users) {
    const t = created(u);
    if (!Number.isFinite(t)) continue;
    if (t >= start && t <= now) {
      inPeriod++;
      if (isVerified(u)) verifiedInPeriod++;
      const p = u.provider || 'email';
      providers[p] = (providers[p] || 0) + 1;
      const d = perDay.get(dayKey(t));
      if (d) { d.signups++; if (isVerified(u)) d.verified++; }
    } else if (t >= prevStart && t < start) prevPeriod++;
  }

  // ── Coming back: last login ──
  const lastLogin = (u) => Date.parse(u.last_sign_in_at || '');
  const within = (d) => users.filter(u => lastLogin(u) >= now - d * DAY).length;

  // ── Becoming a customer: first subscription per email ──
  const subs = subscriptions.filter(s => COUNTS_AS_SUBSCRIBER.has(s.status));
  const firstSub = new Map();
  for (const s of subs) {
    const e = (s.email || '').toLowerCase();
    const t = Date.parse(s.created || '');
    if (!e || !Number.isFinite(t)) continue;
    if (!firstSub.has(e) || t < firstSub.get(e)) firstSub.set(e, t);
  }
  const subscribedAt = (u) => (u.email ? firstSub.get(u.email.toLowerCase()) : undefined);
  const converted = users.filter(u => subscribedAt(u) != null);
  const daysToConvert = converted
    .map(u => (subscribedAt(u) - created(u)) / DAY)
    .filter(d => Number.isFinite(d) && d >= -1)
    .map(d => Math.max(0, d));
  const periodUsers = users.filter(u => created(u) >= start && created(u) <= now);
  const periodConverted = periodUsers.filter(u => subscribedAt(u) != null).length;

  // ── Cohorts by sign-up month ──
  const months = lastMonths(now, cohortMonths);
  const payingEmails = new Set(subs.filter(s => payingAt(s, now) && s.email).map(s => s.email.toLowerCase()));
  const cohorts = months.map(m => {
    const list = users.filter(u => (u.created_at || '').slice(0, 7) === m);
    const n = list.length;
    return {
      month: m,
      accounts: n,
      verifiedPct: pct(list.filter(isVerified).length, n),
      subscribedPct: pct(list.filter(u => subscribedAt(u) != null).length, n),
      payingNowPct: pct(list.filter(u => u.email && payingEmails.has(u.email.toLowerCase())).length, n),
      proNowPct: pct(list.filter(u => planSource(byId.get(u.id), now)).length, n),
      active30Pct: pct(list.filter(u => lastLogin(u) >= now - 30 * DAY).length, n),
    };
  });

  // ── Staying: cancellations per month ──
  const currency = mainCurrency(subs);
  const churn = months.map(m => {
    const s0 = Date.parse(`${m}-01T00:00:00Z`);
    const d = new Date(s0);
    const s1 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    const payingStart = subs.filter(s => payingAt(s, s0 - 1)).length;
    const ended = subs.filter(s => { const e = Date.parse(endOf(s) || ''); return e >= s0 && e < Math.min(s1, now + 1); }).length;
    return { month: m, complete: s1 <= now, payingStart, ended, ratePct: pct(ended, payingStart) };
  });
  const recent = churn.filter(c => c.complete).slice(-6);
  const base = recent.reduce((t, c) => t + c.payingStart, 0);
  const avgChurnPct = base ? Math.round((recent.reduce((t, c) => t + c.ended, 0) / base) * 1000) / 10 : null;
  const paying = subs.filter(s => payingAt(s, now) && (!s.currency || s.currency === currency));
  const arpu = paying.length ? paying.reduce((t, s) => t + monthlyValue(s), 0) / paying.length : null;
  const lifetimeMonths = avgChurnPct ? Math.round((100 / avgChurnPct) * 10) / 10 : null;
  const planMix = {};
  for (const s of paying) planMix[s.interval || 'other'] = (planMix[s.interval || 'other'] || 0) + 1;
  const ended = subs.filter(s => endOf(s));
  const tenureDays = ended
    .map(s => (Date.parse(endOf(s)) - Date.parse(s.created)) / DAY)
    .filter(d => Number.isFinite(d) && d >= 0);

  return {
    generatedAt: new Date(now).toISOString(),
    days,
    from: dayKey(start),
    to: dayKey(now),
    signups: [...perDay.values()],
    totals: {
      accounts: users.length,
      verified: users.filter(isVerified).length,
      signups: inPeriod,
      signupsPrev: prevPeriod,
      verifiedPct: pct(verifiedInPeriod, inPeriod),
      providers,
    },
    active: {
      d1: within(1), d7: within(7), d30: within(30),
      never: users.filter(u => !Number.isFinite(lastLogin(u))).length,
      dormant90: users.filter(u => Number.isFinite(lastLogin(u)) && lastLogin(u) < now - 90 * DAY).length,
    },
    conversion: {
      everSubscribed: converted.length,
      everSubscribedPct: pct(converted.length, users.length),
      payingNow: users.filter(u => u.email && payingEmails.has(u.email.toLowerCase())).length,
      periodSignups: periodUsers.length,
      periodConverted,
      periodConvertedPct: pct(periodConverted, periodUsers.length),
      medianDaysToSubscribe: daysToConvert.length ? Math.round(median(daysToConvert) * 10) / 10 : null,
      sameDayPct: pct(daysToConvert.filter(d => d < 1).length, daysToConvert.length),
      subscribersWithoutAccount: (() => {
        const accountEmails = new Set(users.filter(u => u.email).map(u => u.email.toLowerCase()));
        return [...firstSub.keys()].filter(e => !accountEmails.has(e)).length;
      })(),
    },
    cohorts,
    retention: {
      currency,
      churn,
      avgChurnPct,
      lifetimeMonths,
      arpu: arpu != null ? Math.round(arpu * 100) / 100 : null,
      ltv: arpu != null && lifetimeMonths ? Math.round(arpu * lifetimeMonths * 100) / 100 : null,
      planMix,
      medianTenureDays: tenureDays.length ? Math.round(median(tenureDays)) : null,
      ended: ended.length,
    },
  };
}
