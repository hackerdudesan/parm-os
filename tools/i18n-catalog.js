#!/usr/bin/env node
// i18n catalog tool (ToDo 599-2).
//
// Scans the product sources for user-visible string candidates and
// checks them against the catalog in i18n/catalog.json and the
// exclusion list in i18n/excluded.json.
//
//   node tools/i18n-catalog.js scan [--json]
//       List every string candidate found in the sources, grouped by
//       file, with its classification: catalog / excluded /
//       unclassified. Exit 1 while unclassified candidates remain.
//   node tools/i18n-catalog.js check
//       Validate the catalog (unique stable IDs, en/ja present,
//       placeholder agreement, context present), the coverage of
//       the sources (every candidate classified), the ID
//       references in the sources (every parmT/data-i18n reference
//       resolves, every catalog entry is referenced), and that
//       i18n/packs.js is up to date with the catalog. Exit 1 on
//       problems.
//   node tools/i18n-catalog.js stats
//       Print counts: catalog entries per layer, exclusions per
//       reason, unclassified count.
//
// A "candidate" is a string literal (or HTML text/attribute in
// template.html) that could plausibly be user-visible text: it
// contains Japanese kana/kanji, or an English word/phrase. Pure
// identifiers, FourCCs, paths, CSS, numbers and the like are not
// candidates and never reach the catalog; the exclusion list records
// the candidates that were reviewed and decided out of scope, with
// the reason. Catalog entries match a candidate when the candidate
// text equals the entry's en or ja text for the same layer file.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SOURCES = [
  { file: 'parmos.js', layer: 'A' },
  { file: 'prcloader.js', layer: 'A' },
  { file: 'template.html', layer: 'C' },
];

// ---- JS string-literal scanner (skips comments) -------------------
// Returns [{text, line}] for '...', "..." and `...` literals.
// Template literals containing ${...} keep the ${...} verbatim so the
// placeholder check can see them. Regex literals are not specially
// handled; a quote inside a regex would be misread, which the scan
// output makes visible as an unclassified candidate.
function scanJs(src) {
  const out = [];
  let i = 0, line = 1;
  const n = src.length;
  const adv = (k) => { for (; k > 0 && i < n; k--, i++) if (src[i] === '\n') line++; };
  while (i < n) {
    const c = src[i], c2 = src[i + 1];
    if (c === '/' && c2 === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && c2 === '*') {
      adv(2);
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) adv(1);
      adv(2); continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const quote = c, startLine = line;
      adv(1);
      let text = '';
      while (i < n && src[i] !== quote) {
        if (src[i] === '\\') {
          const e = src[i + 1];
          const map = { n: '\n', t: '\t', r: '\r', '0': '\0' };
          if (e === 'x') { text += String.fromCharCode(parseInt(src.substr(i + 2, 2), 16)); adv(4); }
          else if (e === 'u' && src[i + 2] === '{') {
            const end = src.indexOf('}', i);
            text += String.fromCodePoint(parseInt(src.slice(i + 3, end), 16));
            adv(end - i + 1);
          } else if (e === 'u') { text += String.fromCharCode(parseInt(src.substr(i + 2, 4), 16)); adv(6); }
          else { text += (e in map ? map[e] : e); adv(2); }
          continue;
        }
        if (quote === '`' && c === '`' && src[i] === '$' && src[i + 1] === '{') {
          // keep interpolation verbatim, tracking brace depth
          let depth = 0;
          while (i < n) {
            const ch = src[i];
            text += ch; adv(1);
            if (ch === '{') depth++;
            else if (ch === '}' && --depth === 0) break;
          }
          continue;
        }
        text += src[i]; adv(1);
      }
      adv(1); // closing quote
      out.push({ text, line: startLine });
      continue;
    }
    adv(1);
  }
  return out;
}

// ---- HTML text/attribute scanner for template.html ----------------
// The <script> part is scanned as JS; the markup part contributes
// text nodes and title/placeholder/aria-label/alt/value attributes.
function scanTemplate(src) {
  const out = [];
  const scriptRanges = [];
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scriptRe.exec(src))) {
    const start = m.index + m[0].indexOf(m[1]);
    scriptRanges.push([m.index, m.index + m[0].length]);
    const baseLine = src.slice(0, start).split('\n').length;
    for (const lit of scanJs(m[1])) out.push({ text: lit.text, line: baseLine + lit.line - 1 });
  }
  const styleRe = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
  while ((m = styleRe.exec(src))) scriptRanges.push([m.index, m.index + m[0].length]);
  const inScript = (pos) => scriptRanges.some(([a, b]) => pos >= a && pos < b);
  const lineOf = (pos) => src.slice(0, pos).split('\n').length;
  // text nodes
  const textRe = />([^<]+)</g;
  while ((m = textRe.exec(src))) {
    if (inScript(m.index)) continue;
    const text = m[1].trim();
    if (text) out.push({ text, line: lineOf(m.index) });
  }
  // user-visible attributes
  const attrRe = /\b(?:title|placeholder|aria-label|alt)="([^"]*)"/g;
  while ((m = attrRe.exec(src))) {
    if (inScript(m.index)) continue;
    if (m[1].trim()) out.push({ text: m[1].trim(), line: lineOf(m.index) });
  }
  return out;
}

// ---- candidate filter ----------------------------------------------
const JP = /[぀-ヿ一-鿿]/;
function isCandidate(text) {
  if (!text || text.length < 2) return false;
  if (JP.test(text)) return true;
  // English: a phrase, or a capitalised word, or a word with
  // sentence punctuation. Lowercase single words are overwhelmingly
  // identifiers/keys/CSS and are reviewed via the exclusion rules
  // only when they surface as phrases.
  if (/[A-Za-z]{2,} [A-Za-z]/.test(text)) return true;
  if (/^[A-Z][a-z]{2,}[.!?:…]?$/.test(text)) return true;
  if (/^[A-Z][A-Za-z]+[.!?]$/.test(text)) return true;
  if (/^(OK|AM|PM|KB|MB|Yes|No)$/.test(text)) return true;
  // Concatenation fragments of a capitalised phrase: 'Version ',
  // 'Delete "' and the like.
  if (/^[A-Z][a-z]+[ :"]$/.test(text)) return true;
  return false;
}

function scanSources() {
  const found = [];
  for (const { file, layer } of SOURCES) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const lits = file.endsWith('.html') ? scanTemplate(src) : scanJs(src);
    const byText = new Map();
    for (const lit of lits) {
      if (!isCandidate(lit.text)) continue;
      if (!byText.has(lit.text)) byText.set(lit.text, { file, layer, text: lit.text, lines: [] });
      byText.get(lit.text).lines.push(lit.line);
    }
    found.push(...byText.values());
  }
  return found;
}

function loadJson(rel) {
  const p = path.join(ROOT, rel);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
}

function classify(candidates, catalog, excluded) {
  const catTexts = new Map(); // layer + '\0' + text -> entry id
  for (const e of (catalog && catalog.entries) || []) {
    catTexts.set(e.layer + '\0' + e.en, e.id);
    if (e.ja) catTexts.set(e.layer + '\0' + e.ja, e.id);
    for (const s of e.sources || []) if (s.text) catTexts.set(e.layer + '\0' + s.text, e.id);
  }
  const excl = new Map(); // file + '\0' + text -> record
  for (const x of (excluded && excluded.entries) || []) {
    for (const f of x.files || [x.file]) excl.set(f + '\0' + x.text, x);
  }
  for (const c of candidates) {
    const id = catTexts.get(c.layer + '\0' + c.text);
    if (id) { c.class = 'catalog'; c.id = id; continue; }
    const x = excl.get(c.file + '\0' + c.text);
    if (x) { c.class = 'excluded'; c.reason = x.reason; continue; }
    c.class = 'unclassified';
  }
  return candidates;
}

function placeholders(s) {
  if (!s) return [];
  const found = [];
  const re = /\$\{[^}]*\}|\{[A-Za-z][A-Za-z0-9]*\}|%[0-9]*\$?[sdifx%]|\^[0-9]/g;
  let m;
  while ((m = re.exec(s))) if (m[0] !== '%%') found.push(m[0]);
  return found.sort();
}

function checkCatalog(catalog) {
  const problems = [];
  if (!catalog) return ['i18n/catalog.json not found'];
  const ids = new Set();
  for (const e of catalog.entries || []) {
    if (!e.id) { problems.push('entry without id: ' + JSON.stringify(e).slice(0, 80)); continue; }
    if (ids.has(e.id)) problems.push('duplicate id: ' + e.id);
    ids.add(e.id);
    if (!e.en) problems.push(e.id + ': missing en (original)');
    if (!e.ja) problems.push(e.id + ': missing ja');
    if (!e.layer) problems.push(e.id + ': missing layer');
    if (!e.context || !e.context.screen || !e.context.kind)
      problems.push(e.id + ': missing context.screen/kind');
    const pe = placeholders(e.en).join(' '), pj = placeholders(e.ja).join(' ');
    if (pe !== pj) problems.push(`${e.id}: placeholder mismatch en=[${pe}] ja=[${pj}]`);
  }
  // ToDo 599-8: layer-A text is rendered in Palm Latin byte
  // strings (except os.loader.* / os.errorLog.*, which stay
  // Unicode for the host display). Every character of the en
  // original — and of any future Palm Latin pack language field
  // (de, ...) — must have a Palm Latin byte; an unconvertible
  // character fails here instead of blanking on screen. Glyph
  // ink itself is gated at build time by tools/build-fonts.js.
  const { unicodeToPalmLatinByte } = require('./latin1-repertoire.js');
  for (const e of catalog.entries || []) {
    if (e.layer !== 'A') continue;
    if (e.id.startsWith('os.loader.') || e.id.startsWith('os.errorLog.'))
      continue;
    for (const field of Object.keys(e)) {
      if (!/^[a-z]{2}$/.test(field) || field === 'ja') continue;
      if (typeof e[field] !== 'string') continue;
      for (const ch of e[field]) {
        if (unicodeToPalmLatinByte(ch) < 0)
          problems.push(`${e.id}: ${field} character ${JSON.stringify(ch)} ` +
            'has no Palm Latin byte (599-8)');
      }
    }
  }
  return problems;
}

function main() {
  const cmd = process.argv[2] || 'check';
  const catalog = loadJson('i18n/catalog.json');
  const excluded = loadJson('i18n/excluded.json');
  const candidates = classify(scanSources(), catalog, excluded);
  const unclassified = candidates.filter(c => c.class === 'unclassified');

  if (cmd === 'scan') {
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(candidates, null, 1));
    } else {
      for (const c of candidates)
        console.log(`${c.class}\t${c.file}:${c.lines[0]}\t${JSON.stringify(c.text)}${c.id ? '\t' + c.id : ''}${c.reason ? '\t' + c.reason : ''}`);
    }
    console.error(`candidates=${candidates.length} catalog=${candidates.filter(c => c.class === 'catalog').length} excluded=${candidates.filter(c => c.class === 'excluded').length} unclassified=${unclassified.length}`);
    process.exit(unclassified.length ? 1 : 0);
  }
  if (cmd === 'stats') {
    const byLayer = {};
    for (const e of (catalog && catalog.entries) || []) byLayer[e.layer] = (byLayer[e.layer] || 0) + 1;
    const byReason = {};
    for (const x of (excluded && excluded.entries) || []) byReason[x.reason] = (byReason[x.reason] || 0) + 1;
    console.log('catalog entries:', (catalog && catalog.entries.length) || 0, JSON.stringify(byLayer));
    console.log('excluded entries:', (excluded && excluded.entries.length) || 0, JSON.stringify(byReason, null, 1));
    console.log('source candidates:', candidates.length,
      'catalog-matched:', candidates.filter(c => c.class === 'catalog').length,
      'excluded-matched:', candidates.filter(c => c.class === 'excluded').length,
      'unclassified:', unclassified.length);
    return;
  }
  // check
  const problems = checkCatalog(catalog);
  for (const c of unclassified)
    problems.push(`unclassified candidate ${c.file}:${c.lines[0]} ${JSON.stringify(c.text)}`);
  // ID references (599-3): parmT('...') calls, data-i18n attributes
  // and ID tables in the sources. A reference is any string literal
  // that looks like a catalog ID; every reference must resolve and
  // every catalog entry must be referenced at least once.
  const catalogIds = new Set(((catalog && catalog.entries) || []).map(e => e.id));
  const referenced = new Set();
  for (const { file } of SOURCES) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const re = /['"]((?:os|host)\.[A-Za-z0-9_.]+)['"]/g;
    let m;
    while ((m = re.exec(src))) {
      if (catalogIds.has(m[1])) referenced.add(m[1]);
      else problems.push(`unknown i18n id reference in ${file}: ${m[1]}`);
    }
  }
  for (const id of catalogIds)
    if (!referenced.has(id)) problems.push(`catalog entry not referenced in sources: ${id}`);
  // packs.js freshness (599-3)
  const { execFileSync } = require('child_process');
  try {
    execFileSync(process.execPath, [path.join(__dirname, 'i18n-build-packs.js'), '--check'],
      { stdio: 'pipe' });
  } catch (e) {
    problems.push('i18n/packs.js is stale; run node tools/i18n-build-packs.js');
  }
  if (problems.length) {
    console.log(problems.join('\n'));
    console.error(`check FAILED: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(`check OK: catalog ${(catalog.entries || []).length} entries, candidates ${candidates.length} all classified, ${referenced.size} ids referenced, packs.js up to date`);
}

main();
