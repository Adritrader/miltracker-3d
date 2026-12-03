// Announcements: the bar shown at the top of the live map, and posting the
// newest critical alert to X by hand.
import { useCallback, useEffect, useState } from 'react';
import { adminGet, adminSend, ago } from './adminApi.js';
import { BannerView } from '../components/SiteBanner.jsx';
import { Button, Notice, Panel, StatusChip } from './ui.jsx';

const EMPTY = { active: false, text: '', link: '', linkText: '', level: 'info', audience: 'all' };

function BannerEditor() {
  const [form, setForm] = useState(EMPTY);
  const [saved, setSaved] = useState(null);
  const [msg, setMsg] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    adminGet('/api/admin/banner')
      .then(({ banner }) => { if (banner) { setForm({ ...EMPTY, ...banner }); setSaved(banner); } })
      .catch(err => setMsg({ level: 'critical', text: err.message }));
  }, []);

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  async function save(nextActive) {
    setSaving(true); setMsg(null);
    try {
      const body = { ...form, active: nextActive };
      const r = await adminSend('/api/admin/banner', 'PUT', body);
      setForm({ ...EMPTY, ...r.banner }); setSaved(r.banner);
      setMsg(r.storedIn === 'database'
        ? { level: 'good', text: nextActive ? 'Banner is live. Open tabs pick it up within 5 minutes.' : 'Banner hidden.' }
        : { level: 'warning', text: `${nextActive ? 'Banner is live' : 'Banner hidden'}, but only kept until the next deploy: run backend/migrations/007_app_settings.sql in Supabase to keep it.` });
    } catch (err) {
      setMsg({ level: 'critical', text: err.message });
    } finally {
      setSaving(false);
    }
  }

  const field = 'w-full rounded-md border border-white/15 bg-black/30 px-3 py-1.5 text-[13px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60';
  return (
    <Panel>
      <div className="flex items-center gap-3 mb-3">
        <h3 className="text-[13px] font-semibold text-slate-200">Banner on the live map</h3>
        <StatusChip level={saved?.active ? 'good' : 'info'} label={saved?.active ? 'Live' : 'Off'} />
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="sm:col-span-2 block">
          <span className="text-[11px] text-slate-400">Text (max 200 characters)</span>
          <input className={field} maxLength={200} value={form.text} onChange={set('text')} placeholder="New: live cameras and 24/7 news TV in Pro" />
        </label>
        <label className="block">
          <span className="text-[11px] text-slate-400">Link (optional): /pro or https://…</span>
          <input className={field} maxLength={300} value={form.link} onChange={set('link')} placeholder="/pro" />
        </label>
        <label className="block">
          <span className="text-[11px] text-slate-400">Link text</span>
          <input className={field} maxLength={40} value={form.linkText} onChange={set('linkText')} placeholder="See Pro" />
        </label>
        <label className="block">
          <span className="text-[11px] text-slate-400">Style</span>
          <select className={field} value={form.level} onChange={set('level')}>
            <option value="info">Information</option>
            <option value="success">Good news</option>
            <option value="warning">Warning (maintenance, outage)</option>
          </select>
        </label>
        <label className="block">
          <span className="text-[11px] text-slate-400">Who sees it</span>
          <select className={field} value={form.audience} onChange={set('audience')}>
            <option value="all">Everyone</option>
            <option value="free">Only visitors without Pro</option>
            <option value="pro">Only Pro users</option>
          </select>
        </label>
      </div>
      <div className="mt-4">
        <div className="text-[11px] text-slate-400 mb-1">Preview</div>
        <div className="relative rounded-lg bg-[#050810] border border-white/10 p-3 flex justify-center">
          {form.text.trim()
            ? <BannerView banner={{ ...form, text: form.text.trim() }} onClose={() => {}} preview />
            : <span className="text-[12px] text-slate-500">Write a text to see the banner.</span>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button kind="primary" onClick={() => save(true)} disabled={saving || !form.text.trim()}>
          {saved?.active ? 'Update live banner' : 'Publish banner'}
        </Button>
        {saved?.active && <Button onClick={() => save(false)} disabled={saving}>Hide banner</Button>}
      </div>
      <p className="mt-2 text-[11px] text-slate-500">Visitors can close it; changing the text shows it again to everyone.</p>
      {msg && <div className="mt-3"><Notice level={msg.level}>{msg.text}</Notice></div>}
    </Panel>
  );
}

function TweetCard() {
  const [info, setInfo] = useState(null);
  const [msg, setMsg] = useState(null);
  const [posting, setPosting] = useState(false);

  const load = useCallback(() => {
    adminGet('/api/admin/tweet').then(setInfo).catch(err => setMsg({ level: 'critical', text: err.message }));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function post() {
    const what = info?.candidate ? `this alert:\n\n${info.candidate.text}` : 'the generic "LiveWar3D is live" post';
    if (!window.confirm(`Post to X now — ${what}`)) return;
    setPosting(true); setMsg(null);
    try {
      const r = await adminSend('/api/admin/tweet', 'POST', info?.candidate ? { alertId: info.candidate.id } : {});
      setMsg({ level: 'good', text: `Posted: ${r.tweeted}` });
      load();
    } catch (err) {
      setMsg({ level: 'critical', text: err.message });
    } finally {
      setPosting(false);
    }
  }

  const xState = { on: ['good', 'Posting enabled'], 'no-keys': ['warning', 'No X keys on the server'], 'disabled-local': ['warning', 'Disabled outside Railway'] }[info?.x] || ['info', '…'];
  return (
    <Panel>
      <div className="flex items-center gap-3 mb-3">
        <h3 className="text-[13px] font-semibold text-slate-200">Post to X</h3>
        <StatusChip level={xState[0]} label={xState[1]} />
      </div>
      <p className="text-[12px] text-slate-400 mb-2">
        Critical alerts are posted automatically (at most one every 15 minutes). Use this to post the newest one now.
      </p>
      {info?.candidate ? (
        <pre className="whitespace-pre-wrap rounded-lg border border-white/10 bg-black/30 p-3 text-[12px] text-slate-200 font-sans">{info.candidate.text}</pre>
      ) : (
        <p className="text-[12px] text-slate-300">No critical alert in the feed right now — the button posts the generic launch message.</p>
      )}
      {info?.candidate && <p className="mt-1 text-[11px] text-slate-500">Alert from {ago(info.candidate.timestamp)}</p>}
      <div className="mt-3"><Button kind="primary" onClick={post} disabled={posting || info?.x !== 'on'}>{posting ? 'Posting…' : 'Post now'}</Button></div>
      {msg && <div className="mt-3"><Notice level={msg.level}>{msg.text}</Notice></div>}
    </Panel>
  );
}

export default function AnnouncementsTab() {
  return (
    <div className="grid lg:grid-cols-2 gap-4 items-start">
      <BannerEditor />
      <TweetCard />
    </div>
  );
}
