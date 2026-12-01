/**
 * rssParser.js — tolerant RSS 2.0 / Atom / RDF item extraction.
 *
 * Real feeds are often not well-formed XML (bare "&", unquoted attributes,
 * stray "<" in titles): a strict parser rejected Iran International, i24,
 * Military Times and The Defense Post outright. Items are simple enough to read
 * with targeted patterns, which keeps working on broken markup.
 */

import { decodeEntities } from './textUtils.js';

const unwrap = (s = '') => {
  const t = String(s).trim();
  const cdata = t.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return cdata ? cdata[1] : decodeEntities(t);
};

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'));
  return m ? unwrap(m[1]) : '';
}

function attr(block, tagName, attrName, filter) {
  const re = new RegExp(`<${tagName}\\b([^>]*)\\/?>`, 'gi');
  let m;
  while ((m = re.exec(block))) {
    const attrs = m[1];
    const v = attrs.match(new RegExp(`\\b${attrName}\\s*=\\s*["']([^"']+)["']`, 'i'));
    if (v && (!filter || filter(attrs))) return decodeEntities(v[1]);
  }
  return '';
}

const stripHtml = (html = '') => decodeEntities(String(html).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function firstImage(...htmlParts) {
  for (const html of htmlParts) {
    const m = String(html || '').match(/<img[^>]+src=["']([^"']+)["']/i);
    if (m) return decodeEntities(m[1]);
  }
  return '';
}

/**
 * @param {string} xml raw feed body
 * @returns {{ title, link, description, publishedAt, image }[]}
 */
export function parseFeed(xml = '') {
  const body = String(xml);
  const blocks = body.match(/<item[\s>][\s\S]*?<\/item>/gi) || body.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const out = [];
  for (const b of blocks) {
    const title = stripHtml(tag(b, 'title'));
    let link = tag(b, 'link').trim();
    if (!/^https?:\/\//i.test(link)) {
      link = attr(b, 'link', 'href', a => !/rel\s*=\s*["'](?!alternate)/i.test(a)) || '';
    }
    if (!/^https?:\/\//i.test(link)) {
      const guid = tag(b, 'guid').trim();
      if (/^https?:\/\//i.test(guid)) link = guid;
    }
    const rawDesc = tag(b, 'description') || tag(b, 'summary') || tag(b, 'content:encoded') || tag(b, 'content');
    const dateStr = tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date');
    const ts = Date.parse(dateStr);
    const image = attr(b, 'media:content', 'url', a => !/medium\s*=\s*["'](video|audio)/i.test(a))
      || attr(b, 'media:thumbnail', 'url')
      || attr(b, 'enclosure', 'url', a => /type\s*=\s*["']image/i.test(a) || /\.(jpe?g|png|webp)/i.test(a))
      || firstImage(rawDesc, tag(b, 'content:encoded'));
    if (!title || !link) continue;
    out.push({
      title,
      link,
      description: stripHtml(rawDesc).slice(0, 300),
      publishedAt: Number.isFinite(ts) ? new Date(ts).toISOString() : null,
      image: /^https:\/\//i.test(image) ? image : null,   // https only (mixed content)
    });
  }
  return out;
}
