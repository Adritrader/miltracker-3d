// Email users: write to every registered account or a segment (free, Pro,
// new, inactive…), see what was sent, and who asked not to get announcements.
import { useCallback, useEffect, useState } from 'react';
import { adminGet, adminSend, day } from './adminApi.js';
import { Composer, CampaignList } from './Composer.jsx';
import { Button, Notice, Panel, PanelTitle, StatusChip } from './ui.jsx';

const KINDS = ['users', 'direct'];

export function MailSetup({ status }) {
  return (
    <Panel>
      <PanelTitle>Set up sending (once)</PanelTitle>
      <p className="text-[12px] text-slate-300 mb-3">
        Emails go out through <a href="https://resend.com" target="_blank" rel="noopener noreferrer" className="text-sky-300 hover:text-sky-200">Resend</a> (free up to 3,000 a month, 100 a day).
      </p>
      <ol className="list-decimal pl-5 space-y-1.5 text-[12px] text-slate-300">
        <li>Create a Resend account → <b>Domains</b> → add <code className="text-sky-200">livewar3d.com</code> and copy the DNS records it shows (SPF, DKIM) to your domain's DNS. Wait until it says <i>Verified</i>.</li>
        <li>Resend → <b>API Keys</b> → create one with <i>Sending access</i>.</li>
        <li>Railway → backend → Variables: <code className="text-sky-200">RESEND_API_KEY</code> = that key, <code className="text-sky-200">EMAIL_FROM</code> = <code className="text-sky-200">LiveWar3D &lt;news@livewar3d.com&gt;</code>,
          and optionally <code className="text-sky-200">EMAIL_REPLY_TO</code> = your own inbox (replies go there).</li>
        <li>Also in Railway: <code className="text-sky-200">PUBLIC_BACKEND_URL</code> = this server's https address (now <code className="text-sky-200">{status?.linksBase || '…'}</code>), used by the unsubscribe links. Redeploy.</li>
        <li>Supabase → SQL Editor: run <code className="text-sky-200">backend/migrations/008_admin_tools.sql</code> to keep the history, unsubscribes and the newsletter's double opt-in.</li>
      </ol>
    </Panel>
  );
}

function Unsubscribed({ count }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setRows((await adminGet('/api/admin/email/suppressions')).rows); } catch (err) { setError(err.message); }
  }, []);
  async function remove(email) {
    if (!window.confirm(`Send announcements to ${email} again? Do this only if they asked for it.`)) return;
    try { await adminSend('/api/admin/email/suppressions', 'DELETE', { email }); load(); } catch (err) { setError(err.message); }
  }
  return (
    <details className="text-[12px]" onToggle={(e) => { if (e.currentTarget.open && !rows) load(); }}>
      <summary className="cursor-pointer text-slate-300 hover:text-slate-100 py-1">{count} {count === 1 ? 'address has' : 'addresses have'} unsubscribed from announcements</summary>
      {error && <Notice level="critical">{error}</Notice>}
      {rows && (
        <ul className="mt-2 divide-y divide-white/5">
          {rows.map(r => (
            <li key={r.email} className="py-1.5 flex items-center gap-3">
              <span className="break-all text-slate-200 flex-1">{r.email}</span>
              <span className="text-slate-400 whitespace-nowrap">{day(r.created_at)}</span>
              <Button onClick={() => remove(r.email)}>Remove</Button>
            </li>
          ))}
          {!rows.length && <li className="py-1.5 text-slate-400">None.</li>}
        </ul>
      )}
    </details>
  );
}

export default function EmailTab() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState({ n: 0, initial: null });
  const [sentKey, setSentKey] = useState(0);

  const load = useCallback(async () => {
    try { setStatus(await adminGet('/api/admin/email/status')); setError(''); } catch (err) { setError(err.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4 sm:space-y-5">
      {error && <Notice level="critical">{error}</Notice>}
      {status && !status.configured && <MailSetup status={status} />}
      {status?.configured && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-400">
          <StatusChip level="good" label={`Sending as ${status.from}`} />
          {status.replyTo && <span>Replies go to {status.replyTo}</span>}
          <span>Your tests go to {status.adminEmail}</span>
        </div>
      )}

      <div className="grid lg:grid-cols-5 gap-3 sm:gap-4">
        <Panel className="lg:col-span-3">
          <PanelTitle>New email</PanelTitle>
          {status ? (
            <Composer
              key={draft.n}
              kind="users"
              segments={status.segments}
              mail={{ configured: status.configured, adminEmail: status.adminEmail }}
              initial={draft.initial}
              onSent={() => { setSentKey(k => k + 1); load(); }}
            />
          ) : <p className="text-[12px] text-slate-400">Loading…</p>}
        </Panel>
        <div className="lg:col-span-2 space-y-3 sm:space-y-4">
          <Panel>
            <PanelTitle>Good to know</PanelTitle>
            <ul className="list-disc pl-4 space-y-1.5 text-[12px] text-slate-300">
              <li>Each person gets their own email: nobody sees the other addresses.</li>
              <li>Segments only include accounts that confirmed their email, except “Email not verified”.</li>
              <li>Every email to a segment has an <b>Unsubscribe</b> link; who uses it is left out next time. Messages to specific addresses don't have one.</li>
              <li>Send yourself a test first: mail apps show things the preview cannot.</li>
              <li>For news and briefings to people who asked for them, use the Newsletter.</li>
            </ul>
            {status?.suppressed > 0 && <div className="mt-3"><Unsubscribed count={status.suppressed} /></div>}
          </Panel>
        </div>
      </div>

      <Panel flush>
        <CampaignList kinds={KINDS} refreshKey={sentKey} onReuse={(initial) => setDraft(d => ({ n: d.n + 1, initial }))} />
      </Panel>
    </div>
  );
}
