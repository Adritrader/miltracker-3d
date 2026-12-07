/**
 * accounting.js — the admin panel's books (Accounting tab) and the starting
 * figures of its projections (Projections tab).
 *   income    Stripe balance transactions: charged, Stripe's fees, refunds, net
 *   expenses  entered by hand (table `expenses`), once / monthly / yearly
 *   profit    net income − expenses, per month (the page groups quarters and years)
 * Pure functions over plain rows, so they are tested without Stripe or Supabase.
 */

import {
  COUNTS_AS_SUBSCRIBER, endOf, payingAt, mainCurrency, monthlyValue, lastMonths,
} from './adminStats.js';

const DAY = 86400_000;
const round2 = (x) => Math.round(x * 100) / 100;
const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const EXPENSE_CATEGORIES = ['hosting', 'software', 'data', 'ai', 'marketing', 'domain', 'services', 'hardware', 'taxes', 'other'];
export const RECURRING = ['once', 'monthly', 'yearly'];

const validDate = (s) => DATE.test(s) && dayKey(Date.parse(`${s}T00:00:00Z`)) === s;
const oneLine = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** Expense from the form → { expense } (columns of the `expenses` table) or { error }. */
export function validateExpense(input = {}) {
  const date = String(input.date || '').slice(0, 10);
  if (!validDate(date)) return { error: 'Date must be a real day, YYYY-MM-DD' };
  const vendor = oneLine(input.vendor, 80);
  if (!vendor) return { error: 'Who was paid? (vendor)' };
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) return { error: 'Amount must be a number above 0' };
  const currency = String(input.currency || 'eur').trim().toLowerCase();
  if (!/^[a-z]{3}$/.test(currency)) return { error: 'Currency must be a 3-letter code (eur, usd…)' };
  const recurring = RECURRING.includes(input.recurring) ? input.recurring : 'once';
  let endsOn = null;
  if (recurring !== 'once' && input.endsOn) {
    endsOn = String(input.endsOn).slice(0, 10);
    if (!validDate(endsOn)) return { error: 'End date must be a real day, YYYY-MM-DD' };
    if (endsOn < date) return { error: 'The end date is before the first payment' };
  }
  return {
    expense: {
      date, vendor, amount: round2(amount), currency, recurring, ends_on: endsOn,
      category: EXPENSE_CATEGORIES.includes(input.category) ? input.category : 'other',
      description: oneLine(input.description, 300) || null,
    },
  };
}

/** 'YYYY-MM-DD' plus n months, the day kept (or the month's last day). */
export function addMonths(date, n) {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7)) - 1;
  const d = Number(date.slice(8, 10));
  const lastDay = new Date(Date.UTC(y, m + n + 1, 0)).getUTCDate();
  return dayKey(Date.UTC(y, m + n, Math.min(d, lastDay)));
}

/** Every payment of each expense between two days (both included), oldest first. */
export function expandExpenses(expenses = [], from, to) {
  const out = [];
  for (const e of expenses) {
    if (!e?.date) continue;
    const step = e.recurring === 'monthly' ? 1 : e.recurring === 'yearly' ? 12 : 0;
    const last = e.ends_on && e.ends_on < to ? e.ends_on : to;
    for (let k = 0; k < 1200; k++) {
      const date = step ? addMonths(e.date, k * step) : e.date;
      if (date > last) break;
      if (date >= from) {
        out.push({
          date, expenseId: e.id ?? null, vendor: e.vendor, category: e.category || 'other',
          description: e.description || null, amount: Number(e.amount) || 0,
          currency: e.currency || 'eur', recurring: e.recurring || 'once',
        });
      }
      if (!step) break;
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Monthly cost of the recurring expenses running on `day` (yearly ÷ 12), per currency. */
export function recurringPerMonth(expenses = [], day) {
  const out = {};
  for (const e of expenses) {
    if (e.recurring === 'once' || !e.date || e.date > day || (e.ends_on && e.ends_on < day)) continue;
    const perMonth = e.recurring === 'yearly' ? Number(e.amount) / 12 : Number(e.amount);
    const c = e.currency || 'eur';
    out[c] = round2((out[c] || 0) + perMonth);
  }
  return out;
}

/** What a balance transaction is: charge, refund, dispute, fee or other. */
export function txKind(category) {
  switch (category) {
    case 'charge': case 'payment': return 'charge';
    case 'refund': case 'payment_refund': case 'partial_capture_reversal': case 'refund_failure': return 'refund';
    case 'dispute': case 'dispute_reversal': return 'dispute';
    case 'fee': case 'stripe_fee': case 'tax': return 'fee';
    default: return 'other';
  }
}

/** Totals of balance transactions in one currency (lifetime, a period…). */
export function balanceTotals(transactions = [], currency) {
  const t = { gross: 0, fees: 0, refunds: 0, disputes: 0, other: 0, net: 0, payments: 0, first: null, last: null };
  for (const x of transactions) {
    if (currency && x.currency && x.currency !== currency) continue;
    const amount = Number(x.amount) || 0;
    t.net += Number(x.net) || 0;
    t.fees += Number(x.fee) || 0;
    switch (txKind(x.category)) {
      case 'charge': t.gross += amount; t.payments++; break;
      case 'refund': t.refunds -= amount; break;
      case 'dispute': t.disputes -= amount; break;
      case 'fee': t.fees -= amount; break;
      default: t.other += amount;
    }
    if (!t.first || x.created < t.first) t.first = x.created;
    if (!t.last || x.created > t.last) t.last = x.created;
  }
  for (const k of ['gross', 'fees', 'refunds', 'disputes', 'other', 'net']) t[k] = round2(t[k]);
  return t;
}

/** 'YYYY-MM' of every month from the month of `from` to the month of `to`. */
export function monthKeys(from, to) {
  const out = [];
  let k = from.slice(0, 7);
  const last = to.slice(0, 7);
  while (out.length < 600) {
    out.push(k);
    if (k >= last) break;
    k = addMonths(`${k}-01`, 1).slice(0, 7);
  }
  return out;
}

/**
 * Profit and loss between two days ('YYYY-MM-DD', both included; expenses
 * only up to `today`). Money in the currency Stripe pays out in; expenses in
 * another currency are listed apart and not added.
 */
export function accountingSummary({ transactions = [], expenses = [], from, to, now = Date.now() } = {}) {
  const today = dayKey(now);
  const end = to < today ? to : today;
  const currency = mainCurrency(transactions.length ? transactions : expenses);
  const inRange = transactions.filter(t => { const d = dayKey(Date.parse(t.created)); return d >= from && d <= to; });
  const lines = expandExpenses(expenses, from, end);
  const keys = monthKeys(from, to);
  const months = new Map(keys.map(k => [k, { month: k, gross: 0, fees: 0, refunds: 0, other: 0, net: 0, payments: 0, expenses: 0 }]));

  for (const t of inRange) {
    if (t.currency && t.currency !== currency) continue;
    const m = months.get(dayKey(Date.parse(t.created)).slice(0, 7));
    if (!m) continue;
    const amount = Number(t.amount) || 0;
    m.net += Number(t.net) || 0;
    m.fees += Number(t.fee) || 0;
    const kind = txKind(t.category);
    if (kind === 'charge') { m.gross += amount; m.payments++; }
    else if (kind === 'refund' || kind === 'dispute') m.refunds -= amount;
    else if (kind === 'fee') m.fees -= amount;
    else m.other += amount;
  }
  const byCategory = {};
  const otherCurrencies = {};
  for (const l of lines) {
    if (l.currency !== currency) { otherCurrencies[l.currency] = round2((otherCurrencies[l.currency] || 0) + l.amount); continue; }
    const m = months.get(l.date.slice(0, 7));
    if (m) m.expenses += l.amount;
    byCategory[l.category] = (byCategory[l.category] || 0) + l.amount;
  }
  const rows = [...months.values()].map(m => {
    const r = {
      ...m, gross: round2(m.gross), fees: round2(m.fees), refunds: round2(m.refunds), other: round2(m.other),
      net: round2(m.net), expenses: round2(m.expenses),
    };
    r.profit = round2(r.net - r.expenses);
    return r;
  });
  const sum = (k) => round2(rows.reduce((t, r) => t + r[k], 0));
  const totals = {
    gross: sum('gross'), fees: sum('fees'), refunds: sum('refunds'), other: sum('other'), net: sum('net'),
    expenses: sum('expenses'), profit: sum('profit'), payments: rows.reduce((t, r) => t + r.payments, 0),
  };
  totals.margin = totals.net > 0 ? Math.round((totals.profit / totals.net) * 1000) / 10 : null;
  return {
    currency,
    otherCurrencies: [...new Set(inRange.map(t => t.currency).filter(c => c && c !== currency))],
    from, to,
    months: rows,
    totals,
    byCategory: Object.entries(byCategory).map(([category, amount]) => ({ category, amount: round2(amount) })).sort((a, b) => b.amount - a.amount),
    expensesOtherCurrencies: Object.entries(otherCurrencies).map(([c, amount]) => ({ currency: c, amount })),
    expenseLines: lines,
  };
}

// ── Projections: where the business stands, and its recent pace ─────────────

/**
 * Starting figures for the Projections tab (the page runs the projection, so
 * its inputs can be changed live). Subscriptions in the price currency, at
 * today's list prices.
 *   now         paying subscriptions, MRR and revenue per subscriber today
 *   history     per month: paying at the start and end, started, ended, MRR at the end
 *   rates       cancellation rate and new subscriptions per month (last complete
 *               months), Stripe's fee as a % of what was charged (12 months)
 *   costs       recurring expenses running today, per month; average of all
 *               expenses over the last 6 complete months
 *   contracted  renewals already scheduled in the next 12 months if nobody cancels
 */
export function projectionBaseline({ subscriptions = [], transactions = [], expenses = [], now = Date.now(), months = 12 } = {}) {
  const counted = subscriptions.filter(s => COUNTS_AS_SUBSCRIBER.has(s.status));
  const currency = mainCurrency(counted.length ? counted : subscriptions);
  const subs = counted.filter(s => !s.currency || s.currency === currency);
  const paying = subs.filter(s => payingAt(s, now));
  const mrr = paying.reduce((t, s) => t + monthlyValue(s), 0);
  const byInterval = {};
  for (const s of paying) byInterval[s.interval || 'other'] = (byInterval[s.interval || 'other'] || 0) + 1;
  // No one paying yet: the average list price is the best guess per subscriber
  const listArpu = subs.length ? subs.reduce((t, s) => t + monthlyValue(s), 0) / subs.length : 0;

  const keys = lastMonths(now, months);
  const history = keys.map(k => {
    const start = Date.parse(`${k}-01T00:00:00Z`);
    const next = Date.parse(`${addMonths(`${k}-01`, 1)}T00:00:00Z`);
    const end = Math.min(now, next - 1);
    const atEnd = subs.filter(s => payingAt(s, end));
    return {
      month: k,
      complete: next <= now,
      payingStart: subs.filter(s => payingAt(s, start - 1)).length,
      paying: atEnd.length,
      mrr: round2(atEnd.reduce((t, s) => t + monthlyValue(s), 0)),
      started: subs.filter(s => { const c = Date.parse(s.created || ''); return c >= start && c <= end; }).length,
      ended: subs.filter(s => { const e = Date.parse(endOf(s) || ''); return e >= start && e <= end; }).length,
    };
  });
  const complete = history.filter(h => h.complete);
  const lastN = (n) => complete.slice(-n);
  const avg = (list, k) => (list.length ? list.reduce((t, h) => t + h[k], 0) / list.length : 0);
  const churnOver = (list) => {
    const base = list.reduce((t, h) => t + h.payingStart, 0);
    return base ? (list.reduce((t, h) => t + h.ended, 0) / base) * 100 : 0;
  };

  const yearAgo = now - 365 * DAY;
  const fees = balanceTotals(transactions.filter(t => Date.parse(t.created) >= yearAgo), mainCurrency(transactions));
  const feePct = fees.gross ? Math.round((fees.fees / fees.gross) * 1000) / 10 : 0;

  const today = dayKey(now);
  const recurring = recurringPerMonth(expenses, today);
  const sixStart = `${addMonths(`${keys[keys.length - 1]}-01`, -6)}`;
  const sixEnd = dayKey(Date.parse(`${keys[keys.length - 1]}-01T00:00:00Z`) - DAY);
  const recent = expandExpenses(expenses, sixStart, sixEnd).filter(l => l.currency === currency);

  // Renewals already scheduled (active, not cancelling), per month for 12 months
  const horizon = keys.map((k, i) => addMonths(`${keys[keys.length - 1]}-01`, i).slice(0, 7));
  const contracted = new Map(horizon.map(k => [k, { month: k, amount: 0, renewals: 0 }]));
  const until = addMonths(today, 12);
  for (const s of subs) {
    if (s.status !== 'active' || s.cancelAtPeriodEnd || !s.periodEnd) continue;
    const stepMonths = s.interval === 'year' ? 12 * (s.intervalCount || 1) : s.interval === 'month' ? (s.intervalCount || 1) : 0;
    if (!stepMonths) continue;
    const first = dayKey(Date.parse(s.periodEnd));
    for (let k = 0; k < 60; k++) {
      const d = addMonths(first, k * stepMonths);
      if (d > until) break;
      const m = contracted.get(d.slice(0, 7));
      if (m && d >= today) { m.amount += Number(s.amount) || 0; m.renewals++; }
    }
  }

  return {
    currency,
    generatedAt: new Date(now).toISOString(),
    startMonth: keys[keys.length - 1],
    now: {
      paying: paying.length,
      mrr: round2(mrr),
      arpu: round2(paying.length ? mrr / paying.length : listArpu),
      arpuFromList: !paying.length,
      byInterval,
    },
    history,
    rates: {
      churnPct3: Math.round(churnOver(lastN(3)) * 10) / 10,
      churnPct6: Math.round(churnOver(lastN(6)) * 10) / 10,
      newPerMonth3: Math.round(avg(lastN(3), 'started') * 10) / 10,
      newPerMonth6: Math.round(avg(lastN(6), 'started') * 10) / 10,
      monthsOfHistory: complete.filter(h => h.payingStart || h.started).length,
      feePct,
    },
    costs: {
      recurringPerMonth: recurring[currency] || 0,
      recurringOtherCurrencies: Object.entries(recurring).filter(([c]) => c !== currency).map(([c, amount]) => ({ currency: c, amount })),
      avgPerMonth6m: round2(recent.reduce((t, l) => t + l.amount, 0) / 6),
    },
    contracted: [...contracted.values()].map(m => ({ ...m, amount: round2(m.amount) })),
  };
}
