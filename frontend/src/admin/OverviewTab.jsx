// Overview: what needs a look, the key figures and how they changed, the
// trends and the latest activity. Revenue from Stripe, accounts from Supabase.
import { useCallback, useEffect, useState } from 'react';
import { adminGet, money, day, ago } from './adminApi.js';
import { BarChart, TrendChart } from './charts.jsx';
import { Button, DataTable, Notice, Panel, PanelTitle, StatTile, StatusChip } from './ui.jsx';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthTick = (ym) => MONTHS[Number(ym.slice(5, 7)) - 1];
const monthLabel = (ym) => `${monthTick(ym)} ${ym.slice(0, 4)}`;
const weekTick = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '—');
const ACTIVITY_ROWS = 7;
const planName = (interval) => (interval === 'year' ? 'annual' : interval === 'month' ? 'monthly' : interval || '');

/** Drop the empty periods at the start (before the first sale…), keeping at least `keep`. */
function trimLeading(rows, isEmpty, keep = 6) {
  let i = 0;
  while (i < rows.length - keep && isEmpty(rows[i])) i++;
  return rows.slice(i);
}

function delta(now, before, fmt, vs, good = 'up') {
  if (now == null || before == null) return null;
  const diff = Math.round((now - before) * 100) / 100;
  return { diff, text: `${diff >= 0 ? '+' : '−'}${fmt(Math.abs(diff))}`, vs, good };
}

function who(list, withDate) {
  const names = list.slice(0, 3).map(x => `${x.email || 'no email'}${withDate && x.date ? ` (${day(x.date)})` : ''}`);
  return names.join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '');
}

function Attention({ a, rev, feedback }) {
  const items = [];
  if (feedback?.new) {
    items.push({ level: 'info', tab: 'feedback', text: `${plural(feedback.new, 'new feedback message')} to read` });
  }
  if (a?.pastDue?.length) {
    items.push({ level: 'warning', tab: 'subscribers', who: who(a.pastDue),
      text: `${plural(a.pastDue.length, 'renewal payment')} failing — Stripe is retrying; they keep Pro meanwhile` });
  }
  if (a?.payingWithoutAccount?.length) {
    items.push({ level: 'warning', tab: 'subscribers', who: who(a.payingWithoutAccount),
      text: `${plural(a.payingWithoutAccount.length, 'customer pays', 'customers pay')} without an account — they need to sign up with the email they paid with` });
  }
  if (a?.payingWithoutPro?.length) {
    items.push({ level: 'info', tab: 'subscribers', who: who(a.payingWithoutPro),
      text: `${plural(a.payingWithoutPro.length, 'paying account')} without Pro yet — it is restored at their next login` });
  }
  if (a?.manualProEnding?.length) {
    items.push({ level: 'info', tab: 'users', who: who(a.manualProEnding, true),
      text: `Pro given by hand ends within 7 days for ${plural(a.manualProEnding.length, 'account')}` });
  }
  if (a?.cancelling?.length) {
    items.push({ level: 'info', tab: 'subscribers', who: who(a.cancelling, true),
      text: `${plural(a.cancelling.length, 'subscription')} cancelled by the customer — paid until the end of the period, then stops` });
  }
  if (a?.unverified) {
    items.push({ level: 'info', tab: 'users',
      text: `${plural(a.unverified, 'new account')} (last 30 days) never confirmed the email — re-send it from Users` });
  }
  if (rev?.otherCurrencies?.length) {
    items.push({ level: 'info', text: `Amounts in ${rev.otherCurrencies.join(', ').toUpperCase()} are left out of the totals` });
  }
  if (!items.length) {
    return <Panel><StatusChip level="good" label="Nothing needs your attention" /></Panel>;
  }
  return (
    <Panel>
      <PanelTitle>Needs attention</PanelTitle>
      <ul className="divide-y divide-white/5">
        {items.map(it => (
          <li key={it.text} className="py-2 flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <StatusChip level={it.level} label={it.text} />
              {it.who && <div className="pl-5 text-[11px] text-slate-400 break-words">{it.who}</div>}
            </div>
            {it.tab && <a href={`#${it.tab}`} className="shrink-0 text-[12px] text-sky-300 hover:text-sky-200 py-0.5">Open →</a>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const EVENT = {
  signup:     { icon: '+', text: (e) => `New account${e.verified ? '' : ' · email not confirmed'}${e.provider && e.provider !== 'email' ? ` · ${e.provider}` : ''}` },
  subscribed: { icon: '★', text: (e) => `Subscribed · ${planName(e.interval)} ${money(e.amount, e.currency || 'usd')}` },
  payment:    { icon: '$', text: (e) => `Renewal paid · ${money(e.amount, e.currency || 'usd')}${e.interval ? ` ${planName(e.interval)}` : ''}` },
  cancelling: { icon: '−', text: (e) => `Cancelled · keeps Pro until ${day(e.until)}` },
  ended:      { icon: '×', text: (e) => `Subscription ended · ${planName(e.interval)}` },
  refund:     { icon: '↩', text: (e) => `Refund · ${money(e.amount, e.currency || 'usd')}` },
};

function Activity({ events }) {
  const [all, setAll] = useState(false);
  const shown = all ? events : events?.slice(0, ACTIVITY_ROWS);
  return (
    <Panel className="flex flex-col">
      <PanelTitle aside="last 30 days">Latest activity</PanelTitle>
      {!events?.length ? <p className="text-[12px] text-slate-400">Nothing in the last 30 days.</p> : (
        <ol className="divide-y divide-white/5 -my-1">
          {shown.map((e, i) => {
            const k = EVENT[e.kind] || { icon: '·', text: () => e.kind };
            return (
              <li key={`${e.at}-${i}`} className="py-2 flex items-start gap-2.5">
                <span aria-hidden="true" className="mt-0.5 w-5 h-5 shrink-0 rounded-full bg-white/[0.06] text-slate-300 text-[11px] leading-5 text-center">{k.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] text-slate-200">{k.text(e)}</div>
                  {e.email && <div className="text-[11px] text-slate-400 truncate">{e.email}</div>}
                </div>
                <time dateTime={e.at} title={new Date(e.at).toLocaleString()} className="shrink-0 text-[11px] text-slate-400 whitespace-nowrap">{ago(e.at)}</time>
              </li>
            );
          })}
        </ol>
      )}
      {events?.length > ACTIVITY_ROWS && (
        <button type="button" onClick={() => setAll(v => !v)} className="mt-2 self-start text-[12px] text-sky-300 hover:text-sky-200 py-1">
          {all ? 'Show fewer' : `Show all ${events.length}`}
        </button>
      )}
    </Panel>
  );
}

export default function OverviewTab() {
  const [state, setState] = useState({ loading: true, data: null, error: '' });

  const load = useCallback(async (fresh = false) => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const data = await adminGet(`/api/admin/overview${fresh ? '?fresh=1' : ''}`);
      setState({ loading: false, data, error: '' });
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const { loading, data, error } = state;
  const rev = data?.revenue;
  const users = data?.users;
  const cur = rev?.currency || 'usd';
  const m = (v, axis) => money(v, cur, axis ? 0 : 2);
  const mrrMonths = rev?.mrrByMonth ? trimLeading(rev.mrrByMonth, x => !x.mrr) : [];
  const revMonths = rev ? trimLeading(rev.revenueByMonth, x => !x.gross && !x.refunds) : [];
  const renewalsTotal = rev?.renewalsNext30d.reduce((t, r) => t + (r.currency && r.currency !== cur ? 0 : Number(r.amount) || 0), 0) || 0;

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12px] text-slate-400">
          {data ? `Updated ${new Date(data.generatedAt).toLocaleTimeString()}` : 'Loading…'}
        </p>
        <Button onClick={() => load(true)} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</Button>
      </div>
      {error && <Notice level="critical">{error}</Notice>}
      {data?.revenueError && <Notice level="warning">Revenue unavailable: {data.revenueError}</Notice>}
      {data?.usersError && <Notice level="warning">Accounts unavailable: {data.usersError}</Notice>}

      {data && <Attention a={data.attention} rev={rev} feedback={data.feedback} />}

      <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2.5 sm:gap-3">
        <StatTile label="Total billed" value={rev?.lifetime ? money(rev.lifetime.total, rev.lifetime.currency) : '—'}
          sub={rev?.lifetime ? (rev.lifetime.first
            ? `${plural(rev.lifetime.invoices, 'paid invoice')} since ${day(rev.lifetime.first)} · details in Finance`
            : 'no paid invoices yet') : ''} />
        <StatTile label="Monthly recurring revenue" value={rev ? m(rev.mrr) : '—'}
          delta={rev && delta(rev.mrr, rev.mrr30dAgo, (v) => m(v), 'vs 30 days ago')}
          trend={mrrMonths.length > 2 ? mrrMonths.map(x => x.mrr) : null}
          sub={rev ? `${money(rev.arr, cur, 0)} a year · ${m(rev.arpu ?? 0)} per subscriber` : ''} />
        <StatTile label="Paying subscriptions" value={rev ? rev.activeSubscriptions : '—'}
          delta={rev && delta(rev.activeSubscriptions, rev.activeSubscriptions30dAgo, String, 'vs 30 days ago')}
          sub={rev ? `${rev.byInterval.month || 0} monthly · ${rev.byInterval.year || 0} annual · ${rev.newSubs30d ?? 0} new, ${rev.churned30d} ended in 30 days` : ''} />
        <StatTile label="Charged, last 30 days" value={rev ? m(rev.last30dGross) : '—'}
          delta={rev && delta(rev.last30dGross, rev.prev30dGross, (v) => m(v), 'vs prior 30 days')}
          sub={rev ? `${plural(rev.last30dPayments ?? 0, 'payment')} · ${m(rev.windowNet)} in 12 months after refunds` : ''} />
        <StatTile label="Cancellation rate, 30 days"
          value={rev ? (rev.activeSubscriptions30dAgo ? pct(rev.churned30d, rev.activeSubscriptions30dAgo) : '—') : '—'}
          sub={rev ? (rev.activeSubscriptions30dAgo
            ? `${rev.churned30d} of the ${rev.activeSubscriptions30dAgo} paying 30 days ago ended`
            : 'no paying subscriptions 30 days ago') : ''} />
        <StatTile label="Accounts" value={users ? users.total : '—'}
          sub={users ? `${users.verified} verified · ${users.signedIn7d} logged in this week` : ''} />
        <StatTile label="New accounts, 7 days" value={users ? users.signups7d : '—'}
          delta={users && delta(users.signups7d, users.signupsPrev7d, String, 'vs week before')}
          trend={users ? users.signupsByWeek.map(w => w.count) : null} />
        <StatTile label="Pro accounts" value={users ? users.pro : '—'}
          sub={users ? `${users.proStripe} paying · ${users.proManual} given by hand · ${pct(users.proStripe, users.total)} of accounts pay` : ''} />
        <StatTile label="Newsletter subscribers" value={data?.newsletter ?? '—'}
          sub={data?.newsletterError ? 'unavailable' : <a href="#newsletter" className="text-sky-300 hover:text-sky-200">Write an issue →</a>} />
        <StatTile label="Feedback to read" value={data?.feedback ? data.feedback.new : '—'}
          sub={data?.feedback ? <a href="#feedback" className="text-sky-300 hover:text-sky-200">{plural(data.feedback.total, 'message')} in all →</a> : 'run migration 008 to collect it'} />
      </div>

      <div className="grid lg:grid-cols-2 gap-3 sm:gap-4">
        {rev && (
          <Panel>
            <TrendChart
              title="Monthly recurring revenue"
              sub="At the end of each month, at today's prices"
              name="MRR"
              data={mrrMonths.map(x => ({
                key: x.month, tick: monthTick(x.month), value: x.mrr,
                label: `${monthLabel(x.month)}${x.month === mrrMonths.at(-1)?.month ? ' (now)' : ''}`,
                note: plural(x.subscriptions, 'paying subscription'),
              }))}
              format={m}
            />
          </Panel>
        )}
        {rev && (
          <Panel>
            <BarChart
              title="Revenue per month"
              sub="What customers were charged, minus refunds"
              name="Revenue"
              data={revMonths.map(x => ({
                key: x.month, tick: monthTick(x.month), value: x.net, label: monthLabel(x.month),
                note: `${plural(x.payments, 'payment')}${x.refunds ? ` · ${money(x.refunds, cur)} refunded` : ''}`,
              }))}
              format={m}
            />
          </Panel>
        )}
        {users && (
          <Panel>
            <BarChart
              title="New accounts per week"
              sub="Weeks start on Monday (UTC)"
              name="New accounts"
              data={users.signupsByWeek.map(w => ({
                key: w.week, tick: weekTick(w.week), label: `Week of ${weekTick(w.week)}`, value: w.count,
              }))}
              format={(v) => String(Math.round(v))}
              integer
            />
          </Panel>
        )}
        {data && <Activity events={data.activity} />}
      </div>

      {rev && (
        <Panel flush>
          <DataTable
            caption="Renewals in the next 30 days"
            empty="No renewals in the next 30 days."
            rows={rev.renewalsNext30d}
            columns={[
              { key: 'email', label: 'Customer', render: r => r.email || '—', td: 'break-all' },
              { key: 'date', label: 'Date', render: r => day(r.date), td: 'tabular-nums whitespace-nowrap' },
              { key: 'interval', label: 'Plan', render: r => planName(r.interval) },
              { key: 'amount', label: 'Amount', align: 'right', aside: true, render: r => money(r.amount, r.currency || cur), td: 'whitespace-nowrap' },
            ]}
            footer={rev.renewalsNext30d.length > 1
              ? <span>{plural(rev.renewalsNext30d.length, 'renewal')} · <b className="text-slate-100 font-semibold">{m(renewalsTotal)}</b> expected if all go through</span>
              : null}
          />
        </Panel>
      )}
    </div>
  );
}
