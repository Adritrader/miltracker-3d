// RSS/Atom parsing on real-world (often malformed) markup, and id uniqueness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lw3d-test-'));

const { parseFeed } = await import('../services/rssParser.js');
const { hashId } = await import('../services/textUtils.js');
const { alertsFromNews } = await import('../services/aiDanger.js');

test('RSS 2.0 with CDATA, entities, media and a bare "&" (not well-formed XML)', () => {
  const xml = `<?xml version="1.0"?><rss><channel><title>X & Y</title>
    <item>
      <title><![CDATA[Drones strike Kherson & Mykolaiv]]></title>
      <link>https://example.org/a?x=1&amp;y=2</link>
      <description>&lt;p&gt;Russian drones &lt;b&gt;hit&lt;/b&gt; the grid.&lt;/p&gt;</description>
      <pubDate>Mon, 30 Nov 2026 19:15:37 +0000</pubDate>
      <media:content url="https://img.example.org/a.jpg" medium="image"/>
    </item>
    <item><title>Second &#8217;quoted&#8217;</title><link>https://example.org/b</link>
      <enclosure url="https://img.example.org/b.png" type="image/png"/></item>
    <item><title>No link here</title></item>
  </channel></rss>`;
  const items = parseFeed(xml);
  assert.equal(items.length, 2, 'item without link dropped');
  assert.equal(items[0].title, 'Drones strike Kherson & Mykolaiv');
  assert.equal(items[0].link, 'https://example.org/a?x=1&y=2');
  assert.equal(items[0].description, 'Russian drones hit the grid.');
  assert.equal(items[0].publishedAt, '2026-11-30T19:15:37.000Z');
  assert.equal(items[0].image, 'https://img.example.org/a.jpg');
  assert.equal(items[1].title, 'Second ’quoted’');
  assert.equal(items[1].image, 'https://img.example.org/b.png');
  assert.equal(items[1].publishedAt, null);
});

test('Atom entries: alternate link, summary, updated', () => {
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom">
    <entry><title type="html">Carrier group enters South China Sea</title>
      <link rel="self" href="https://example.org/self"/><link rel="alternate" href="https://example.org/story"/>
      <summary>USNI reports.</summary><updated>2026-11-30T21:00:00Z</updated></entry></feed>`;
  const [e] = parseFeed(xml);
  assert.equal(e.link, 'https://example.org/story');
  assert.equal(e.description, 'USNI reports.');
  assert.equal(e.publishedAt, '2026-11-30T21:00:00.000Z');
});

test('an HTML page (bot challenge, dead feed) yields no items', () => {
  assert.deepEqual(parseFeed('<!DOCTYPE html><html><head><title>Just a moment…</title></head><body></body></html>'), []);
});

test('ids hash the whole URL: one site no longer collapses into one id', () => {
  const a = hashId('rss', 'https://breakingdefense.com/2026/11/army-awards-contract/');
  const b = hashId('rss', 'https://breakingdefense.com/2026/11/navy-frigate-delay/');
  assert.notEqual(a, b);
  assert.equal(a, hashId('rss', 'https://breakingdefense.com/2026/11/army-awards-contract/'), 'stable');
  const now = new Date().toISOString();
  const alerts = alertsFromNews([
    { title: 'Israeli airstrike kills 5 in Rafah', url: 'https://www.timesofisrael.com/liveblog-entry/a/', source: 'Times of Israel', publishedAt: now },
    { title: 'Hezbollah rocket barrage hits Haifa', url: 'https://www.timesofisrael.com/liveblog-entry/b/', source: 'Times of Israel', publishedAt: now },
  ], {});
  assert.equal(alerts.length, 2);
  assert.notEqual(alerts[0].id, alerts[1].id, 'used to be identical (18-byte URL prefix)');
});
