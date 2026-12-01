/**
 * llm.js — provider-agnostic access to a language model returning JSON.
 *
 * Providers are tried in the order given by AI_PROVIDERS (default "ollama,gemini");
 * a provider is skipped when it is not configured:
 *   - ollama: OLLAMA_URL (+ OLLAMA_MODEL, default qwen3.5:9b). Self-hosted, no quota.
 *   - gemini: GEMINI_API_KEY. Free tier has a daily quota.
 *
 * The Ollama host is usually a workstation whose GPU is shared with other work,
 * so this module is deliberately polite to it:
 *   - one request at a time (OLLAMA_MAX_CONCURRENCY), small context (OLLAMA_NUM_CTX),
 *     short keep-alive (OLLAMA_KEEP_ALIVE) so the model leaves VRAM when idle;
 *   - a circuit breaker: after a failure/timeout the provider is skipped for
 *     1 → 2 → 4 … 15 min, so a busy or powered-off PC adds no latency to every call
 *     and callers fall through to the next provider straight away.
 *
 * Env is read lazily (server.js calls dotenv.config() after the imports run).
 */

import fetch from 'node-fetch';
import { resolveGeminiModel, reportGeminiFailure, GEMINI_HOST, sanitizeGeminiError } from './geminiModel.js';

const env = (key, def = '') => String(process.env[key] ?? def).trim();
const envInt = (key, def) => {
  const n = parseInt(env(key, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : def;
};

// ─── Configuration ───────────────────────────────────────────────────────────

function ollamaConfig() {
  const url = env('OLLAMA_URL').replace(/\/+$/, '');
  if (!url) return null;
  return {
    url,
    model:     env('OLLAMA_MODEL', 'qwen3.5:9b'),
    numCtx:    envInt('OLLAMA_NUM_CTX', 4096),
    keepAlive: env('OLLAMA_KEEP_ALIVE', '5m'),
  };
}

/** Auth headers for an Ollama published behind a reverse proxy / Cloudflare Access. */
function ollamaHeaders() {
  const h = { 'Content-Type': 'application/json' };
  const bearer = env('OLLAMA_API_KEY');
  if (bearer) h.Authorization = `Bearer ${bearer}`;
  const cfId = env('OLLAMA_CF_ACCESS_CLIENT_ID');
  const cfSecret = env('OLLAMA_CF_ACCESS_CLIENT_SECRET');
  if (cfId && cfSecret) {
    h['CF-Access-Client-Id'] = cfId;
    h['CF-Access-Client-Secret'] = cfSecret;
  }
  return h;
}

/** Providers that are both requested (AI_PROVIDERS) and configured, in order. */
export function configuredProviders() {
  const requested = env('AI_PROVIDERS', 'ollama,gemini')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return [...new Set(requested)].filter(p =>
    (p === 'ollama' && ollamaConfig()) || (p === 'gemini' && env('GEMINI_API_KEY')));
}

export const aiEnabled = () => configuredProviders().length > 0;
export const hasProvider = (name) => configuredProviders().includes(name);

// ─── Circuit breaker ─────────────────────────────────────────────────────────

const BREAKER_BASE_MS = 60_000;
const BREAKER_MAX_MS  = 15 * 60_000;
const breaker = {
  ollama: { failures: 0, until: 0 },
  gemini: { failures: 0, until: 0 },
};
const isTripped = (p) => Date.now() < breaker[p].until;

function recordFailure(p) {
  const b = breaker[p];
  b.failures += 1;
  const wait = Math.min(BREAKER_BASE_MS * 2 ** (b.failures - 1), BREAKER_MAX_MS);
  b.until = Date.now() + wait;
  console.warn(`[LLM] ${p} unavailable — skipping it for ${Math.round(wait / 1000)}s`);
}

function recordSuccess(p) {
  breaker[p].failures = 0;
  breaker[p].until = 0;
}

// ─── Ollama concurrency gate ─────────────────────────────────────────────────
// A single consumer GPU runs one generation at a time anyway; queueing here
// keeps waiting time inside our own timeout instead of piling requests on Ollama.

let ollamaActive = 0;
const ollamaWaiters = [];

function acquireOllama(timeoutMs) {
  const max = envInt('OLLAMA_MAX_CONCURRENCY', 1);
  if (ollamaActive < max) { ollamaActive++; return Promise.resolve(); }
  if (ollamaWaiters.length >= 20) return Promise.reject(new Error('Ollama queue full'));
  return new Promise((resolve, reject) => {
    const waiter = { resolve, reject };
    waiter.timer = setTimeout(() => {
      const i = ollamaWaiters.indexOf(waiter);
      if (i >= 0) ollamaWaiters.splice(i, 1);
      reject(new Error('Timed out waiting for Ollama'));
    }, timeoutMs);
    ollamaWaiters.push(waiter);
  });
}

function releaseOllama() {
  const next = ollamaWaiters.shift();
  if (next) { clearTimeout(next.timer); next.resolve(); }   // hand the slot over
  else ollamaActive = Math.max(0, ollamaActive - 1);
}

// ─── JSON extraction ─────────────────────────────────────────────────────────

/** Parse the model's text as JSON, tolerating code fences or prose around it. */
export function parseModelJson(text) {
  const t = String(text || '').trim()
    .replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const m = t.match(/\{[\s\S]*\}/);
  if (m) {
    try { return JSON.parse(m[0]); } catch { /* fall through */ }
  }
  throw new Error('Model reply is not valid JSON');
}

// ─── Providers ───────────────────────────────────────────────────────────────

class ContentError extends Error {}  // the provider answered, but the answer is unusable

async function callOllama({ system, prompt, schema, temperature, maxTokens, timeoutMs }) {
  const cfg = ollamaConfig();
  const started = Date.now();
  await acquireOllama(timeoutMs);
  try {
    const remaining = Math.max(5_000, timeoutMs - (Date.now() - started));
    const body = {
      model: cfg.model,
      stream: false,
      think: false,           // qwen3.x would otherwise spend the budget on reasoning
      keep_alive: cfg.keepAlive,
      format: schema || 'json',
      options: { temperature, num_predict: maxTokens, num_ctx: cfg.numCtx },
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        { role: 'user', content: prompt },
      ],
    };
    const post = (b) => fetch(`${cfg.url}/api/chat`, {
      method: 'POST',
      headers: ollamaHeaders(),
      body: JSON.stringify(b),
      signal: AbortSignal.timeout(remaining),
    });

    let res = await post(body);
    if (res.status === 400) {
      // Models without a thinking mode reject the `think` field on some versions
      const txt = await res.text();
      if (/think/i.test(txt)) {
        delete body.think;
        res = await post(body);
      } else {
        throw new ContentError(`Ollama HTTP 400: ${txt.slice(0, 200)}`);
      }
    }
    if (res.status === 404) throw new Error(`Ollama model "${cfg.model}" not found (ollama pull ${cfg.model})`);
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);

    const data = await res.json();
    if (data.done_reason === 'length') throw new ContentError('Ollama reply truncated (num_predict too low)');
    return { data: parseModelJson(data?.message?.content), model: cfg.model };
  } finally {
    releaseOllama();
  }
}

async function callGemini({ system, prompt, temperature, maxTokens, timeoutMs }) {
  const key = env('GEMINI_API_KEY');
  const { apiVer, model } = await resolveGeminiModel(key);
  const generationConfig = { temperature, maxOutputTokens: maxTokens };
  if (apiVer === 'v1beta') generationConfig.responseMimeType = 'application/json';
  const res = await fetch(`${GEMINI_HOST}/${apiVer}/models/${model}:generateContent?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: system ? `${system}\n\n${prompt}` : prompt }] }],
      generationConfig,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const errTxt = await res.text();
    reportGeminiFailure(model, res.status);   // 404 → pick another model next time
    const err = new Error(`Gemini ${model} HTTP ${res.status}: ${sanitizeGeminiError(errTxt.slice(0, 200))}`);
    // 404 = retired model: re-resolving fixes it, so don't bench Gemini for minutes
    if (res.status === 404) throw new ContentError(err.message);
    throw err;
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  return { data: parseModelJson(text), model };
}

const CALLERS = { ollama: callOllama, gemini: callGemini };
const DEFAULT_TIMEOUT = { ollama: 90_000, gemini: 20_000 };

// ─── Public API ──────────────────────────────────────────────────────────────

const stats = { lastProvider: null, lastModel: null, lastSuccessAt: null, calls: 0, failures: 0, lastError: null };

/** Short, non-sensitive reason for /api/status (never the raw provider text). */
function errorReason(err) {
  const m = String(err?.message || '');
  const http = m.match(/HTTP (\d{3})/);
  if (http) return `HTTP ${http[1]}`;
  if (/abort|timeout|timed out/i.test(m)) return 'timeout';
  if (/not valid JSON|truncated/i.test(m)) return 'invalid JSON';
  if (/fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket/i.test(m)) return 'network';
  if (/No usable Gemini model/i.test(m)) return 'no usable model';
  if (/queue full|waiting for Ollama/i.test(m)) return 'busy';
  return 'error';
}

/**
 * Ask the first available provider for a JSON answer.
 *
 * @param {object}   opts
 * @param {string}   opts.prompt
 * @param {string}  [opts.system]
 * @param {object}  [opts.schema]       JSON schema (enforced by Ollama; Gemini gets JSON mode)
 * @param {number}  [opts.temperature=0.2]
 * @param {number}  [opts.maxTokens=600]
 * @param {object}  [opts.timeoutMs]    per provider, e.g. { ollama: 120000 }
 * @param {string[]}[opts.providers]    restrict/reorder providers for this call
 * @param {string}  [opts.task]         label for logs
 * @returns {Promise<{ data: object, provider: string, model: string }>}
 */
export async function generateJSON({
  prompt, system, schema, temperature = 0.2, maxTokens = 600,
  timeoutMs = {}, providers, task = 'llm',
}) {
  const order = (providers || configuredProviders()).filter(p => hasProvider(p));
  if (order.length === 0) throw new Error('No AI provider configured');

  const errors = [];
  for (const p of order) {
    if (isTripped(p)) { errors.push(`${p}: cooling down`); continue; }
    const started = Date.now();
    stats.calls++;
    try {
      const out = await CALLERS[p]({
        system, prompt, schema, temperature, maxTokens,
        timeoutMs: timeoutMs[p] ?? DEFAULT_TIMEOUT[p],
      });
      recordSuccess(p);
      Object.assign(stats, { lastProvider: p, lastModel: out.model, lastSuccessAt: new Date().toISOString() });
      console.log(`[LLM] ${task} via ${p}/${out.model} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
      return { data: out.data, provider: p, model: out.model };
    } catch (err) {
      stats.failures++;
      stats.lastError = { provider: p, reason: errorReason(err), task: String(task).split(' ')[0], at: new Date().toISOString() };
      const msg = sanitizeGeminiError(err.message);
      errors.push(`${p}: ${msg}`);
      console.warn(`[LLM] ${task} failed on ${p}: ${msg}`);
      // Bad content (invalid JSON, truncation) says nothing about availability
      if (!(err instanceof ContentError) && !/not valid JSON/.test(err.message)) recordFailure(p);
    }
  }
  throw new Error(`All AI providers failed (${errors.join(' | ')})`);
}

/** Check that Ollama answers and has the configured model (logs only; never throws). */
export async function probeOllama() {
  const cfg = ollamaConfig();
  if (!cfg) return 'disabled';
  try {
    const res = await fetch(`${cfg.url}/api/tags`, { headers: ollamaHeaders(), signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { models = [] } = await res.json();
    const found = models.some(m => m.name === cfg.model || m.model === cfg.model);
    console.log(found
      ? `[LLM] Ollama reachable at ${cfg.url} — model ${cfg.model} available`
      : `[LLM] Ollama reachable but model ${cfg.model} is missing — run: ollama pull ${cfg.model}`);
    return found ? 'up' : 'model_missing';
  } catch (err) {
    console.warn(`[LLM] Ollama not reachable at ${cfg.url}: ${err.message} — will fall back to the next provider`);
    return 'down';
  }
}

/** Summary for /api/status (no secrets, no raw errors). */
export function getAIStatus() {
  return {
    providers: configuredProviders(),
    ollama: !ollamaConfig() ? 'disabled' : isTripped('ollama') ? 'down' : 'up',
    gemini: !env('GEMINI_API_KEY') ? 'disabled' : isTripped('gemini') ? 'down' : 'up',
    lastProvider: stats.lastProvider,
    lastModel: stats.lastModel,
    lastSuccessAt: stats.lastSuccessAt,
    lastError: stats.lastError,   // e.g. { provider: 'gemini', reason: 'HTTP 429', task: 'aircraft-intel' }
    calls: stats.calls,
    failures: stats.failures,
  };
}
