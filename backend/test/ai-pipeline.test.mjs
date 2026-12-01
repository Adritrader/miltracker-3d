// AI pipeline (llm.js, threat analysis, aircraft intel, news review) against a fake
// Ollama server — no model or GPU needed. Run: npm test (from backend/)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lw3d-test-'));

let mode = 'ok';   // ok | fail | think400 | badjson
const calls = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b' }] }));
    const b = JSON.parse(body || '{}');
    calls.push({ headers: req.headers, body: b });
    if (mode === 'fail') { res.statusCode = 500; return res.end('boom'); }
    if (mode === 'think400' && 'think' in b) { res.statusCode = 400; return res.end('{"error":"model does not support thinking"}'); }
    const prompt = b.messages.at(-1).content;
    let out = '{}';
    if (mode === 'badjson') out = 'no json here';
    else if (prompt.includes('threat assessment')) {
      out = JSON.stringify({ threatLevel: 'high', summary: 'Strikes continue.', recommendations: ['a', 'b', 'c', 'd'], hotspots: [
        { location: 'Kyiv', lat: 50.45, lon: 30.52, reason: 'drones' }, { location: 'Null Island', lat: 0, lon: 0, reason: 'x' }, { location: 'Bad', lat: 123, lon: 0, reason: 'x' }] });
    } else if (prompt.includes('Identify this aircraft')) {
      out = JSON.stringify({ country: 'United States', countryCode: 'us', airBase: 'Unknown', squadron: 'unknown', role: 'Transport', aircraftName: 'C-17A Globemaster III', unitInsignia: 'N/A', confidence: 'medium' });
    } else if (prompt.includes('Classify each headline')) {
      const n = (prompt.match(/^\d+\. /gm) || []).length;
      out = JSON.stringify({ items: Array.from({ length: n }, (_, i) => ({ i, relevant: true, kind: 'event', severity: 'high', place: 'Kherson', country: 'Ukraine' })) });
    }
    res.end(JSON.stringify({ message: { role: 'assistant', content: out }, done: true, done_reason: 'stop' }));
  });
});

let llm, danger, intel, cls;
before(async () => {
  await new Promise(r => server.listen(0, r));
  Object.assign(process.env, {
    OLLAMA_URL: `http://127.0.0.1:${server.address().port}/`, OLLAMA_MODEL: 'qwen3.5:9b',
    OLLAMA_CF_ACCESS_CLIENT_ID: 'cid', OLLAMA_CF_ACCESS_CLIENT_SECRET: 'secret',
    AI_PROVIDERS: 'ollama,gemini', AI_CLASSIFY_NEWS: 'auto',
  });
  delete process.env.GEMINI_API_KEY;
  llm = await import('../services/llm.js');
  danger = await import('../services/aiDanger.js');
  intel = await import('../services/aiAircraftIntel.js');
  cls = await import('../services/newsClassifier.js');
});
after(() => server.close());

const news = [
  'Russian drones strike Kherson energy grid overnight',
  'Ukraine says it shot down 80 drones',
  'Gaza ceasefire talks resume in Cairo',
].map((title, i) => ({ title, url: `https://example.org/${i}`, source: 'Example', publishedAt: new Date().toISOString() }));

test('AI pipeline with a self-hosted Ollama', async (t) => {
  await t.test('only configured providers are used; probe sees the model', async () => {
    assert.deepEqual(llm.configuredProviders(), ['ollama']);
    assert.equal(await llm.probeOllama(), 'up');
  });

  await t.test('threat analysis: JSON schema, no thinking, small context, CF Access headers, coordinates validated', async () => {
    const r = await danger.analyzeThreats(news, [], []);
    assert.equal(r.threatLevel, 'HIGH');
    assert.equal(r.source, 'ollama');
    assert.equal(r.hotspots.length, 1);
    assert.equal(r.recommendations.length, 3);
    const req = calls.at(-1);
    assert.equal(req.body.think, false);
    assert.equal(req.body.options.num_ctx, 4096);
    assert.equal(typeof req.body.format, 'object');
    assert.equal(req.headers['cf-access-client-id'], 'cid');
  });

  await t.test('aircraft intel: placeholders become null; enrichment never waits for the model', async () => {
    const a = await intel.identifyAircraft({ callsign: 'RCH123', icao24: 'ae07e1', aircraftType: 'C17' }, { interactive: true });
    assert.equal(a.countryCode, 'US');
    assert.equal(a.squadron, null);
    assert.equal(a.unitInsignia, null);
    assert.equal(a.confidence, 'MEDIUM');
    const t0 = Date.now();
    const out = intel.enrichBatchWithIntel([{ callsign: 'RCH123' }, { callsign: 'CNV4410' }, { callsign: 'UNKNOWN', icao24: 'ae0001' }]);
    assert.ok(Date.now() - t0 < 50);
    assert.ok(out[0].aiIntel);
    assert.ok(!out[1].aiIntel);
    await new Promise(r => setTimeout(r, 300));
    assert.ok(intel.getCachedIntel('CNV4410'), 'identified in the background');
    assert.equal(intel.getCachedIntel('UNKNOWN'), null, '"UNKNOWN" callsign is not a shared cache key');
    assert.ok(intel.getCachedIntel('AE0001'), 'falls back to the ICAO hex');
  });

  await t.test('news review overrides keyword severity and place', async () => {
    assert.equal(cls.classifierEnabled(), true);
    assert.equal(await cls.classifyPending(news), 3);
    const alerts = danger.alertsFromNews(news, {});
    assert.ok(alerts.every(a => a.classifiedBy === 'ai'));
    assert.ok(alerts.every(a => a.severity === 'high' && a.geocodedFrom === 'kherson'));
  });

  await t.test('circuit breaker: bad JSON keeps the provider, failures bench it', async () => {
    mode = 'badjson';
    await assert.rejects(llm.generateJSON({ prompt: 'x' }));
    assert.equal(llm.getAIStatus().ollama, 'up');
    mode = 'fail';
    await assert.rejects(llm.generateJSON({ prompt: 'x' }));
    assert.equal(llm.getAIStatus().ollama, 'down');
    const n = calls.length;
    await assert.rejects(llm.generateJSON({ prompt: 'x' }), /cooling down/);
    assert.equal(calls.length, n, 'no request while benched');
  });

  await t.test('models that reject `think` are retried without it', async () => {
    const fresh = await import('../services/llm.js?fresh');
    mode = 'think400';
    const r = await fresh.generateJSON({ prompt: 'Identify this aircraft' });
    assert.equal(r.provider, 'ollama');
    assert.ok(!('think' in calls.at(-1).body));
  });
});
