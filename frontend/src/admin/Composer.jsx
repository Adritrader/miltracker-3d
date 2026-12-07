// Writing and sending an email from the panel (Email users, Newsletter, a
// single account from Users) and the history of what was sent. The server
// renders the email (the preview is exactly what is sent), resolves the
// audience and refuses a send if the audience changed since it was shown.
import { useCallback, useEffect, useRef, useState } from 'react';
import { adminGet, adminSend, ago } from './adminApi.js';
import { Button, DataTable, Field, Notice, StatusChip, inputClass } from './ui.jsx';

const HELP = 'Blank line: new paragraph · # Title · - list item · **bold** · [link text](https://…)';
const AUDIENCE = {
  verified: 'Every account', free: 'Free accounts', pro: 'Pro accounts', paying: 'Paying subscribers', manual: 'Pro by hand',
  new30: 'New accounts', inactive30: 'Inactive accounts', unverified: 'Email not verified', custom: 'Specific addresses',
  subscribers: 'Newsletter subscribers', feedback: 'Reply to feedback',
};
const STATUS = {
  sending: { level: 'info', label: 'Sending…' }, sent: { level: 'good', label: 'Sent' },
  partial: { level: 'warning', label: 'Partly sent' }, failed: { level: 'critical', label: 'Failed' },
};

function loadDraft(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}

/**
 * kind: 'users' | 'newsletter'. segments: [{ id, label, hint, count }] for
 * 'users'. lockedEmails: send only to these (a direct message; no selector,
 * no unsubscribe line). initial: { subject, body } to start from.
 */
export function Composer({ kind = 'users', segments = [], mail = {}, lockedEmails = null, initial = null, onSent }) {
  const draftKey = lockedEmails ? null : `lw3d-admin-draft-${kind}`;
  const saved = initial || (draftKey && loadDraft(draftKey)) || {};
  const [segment, setSegment] = useState(lockedEmails ? 'custom' : saved.segment || 'verified');
  const [emails, setEmails] = useState(lockedEmails || saved.emails || '');
  const [subject, setSubject] = useState(saved.subject || '');
  const [body, setBody] = useState(saved.body || '');
  const [audience, setAudience] = useState({ loading: true, count: null, sample: [], suppressed: 0, error: '' });
  const [preview, setPreview] = useState({ open: false, html: '' });
  const [busy, setBusy] = useState('');          // '' | 'test' | 'send'
  const [flash, setFlash] = useState(null);

  // Keep the draft while typing, so a reload does not lose it
  useEffect(() => {
    if (!draftKey) return;
    localStorage.setItem(draftKey, JSON.stringify({ segment, emails, subject, body }));
  }, [draftKey, segment, emails, subject, body]);

  // Who it goes to (debounced)
  useEffect(() => {
    let stop = false;
    setAudience(a => ({ ...a, loading: true, error: '' }));
    const timer = setTimeout(async () => {
      try {
        const r = await adminSend('/api/admin/email/audience', 'POST', { kind, segment, emails });
        if (!stop) setAudience({ loading: false, count: r.count, sample: r.sample, suppressed: r.suppressed, error: '' });
      } catch (err) {
        if (!stop) setAudience({ loading: false, count: null, sample: [], suppressed: 0, error: err.message });
      }
    }, segment === 'custom' ? 500 : 0);
    return () => { stop = true; clearTimeout(timer); };
  }, [kind, segment, emails]);

  // The rendered email, while the preview is open (debounced)
  useEffect(() => {
    if (!preview.open) return undefined;
    let stop = false;
    const timer = setTimeout(async () => {
      try {
        const r = await adminSend('/api/admin/email/preview', 'POST', { kind, segment, subject, body });
        if (!stop) setPreview(p => ({ ...p, html: r.html }));
      } catch { /* keep the last preview */ }
    }, 400);
    return () => { stop = true; clearTimeout(timer); };
  }, [preview.open, kind, segment, subject, body]);

  const ready = subject.trim() && body.trim();
  const count = audience.count;

  async function sendTest() {
    setBusy('test'); setFlash(null);
    try {
      const r = await adminSend('/api/admin/email/send', 'POST', { kind, segment, emails, subject, body, test: true });
      setFlash({ level: 'good', text: `Test sent to ${r.to}. Check how it looks before sending to everyone.` });
    } catch (err) {
      setFlash({ level: 'critical', text: err.message });
    } finally { setBusy(''); }
  }

  async function send() {
    if (!count) return;
    const who = lockedEmails ? lockedEmails : `${count} ${count === 1 ? 'person' : 'people'}`;
    if (!window.confirm(`Send "${subject.trim()}" to ${who}?\n\nThis cannot be undone.`)) return;
    setBusy('send'); setFlash(null);
    try {
      const r = await adminSend('/api/admin/email/send', 'POST', { kind, segment, emails, subject, body, expectCount: count });
      setFlash({ level: 'good', text: `Sending to ${count} ${count === 1 ? 'person' : 'people'}. Progress is in the history below.` });
      setSubject(''); setBody('');
      if (draftKey) localStorage.removeItem(draftKey);
      onSent?.(r.campaign);
    } catch (err) {
      if (err.status === 409 && err.message.includes('audience')) setAudience(a => ({ ...a, count: null }));
      setFlash({ level: 'critical', text: err.message });
    } finally { setBusy(''); }
  }

  const seg = segments.find(s => s.id === segment);
  return (
    <div className="space-y-3">
      {!lockedEmails && kind === 'users' && (
        <Field label="To">
          <select className={inputClass} value={segment} onChange={e => setSegment(e.target.value)}>
            {segments.map(s => (
              <option key={s.id} value={s.id}>{s.label}{s.hint ? ` — ${s.hint}` : ''}{s.count != null ? ` (${s.count})` : ''}</option>
            ))}
          </select>
        </Field>
      )}
      {!lockedEmails && segment === 'custom' && kind === 'users' && (
        <Field label="Addresses" hint="Separated by commas, spaces or new lines. A direct message: no unsubscribe line.">
          <textarea className={`${inputClass} min-h-[60px]`} value={emails} onChange={e => setEmails(e.target.value)} placeholder="name@example.com, other@example.com" />
        </Field>
      )}
      <Field label="Subject">
        <input className={inputClass} value={subject} onChange={e => setSubject(e.target.value)} maxLength={150}
          placeholder={kind === 'newsletter' ? 'This week: …' : 'News from LiveWar3D'} />
      </Field>
      <Field label="Message" hint={HELP}>
        <textarea className={`${inputClass} min-h-[220px] font-mono text-[12.5px] leading-relaxed`} value={body} onChange={e => setBody(e.target.value)}
          maxLength={20000} placeholder={'Hi,\n\nWe just added …\n\n- One thing\n- Another\n\n[Open the live map](https://livewar3d.com)'} />
      </Field>

      <div className="text-[12px] text-slate-300 min-h-[1.25rem]">
        {audience.error ? <span className="text-amber-200">{audience.error}</span>
          : audience.loading && count == null ? 'Counting recipients…'
            : count != null && (
              <span>
                Goes to <b className="text-slate-100">{count} {count === 1 ? 'person' : 'people'}</b>
                {seg && !lockedEmails && kind === 'users' ? ` (${seg.label.toLowerCase()})` : kind === 'newsletter' ? ' (confirmed subscribers)' : ''}
                {audience.suppressed ? ` · ${audience.suppressed} left out because they unsubscribed` : ''}
                {audience.sample.length > 0 && !lockedEmails && <span className="text-slate-400"> · e.g. {audience.sample.slice(0, 3).join(', ')}</span>}
              </span>
            )}
      </div>

      {flash && <Notice level={flash.level}>{flash.text}</Notice>}
      {!mail.configured && <Notice level="warning">Email is not set up yet, so nothing can be sent. The preview works.</Notice>}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => setPreview(p => ({ ...p, open: !p.open }))}>{preview.open ? 'Hide preview' : 'Preview'}</Button>
        <Button onClick={sendTest} disabled={!ready || !mail.configured || !!busy}
          title={mail.adminEmail ? `To ${mail.adminEmail}` : ''}>{busy === 'test' ? 'Sending…' : 'Send me a test'}</Button>
        <span className="ml-auto" />
        <Button kind="primary" onClick={send} disabled={!ready || !mail.configured || !count || !!busy || audience.loading}>
          {busy === 'send' ? 'Starting…' : count ? `Send to ${count} ${count === 1 ? 'person' : 'people'}` : 'Send'}
        </Button>
      </div>

      {preview.open && (
        <div className="rounded-lg overflow-hidden border border-white/10 bg-[#f1f5f9]">
          {preview.html
            ? <iframe title="Email preview" sandbox="" srcDoc={preview.html} className="w-full h-[520px] block bg-[#f1f5f9]" />
            : <p className="p-4 text-[12px] text-slate-600">Rendering…</p>}
        </div>
      )}
    </div>
  );
}

/** Emails sent from the panel, newest first; refreshes while one is being sent. */
export function CampaignList({ kinds, refreshKey = 0, onReuse }) {
  const [state, setState] = useState({ loading: true, rows: [], hint: null, error: '' });
  const timer = useRef(null);

  const kindKey = kinds.join(',');   // a string, so a new array each render does not reload
  const load = useCallback(async () => {
    try {
      const r = await adminGet(`/api/admin/email/campaigns?kind=${kindKey}`);
      setState({ loading: false, rows: r.campaigns, hint: r.hint, error: '' });
      return r.campaigns.some(c => c.status === 'sending');
    } catch (err) {
      setState(s => ({ ...s, loading: false, error: err.message }));
      return false;
    }
  }, [kindKey]);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      const busy = await load();
      if (!stop && busy) timer.current = setTimeout(tick, 3000);
    };
    tick();
    return () => { stop = true; clearTimeout(timer.current); };
  }, [load, refreshKey]);

  async function reuse(c) {
    try {
      const r = await adminGet(`/api/admin/email/campaigns/${c.id}`);
      onReuse?.({ subject: r.campaign.subject, body: r.campaign.body, segment: r.campaign.audience });
    } catch (err) {
      setState(s => ({ ...s, error: err.message }));
    }
  }

  return (
    <div>
      {state.error && <div className="p-3"><Notice level="critical">{state.error}</Notice></div>}
      {state.hint && <div className="p-3 pb-0"><Notice level="info">History is kept only until the next deploy. {state.hint}</Notice></div>}
      <DataTable
        caption="Sent"
        rows={state.rows}
        rowKey={c => String(c.id)}
        empty={state.loading ? 'Loading…' : 'Nothing sent yet.'}
        columns={[
          { key: 'subject', label: 'Subject', render: c => (
            <>
              <div className="text-slate-100 break-words">{c.subject}</div>
              <div className="text-[11px] text-slate-500">{AUDIENCE[c.audience] || c.audience || ''}{c.created_by ? ` · by ${c.created_by}` : ''}</div>
            </>
          ) },
          { key: 'status', label: 'Status', aside: true, td: 'whitespace-nowrap', render: c => <StatusChip {...(STATUS[c.status] || STATUS.sent)} /> },
          { key: 'count', label: 'Delivered to Resend', align: 'right', td: 'whitespace-nowrap tabular-nums', render: c => (
            <span title={c.error || ''}>{c.sent} of {c.recipients}{c.failed ? <span className="text-red-300"> · {c.failed} failed</span> : ''}</span>
          ) },
          { key: 'when', label: 'When', td: 'whitespace-nowrap text-slate-300', render: c => <time dateTime={c.created_at} title={new Date(c.created_at).toLocaleString()}>{ago(c.created_at)}</time> },
          { key: 'actions', label: '', wide: true, render: c => (onReuse && c.kind !== 'direct'
            ? <Button onClick={() => reuse(c)}>Use as draft</Button> : null) },
        ]}
      />
    </div>
  );
}
