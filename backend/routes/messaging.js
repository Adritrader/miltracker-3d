/**
 * routes/messaging.js — newsletter, emails to accounts and feedback.
 *
 * Public:
 *   POST /api/newsletter/subscribe   join (double opt-in when email is set up)
 *   GET  /email/confirm              confirm a newsletter subscription (signed link)
 *   GET  /email/unsubscribe          page with an Unsubscribe button (signed link)
 *   POST /email/unsubscribe          unsubscribe (the button, and mail apps' one-click)
 *   POST /api/feedback               feedback from the live map
 * Admin (requireAdmin): /api/admin/email/*, /api/admin/newsletter*, /api/admin/feedback*
 *
 * The /email pages live outside /api so the optional REST_API_KEY check never
 * blocks a link opened from an email.
 */

import express from 'express';
import rateLimit from 'express-rate-limit';
import { requireAdmin } from '../services/access.js';
import {
  isEnabled as dbEnabled, supabaseClient, listAuthUsers, listProfiles, needsMigration,
  subscribeNewsletter, setNewsletterStatus, listNewsletter, updateNewsletterRow, deleteNewsletterRow,
  insertCampaign, updateCampaign, listCampaigns, getCampaign, listSuppressions, addSuppression, removeSuppression,
  insertFeedback, listFeedback, updateFeedback, deleteFeedback,
} from '../services/supabaseStore.js';
import {
  mailConfigured, mailStatus, renderEmail, sendEmails, emailLink, linkTokenValid, publicBase, unsubscribeHeaders, LISTS,
} from '../services/mailer.js';
import {
  SEGMENTS, pickAudience, validateMessage, newsletterSummary, isEmail,
  validateFeedback, validateFeedbackUpdate, feedbackSummary,
} from '../services/outreach.js';
import { MIGRATION_HINT, dbFailure } from './admin.js';

const ROW_ID = /^\d{1,15}$/;
const MAX_SEND = 10_000;
const CONFIRM_RESEND_MS = 24 * 3600_000;
const REASON = {
  users: "You're getting this because you have an account at LiveWar3D.",
  newsletter: "You're getting this because you subscribed to LiveWar3D briefings.",
};

// ── Small HTML pages for the links in emails ────────────────────────────────
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function page(title, message, extra = '') {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · LiveWar3D</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#050810;color:#e2e8f0;font:15px/1.6 Inter,Segoe UI,Helvetica,Arial,sans-serif;padding:24px}
main{max-width:420px;text-align:center}h1{font-size:20px;margin:0 0 8px}p{color:#94a3b8;margin:0 0 20px}
.brand{font-family:Consolas,Menlo,monospace;letter-spacing:2px;color:#00e5ff;font-size:13px;margin-bottom:24px;display:block;text-decoration:none}
button{font:inherit;padding:10px 20px;border-radius:8px;border:1px solid rgba(56,189,248,.5);background:rgba(14,165,233,.2);color:#e0f2fe;cursor:pointer}
a{color:#7dd3fc}</style></head><body><main><a class="brand" href="https://livewar3d.com">LIVEWAR3D</a>
<h1>${esc(title)}</h1><p>${message}</p>${extra}<p><a href="https://livewar3d.com">Back to the live map</a></p></main></body></html>`;
}

/** Signed link parameters → { list, email } or null. */
function linkParams(req) {
  const list = String(req.query.l || '');
  const email = String(req.query.e || '').trim().toLowerCase();
  if (!LISTS.has(list) || !isEmail(email) || !linkTokenValid(list, email, String(req.query.t || ''))) return null;
  return { list, email };
}

export function createMessagingRouter() {
  const router = express.Router();

  // Forms anyone can post: a few per IP, so nobody floods the inbox or the table
  const formLimiter = rateLimit({
    windowMs: 15 * 60_000, max: 10, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many attempts, please try again in a few minutes.' },
  });
  const linkLimiter = rateLimit({ windowMs: 60_000, max: 120, standardHeaders: true, legacyHeaders: false });
  const confirmSentAt = new Map();   // email → when its confirmation email went out

  // ── Newsletter: join ──────────────────────────────────────────────────────
  router.post('/api/newsletter/subscribe', formLimiter, async (req, res) => {
    const raw = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    if (!isEmail(raw)) return res.status(400).json({ error: 'Invalid email address' });
    const email = raw.toLowerCase();
    if (!dbEnabled()) {
      console.warn('[Newsletter] subscription received but no database is configured — it was NOT stored');
      return res.json({ ok: true });
    }
    // Double opt-in when we can send the confirmation; otherwise subscribed at once
    const doubleOptIn = mailConfigured();
    try {
      const r = await subscribeNewsletter(email, { status: doubleOptIn ? 'pending' : 'active', source: 'site' });
      if (r.status !== 'pending' || r.legacy) return res.json({ ok: true });
      const last = confirmSentAt.get(email) || 0;
      if (Date.now() - last > CONFIRM_RESEND_MS) {
        confirmSentAt.set(email, Date.now());
        const link = emailLink(publicBase(req), 'confirm', 'newsletter', email);
        const msg = renderEmail({
          subject: 'Confirm your LiveWar3D briefings',
          preheader: 'One click and you are in.',
          body: `## One more step\n\nPlease confirm that you want LiveWar3D briefings at this address:\n\n[Confirm my subscription](${link})\n\nIf you did not ask for this, ignore this email: you will not get anything else from us.`,
          footer: { reason: 'Someone (hopefully you) entered this address at livewar3d.com.' },
        });
        await sendEmails([{ to: email, ...msg }], { pauseMs: 0 });
      }
      res.json({ ok: true, confirm: true });
    } catch (err) {
      console.error('[Newsletter] subscribe error:', err.message);   // no email in logs (PII)
      res.json({ ok: true });                                          // never show DB errors to visitors
    }
  });

  router.get('/email/confirm', linkLimiter, async (req, res) => {
    const p = linkParams(req);
    if (!p || p.list !== 'newsletter') return res.status(400).send(page('Link not valid', 'This confirmation link is broken or was changed. Please subscribe again on the site.'));
    try {
      const found = await setNewsletterStatus(p.email, 'active');
      if (!found) return res.status(404).send(page('Not on the list', 'We could not find this address. Please subscribe again on the site.'));
      res.send(page("You're subscribed", 'Thanks for confirming. The next LiveWar3D briefing will reach your inbox.'));
    } catch (err) {
      console.error('[Newsletter] confirm error:', err.message);
      res.status(500).send(page('Something went wrong', 'Please try the link again in a few minutes.'));
    }
  });

  // ── Unsubscribe (newsletter or announcements) ─────────────────────────────
  router.get('/email/unsubscribe', linkLimiter, (req, res) => {
    const p = linkParams(req);
    if (!p) return res.status(400).send(page('Link not valid', 'This unsubscribe link is broken or was changed. Reply to the email and we will remove you by hand.'));
    const what = p.list === 'newsletter' ? 'the LiveWar3D briefings' : 'announcements from LiveWar3D';
    // A button, not an automatic unsubscribe: mail scanners open links on their own
    res.send(page('Unsubscribe', `Stop sending ${what} to <b>${esc(p.email)}</b>?`,
      '<form method="post"><button type="submit">Unsubscribe</button></form>'));
  });

  router.post('/email/unsubscribe', linkLimiter, async (req, res) => {
    const p = linkParams(req);
    if (!p) return res.status(400).send(page('Link not valid', 'This unsubscribe link is broken or was changed. Reply to the email and we will remove you by hand.'));
    try {
      if (p.list === 'newsletter') await setNewsletterStatus(p.email, 'unsubscribed');
      else await addSuppression(p.email, 'unsubscribed');
      console.log(`[Email] unsubscribe from ${p.list}`);
      res.send(page("You're unsubscribed", p.list === 'newsletter'
        ? 'You will not get the briefings any more. You can subscribe again on the site at any time.'
        : 'You will not get announcements any more. Emails about your account and payments still arrive.'));
    } catch (err) {
      console.error('[Email] unsubscribe error:', err.message);
      res.status(500).send(page('Something went wrong', 'Please try again in a few minutes, or reply to the email and we will remove you by hand.'));
    }
  });

  // ── Feedback from the live map ────────────────────────────────────────────
  router.post('/api/feedback', formLimiter, async (req, res) => {
    const body = req.body || {};
    if (body.website) return res.json({ ok: true });   // honeypot field: a bot filled it
    const v = validateFeedback(body);
    if (v.error) return res.status(400).json({ error: v.error });
    if (!dbEnabled()) return res.status(503).json({ error: 'Feedback is not available right now' });
    let user = null;
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (token && supabaseClient) {
      try { user = (await supabaseClient.auth.getUser(token)).data?.user || null; } catch { /* sent as a visitor */ }
    }
    try {
      await insertFeedback({
        ...v.feedback,
        email: v.feedback.email || user?.email?.toLowerCase() || null,
        user_id: user?.id || null,
        user_agent: String(req.headers['user-agent'] || '').slice(0, 300) || null,
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('[Feedback] save error:', err.message);
      res.status(503).json({ error: 'Feedback could not be saved, please try again later' });
    }
  });

  // ══ Admin ═════════════════════════════════════════════════════════════════

  // Sends: stored in email_campaigns; kept in memory too, so the panel shows
  // progress (and history before migration 008 is run)
  const memory = [];            // newest first, at most 30
  let sending = null;           // the campaign being sent

  const remember = (c) => { memory.unshift(c); memory.length = Math.min(memory.length, 30); };

  async function startCampaign({ kind, audience, subject, body, recipients, list, by, base }) {
    const row = { kind, audience, subject, body, recipients: recipients.length, sent: 0, failed: 0, status: 'sending', created_by: by };
    let campaign;
    let stored = false;
    try {
      campaign = await insertCampaign(row);
      stored = true;
    } catch (err) {
      if (!needsMigration(err)) console.error('[Email] campaign log error:', err.message);
      campaign = { ...row, id: `m${Date.now()}`, created_at: new Date().toISOString() };
    }
    campaign = { ...campaign, stored };
    remember(campaign);
    sending = campaign;

    const messages = recipients.map(r => {
      const unsubscribeUrl = list ? emailLink(base, 'unsubscribe', list, r.email) : null;
      const m = renderEmail({ subject, body, footer: { reason: list ? REASON[kind] : '', unsubscribeUrl } });
      return { to: r.email, ...m, headers: unsubscribeHeaders(unsubscribeUrl) };
    });
    // In the background: the panel polls the history for progress
    (async () => {
      let result;
      try {
        result = await sendEmails(messages, { onProgress: (p) => Object.assign(campaign, p) });
      } catch (err) {
        result = { sent: 0, failed: messages.length, errors: [err.message] };
      }
      Object.assign(campaign, {
        sent: result.sent, failed: result.failed,
        status: result.failed === 0 ? 'sent' : result.sent === 0 ? 'failed' : 'partial',
        error: result.errors[0] || null,
        finished_at: new Date().toISOString(),
      });
      sending = null;
      console.log(`[Email] ${kind} campaign ${campaign.id}: ${result.sent} sent, ${result.failed} failed`);
      if (stored) {
        updateCampaign(campaign.id, {
          sent: campaign.sent, failed: campaign.failed, status: campaign.status, error: campaign.error, finished_at: campaign.finished_at,
        }).catch(err => console.error('[Email] campaign update error:', err.message));
      }
    })();
    return campaign;
  }

  async function suppressedSet() {
    try { return new Set((await listSuppressions()).map(r => r.email.toLowerCase())); } catch { return new Set(); }
  }

  /** Recipients for { kind, segment, emails } → { recipients, suppressed, list, error? }. */
  async function resolve({ kind, segment, emails }) {
    if (kind === 'newsletter') {
      const { rows } = await listNewsletter();
      const recipients = rows.filter(r => r.status === 'active' && isEmail(r.email)).map(r => ({ email: r.email.toLowerCase(), userId: null }));
      return { recipients, suppressed: 0, list: 'newsletter' };
    }
    const [users, profiles, suppressed] = await Promise.all([listAuthUsers(), listProfiles().catch(() => []), suppressedSet()]);
    const r = pickAudience({ users, profiles, segment, emails, suppressed });
    return { ...r, list: segment === 'custom' ? null : 'announcements' };
  }

  router.get('/api/admin/email/status', requireAdmin, async (req, res) => {
    try {
      const [users, profiles, suppressed] = await Promise.all([
        dbEnabled() ? listAuthUsers() : [], dbEnabled() ? listProfiles().catch(() => []) : [], dbEnabled() ? suppressedSet() : new Set(),
      ]);
      res.json({
        ...mailStatus(),
        linksBase: publicBase(req),
        adminEmail: req.user?.email || null,
        sending: sending ? { id: sending.id, sent: sending.sent, failed: sending.failed, recipients: sending.recipients } : null,
        suppressed: suppressed.size,
        segments: SEGMENTS.map(s => ({
          ...s, count: s.id === 'custom' ? null : pickAudience({ users, profiles, segment: s.id, suppressed }).recipients.length,
        })),
      });
    } catch (err) {
      console.error('[Admin] email status error:', err.message);
      res.status(500).json({ error: 'Failed to load the audiences' });
    }
  });

  router.post('/api/admin/email/audience', requireAdmin, async (req, res) => {
    const kind = req.body?.kind === 'newsletter' ? 'newsletter' : 'users';
    try {
      const r = await resolve({ kind, segment: req.body?.segment, emails: req.body?.emails });
      if (r.error) return res.status(400).json({ error: r.error });
      res.json({ count: r.recipients.length, suppressed: r.suppressed, sample: r.recipients.slice(0, 8).map(x => x.email) });
    } catch (err) {
      console.error('[Admin] audience error:', err.message);
      res.status(500).json({ error: 'Failed to load the audience' });
    }
  });

  router.post('/api/admin/email/preview', requireAdmin, (req, res) => {
    const kind = req.body?.kind === 'newsletter' ? 'newsletter' : 'users';
    const direct = req.body?.segment === 'custom';
    const subject = String(req.body?.subject || '').slice(0, 150) || '(no subject)';
    const body = String(req.body?.body || '').slice(0, 20_000) || '(empty)';
    const unsubscribeUrl = direct ? null : `${publicBase(req)}/email/unsubscribe?preview`;
    res.json(renderEmail({ subject, body, footer: { reason: direct ? '' : REASON[kind], unsubscribeUrl } }));
  });

  router.post('/api/admin/email/send', requireAdmin, async (req, res) => {
    if (!mailConfigured()) return res.status(503).json({ error: 'Email is not set up yet (RESEND_API_KEY and EMAIL_FROM)', code: 'MAIL_NOT_CONFIGURED' });
    const b = req.body || {};
    const kind = b.kind === 'newsletter' ? 'newsletter' : 'users';
    const msg = validateMessage(b);
    if (msg.error) return res.status(400).json({ error: msg.error });
    const base = publicBase(req);

    if (b.test === true) {
      const to = req.user?.email;
      if (!to) return res.status(400).json({ error: 'Your admin account has no email' });
      const list = kind === 'newsletter' ? 'newsletter' : b.segment === 'custom' ? null : 'announcements';
      const unsubscribeUrl = list ? emailLink(base, 'unsubscribe', list, to) : null;
      const m = renderEmail({ subject: `[Test] ${msg.subject}`, body: msg.body, footer: { reason: list ? REASON[kind] : '', unsubscribeUrl } });
      try {
        const r = await sendEmails([{ to, ...m, headers: unsubscribeHeaders(unsubscribeUrl) }], { pauseMs: 0 });
        if (r.failed) return res.status(502).json({ error: r.errors[0] || 'Could not send' });
        return res.json({ ok: true, to });
      } catch (err) {
        return res.status(502).json({ error: err.message });
      }
    }

    if (sending) return res.status(409).json({ error: 'Another email is still being sent; wait until it finishes' });
    try {
      const r = await resolve({ kind, segment: b.segment, emails: b.emails });
      if (r.error) return res.status(400).json({ error: r.error });
      if (!r.recipients.length) return res.status(400).json({ error: 'Nobody in this audience' });
      if (r.recipients.length > MAX_SEND) return res.status(400).json({ error: `At most ${MAX_SEND} recipients per send` });
      // The page shows "Send to N people": refuse if the audience changed since
      if (Number(b.expectCount) !== r.recipients.length) {
        return res.status(409).json({ error: `The audience is now ${r.recipients.length} people; check it and send again`, count: r.recipients.length });
      }
      const campaign = await startCampaign({
        kind: kind === 'users' && b.segment === 'custom' ? 'direct' : kind,
        audience: kind === 'newsletter' ? 'subscribers' : b.segment,
        subject: msg.subject, body: msg.body, recipients: r.recipients, list: r.list,
        by: req.user?.email || null, base,
      });
      console.log(`[Admin] ${kind} email to ${r.recipients.length} by admin ${req.user.id}`);
      res.status(202).json({ campaign: { ...campaign } });
    } catch (err) {
      console.error('[Admin] send error:', err.message);
      res.status(500).json({ error: 'Failed to start sending' });
    }
  });

  router.get('/api/admin/email/campaigns', requireAdmin, async (req, res) => {
    let rows = [];
    let stored = true;
    try { rows = await listCampaigns(100); } catch (err) {
      stored = false;
      if (!needsMigration(err)) console.error('[Admin] campaigns error:', err.message);
    }
    // Live progress from memory wins over the stored row; unstored sends are added
    const live = new Map(memory.map(c => [String(c.id), c]));
    const merged = rows.map(r => ({ ...r, ...(live.get(String(r.id)) || {}), body: undefined }));
    for (const c of memory) if (!c.stored) merged.push({ ...c, body: undefined });
    merged.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const kinds = String(req.query.kind || '').split(',').filter(Boolean);
    res.json({ stored, hint: stored ? null : MIGRATION_HINT, campaigns: kinds.length ? merged.filter(c => kinds.includes(c.kind)) : merged });
  });

  router.get('/api/admin/email/campaigns/:id', requireAdmin, async (req, res) => {
    const id = req.params.id;
    const mem = memory.find(c => String(c.id) === id);
    if (mem) return res.json({ campaign: mem });
    if (!ROW_ID.test(id)) return res.status(404).json({ error: 'Not found' });
    try {
      const c = await getCampaign(Number(id));
      if (!c) return res.status(404).json({ error: 'Not found' });
      res.json({ campaign: c });
    } catch (err) { dbFailure(res, err, 'load the email'); }
  });

  router.get('/api/admin/email/suppressions', requireAdmin, async (req, res) => {
    try { res.json({ rows: await listSuppressions() }); } catch (err) { dbFailure(res, err, 'load the list'); }
  });

  router.delete('/api/admin/email/suppressions', requireAdmin, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!isEmail(email)) return res.status(400).json({ error: 'Invalid email' });
    try { await removeSuppression(email); res.json({ ok: true }); } catch (err) { dbFailure(res, err, 'update the list'); }
  });

  // ── Newsletter subscribers ────────────────────────────────────────────────
  router.get('/api/admin/newsletter', requireAdmin, async (req, res) => {
    try {
      const { legacy, rows } = await listNewsletter();
      res.json({
        legacy, hint: legacy ? MIGRATION_HINT : null,
        doubleOptIn: mailConfigured(),
        summary: newsletterSummary(rows),
        rows: rows.map(r => ({
          id: r.id, email: r.email, status: r.status || 'active', subscribedAt: r.subscribed_at || null,
          confirmedAt: r.confirmed_at || null, unsubscribedAt: r.unsubscribed_at || null, source: r.source || null,
        })),
      });
    } catch (err) { dbFailure(res, err, 'load the subscribers'); }
  });

  router.patch('/api/admin/newsletter/:id', requireAdmin, async (req, res) => {
    if (!ROW_ID.test(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
    const status = req.body?.status;
    if (status !== 'active' && status !== 'unsubscribed') return res.status(400).json({ error: 'status must be active or unsubscribed' });
    try {
      if (!(await updateNewsletterRow(Number(req.params.id), status))) return res.status(404).json({ error: 'Not found' });
      res.json({ ok: true });
    } catch (err) { dbFailure(res, err, 'update the subscriber'); }
  });

  router.delete('/api/admin/newsletter/:id', requireAdmin, async (req, res) => {
    if (!ROW_ID.test(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
    try {
      if (!(await deleteNewsletterRow(Number(req.params.id)))) return res.status(404).json({ error: 'Not found' });
      res.json({ ok: true });
    } catch (err) { dbFailure(res, err, 'delete the subscriber'); }
  });

  // ── Feedback ──────────────────────────────────────────────────────────────
  router.get('/api/admin/feedback', requireAdmin, async (req, res) => {
    try {
      const rows = await listFeedback();
      res.json({ summary: feedbackSummary(rows), rows, mail: mailConfigured() });
    } catch (err) { dbFailure(res, err, 'load the feedback'); }
  });

  router.patch('/api/admin/feedback/:id', requireAdmin, async (req, res) => {
    if (!ROW_ID.test(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
    const v = validateFeedbackUpdate(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    try {
      const row = await updateFeedback(Number(req.params.id), v.fields);
      if (!row) return res.status(404).json({ error: 'Not found' });
      res.json({ feedback: row });
    } catch (err) { dbFailure(res, err, 'update the feedback'); }
  });

  router.delete('/api/admin/feedback/:id', requireAdmin, async (req, res) => {
    if (!ROW_ID.test(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
    try {
      if (!(await deleteFeedback(Number(req.params.id)))) return res.status(404).json({ error: 'Not found' });
      res.json({ ok: true });
    } catch (err) { dbFailure(res, err, 'delete the feedback'); }
  });

  // Reply by email to whoever sent the feedback; marks it replied (and done if new)
  router.post('/api/admin/feedback/:id/reply', requireAdmin, async (req, res) => {
    if (!ROW_ID.test(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
    if (!mailConfigured()) return res.status(503).json({ error: 'Email is not set up yet (RESEND_API_KEY and EMAIL_FROM)', code: 'MAIL_NOT_CONFIGURED' });
    const msg = validateMessage(req.body || {});
    if (msg.error) return res.status(400).json({ error: msg.error });
    try {
      const row = (await listFeedback()).find(f => String(f.id) === req.params.id);
      if (!row) return res.status(404).json({ error: 'Not found' });
      if (!row.email || !isEmail(row.email)) return res.status(400).json({ error: 'This feedback has no email to reply to' });
      const m = renderEmail({ subject: msg.subject, body: msg.body });
      const r = await sendEmails([{ to: row.email, ...m }], { pauseMs: 0 });
      if (r.failed) return res.status(502).json({ error: r.errors[0] || 'Could not send' });
      const fields = { replied_at: new Date().toISOString(), ...(row.status === 'new' ? { status: 'done' } : {}) };
      const saved = await updateFeedback(row.id, fields);
      insertCampaign({
        kind: 'direct', audience: 'feedback', subject: msg.subject, body: msg.body, recipients: 1, sent: 1, failed: 0,
        status: 'sent', finished_at: fields.replied_at, created_by: req.user?.email || null,
      }).catch(() => {});
      res.json({ ok: true, feedback: saved });
    } catch (err) { dbFailure(res, err, 'send the reply'); }
  });

  return router;
}
