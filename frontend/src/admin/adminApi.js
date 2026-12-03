// Calls to the admin API (backend/routes/admin.js) with the Supabase token.
import { authFetch } from '../utils/authFetch.js';
import { BACKEND } from '../utils/config.js';

async function call(path, options = {}) {
  const r = await authFetch(`${BACKEND}${path}`, options);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(body.error || `HTTP ${r.status}`);
    err.status = r.status;
    err.code = body.code;
    throw err;
  }
  return body;
}

export const adminGet = (path) => call(path);

export const adminSend = (path, method, body) => call(path, {
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

// ── Formatting shared by the tabs ───────────────────────────────────────────
export function money(amount, currency = 'usd', digits = 2) {
  if (amount == null || !Number.isFinite(Number(amount))) return '—';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency: currency.toUpperCase(),
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(amount);
  } catch {
    return `${Number(amount).toFixed(digits)} ${currency.toUpperCase()}`;
  }
}

export const day = (iso) => (iso ? String(iso).slice(0, 10) : '—');

export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '—';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 90) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
