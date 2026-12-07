// Newsletter: who is subscribed (confirmed, waiting, gone), how the list
// grows, sending an issue to the confirmed subscribers, and the list itself.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminGet, adminSend, ago, day } from './adminApi.js';
import { FlowChart, TrendChart } from './charts.jsx';
import { Composer, CampaignList } from './Composer.jsx';
import { MailSetup } from './EmailTab.jsx';
import { downloadCsv } from './csv.js';
import { Button, Chips, DataTable, Notice, Panel, PanelTitle, StatTile, Toolbar, inputClass } from './ui.jsx';

const KINDS = ['newsletter'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const weekTick = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const STATUS = { active: 'Subscribed', pending: 'Waiting for confirmation', unsubscribed: 'Unsubscribed' };
const PAGE = 100;

function delta(now, before, vs) {
  if (now == null || before == null) return null;
  const diff = now - before;
  return { diff, text: `${diff >= 0 ? '+' : '−'}${Math.abs(diff)}`, vs };
}

export default function NewsletterTab() {
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  const [mail, setMail] = useState(null);
  const [filter, setFilter] = useState('active');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [flash, setFlash] = useState(null);
  const [draft, setDraft] = useState({ n: 0, initial: null });
  const [sentKey, setSentKey] = useState(0);

  const load = useCallback(async () => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const [data, status] = await Promise.all([adminGet('/api/admin/newsletter'), adminGet('/api/admin/email/status').catch(() => null)]);
      setState({ loading: false, data, error: '' });
      setMail(status);
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const { loading, data, error } = state;
  const s = data?.summary;
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.rows || []).filter(r => (filter === 'all' || r.status === filter) && (!q || r.email.toLowerCase().includes(q)));
  }, [data, filter, query]);
  const firstWeek = s ? s.byWeek.findIndex(w => w.size || w.joined || w.left) : -1;
  const weeks = s ? s.byWeek.slice(Math.max(0, Math.min(firstWeek, s.byWeek.length - 8))) : [];

  async function act(r, label, fn) {
    setFlash(null);
    try {
      await fn();
      setFlash({ level: 'good', text: `${label}: ${r.email}` });
      load();
    } catch (err) {
      setFlash({ level: 'critical', text: `${label} failed: ${err.message}` });
    }
  }
  const unsubscribe = (r) => {
    if (!window.confirm(`Unsubscribe ${r.email}? They stop getting the newsletter.`)) return;
    act(r, 'Unsubscribed', () => adminSend(`/api/admin/newsletter/${r.id}`, 'PATCH', { status: 'unsubscribed' }));
  };
  const remove = (r) => {
    if (!window.confirm(`Delete ${r.email} from the list for good (e.g. they asked to erase their data)?`)) return;
    act(r, 'Deleted', () => adminSend(`/api/admin/newsletter/${r.id}`, 'DELETE'));
  };
  const exportCsv = () => downloadCsv('livewar3d-newsletter.csv', rows, [
    { label: 'email', value: r => r.email },
    { label: 'status', value: r => r.status },
    { label: 'subscribed', value: r => r.subscribedAt },
    { label: 'confirmed', value: r => r.confirmedAt },
    { label: 'unsubscribed', value: r => r.unsubscribedAt },
    { label: 'source', value: r => r.source },
  ]);

  return (
    <div className="space-y-4 sm:space-y-5">
      <Toolbar onRefresh={load} loading={loading}
        note={data ? (data.doubleOptIn ? 'New subscribers confirm by email (double opt-in)' : 'New subscribers are added at once (email not set up)') : ''} />
      {error && <Notice level="critical">{error}</Notice>}
      {data?.legacy && <Notice level="warning">The list has no status or unsubscribe yet. {data.hint}</Notice>}
      {mail && !mail.configured && <MailSetup status={mail} />}

      {s && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <StatTile label="Subscribed" value={s.active} sub="get the newsletter" trend={weeks.length > 2 ? weeks.map(w => w.size) : null} />
            <StatTile label="Joined, 30 days" value={s.joined30d} delta={delta(s.joined30d, s.joinedPrev30d, 'vs the 30 days before')} />
            <StatTile label="Waiting for confirmation" value={s.pending} sub={s.pending ? 'have not clicked the link in the email yet' : 'nobody'} />
            <StatTile label="Unsubscribed" value={s.unsubscribed} sub={`${s.left30d} in the last 30 days`} />
          </div>

          <div className="grid lg:grid-cols-2 gap-3 sm:gap-4">
            <Panel>
              <TrendChart title="Subscribers" sub="At the end of each week" name="Subscribers" integer format={(v) => String(Math.round(v))}
                data={weeks.map(w => ({ key: w.week, tick: weekTick(w.week), label: `Week of ${weekTick(w.week)}`, value: w.size }))} />
            </Panel>
            <Panel>
              <FlowChart title="Joined and left" sub="Per week (Monday to Sunday, UTC)" upName="Joined" downName="Left"
                data={weeks.map(w => ({ key: w.week, tick: weekTick(w.week), label: `Week of ${weekTick(w.week)}`, up: w.joined, down: w.left }))} />
            </Panel>
          </div>
        </>
      )}

      <Panel>
        <PanelTitle aside="to confirmed subscribers">New issue</PanelTitle>
        {mail ? (
          <Composer
            key={draft.n}
            kind="newsletter"
            mail={{ configured: mail.configured, adminEmail: mail.adminEmail }}
            initial={draft.initial}
            onSent={() => setSentKey(k => k + 1)}
          />
        ) : <p className="text-[12px] text-slate-400">Loading…</p>}
        <p className="mt-3 text-[11px] text-slate-400">
          Each issue carries an Unsubscribe link and the one-click unsubscribe header Gmail and Outlook show. Daily briefings are on the site at
          {' '}<a href="/briefings/" target="_blank" rel="noopener noreferrer" className="text-sky-300 hover:text-sky-200">/briefings/</a> — link the latest one.
        </p>
      </Panel>

      <Panel flush>
        <CampaignList kinds={KINDS} refreshKey={sentKey} onReuse={(initial) => setDraft(d => ({ n: d.n + 1, initial }))} />
      </Panel>

      {data && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input type="search" value={query} onChange={e => { setQuery(e.target.value); setShown(PAGE); }} placeholder="Search by email"
              aria-label="Search subscribers" className={`${inputClass} sm:!w-64`} />
            <Chips label="Status" value={filter} onChange={(v) => { setFilter(v); setShown(PAGE); }} options={[
              { id: 'active', label: 'Subscribed', count: s?.active }, { id: 'pending', label: 'Waiting', count: s?.pending },
              { id: 'unsubscribed', label: 'Unsubscribed', count: s?.unsubscribed }, { id: 'all', label: 'All', count: s?.total },
            ]} />
          </div>
          {flash && <Notice level={flash.level}>{flash.text}</Notice>}
          <Panel flush>
            <DataTable
              rows={rows.slice(0, shown)}
              rowKey={r => r.id}
              empty="No subscribers match."
              columns={[
                { key: 'email', label: 'Email', td: 'break-all text-slate-100' },
                { key: 'status', label: 'Status', td: 'whitespace-nowrap', render: r => STATUS[r.status] || r.status },
                { key: 'subscribedAt', label: 'Joined', td: 'whitespace-nowrap text-slate-300', render: r => <span title={day(r.subscribedAt)}>{ago(r.subscribedAt)}</span> },
                { key: 'other', label: 'Confirmed / left', td: 'whitespace-nowrap text-slate-400', render: r => (r.unsubscribedAt ? `left ${day(r.unsubscribedAt)}` : r.confirmedAt ? day(r.confirmedAt) : '—') },
                { key: 'actions', label: '', wide: true, render: r => (
                  <span className="flex gap-1.5 justify-end">
                    {r.status !== 'unsubscribed' && !data.legacy && <Button onClick={() => unsubscribe(r)}>Unsubscribe</Button>}
                    <Button kind="danger" onClick={() => remove(r)}>Delete</Button>
                  </span>
                ) },
              ]}
              footer={(
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-400">Showing {Math.min(shown, rows.length)} of {rows.length}</span>
                  <span className="flex gap-2">
                    {rows.length > shown && <Button onClick={() => setShown(v => v + PAGE)}>Show more</Button>}
                    <Button onClick={exportCsv} disabled={!rows.length}>Download CSV</Button>
                  </span>
                </div>
              )}
            />
          </Panel>
        </div>
      )}
    </div>
  );
}
