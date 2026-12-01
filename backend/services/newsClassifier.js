/**
 * newsClassifier.js — LLM review of headlines before they become map alerts.
 *
 * The keyword rules in aiDanger.classifySeverity are fast but blind to context
 * (opinion vs. event, "strike" by workers vs. missiles). When a model is available
 * this module asks it, in batches, whether each new headline reports a real
 * military/conflict event, how severe it is and where it happened. Results are
 * cached by headline, so each story is classified once.
 *
 * AI_CLASSIFY_NEWS:
 *   auto (default) — only when Ollama is configured (no quota to burn)
 *   on             — with any provider (Gemini free tier: ~1 call per news poll)
 *   off            — keyword rules only
 */

import { loadCache, saveCache } from './diskCache.js';
import { generateJSON, hasProvider, aiEnabled } from './llm.js';
import { headlineKey, cleanHeadline } from './textUtils.js';

const MAX_CACHE = 3000;
const BATCH_SIZE = 12;
const MAX_BATCHES_PER_RUN = 3;
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const KINDS = ['event', 'analysis', 'opinion', 'politics', 'other'];

let cache = new Map();
try {
  const disk = loadCache('news_ai_class', null);
  if (Array.isArray(disk)) cache = new Map(disk.slice(-MAX_CACHE));
} catch { /* ignore */ }

function persist() {
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  saveCache('news_ai_class', [...cache]);
}

export function classifierEnabled() {
  const mode = String(process.env.AI_CLASSIFY_NEWS || 'auto').trim().toLowerCase();
  if (mode === 'off' || mode === 'false' || mode === '0') return false;
  if (mode === 'on' || mode === 'true' || mode === '1') return aiEnabled();
  return hasProvider('ollama');
}

/** Cached classification for a news item, or null. */
export function getClassification(item) {
  const key = headlineKey(item?.title);
  return key ? cache.get(key) || null : null;
}

const SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          i: { type: 'integer' },
          relevant: { type: 'boolean' },
          kind: { type: 'string', enum: KINDS },
          severity: { type: 'string', enum: SEVERITIES },
          place: { type: 'string' },
          country: { type: 'string' },
        },
        required: ['i', 'relevant', 'kind', 'severity', 'place', 'country'],
      },
    },
  },
  required: ['items'],
};

const SYSTEM = 'You classify news headlines for a military activity map. You judge only from the headline and summary given; you never add facts.';

function buildPrompt(batch) {
  const lines = batch.map((n, i) =>
    `${i}. ${cleanHeadline(n.title)}${n.description && !/^Reported:/.test(n.description) ? ` — ${cleanHeadline(n.description).slice(0, 160)}` : ''}`
  ).join('\n');
  return `Classify each headline.

${lines}

For each, return:
- i: the number above
- relevant: true only if it reports military activity, armed conflict, attacks, weapons, defence or security events
- kind: event (something happened), analysis, opinion, politics (diplomacy, elections, statements, court cases), or other
- severity:
  critical = an attack, strike, explosion, missile/drone launch, interception or battle that just happened
  high = deaths or injuries in a conflict, troop/warship movements, clashes, a seized vessel
  medium = exercises, deployments, sanctions, threats, warnings, tensions
  low = everything else
- place: the most specific place where it happened (city, region or sea), or "" if none
- country: the country of that place, or ""`;
}

let running = false;

/**
 * Classify headlines not seen before (at most MAX_BATCHES_PER_RUN × BATCH_SIZE).
 * Resolves to the number of newly classified items; never throws.
 */
export async function classifyPending(newsItems = []) {
  if (running || !classifierEnabled()) return 0;
  const pending = [];
  const seen = new Set();
  for (const n of newsItems) {
    const key = headlineKey(n.title);
    if (!key || cache.has(key) || seen.has(key)) continue;
    seen.add(key);
    pending.push({ ...n, _key: key });
  }
  if (pending.length === 0) return 0;

  running = true;
  let done = 0;
  try {
    for (let b = 0; b < MAX_BATCHES_PER_RUN && b * BATCH_SIZE < pending.length; b++) {
      const batch = pending.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
      let data;
      try {
        ({ data } = await generateJSON({
          task: `news-classify ×${batch.length}`, system: SYSTEM, prompt: buildPrompt(batch),
          schema: SCHEMA, temperature: 0.1, maxTokens: 120 * batch.length + 100,
          timeoutMs: { ollama: 180_000, gemini: 25_000 },
        }));
      } catch (err) {
        console.warn('[NewsAI] batch failed:', err.message);
        break;   // providers down — the keyword rules keep working; retry next poll
      }
      for (const r of Array.isArray(data?.items) ? data.items : []) {
        const n = batch[Number(r.i)];
        if (!n) continue;
        cache.set(n._key, {
          relevant: r.relevant !== false,
          kind: KINDS.includes(r.kind) ? r.kind : 'other',
          severity: SEVERITIES.includes(r.severity) ? r.severity : 'low',
          place: typeof r.place === 'string' ? r.place.trim().slice(0, 80) : '',
          country: typeof r.country === 'string' ? r.country.trim().slice(0, 60) : '',
          at: Date.now(),
        });
        done++;
      }
    }
    if (done > 0) {
      persist();
      console.log(`[NewsAI] classified ${done} headlines (${Math.max(0, pending.length - done)} still pending)`);
    }
  } finally {
    running = false;
  }
  return done;
}
