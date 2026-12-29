#!/usr/bin/env node
// Translation pipeline (ToDo 599-11): glossary-driven LLM
// translation requests, response import, and automatic
// validation for the two translation tables:
//
//   i18n/catalog.json      layer A (OS) + layer C (host) strings
//   i18n/app-strings.json  layer B (initial-app PRC strings, 599-10)
//
// English is the original. A translation for language <lang> is
// stored per entry as translations[<lang>] = { text, confirmed,
// model, promptVersion, glossaryVersion, importedAt } in both
// tables (the app-strings shape from 599-10, now used by the
// catalog too). confirmed=true means hand-checked; import never
// overwrites a confirmed translation.
//
// Workflow (the German pack itself is 599-12):
//
//   node tools/i18n-translate.js request --lang de --out req.json
//       Emit a constrained translation request: instructions,
//       glossary, and entries (id, English, context, width
//       budget, placeholders). --scope catalog|apps|all,
//       --batch-size N splits into req.1.json, req.2.json, ...,
//       --only-untranslated skips entries that already have a
//       translation for the language.
//   node tools/i18n-translate.js import --lang de \
//       --response resp.json [--request req.json] [--dry-run]
//       Validate a response ({ format:
//       'parmos-i18n-translation-response/1', lang, model,
//       promptVersion, glossaryVersion, translations:
//       { id: text } }) and import the entries that pass.
//       Entries with validation errors are NOT imported; they
//       are listed with their problems. Warnings import but are
//       listed. Unknown ids are rejected; with --request, ids
//       missing from the response are reported.
//   node tools/i18n-translate.js validate --lang de
//       Re-validate every stored translation for the language
//       and list untranslated entries. Exit 1 on any error.
//   node tools/i18n-translate.js stats --lang de
//       Coverage: translated / confirmed / untranslated counts
//       per table.
//   node tools/i18n-translate.js pack --lang de --locale deDE \
//       --pack-version N --out pack.json
//       Build a downloadable language pack (599-5 format) from
//       the catalog translations, the keyboards.json layout and
//       the glossary translationNotice, with provenance
//       (model / prompt / glossary versions) recorded in the
//       pack. Untranslated ids are omitted; the page falls back
//       to English for them (599-4).
//
// Validation (per entry): placeholder agreement ({name} and
// Palm caret ^0r/^1/^4s forms), control-character counts,
// Palm Latin encodability where the target encoding requires
// it (layer A except os.loader.*/os.errorLog.*, and all app
// strings; host strings stay Unicode), measured width against
// the entry's maxWidthPx budget using the real font advances
// (parmfont.js), glossary compliance, and untranslated
// leftovers. Width is an error only when the translation
// exceeds the budget while the English original fits; if the
// original already exceeds its budget, exceeding is a warning
// (maxWidthPx is an estimate, and the screen check is 599-12).
// Glossary 'proposed' terms warn; 'keep'/'standard' reject.
'use strict';
const fs = require('fs');
const path = require('path');
const { unicodeToPalmLatinByte } = require('./latin1-repertoire.js');
const { PARM_FONTS } = require('../parmfont.js');

const ROOT = path.join(__dirname, '..');
const PROMPT_VERSION = 1;
const REQUEST_FORMAT = 'parmos-i18n-translation-request/1';
const RESPONSE_FORMAT = 'parmos-i18n-translation-response/1';
const FONT_BY_ID = { 0: 'std', 1: 'bold', 2: 'large', 7: 'largeBold' };
// Locale definitions the pack builder needs (SDK values from
// 599-4; the full definition lives in parmos.js LANG_TABLE).
const LOCALES = {
  deDE: { lang: 'de', localeRef: { language: 2, country: 8, encoding: 3 } },
  frFR: { lang: 'fr', localeRef: { language: 1, country: 7, encoding: 3 } },
  itIT: { lang: 'it', localeRef: { language: 3, country: 12, encoding: 3 } },
  esES: { lang: 'es', localeRef: { language: 4, country: 19, encoding: 3 } },
  enUS: { lang: 'en', localeRef: { language: 0, country: 23, encoding: 3 } },
  jaJP: { lang: 'ja', localeRef: { language: 6, country: 13, encoding: 8 } },
};

function loadJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}
function loadGlossary() { return loadJson('i18n/glossary.json'); }
function loadTables() {
  return {
    catalog: loadJson('i18n/catalog.json'),
    appStrings: loadJson('i18n/app-strings.json'),
  };
}

// ---- unified entry view over both tables ----
// { id, source: 'catalog'|'apps', en, context, maxWidthPx,
//   fontId, encoding: 'palm-latin'|'unicode', raw }
function collectEntries(tables) {
  const out = [];
  for (const e of tables.catalog.entries) {
    const unicode = e.layer === 'C' || e.id.startsWith('os.loader.') ||
      e.id.startsWith('os.errorLog.');
    out.push({
      id: e.id, source: 'catalog', en: e.en, context: e.context || {},
      maxWidthPx: e.context ? e.context.maxWidthPx : null,
      // Dialog titles/headings render bold; everything else std.
      // Host strings have no pixel budget (browser font).
      fontId: /title|heading/.test((e.context || {}).kind || '') ? 1 : 0,
      encoding: unicode ? 'unicode' : 'palm-latin',
      raw: e,
    });
  }
  for (const e of tables.appStrings.entries) {
    if (!e.translatable) continue;
    out.push({
      id: e.id, source: 'apps', en: e.en, context: e.context || {},
      maxWidthPx: e.context ? e.context.maxWidthPx : null,
      fontId: (e.context && FONT_BY_ID[e.context.font]) ? e.context.font : 0,
      encoding: 'palm-latin',
      raw: e,
    });
  }
  return out;
}
function existingTranslation(entry, lang) {
  const t = entry.raw.translations && entry.raw.translations[lang];
  return t && typeof t.text === 'string' ? t : null;
}

// ---- placeholders and control characters ----
function placeholdersOf(s) {
  const named = s.match(/\{[A-Za-z][A-Za-z0-9]*\}/g) || [];
  const caret = s.match(/\^(?:\d+[a-z]?|[a-z])/g) || [];
  // A standalone '#' is the Palm record-number placeholder
  // (MemoTitleString "Memo # of ", found in 599-14: the German
  // translation dropped it and Memo logged Missing '#').
  // '#1'-style literals are not placeholders.
  const hash = s.match(/(?:^|\s)#(?=\s|$)/g) || [];
  return named.concat(caret, hash.map(() => '#')).sort();
}
function controlCounts(s) {
  const counts = {};
  for (const ch of s) {
    if (ch === '\r' || ch === '\n' || ch === '\t')
      counts[ch] = (counts[ch] || 0) + 1;
  }
  return counts;
}
function stripPlaceholders(s) {
  return s.replace(/\{[A-Za-z][A-Za-z0-9]*\}/g, '')
    .replace(/\^(?:\d+[a-z]?|[a-z])/g, '')
    .replace(/(^|\s)#(?=\s|$)/g, '$1');
}

// ---- measured width with real font advances ----
// Width of the longest line, placeholders excluded (their
// substituted length is unknown at translation time).
function measureWidth(text, fontId) {
  const font = PARM_FONTS[FONT_BY_ID[fontId] || 'std'];
  let widest = 0;
  for (const line of stripPlaceholders(text).split(/[\r\n]/)) {
    let w = 0;
    for (const ch of line) {
      const byte = unicodeToPalmLatinByte(ch);
      if (byte < 0) { w += font.maxWidth; continue; }
      const idx = byte - font.firstChar;
      const adv = (idx >= 0 && idx < font.widths.length)
        ? font.widths[idx] : -1;
      w += adv >= 0 ? adv : font.maxWidth;
    }
    if (w > widest) widest = w;
  }
  return widest;
}

// ---- glossary ----
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function termApplies(term, en) {
  return new RegExp('(^|[^A-Za-z])' + escapeRegExp(term.en) +
    '([^A-Za-z]|$)').test(en);
}
function glossaryProblems(entry, text, glossary, lang) {
  const problems = [];
  const langGlossary = glossary.languages[lang];
  if (!langGlossary) return problems;
  const lower = text.toLowerCase();
  for (const term of langGlossary.terms) {
    if (!termApplies(term, entry.en)) continue;
    const termText = term[lang];
    if (typeof termText !== 'string') continue;
    const stems = term[lang + 'Stems'] || term.deStems ||
      [termText.toLowerCase()];
    const present = term.status === 'keep'
      ? text.includes(termText)
      : stems.some(stem => lower.includes(stem.toLowerCase()));
    if (!present) {
      problems.push({
        id: entry.id, kind: 'glossary-violation',
        severity: term.status === 'proposed' ? 'warning' : 'error',
        detail: '"' + term.en + '" should be "' + termText +
          '" (' + term.status + ')',
      });
    }
    for (const bad of term.forbidden || []) {
      if (lower.includes(bad.toLowerCase())) {
        problems.push({
          id: entry.id, kind: 'glossary-forbidden',
          severity: 'error',
          detail: '"' + bad + '" must not be used for "' +
            term.en + '"',
        });
      }
    }
  }
  return problems;
}

// ---- per-entry validation ----
// Returns [{ id, kind, severity: 'error'|'warning', detail }].
function validateTranslation(entry, text, glossary, lang) {
  const problems = [];
  const err = (kind, detail) =>
    problems.push({ id: entry.id, kind, severity: 'error', detail });
  const warn = (kind, detail) =>
    problems.push({ id: entry.id, kind, severity: 'warning', detail });
  if (typeof text !== 'string') {
    err('not-a-string', typeof text);
    return problems;
  }
  if (text.length === 0 && entry.en.length > 0) {
    err('empty', 'translation is empty');
    return problems;
  }
  const wantPh = placeholdersOf(entry.en);
  const gotPh = placeholdersOf(text);
  if (wantPh.join(' ') !== gotPh.join(' ')) {
    err('placeholder-mismatch',
      'expected [' + wantPh.join(' ') + '], got [' +
      gotPh.join(' ') + ']');
  }
  const wantCtl = controlCounts(entry.en);
  const gotCtl = controlCounts(text);
  for (const ch of ['\r', '\n', '\t']) {
    if ((wantCtl[ch] || 0) !== (gotCtl[ch] || 0)) {
      err('control-char-mismatch',
        JSON.stringify(ch) + ' count ' + (gotCtl[ch] || 0) +
        ' != original ' + (wantCtl[ch] || 0));
    }
  }
  if (entry.encoding === 'palm-latin') {
    const bad = [];
    for (const ch of text) {
      if (unicodeToPalmLatinByte(ch) < 0 && !bad.includes(ch))
        bad.push(ch);
    }
    if (bad.length) {
      err('encoding',
        'no Palm Latin byte for ' +
        bad.map(ch => JSON.stringify(ch) + ' U+' +
          ch.codePointAt(0).toString(16).toUpperCase()).join(', '));
    }
  }
  if (entry.maxWidthPx != null && entry.encoding === 'palm-latin') {
    const w = measureWidth(text, entry.fontId);
    if (w > entry.maxWidthPx) {
      const enW = measureWidth(entry.en, entry.fontId);
      const detail = 'measured ' + w + 'px > budget ' +
        entry.maxWidthPx + 'px (English ' + enW + 'px)';
      if (enW <= entry.maxWidthPx) err('width-exceeded', detail);
      else warn('width-exceeded', detail + '; original also exceeds');
    }
  }
  problems.push(...glossaryProblems(entry, text, glossary, lang));
  if (text === entry.en && /[A-Za-z]{2,}/.test(entry.en)) {
    const langGlossary = glossary.languages[lang];
    const allKeep = langGlossary && langGlossary.terms.some(
      t => t.status === 'keep' && termApplies(t, entry.en) &&
        entry.en.replace(t.en, '').replace(/[^A-Za-z]/g, '') === '');
    if (!allKeep) warn('untranslated', 'identical to the English original');
  }
  if (/^\s/.test(entry.en) !== /^\s/.test(text) ||
      /\s$/.test(entry.en) !== /\s$/.test(text)) {
    warn('edge-whitespace', 'leading/trailing whitespace differs');
  }
  if (/(…|\.\.\.)$/.test(entry.en.trim()) &&
      !/(…|\.\.\.)$/.test(text.trim())) {
    warn('ellipsis-dropped', 'original ends with an ellipsis');
  }
  return problems;
}

// ---- request generation ----
function buildInstructions(lang, glossary) {
  const langGlossary = glossary.languages[lang] || { terms: [] };
  const lines = [
    'Translate Parm OS user-interface strings from English ' +
      '(the original) into language "' + lang + '".',
    'Return ONLY a JSON object of this shape:',
    '{"format":"' + RESPONSE_FORMAT + '","lang":"' + lang +
      '","model":"<your model name>","promptVersion":' +
      PROMPT_VERSION + ',"glossaryVersion":' + glossary.version +
      ',"translations":{"<id>":"<translation>", ...}}',
    'Rules:',
    '- Translate every entry id exactly once; do not invent ids.',
    '- Keep placeholders exactly as in the original: {name} ' +
      'forms, Palm caret forms (^0r, ^1, ^4s, ...) and a ' +
      'standalone # record-number placeholder, including ' +
      'the suffix letter. You may move them to fit ' +
      'the word order.',
    '- Keep control characters (CR/LF/TAB) in the same count.',
    '- Entries with encoding "palm-latin" may only use ' +
      'characters representable in Palm Latin (CP1252-like; ' +
      'ä ö ü ß Ä Ö Ü € … are fine, Ž/ž and other scripts ' +
      'are not).',
    '- Respect maxWidthPx: the measured pixel width of the ' +
      'translation (placeholders excluded) must not exceed ' +
      'the budget when one is given. Prefer short UI wording; ' +
      'German compounds are long, abbreviate only as a last ' +
      'resort and never invent abbreviations for glossary terms.',
    '- Buttons/menu items: short imperative or noun form, no ' +
      'trailing period unless the original has one. Keep a ' +
      'trailing ellipsis (…) when the original has one.',
    '- Use the glossary translations below for the listed ' +
      'terms. Terms marked keep are not translated. Terms ' +
      'marked proposed are candidates; prefer them unless ' +
      'context clearly requires otherwise.',
    'Policy:',
  ];
  for (const [key, value] of Object.entries(glossary.policy || {}))
    lines.push('- ' + key + ': ' + value);
  lines.push('Glossary (en -> ' + lang + '):');
  for (const term of langGlossary.terms) {
    lines.push('- ' + term.en + ' -> ' + term.de +
      ' [' + term.status + ']');
  }
  return lines.join('\n');
}

function buildRequest(entries, lang, glossary, opts) {
  opts = opts || {};
  let selected = entries;
  if (opts.scope && opts.scope !== 'all')
    selected = selected.filter(e => e.source === opts.scope);
  if (opts.onlyUntranslated)
    selected = selected.filter(e => !existingTranslation(e, lang));
  if (opts.ids)
    selected = selected.filter(e => opts.ids.includes(e.id));
  return {
    format: REQUEST_FORMAT,
    lang,
    promptVersion: PROMPT_VERSION,
    glossaryVersion: glossary.version,
    instructions: buildInstructions(lang, glossary),
    entries: selected.map(e => ({
      id: e.id,
      source: e.source,
      en: e.en,
      context: e.context,
      maxWidthPx: e.maxWidthPx,
      encoding: e.encoding,
      placeholders: placeholdersOf(e.en),
    })),
  };
}

// ---- response import ----
// Mutates tables (in memory). Returns a report; the CLI writes
// the tables back unless --dry-run.
function importResponse(tables, response, glossary, opts) {
  opts = opts || {};
  const lang = opts.lang || response.lang;
  if (!lang) throw new Error('no language given');
  if (response.format && response.format !== RESPONSE_FORMAT)
    throw new Error('bad response format: ' + response.format);
  if (response.lang && response.lang !== lang)
    throw new Error('response lang ' + response.lang +
      ' != --lang ' + lang);
  const translations = response.translations || {};
  const entries = collectEntries(tables);
  const byId = new Map(entries.map(e => [e.id, e]));
  const provenance = {
    model: opts.model || response.model || null,
    promptVersion: response.promptVersion != null
      ? response.promptVersion : PROMPT_VERSION,
    glossaryVersion: response.glossaryVersion != null
      ? response.glossaryVersion : glossary.version,
    importedAt: opts.now || new Date().toISOString(),
  };
  const report = {
    lang, provenance,
    imported: [], skippedConfirmed: [], rejected: [],
    unknown: [], missing: [], warnings: [],
  };
  for (const [id, text] of Object.entries(translations)) {
    const entry = byId.get(id);
    if (!entry) { report.unknown.push(id); continue; }
    const existing = existingTranslation(entry, lang);
    if (existing && existing.confirmed) {
      report.skippedConfirmed.push(id);
      continue;
    }
    const problems = validateTranslation(entry, text, glossary, lang);
    const errors = problems.filter(p => p.severity === 'error');
    const warnings = problems.filter(p => p.severity === 'warning');
    if (warnings.length) report.warnings.push({ id, problems: warnings });
    if (errors.length) {
      report.rejected.push({ id, problems: errors });
      continue;
    }
    if (!entry.raw.translations) entry.raw.translations = {};
    entry.raw.translations[lang] = {
      text, confirmed: false, ...provenance,
    };
    report.imported.push(id);
  }
  if (opts.request) {
    const asked = new Set(opts.request.entries.map(e => e.id));
    for (const id of asked)
      if (!(id in translations)) report.missing.push(id);
  }
  // Per-language provenance summary in both tables.
  const summary = { method: 'llm', ...provenance };
  if (!tables.catalog.meta.translationProvenance)
    tables.catalog.meta.translationProvenance = {};
  tables.catalog.meta.translationProvenance[lang] = summary;
  if (!tables.appStrings.translationProvenance)
    tables.appStrings.translationProvenance = {};
  tables.appStrings.translationProvenance[lang] = summary;
  return report;
}

// ---- coverage / re-validation of stored translations ----
function languageStats(tables, lang) {
  const entries = collectEntries(tables);
  const stats = {};
  for (const source of ['catalog', 'apps']) {
    const mine = entries.filter(e => e.source === source);
    const translated = mine.filter(e => existingTranslation(e, lang));
    stats[source] = {
      total: mine.length,
      translated: translated.length,
      confirmed: translated.filter(
        e => existingTranslation(e, lang).confirmed).length,
      untranslated: mine.length - translated.length,
    };
  }
  return stats;
}
function validateStored(tables, glossary, lang) {
  const problems = [];
  const untranslated = [];
  for (const entry of collectEntries(tables)) {
    const t = existingTranslation(entry, lang);
    if (!t) { untranslated.push(entry.id); continue; }
    problems.push(...validateTranslation(entry, t.text, glossary, lang));
  }
  return { problems, untranslated };
}

// ---- downloadable pack building (599-5 format) ----
function buildPack(tables, glossary, opts) {
  const locale = LOCALES[opts.locale];
  if (!locale) throw new Error('unknown locale: ' + opts.locale);
  const lang = locale.lang;
  const keyboards = loadJson('i18n/keyboards.json');
  const keyboard = (keyboards.keyboards || {})[opts.locale] || null;
  const langGlossary = glossary.languages[lang] || {};
  const strings = {};
  const provenance = { method: 'llm', models: [], promptVersions: [],
    glossaryVersion: glossary.version };
  for (const entry of collectEntries(tables)) {
    if (entry.source !== 'catalog') continue;
    const t = existingTranslation(entry, lang);
    if (!t) continue; // page falls back to English (599-4)
    strings[entry.id] = t.text;
    if (t.model && !provenance.models.includes(t.model))
      provenance.models.push(t.model);
    if (t.promptVersion != null &&
        !provenance.promptVersions.includes(t.promptVersion))
      provenance.promptVersions.push(t.promptVersion);
  }
  return {
    format: 'parmos-i18n-pack/1',
    locale: opts.locale,
    lang,
    packVersion: opts.packVersion || 1,
    parmOs: { minInternal: opts.minInternal != null
        ? opts.minInternal : null,
      maxInternal: opts.maxInternal != null ? opts.maxInternal : null },
    localeRef: locale.localeRef,
    keyboard,
    translationNotice: langGlossary.translationNotice || null,
    translation: provenance,
    strings,
  };
}

// ---- CLI ----
function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--'))
        opts[key] = argv[++i];
      else opts[key] = true;
    } else opts._.push(a);
  }
  return opts;
}
function writeJson(file, obj) {
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
}
function printProblems(list) {
  for (const item of list) {
    for (const p of item.problems)
      console.log('  ' + p.severity + ' ' + p.id + ' ' +
        p.kind + ': ' + p.detail);
  }
}
function main(argv) {
  const opts = parseArgs(argv);
  const cmd = opts._[0];
  const lang = opts.lang || 'de';
  const glossary = loadGlossary();
  const tables = loadTables();
  if (cmd === 'request') {
    const entries = collectEntries(tables);
    const request = buildRequest(entries, lang, glossary, {
      scope: opts.scope || 'all',
      onlyUntranslated: !!opts['only-untranslated'],
    });
    const batchSize = opts['batch-size']
      ? parseInt(opts['batch-size'], 10) : 0;
    if (!opts.out) {
      console.log(JSON.stringify(request, null, 2));
      return 0;
    }
    if (batchSize > 0 && request.entries.length > batchSize) {
      const ext = path.extname(opts.out);
      const stem = opts.out.slice(0, opts.out.length - ext.length);
      let n = 0;
      for (let i = 0; i < request.entries.length; i += batchSize) {
        n++;
        const part = { ...request,
          entries: request.entries.slice(i, i + batchSize) };
        const file = stem + '.' + n + ext;
        writeJson(file, part);
        console.log(file + ': ' + part.entries.length + ' entries');
      }
    } else {
      writeJson(opts.out, request);
      console.log(opts.out + ': ' + request.entries.length + ' entries');
    }
    return 0;
  }
  if (cmd === 'import') {
    if (!opts.response) throw new Error('--response is required');
    const response = JSON.parse(
      fs.readFileSync(opts.response, 'utf8'));
    const request = opts.request
      ? JSON.parse(fs.readFileSync(opts.request, 'utf8')) : null;
    const report = importResponse(tables, response, glossary,
      { lang, model: opts.model, request });
    console.log('imported ' + report.imported.length +
      ', skipped-confirmed ' + report.skippedConfirmed.length +
      ', rejected ' + report.rejected.length +
      ', unknown ' + report.unknown.length +
      ', missing ' + report.missing.length +
      ', warnings ' + report.warnings.length);
    if (report.rejected.length) {
      console.log('rejected (not imported):');
      printProblems(report.rejected);
    }
    if (report.unknown.length)
      console.log('unknown ids: ' + report.unknown.join(', '));
    if (report.missing.length)
      console.log('missing ids: ' + report.missing.join(', '));
    if (report.warnings.length) {
      console.log('warnings (imported):');
      printProblems(report.warnings);
    }
    if (opts['dry-run']) {
      console.log('dry-run: tables not written');
    } else {
      writeJson(path.join(ROOT, 'i18n/catalog.json'), tables.catalog);
      writeJson(path.join(ROOT, 'i18n/app-strings.json'),
        tables.appStrings);
      console.log('tables updated');
    }
    return report.rejected.length || report.unknown.length ? 1 : 0;
  }
  if (cmd === 'validate') {
    const { problems, untranslated } =
      validateStored(tables, glossary, lang);
    const errors = problems.filter(p => p.severity === 'error');
    const warnings = problems.filter(p => p.severity === 'warning');
    for (const p of problems)
      console.log(p.severity + ' ' + p.id + ' ' + p.kind +
        ': ' + p.detail);
    console.log(lang + ': ' + errors.length + ' error(s), ' +
      warnings.length + ' warning(s), ' + untranslated.length +
      ' untranslated');
    return errors.length ? 1 : 0;
  }
  if (cmd === 'stats') {
    const stats = languageStats(tables, lang);
    for (const [source, s] of Object.entries(stats)) {
      console.log(source + ': ' + s.translated + '/' + s.total +
        ' translated (' + s.confirmed + ' confirmed, ' +
        s.untranslated + ' untranslated)');
    }
    return 0;
  }
  if (cmd === 'pack') {
    const pack = buildPack(tables, glossary, {
      locale: opts.locale || 'deDE',
      packVersion: opts['pack-version']
        ? parseInt(opts['pack-version'], 10) : 1,
    });
    const { parmValidateLangPack } = require('../i18n/langpack.js');
    const check = parmValidateLangPack(pack, {});
    if (!check.ok)
      throw new Error('built pack is invalid: ' +
        check.errors.join(', '));
    if (opts.out) {
      writeJson(opts.out, pack);
      console.log(opts.out + ': ' +
        Object.keys(pack.strings).length + ' strings');
    } else console.log(JSON.stringify(pack, null, 2));
    return 0;
  }
  console.error('usage: i18n-translate.js ' +
    'request|import|validate|stats|pack [--lang de] ...');
  return 2;
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); }
  catch (e) { console.error('i18n-translate: ' + e.message); process.exit(1); }
}
module.exports = {
  PROMPT_VERSION, REQUEST_FORMAT, RESPONSE_FORMAT, LOCALES,
  loadGlossary, loadTables, collectEntries, existingTranslation,
  placeholdersOf, measureWidth, validateTranslation,
  buildInstructions, buildRequest, importResponse,
  languageStats, validateStored, buildPack,
};
