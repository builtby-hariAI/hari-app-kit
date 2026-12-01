// Built by Hari - MIT License
'use strict';
// Dependency-free Sparkle appcast generator/validator. Stable items carry no <sparkle:channel>;
// Beta items carry <sparkle:channel>beta</sparkle:channel> (apps show them only when "Get beta updates" is on).
//   node scripts/appcast/appcast.js add --appcast updates/appcast.xml --version 1.2.0 --channel stable|beta
//        --url https://github.com/o/r/releases/download/v1.2.0/App-1.2.0-mac.zip --file dist/App-1.2.0-mac.zip
//        --sign-output 'sparkle:edSignature="..." length="123"' [--min-os 13.0] [--notes-file notes.md|.html]
//        [--title "App 1.2.0"] [--app-title "App"] [--build 120] [--date <RFC822|ISO>] [--feed-link URL]
//   node scripts/appcast/appcast.js validate updates/appcast.xml
const fs = require('node:fs');

const NS = 'http://www.andymatuschak.org/xml-namespaces/sparkle';
const CHANNELS = ['stable', 'beta'];
const BAD_AMP = /&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cdata = (s) => '<![CDATA[' + String(s).replace(/]]>/g, ']]]]><![CDATA[>') + ']]>';

function rfc822(d) {
  const t = d ? new Date(d) : new Date();
  if (Number.isNaN(t.getTime())) throw new Error('bad date: ' + d);
  return t.toUTCString().replace('GMT', '+0000');
}

// "- a" lines become a list, other lines become paragraphs. A .html notes file is used as is.
function notesToHtml(text, isHtml) {
  if (isHtml) return text.trim();
  const out = []; let list = [];
  const flush = () => { if (list.length) { out.push('<ul>' + list.map((l) => '<li>' + esc(l) + '</li>').join('') + '</ul>'); list = []; } };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^[-*]\s+(.*)$/.exec(line);
    if (m) list.push(m[1]);
    else { flush(); if (line) out.push('<p>' + esc(line.replace(/^#+\s*/, '')) + '</p>'); }
  }
  flush();
  return out.join('\n');
}

// Parses `sparkle:edSignature="..." length="..."` as printed by Sparkle's sign_update.
function parseSignOutput(s) {
  const sig = /sparkle:edSignature="([^"]+)"/.exec(s);
  const len = /length="(\d+)"/.exec(s);
  if (!sig) throw new Error('no sparkle:edSignature in sign_update output');
  return { edSignature: sig[1], length: len ? Number(len[1]) : undefined };
}

function renderItem(o) {
  const channel = (o.channel || 'stable').toLowerCase();
  if (!CHANNELS.includes(channel)) throw new Error('channel must be stable or beta');
  if (!o.version) throw new Error('version required');
  if (!/^https:\/\//.test(o.url || '')) throw new Error('enclosure url must be https');
  if (!Number.isInteger(o.length) || o.length <= 0) throw new Error('enclosure length must be a positive integer');
  if (!o.edSignature) throw new Error('edSignature required');
  const L = [];
  L.push('    <item>');
  L.push('      <title>' + esc(o.title || o.version) + '</title>');
  L.push('      <pubDate>' + rfc822(o.date) + '</pubDate>');
  L.push('      <sparkle:version>' + esc(o.build || o.version) + '</sparkle:version>');
  L.push('      <sparkle:shortVersionString>' + esc(o.version) + '</sparkle:shortVersionString>');
  L.push('      <sparkle:minimumSystemVersion>' + esc(o.minOs || '13.0') + '</sparkle:minimumSystemVersion>');
  if (channel === 'beta') L.push('      <sparkle:channel>beta</sparkle:channel>');
  if (o.notesHtml) L.push('      <description>' + cdata(o.notesHtml) + '</description>');
  L.push('      <enclosure url="' + esc(o.url) + '" length="' + o.length + '" type="application/octet-stream" sparkle:edSignature="' + esc(o.edSignature) + '"/>');
  L.push('    </item>');
  return L.join('\n');
}

function emptyFeed(appTitle, link) {
  return ['<?xml version="1.0" encoding="utf-8"?>',
    '<rss version="2.0" xmlns:sparkle="' + NS + '" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '  <channel>',
    '    <title>' + esc(appTitle || 'App') + '</title>',
    link ? '    <link>' + esc(link) + '</link>' : null,
    '    <description>Most recent changes with links to updates.</description>',
    '    <language>en</language>',
    '  </channel>',
    '</rss>', ''].filter((x) => x !== null).join('\n');
}

const itemBlocks = (xml) => xml.match(/<item>[\s\S]*?<\/item>/g) || [];
const tag = (blk, name) => { const m = new RegExp('<' + name + '>([\\s\\S]*?)</' + name + '>').exec(blk); return m ? m[1].trim() : null; };
const itemKey = (blk) => (tag(blk, 'sparkle:shortVersionString') || tag(blk, 'sparkle:version')) + '|' + (tag(blk, 'sparkle:channel') || 'stable').toLowerCase();

// Adds (or replaces the same version+channel) an item, newest first. Other items are kept byte for byte.
function addItem(existingXml, o, feed) {
  const xml = existingXml || emptyFeed(feed && feed.appTitle, feed && feed.link);
  const item = renderItem(o);
  const key = o.version + '|' + (o.channel || 'stable').toLowerCase();
  let out = xml.replace(/[ \t]*<item>[\s\S]*?<\/item>[ \t]*\r?\n?/g, (blk) => (itemKey(blk) === key ? '' : blk));
  const i = out.lastIndexOf('</channel>');
  if (i < 0) throw new Error('existing appcast has no </channel>');
  const firstItem = out.search(/[ \t]*<item>/);
  const at = firstItem >= 0 ? firstItem : out.lastIndexOf('\n', i) + 1;
  out = out.slice(0, at) + item + '\n' + out.slice(at);
  const problems = validate(out);
  if (problems.length) throw new Error('result would be invalid: ' + problems.join('; '));
  return out;
}

// Minimal well-formedness check: tag balance, quoted attributes, one root, no stray text outside it.
function wellFormed(xml) {
  const errs = []; const stack = []; let i = 0; let roots = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    const text = xml.slice(i, lt < 0 ? n : lt);
    if (!stack.length && text.trim()) errs.push('text outside the root element');
    if (BAD_AMP.test(text)) errs.push('bare & in text');
    if (lt < 0) break;
    if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt + 4); if (e < 0) { errs.push('unterminated comment'); break; } i = e + 3; continue; }
    if (xml.startsWith('<![CDATA[', lt)) { const e = xml.indexOf(']]>', lt); if (e < 0) { errs.push('unterminated CDATA'); break; } if (!stack.length) errs.push('CDATA outside root'); i = e + 3; continue; }
    if (xml.startsWith('<?', lt)) { const e = xml.indexOf('?>', lt); if (e < 0) { errs.push('unterminated <?'); break; } i = e + 2; continue; }
    if (xml.startsWith('<!', lt)) { const e = xml.indexOf('>', lt); if (e < 0) { errs.push('unterminated <!'); break; } i = e + 1; continue; }
    const m = /^<(\/)?([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/)?>/.exec(xml.slice(lt));
    if (!m) { errs.push('malformed tag near offset ' + lt); break; }
    const [whole, close, name, attrs, selfClose] = m;
    if (attrs) {
      const names = attrs.match(/[\w.:-]+(?=\s*=)/g) || [];
      if (new Set(names).size !== names.length) errs.push('duplicate attribute in <' + name + '>');
      if (BAD_AMP.test(attrs)) errs.push('bare & in attribute of <' + name + '>');
    }
    if (close) {
      const top = stack.pop();
      if (top !== name) { errs.push('</' + name + '> closes <' + top + '>'); break; }
    } else if (!selfClose) { if (!stack.length) roots++; stack.push(name); }
    else if (!stack.length) roots++;
    i = lt + whole.length;
  }
  if (stack.length) errs.push('unclosed <' + stack[stack.length - 1] + '>');
  if (roots !== 1) errs.push('expected exactly one root element, found ' + roots);
  return errs;
}

function validate(xml) {
  const errs = wellFormed(xml);
  if (errs.length) return errs;
  if (!/<rss\b[^>]*\sversion="2\.0"/.test(xml)) errs.push('root must be <rss version="2.0">');
  if (!new RegExp('<rss\\b[^>]*xmlns:sparkle="' + NS.replace(/\./g, '\\.') + '"').test(xml)) errs.push('missing xmlns:sparkle namespace');
  if (!/<channel>/.test(xml)) errs.push('missing <channel>');
  const seen = new Set();
  itemBlocks(xml).forEach((b, idx) => {
    const p = 'item ' + (idx + 1) + ': ';
    const ver = tag(b, 'sparkle:shortVersionString'); const build = tag(b, 'sparkle:version');
    if (!tag(b, 'title')) errs.push(p + 'missing title');
    if (!tag(b, 'pubDate')) errs.push(p + 'missing pubDate');
    else if (Number.isNaN(Date.parse(tag(b, 'pubDate')))) errs.push(p + 'unparseable pubDate');
    if (!build) errs.push(p + 'missing sparkle:version');
    if (!ver) errs.push(p + 'missing sparkle:shortVersionString');
    const min = tag(b, 'sparkle:minimumSystemVersion');
    if (!min) errs.push(p + 'missing sparkle:minimumSystemVersion');
    else if (!/^\d+(\.\d+){0,2}$/.test(min)) errs.push(p + 'bad minimumSystemVersion ' + min);
    const ch = (tag(b, 'sparkle:channel') || 'stable').toLowerCase();
    if (!CHANNELS.includes(ch)) errs.push(p + 'unknown channel ' + ch);
    const k = (ver || build) + '|' + ch;
    if (seen.has(k)) errs.push(p + 'duplicate version/channel ' + k);
    seen.add(k);
    const enc = /<enclosure\b([^>]*)\/?>/.exec(b);
    if (!enc) { errs.push(p + 'missing enclosure'); return; }
    const a = (n) => { const m = new RegExp('(?:^|\\s)' + n + '="([^"]*)"').exec(enc[1]); return m ? m[1] : null; };
    const url = a('url'); const len = a('length'); const sig = a('sparkle:edSignature');
    if (!url || !/^https:\/\/[^\s]+$/.test(url)) errs.push(p + 'enclosure url missing or not https');
    if (!len || !/^[1-9]\d*$/.test(len)) errs.push(p + 'enclosure length missing or not a positive integer');
    if (!a('type')) errs.push(p + 'enclosure type missing');
    if (!sig) errs.push(p + 'enclosure sparkle:edSignature missing');
    else if (!/^[A-Za-z0-9+/]{86}==$/.test(sig)) errs.push(p + 'edSignature is not a base64 64-byte Ed25519 signature');
  });
  return errs;
}

// Highest numeric sparkle:version already in the feed (-1 when none). Builds must strictly increase, or Sparkle
// treats a new release as older than an installed one and never offers it.
function maxBuild(xml) {
  let m = -1;
  for (const b of itemBlocks(xml)) { const v = tag(b, 'sparkle:version'); if (/^[0-9]+$/.test(v) && Number(v) > m) m = Number(v); }
  return m;
}
// Returns an error string, or null when `build` (CFBundleVersion) is a plain integer greater than everything in the feed.
function checkBuild(xml, build) {
  if (!/^[0-9]+$/.test(String(build || ''))) return 'CFBundleVersion must be a plain integer build number, got "' + build + '"';
  const max = xml ? maxBuild(xml) : -1;
  if (Number(build) <= max) return 'build number ' + build + ' is not greater than the highest already published (' + max + '); bump CFBundleVersion';
  return null;
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { (o._ = o._ || []).push(argv[i]); continue; }
    const k = argv[i].slice(2);
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error('missing value for --' + k);
    o[k] = argv[++i];
  }
  return o;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const a = parseArgs(rest);
  if (cmd === 'validate') {
    const f = (a._ || [])[0];
    if (!f) throw new Error('usage: validate <appcast.xml>');
    const errs = validate(fs.readFileSync(f, 'utf8'));
    if (errs.length) { errs.forEach((e) => console.error('INVALID: ' + e)); return 1; }
    console.log('appcast OK: ' + f); return 0;
  }
  if (cmd === 'check-build') {
    if (!a.appcast || !a.build) throw new Error('usage: check-build --appcast <file> --build <n>');
    const err = checkBuild(fs.existsSync(a.appcast) ? fs.readFileSync(a.appcast, 'utf8') : '', a.build);
    if (err) { console.error('BUILD NUMBER: ' + err); return 1; }
    console.log('build number ' + a.build + ' OK'); return 0;
  }
  if (cmd === 'add') {
    for (const k of ['appcast', 'version', 'url', 'sign-output']) if (!a[k]) throw new Error('--' + k + ' required');
    const sig = parseSignOutput(a['sign-output']);
    let length = sig.length;
    if (a.file) length = fs.statSync(a.file).size;
    if (!length) throw new Error('need --file or length= in --sign-output');
    let notesHtml = '';
    if (a['notes-file']) notesHtml = notesToHtml(fs.readFileSync(a['notes-file'], 'utf8'), /\.html?$/i.test(a['notes-file']));
    const existing = fs.existsSync(a.appcast) ? fs.readFileSync(a.appcast, 'utf8') : null;
    const out = addItem(existing, {
      version: a.version, build: a.build, channel: a.channel || 'stable', url: a.url, length, edSignature: sig.edSignature,
      minOs: a['min-os'], notesHtml, title: a.title || ((a['app-title'] || 'Version') + ' ' + a.version), date: a.date,
    }, { appTitle: a['app-title'], link: a['feed-link'] });
    fs.writeFileSync(a.appcast, out);
    console.log('appcast updated: ' + a.appcast + ' (' + a.version + ', ' + (a.channel || 'stable') + ')');
    return 0;
  }
  console.error('usage: appcast.js add|validate ...'); return 2;
}

module.exports = { maxBuild, checkBuild, renderItem, addItem, validate, wellFormed, parseSignOutput, notesToHtml, emptyFeed, rfc822 };

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error('error: ' + e.message); process.exitCode = 1; }
}
