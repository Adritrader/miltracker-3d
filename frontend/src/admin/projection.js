// Projections for the admin panel: paying subscriptions and money month by
// month, from today's figures and a pace the owner can change on the page.
// Pure functions, so backend/test/admin-tools.test.mjs tests them too.
//
// Each month: subscriptions × (1 − cancellation rate) + new ones; revenue is
// the MRR (annual plans spread over 12 months), minus Stripe's fee and the
// monthly costs.

export const SCENARIOS = {
  low:  { label: 'Cautious', newFactor: 0.5, churnFactor: 1.5 },
  base: { label: 'Expected', newFactor: 1, churnFactor: 1 },
  high: { label: 'Strong', newFactor: 1.5, churnFactor: 0.6 },
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));

/** 'YYYY-MM' plus n months. */
export function addMonth(ym, n) {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

/**
 * inputs: { startMonth 'YYYY-MM' (today's month), months, subs, arpu,
 * newPerMonth, churnPct (monthly), growthPct (monthly growth of new ones),
 * feePct, costs (per month) } → { rows, totals, end, ceiling, profitableFrom }.
 */
export function project({ startMonth, months = 12, subs = 0, arpu = 0, newPerMonth = 0, churnPct = 0, growthPct = 0, feePct = 0, costs = 0 }) {
  const churn = clamp(churnPct, 0, 100) / 100;
  const n = clamp(Math.round(months), 1, 120);
  let s = Math.max(0, Number(subs) || 0);
  let revenue = 0, profit = 0, fees = 0, cost = 0;
  let profitableFrom = null;
  const rows = [];
  for (let i = 1; i <= n; i++) {
    const added = Math.max(0, Number(newPerMonth) || 0) * (1 + (Number(growthPct) || 0) / 100) ** (i - 1);
    const lost = s * churn;
    s = Math.max(0, s - lost + added);
    const mrr = s * Math.max(0, Number(arpu) || 0);
    const fee = (mrr * clamp(feePct, 0, 100)) / 100;
    const c = Math.max(0, Number(costs) || 0);
    const p = mrr - fee - c;
    revenue += mrr; profit += p; fees += fee; cost += c;
    if (profitableFrom == null && p >= 0) profitableFrom = i;
    rows.push({ month: addMonth(startMonth, i), subs: s, added, lost, mrr, fees: fee, costs: c, profit: p, cumRevenue: revenue, cumProfit: profit });
  }
  const end = rows[rows.length - 1];
  // Where subscriptions level off when new ones stay flat: new ÷ cancellation rate
  const ceilingSubs = churn > 0 && !(Number(growthPct) > 0) ? (Number(newPerMonth) || 0) / churn : null;
  return {
    rows,
    totals: { revenue, profit, fees, costs: cost },
    end: { subs: end.subs, mrr: end.mrr, arr: end.mrr * 12 },
    ceiling: ceilingSubs != null ? { subs: ceilingSubs, mrr: ceilingSubs * (Number(arpu) || 0) } : null,
    profitableFrom,
  };
}

/** The same inputs with a scenario's pace for new subscriptions and cancellations. */
export function scenario(inputs, id) {
  const f = SCENARIOS[id] || SCENARIOS.base;
  return project({
    ...inputs,
    newPerMonth: (Number(inputs.newPerMonth) || 0) * f.newFactor,
    churnPct: Math.min(100, (Number(inputs.churnPct) || 0) * f.churnFactor),
  });
}

/** Months until the MRR reaches `target` (0: already there, null: not within `max`). */
export function monthsToReach(inputs, target, max = 60) {
  const goal = Number(target) || 0;
  if (goal <= 0) return null;
  if ((Number(inputs.subs) || 0) * (Number(inputs.arpu) || 0) >= goal) return 0;
  const p = project({ ...inputs, months: max });
  const i = p.rows.findIndex(r => r.mrr >= goal);
  return i < 0 ? null : i + 1;
}
