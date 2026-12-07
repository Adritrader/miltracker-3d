// Accounting: income from Stripe, expenses entered by hand, and the profit
// per month, quarter or year; the invoices of the period with their PDF; and
// CSV files for the accountant (profit and loss, invoices, expenses, every
// balance movement).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminGet, adminSend, money, day } from './adminApi.js';
import { BarChart, FlowChart, MeterList } from './charts.jsx';
import { groupMonths } from './periods.js';
import { downloadCsv } from './csv.js';
import { Button, DataTable, Dialog, Field, Notice, Panel, PanelTitle, Segmented, StatTile, Toolbar, inputClass } from './ui.jsx';

const CATEGORY = {
  hosting: 'Hosting & servers', software: 'Software & subscriptions', data: 'Data & APIs', ai: 'AI', marketing: 'Marketing & ads',
  domain: 'Domains', services: 'Services (accountant…)', hardware: 'Hardware', taxes: 'Taxes & fees', other: 'Other',
};
// Shorter names where space is tight (the chart of expenses by category)
const CATEGORY_SHORT = { ...CATEGORY, hosting: 'Hosting', software: 'Software', marketing: 'Marketing', services: 'Services' };
const INVOICE_PAGE = 25;
const RECURRING = { once: 'One-off', monthly: 'Every month', yearly: 'Every year' };
const FIELDS = ['gross', 'fees', 'refunds', 'other', 'net', 'payments', 'expenses', 'profit'];
const today = () => new Date().toISOString().slice(0, 10);

function ExpenseForm({ initial, currency, categories, onSaved, onCancel }) {
  const [f, setF] = useState(() => initial
    ? { ...initial, amount: String(initial.amount), endsOn: initial.ends_on || '', description: initial.description || '' }
    : { date: today(), vendor: '', category: 'hosting', amount: '', currency, recurring: 'monthly', endsOn: '', description: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF(x => ({ ...x, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const body = { ...f, amount: Number(String(f.amount).replace(',', '.')) };
      if (initial?.id) await adminSend(`/api/admin/expenses/${initial.id}`, 'PUT', body);
      else await adminSend('/api/admin/expenses', 'POST', body);
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="grid sm:grid-cols-2 gap-3">
      <Field label="Who was paid">
        <input className={inputClass} value={f.vendor} onChange={set('vendor')} maxLength={80} placeholder="Railway, Vercel, Google…" required />
      </Field>
      <Field label="Category">
        <select className={inputClass} value={f.category} onChange={set('category')}>
          {categories.map(c => <option key={c} value={c}>{CATEGORY[c] || c}</option>)}
        </select>
      </Field>
      <Field label="Amount">
        <div className="flex gap-2">
          <input className={inputClass} value={f.amount} onChange={set('amount')} inputMode="decimal" placeholder="0.00" required />
          <input className={`${inputClass} !w-20 uppercase`} value={f.currency} onChange={set('currency')} maxLength={3} aria-label="Currency" />
        </div>
      </Field>
      <Field label={f.recurring === 'once' ? 'Date' : 'First payment'}>
        <input type="date" className={inputClass} value={f.date} onChange={set('date')} required />
      </Field>
      <Field label="Repeats">
        <select className={inputClass} value={f.recurring} onChange={set('recurring')}>
          {Object.entries(RECURRING).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      {f.recurring !== 'once' ? (
        <Field label="Last payment (optional)" hint="Leave empty while you still pay it">
          <input type="date" className={inputClass} value={f.endsOn} onChange={set('endsOn')} />
        </Field>
      ) : <div className="hidden sm:block" />}
      <Field label="Note (optional)" className="sm:col-span-2">
        <input className={inputClass} value={f.description} onChange={set('description')} maxLength={300} placeholder="Plan, invoice number…" />
      </Field>
      {error && <div className="sm:col-span-2"><Notice level="critical">{error}</Notice></div>}
      <div className="sm:col-span-2 flex justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" kind="primary" disabled={busy}>{busy ? 'Saving…' : initial?.id ? 'Save changes' : 'Add expense'}</Button>
      </div>
    </form>
  );
}

export default function AccountingTab() {
  const [period, setPeriod] = useState('last12');
  const [by, setBy] = useState('month');
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  const [editing, setEditing] = useState(null);     // null | {} (new) | expense row
  const [flash, setFlash] = useState(null);
  const [allInvoices, setAllInvoices] = useState(false);

  const load = useCallback(async (p, fresh = false) => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const data = await adminGet(`/api/admin/accounting?period=${p}${fresh ? '&fresh=1' : ''}`);
      setState({ loading: false, data, error: '' });
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, []);
  useEffect(() => { load(period); setAllInvoices(false); }, [load, period]);

  const { loading, data, error } = state;
  const cur = data?.currency || 'eur';
  const fmt = (v, axis) => money(v, cur, axis ? 0 : 2);
  const groups = useMemo(() => (data ? groupMonths(data.months, by, FIELDS) : []), [data, by]);
  const t = data?.totals;
  const taxBilled = data ? data.invoices.reduce((s, i) => s + (i.currency === cur ? Number(i.tax) || 0 : 0), 0) : 0;
  const periodOptions = [{ id: 'last12', label: 'Last 12 months' }, ...(data?.years || []).slice(0, 5).map(y => ({ id: y, label: y }))];
  const word = by === 'quarter' ? 'quarter' : by;
  const suffix = period === 'last12' ? 'last-12-months' : period;

  async function remove(x) {
    if (!window.confirm(`Delete the expense "${x.vendor}" (${money(x.amount, x.currency)}${x.recurring !== 'once' ? `, ${RECURRING[x.recurring].toLowerCase()}` : ''})? Past months change too.`)) return;
    setFlash(null);
    try {
      await adminSend(`/api/admin/expenses/${x.id}`, 'DELETE');
      setFlash({ level: 'good', text: `Deleted: ${x.vendor}` });
      load(period);
    } catch (err) {
      setFlash({ level: 'critical', text: err.message });
    }
  }

  const exportPnl = () => downloadCsv(`livewar3d-profit-and-loss-${suffix}-${by}.csv`, groups, [
    { label: word, value: g => g.key },
    { label: `charged (${cur})`, value: g => g.gross },
    { label: 'stripe fees', value: g => g.fees },
    { label: 'refunds and disputes', value: g => g.refunds },
    { label: 'other', value: g => g.other },
    { label: 'net income', value: g => g.net },
    { label: 'expenses', value: g => g.expenses },
    { label: 'profit', value: g => g.profit },
  ]);
  const exportInvoices = () => downloadCsv(`livewar3d-invoices-${suffix}.csv`, data.invoices, [
    { label: 'date', value: i => day(i.paidAt) },
    { label: 'number', value: i => i.number },
    { label: 'customer', value: i => i.name || '' },
    { label: 'email', value: i => i.email },
    { label: 'country', value: i => i.country },
    { label: 'subtotal', value: i => i.subtotal },
    { label: 'tax', value: i => i.tax },
    { label: 'total', value: i => i.amount },
    { label: 'currency', value: i => i.currency },
    { label: 'reason', value: i => i.reason },
    { label: 'pdf', value: i => i.pdf },
  ]);
  const exportExpenses = () => downloadCsv(`livewar3d-expenses-${suffix}.csv`, data.expenseLines, [
    { label: 'date', value: l => l.date },
    { label: 'vendor', value: l => l.vendor },
    { label: 'category', value: l => CATEGORY[l.category] || l.category },
    { label: 'note', value: l => l.description },
    { label: 'amount', value: l => l.amount },
    { label: 'currency', value: l => l.currency },
    { label: 'repeats', value: l => RECURRING[l.recurring] || l.recurring },
  ]);
  const exportLedger = () => downloadCsv(`livewar3d-stripe-movements-${suffix}.csv`, data.ledger, [
    { label: 'date (UTC)', value: x => x.created },
    { label: 'type', value: x => x.category },
    { label: 'amount', value: x => x.amount },
    { label: 'stripe fee', value: x => x.fee },
    { label: 'net', value: x => x.net },
    { label: 'currency', value: x => x.currency },
    { label: 'stripe id', value: x => x.id },
  ]);

  return (
    <div className="space-y-4 sm:space-y-5">
      <Toolbar note={data ? `${data.from} → ${data.to}` : ''} onRefresh={() => load(period, true)} loading={loading}>
        <Segmented label="Period" options={periodOptions} value={period} onChange={setPeriod} />
        <Segmented label="Group by" value={by} onChange={setBy} options={[
          { id: 'month', label: 'Month' }, { id: 'quarter', label: 'Quarter' }, { id: 'year', label: 'Year' },
        ]} />
      </Toolbar>

      {error && <Notice level="critical">{error}</Notice>}
      {flash && <Notice level={flash.level}>{flash.text}</Notice>}
      {data?.stripeError && <Notice level="warning">Stripe unavailable: {data.stripeError}</Notice>}
      {data && !data.stripe && <Notice level="info">Stripe is not configured: income shows as zero.</Notice>}
      {data?.expensesError && <Notice level="warning">Expenses cannot be loaded or saved yet. {data.expensesError}</Notice>}
      {data?.expensesOtherCurrencies?.length > 0 && (
        <Notice level="info">
          Expenses in {data.expensesOtherCurrencies.map(x => money(x.amount, x.currency)).join(', ')} are listed but not subtracted
          (the books are in {cur.toUpperCase()}, the currency Stripe pays out in). Enter them in {cur.toUpperCase()} to count them.
        </Notice>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <StatTile label="Net income" value={fmt(t.net)} sub={`${fmt(t.gross)} charged − ${fmt(t.fees)} fees − ${fmt(t.refunds)} refunds`} />
            <StatTile label="Expenses" value={fmt(t.expenses)} sub={`${data.expenseLines.length} payments in the period`} />
            <StatTile label="Profit" value={fmt(t.profit)} sub={t.margin != null ? `${t.margin}% of net income` : 'no income in this period'} />
            <StatTile label="Invoices" value={data.invoices.length}
              sub={taxBilled ? `${fmt(taxBilled)} tax collected on them` : 'no tax on the invoices (Stripe Tax off)'} />
          </div>

          <div className="grid lg:grid-cols-2 gap-3 sm:gap-4">
            <Panel>
              <FlowChart
                title={`Income and expenses per ${word}`}
                sub="Net income above the line, expenses below"
                upName="Net income" downName="Expenses"
                format={fmt}
                data={groups.map(g => ({ key: g.key, tick: g.tick, label: g.label, up: Math.max(0, g.net), down: g.expenses, note: `Profit ${fmt(g.profit)}` }))}
              />
            </Panel>
            <Panel>
              <BarChart
                title={`Profit per ${word}`}
                sub="Net income minus expenses"
                name="Profit"
                format={fmt}
                data={groups.map(g => ({ key: g.key, tick: g.tick, label: g.label, value: g.profit, note: `${fmt(g.net)} in · ${fmt(g.expenses)} out` }))}
              />
            </Panel>
          </div>

          <Panel flush>
            <DataTable
              caption={`Profit and loss per ${word}`}
              rows={[...groups].reverse()}
              rowKey={g => g.key}
              empty="Nothing in this period."
              columns={[
                { key: 'label', label: word[0].toUpperCase() + word.slice(1), td: 'whitespace-nowrap' },
                { key: 'profit', label: 'Profit', align: 'right', aside: true, render: g => <b className={`font-semibold ${g.profit < 0 ? 'text-red-300' : 'text-slate-100'}`}>{fmt(g.profit)}</b> },
                { key: 'gross', label: 'Charged', align: 'right', render: g => fmt(g.gross) },
                { key: 'fees', label: 'Fees', align: 'right', td: 'text-slate-400', render: g => (g.fees ? `−${fmt(g.fees)}` : '—') },
                { key: 'refunds', label: 'Refunds', align: 'right', td: 'text-slate-400', render: g => (g.refunds ? `−${fmt(g.refunds)}` : '—') },
                { key: 'net', label: 'Net income', align: 'right', render: g => fmt(g.net) },
                { key: 'expenses', label: 'Expenses', align: 'right', render: g => (g.expenses ? `−${fmt(g.expenses)}` : '—') },
                { key: 'margin', label: 'Margin', align: 'right', td: 'text-slate-400', render: g => (g.net > 0 ? `${Math.round((g.profit / g.net) * 100)}%` : '—') },
              ]}
              footer={(
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>Total: <b className="text-slate-100 font-semibold">{fmt(t.profit)}</b> profit from {fmt(t.net)} net income and {fmt(t.expenses)} expenses</span>
                  <span className="flex flex-wrap gap-2">
                    <Button onClick={exportPnl}>Profit and loss CSV</Button>
                    <Button onClick={exportLedger} disabled={!data.ledger.length}>Stripe movements CSV</Button>
                  </span>
                </div>
              )}
            />
          </Panel>

          <div className="grid lg:grid-cols-3 gap-3 sm:gap-4">
            <Panel className="lg:col-span-2" flush>
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 pt-3">
                <h3 className="text-[13px] font-semibold text-slate-200">Expenses</h3>
                <span className="flex gap-2">
                  <Button onClick={exportExpenses} disabled={!data.expenseLines.length}>CSV</Button>
                  <Button kind="primary" onClick={() => setEditing({})} disabled={!!data.expensesError}>Add expense</Button>
                </span>
              </div>
              <DataTable
                rows={data.expenses}
                rowKey={x => x.id}
                empty={data.expensesError ? 'Run the migration to add expenses.' : 'No expenses yet. Add hosting, domains, APIs… to see the real profit.'}
                columns={[
                  { key: 'vendor', label: 'Vendor', render: x => (
                    <>
                      <div className="text-slate-100">{x.vendor}</div>
                      <div className="text-[11px] text-slate-500">{CATEGORY[x.category] || x.category}{x.description ? ` · ${x.description}` : ''}</div>
                    </>
                  ) },
                  { key: 'amount', label: 'Amount', align: 'right', aside: true, td: 'whitespace-nowrap', render: x => money(x.amount, x.currency) },
                  { key: 'recurring', label: 'Repeats', td: 'whitespace-nowrap', render: x => RECURRING[x.recurring] || x.recurring },
                  { key: 'date', label: 'From', td: 'whitespace-nowrap tabular-nums', render: x => `${x.date}${x.ends_on ? ` → ${x.ends_on}` : ''}` },
                  { key: 'actions', label: '', wide: true, render: x => (
                    <span className="flex gap-1.5 justify-end">
                      <Button onClick={() => setEditing(x)}>Edit</Button>
                      <Button kind="danger" onClick={() => remove(x)}>Delete</Button>
                    </span>
                  ) },
                ]}
              />
            </Panel>
            <Panel>
              <PanelTitle aside={fmt(t.expenses)}>Expenses by category</PanelTitle>
              <MeterList
                rows={data.byCategory.map(c => ({ key: c.category, name: CATEGORY_SHORT[c.category] || c.category, value: c.amount, note: t.expenses ? `${Math.round((c.amount / t.expenses) * 100)}%` : '' }))}
                format={fmt}
                empty="No expenses in this period."
              />
            </Panel>
          </div>

          <Panel flush>
            <DataTable
              caption="Invoices in the period"
              rows={allInvoices ? data.invoices : data.invoices.slice(0, INVOICE_PAGE)}
              rowKey={i => i.id}
              empty="No paid invoices in this period."
              columns={[
                { key: 'paidAt', label: 'Date', td: 'whitespace-nowrap tabular-nums', render: i => day(i.paidAt) },
                { key: 'amount', label: 'Total', align: 'right', aside: true, td: 'whitespace-nowrap', render: i => money(i.amount, i.currency) },
                { key: 'number', label: 'Number', td: 'whitespace-nowrap text-slate-300', render: i => i.number || '—' },
                { key: 'email', label: 'Customer', td: 'break-all', render: i => `${i.name ? `${i.name} · ` : ''}${i.email || '—'}${i.country ? ` (${i.country})` : ''}` },
                { key: 'tax', label: 'Tax', align: 'right', td: 'text-slate-400 whitespace-nowrap', render: i => (i.tax ? money(i.tax, i.currency) : '—') },
                { key: 'pdf', label: 'PDF', render: i => (i.pdf ? <a href={i.pdf} target="_blank" rel="noopener noreferrer" className="text-sky-300 hover:text-sky-200">Download ↗</a> : '—') },
              ]}
              footer={data.invoices.length ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{data.invoices.length} invoices · {money(data.invoices.filter(i => i.currency === data.invoices[0].currency).reduce((s, i) => s + i.amount, 0), data.invoices[0].currency)}</span>
                  <span className="flex flex-wrap gap-2">
                    {data.invoices.length > INVOICE_PAGE && (
                      <Button onClick={() => setAllInvoices(v => !v)}>{allInvoices ? `Show the latest ${INVOICE_PAGE}` : `Show all ${data.invoices.length}`}</Button>
                    )}
                    <Button onClick={exportInvoices}>Invoices CSV</Button>
                  </span>
                </div>
              ) : null}
            />
          </Panel>
          <p className="text-[11px] text-slate-400">
            Income is what reached the Stripe balance, by the UTC day it happened; expenses count on their payment dates up to today.
            This is a working view, not a tax return: VAT and income tax depend on where you and your customers are — check with your accountant.
          </p>
        </>
      )}

      {editing && (
        <Dialog title={editing.id ? 'Edit expense' : 'Add expense'} onClose={() => setEditing(null)}>
          <ExpenseForm
            initial={editing.id ? editing : null}
            currency={cur}
            categories={data?.categories || Object.keys(CATEGORY)}
            onCancel={() => setEditing(null)}
            onSaved={() => { setEditing(null); setFlash({ level: 'good', text: 'Expense saved' }); load(period); }}
          />
        </Dialog>
      )}
    </div>
  );
}
