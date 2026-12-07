// Feedback: what visitors send from the live map (bugs, ideas, praise),
// with a status to work through it, a private note, and a reply by email.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminGet, adminSend, ago } from './adminApi.js';
import { BarChart, MeterList } from './charts.jsx';
import { Button, Chips, Dialog, Field, Notice, Panel, PanelTitle, StatTile, Toolbar, inputClass } from './ui.jsx';

const KIND = { bug: 'Bug', idea: 'Idea', praise: 'Praise', other: 'Other' };
const STATUS = { new: 'New', in_progress: 'In progress', done: 'Done', archived: 'Archived' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const weekTick = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
/** n of 5 stars: filled ones bright, empty ones dim, and the number beside them. */
function Stars({ n }) {
  return (
    <span className="whitespace-nowrap" title={`${n} of 5`} aria-label={`${n} of 5`}>
      <span aria-hidden="true" className="tracking-wider">
        <span className="text-slate-100">{'★'.repeat(n)}</span><span className="text-slate-600">{'★'.repeat(5 - n)}</span>
      </span>
      <span aria-hidden="true" className="ml-1 text-[11px] text-slate-400">{n}/5</span>
    </span>
  );
}

function Reply({ item, onClose, onSent }) {
  const quote = item.message.split('\n').map(l => `> ${l}`).join('\n');
  const [subject, setSubject] = useState('Re: your LiveWar3D feedback');
  const [body, setBody] = useState(`Hi,\n\nThanks for writing to us.\n\n\n\nYou wrote:\n${quote}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function send() {
    setBusy(true); setError('');
    try {
      await adminSend(`/api/admin/feedback/${item.id}/reply`, 'POST', { subject, body });
      onSent();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return (
    <Dialog title={`Reply to ${item.email}`} onClose={onClose} wide>
      <div className="space-y-3">
        <Field label="Subject"><input className={inputClass} value={subject} onChange={e => setSubject(e.target.value)} maxLength={150} /></Field>
        <Field label="Message" hint="Blank line: new paragraph · **bold** · [link text](https://…)">
          <textarea className={`${inputClass} min-h-[240px] font-mono text-[12.5px] leading-relaxed`} value={body} onChange={e => setBody(e.target.value)} />
        </Field>
        {error && <Notice level="critical">{error}</Notice>}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" onClick={send} disabled={busy || !subject.trim() || !body.trim()}>{busy ? 'Sending…' : 'Send reply'}</Button>
        </div>
      </div>
    </Dialog>
  );
}

function Item({ f, mail, onChange, onReply }) {
  const [note, setNote] = useState(f.admin_note || '');
  const [busy, setBusy] = useState(false);
  const save = async (fields) => {
    setBusy(true);
    try { await onChange(f, fields); } finally { setBusy(false); }
  };
  return (
    <li className="px-3 sm:px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
        <span className="rounded-full border border-white/15 px-2 py-0.5 text-slate-200">{KIND[f.kind] || f.kind}</span>
        {Number.isInteger(f.rating) && <Stars n={f.rating} />}
        <span className="text-slate-400 break-all">{f.email || 'no email'}{f.user_id ? ' · has an account' : ''}</span>
        {f.page && <span className="text-slate-500">on {f.page}</span>}
        <time className="ml-auto text-slate-400 whitespace-nowrap" dateTime={f.created_at} title={new Date(f.created_at).toLocaleString()}>{ago(f.created_at)}</time>
      </div>
      <p className="mt-2 text-[13px] text-slate-100 whitespace-pre-wrap break-words">{f.message}</p>
      {f.user_agent && <p className="mt-1 text-[11px] text-slate-500 truncate" title={f.user_agent}>{f.user_agent}</p>}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <select value={f.status} disabled={busy} onChange={e => save({ status: e.target.value })} aria-label="Status"
          className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 sm:py-1 text-[12px] text-slate-200">
          {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {f.email && <Button onClick={() => onReply(f)} disabled={!mail} title={mail ? '' : 'Email is not set up yet'}>{f.replied_at ? 'Reply again' : 'Reply'}</Button>}
        {f.replied_at && <span className="text-[11px] text-slate-400">replied {ago(f.replied_at)}</span>}
        <Button kind="danger" onClick={() => save(null)} disabled={busy}>Delete</Button>
      </div>
      <div className="mt-2 flex gap-2">
        <input className={inputClass} value={note} onChange={e => setNote(e.target.value)} maxLength={2000} placeholder="Private note (only you see it)" aria-label="Private note" />
        {note !== (f.admin_note || '') && <Button onClick={() => save({ adminNote: note })} disabled={busy}>Save</Button>}
      </div>
    </li>
  );
}

export default function FeedbackTab() {
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  const [status, setStatus] = useState('new');
  const [kind, setKind] = useState('all');
  const [query, setQuery] = useState('');
  const [replying, setReplying] = useState(null);
  const [flash, setFlash] = useState(null);

  const load = useCallback(async () => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      setState({ loading: false, data: await adminGet('/api/admin/feedback'), error: '' });
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const { loading, data, error } = state;
  const s = data?.summary;
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.rows || []).filter(f => (status === 'all' || f.status === status) && (kind === 'all' || f.kind === kind)
      && (!q || f.message.toLowerCase().includes(q) || (f.email || '').includes(q) || (f.admin_note || '').toLowerCase().includes(q)));
  }, [data, status, kind, query]);

  async function change(f, fields) {
    setFlash(null);
    try {
      if (fields === null) {
        if (!window.confirm('Delete this feedback for good?')) return;
        await adminSend(`/api/admin/feedback/${f.id}`, 'DELETE');
        setState(st => ({ ...st, data: { ...st.data, rows: st.data.rows.filter(x => x.id !== f.id) } }));
        return;
      }
      const r = await adminSend(`/api/admin/feedback/${f.id}`, 'PATCH', fields);
      setState(st => ({ ...st, data: { ...st.data, rows: st.data.rows.map(x => (x.id === f.id ? r.feedback : x)) } }));
    } catch (err) {
      setFlash({ level: 'critical', text: err.message });
    }
  }

  const nonEmptyWeeks = s ? s.byWeek : [];
  return (
    <div className="space-y-4 sm:space-y-5">
      <Toolbar onRefresh={load} loading={loading} note="Sent with the Feedback button on the live map" />
      {error && <Notice level="critical">{error}</Notice>}
      {flash && <Notice level={flash.level}>{flash.text}</Notice>}

      {s && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <StatTile label="To read" value={s.byStatus.new} sub={`${s.byStatus.in_progress} in progress`} />
            <StatTile label="Last 30 days" value={s.last30d} sub={`${s.total} in all`} />
            <StatTile label="Average rating" value={s.avgRating != null ? `${s.avgRating} / 5` : '—'} sub={`${s.ratings} rated`} />
            <StatTile label="Bugs reported" value={s.byKind.bug} sub={`${s.byKind.idea} ideas · ${s.byKind.praise} praise`} />
          </div>
          <div className="grid lg:grid-cols-3 gap-3 sm:gap-4">
            <Panel className="lg:col-span-2">
              <BarChart title="Feedback per week" name="Messages" integer format={(v) => String(Math.round(v))} height={170}
                data={nonEmptyWeeks.map(w => ({ key: w.week, tick: weekTick(w.week), label: `Week of ${weekTick(w.week)}`, value: w.count }))} />
            </Panel>
            <Panel>
              <PanelTitle aside="ratings">Stars</PanelTitle>
              <MeterList format={(v) => String(v)} max={Math.max(1, ...s.ratingCounts)}
                rows={[5, 4, 3, 2, 1].map(n => ({ key: String(n), name: `${n} star${n === 1 ? '' : 's'}`, value: s.ratingCounts[n - 1] }))} />
            </Panel>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search messages"
              aria-label="Search feedback" className={`${inputClass} sm:!w-56`} />
            <Chips label="Status" value={status} onChange={setStatus} options={[
              ...Object.entries(STATUS).map(([id, label]) => ({ id, label, count: s.byStatus[id] })), { id: 'all', label: 'All', count: s.total },
            ]} />
            <Chips label="Kind" value={kind} onChange={setKind} options={[{ id: 'all', label: 'Any kind' }, ...Object.entries(KIND).map(([id, label]) => ({ id, label }))]} />
          </div>

          <Panel flush>
            {rows.length ? (
              <ul className="divide-y divide-white/5">
                {rows.map(f => <Item key={f.id} f={f} mail={data.mail} onChange={change} onReply={setReplying} />)}
              </ul>
            ) : <p className="px-4 py-6 text-center text-[12px] text-slate-400">{s.total ? 'Nothing here with these filters.' : 'No feedback yet.'}</p>}
          </Panel>
        </>
      )}

      {replying && (
        <Reply item={replying} onClose={() => setReplying(null)}
          onSent={() => { setReplying(null); setFlash({ level: 'good', text: `Reply sent to ${replying.email}` }); load(); }} />
      )}
    </div>
  );
}
