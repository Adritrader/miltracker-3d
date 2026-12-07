// Group per-day rows ({ day: 'YYYY-MM-DD', ...numbers }) into days, weeks
// (Monday first, UTC) or months, for the admin charts.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (k) => MONTHS[Number(k.slice(5, 7)) - 1];
const dayShort = (k) => `${monthName(k)} ${Number(k.slice(8, 10))}`;

function mondayOf(k) {
  const d = new Date(k + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/**
 * sum: fields added up within a period; last: fields that are a level at the
 * end of the period (e.g. paying subscriptions). Returns
 * [{ key, tick, label, days, partial, ...fields }] oldest first; `partial`
 * marks a first or last period the range only partly covers.
 */
export function groupDays(rows, by, { sum = [], last = [] } = {}) {
  const out = [];
  let cur = null;
  for (const r of rows) {
    const key = by === 'month' ? r.day.slice(0, 7) : by === 'week' ? mondayOf(r.day) : r.day;
    if (!cur || cur.key !== key) {
      cur = { key, days: 0 };
      for (const f of sum) cur[f] = 0;
      out.push(cur);
    }
    cur.days++;
    for (const f of sum) cur[f] += Number(r[f]) || 0;
    for (const f of last) cur[f] = r[f];
  }
  for (const p of out) {
    for (const f of sum) p[f] = Math.round(p[f] * 100) / 100;
    if (by === 'month') {
      p.tick = monthName(p.key);
      p.label = `${monthName(p.key)} ${p.key.slice(0, 4)}`;
      const full = new Date(Date.UTC(Number(p.key.slice(0, 4)), Number(p.key.slice(5, 7)), 0)).getUTCDate();
      p.partial = p.days < full;
    } else if (by === 'week') {
      p.tick = dayShort(p.key);
      p.label = `Week of ${dayShort(p.key)}, ${p.key.slice(0, 4)}`;
      p.partial = p.days < 7;
    } else {
      p.tick = dayShort(p.key);
      p.label = `${dayShort(p.key)}, ${p.key.slice(0, 4)}`;
      p.partial = false;
    }
    if (p.partial) p.label += ' (part)';
  }
  return out;
}

export const PERIOD_NAME = { day: 'day', week: 'week', month: 'month' };

/**
 * Group per-month rows ({ month: 'YYYY-MM', ...numbers }) into months,
 * quarters or years: [{ key, tick, label, months, ...sums }] oldest first.
 */
export function groupMonths(rows, by, fields) {
  const out = [];
  let cur = null;
  for (const r of rows) {
    const y = r.month.slice(0, 4);
    const q = Math.floor((Number(r.month.slice(5, 7)) - 1) / 3) + 1;
    const key = by === 'year' ? y : by === 'quarter' ? `${y}-Q${q}` : r.month;
    if (!cur || cur.key !== key) {
      cur = { key, months: 0 };
      for (const f of fields) cur[f] = 0;
      if (by === 'year') { cur.tick = y; cur.label = y; }
      else if (by === 'quarter') { cur.tick = `Q${q} ${y.slice(2)}`; cur.label = `Q${q} ${y}`; }
      else { cur.tick = monthName(r.month); cur.label = `${monthName(r.month)} ${y}`; }
      out.push(cur);
    }
    cur.months++;
    for (const f of fields) cur[f] += Number(r[f]) || 0;
  }
  for (const p of out) for (const f of fields) p[f] = Math.round(p[f] * 100) / 100;
  return out;
}

export const monthLabel = (ym) => `${monthName(ym)} ${ym.slice(0, 4)}`;
export const monthTick = (ym) => monthName(ym);
