'use strict';
/*
 * ToDo 599-11: translation pipeline (glossary, constrained LLM
 * request, response import, automatic validation, provenance,
 * pack/PRC connection). Dummy responses only; the German pack
 * itself is 599-12. Tables are deep-copied so the real
 * catalog/app-strings are never mutated by this test.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tool = require(path.join(ROOT, 'tools/i18n-translate.js'));
const prcTool = require(path.join(ROOT, 'tools/i18n-prc.js'));
const { parmValidateLangPack } =
  require(path.join(ROOT, 'i18n/langpack.js'));

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const clone = o => JSON.parse(JSON.stringify(o));
const glossary = tool.loadGlossary();
// The real tables carry the German pack since 599-12; strip
// stored de translations so the dummy-import checks below run
// against a clean slate, as they did when written (599-11).
const freshTables = () => {
  const tables = clone(tool.loadTables());
  for (const t of [tables.catalog, tables.appStrings])
    for (const e of t.entries)
      if (e.translations) delete e.translations.de;
  return tables;
};
const entryById = (tables, id) =>
  tool.collectEntries(tables).find(e => e.id === id);
const kinds = problems => problems.map(p => p.kind);

// ---- glossary shape and policy ----
check('glossary format', glossary.format === 'parmos-i18n-glossary/1');
check('glossary version is an integer',
  Number.isInteger(glossary.version));
{
  const terms = glossary.languages.de.terms;
  const byEn = Object.fromEntries(terms.map(t => [t.en, t]));
  check('HotSync/Graffiti are keep terms',
    byEn.HotSync.status === 'keep' && byEn.Graffiti.status === 'keep');
  check('Category has a standard translation with basis',
    byEn.Category.de === 'Kategorie' &&
    byEn.Category.status === 'standard' && !!byEn.Category.basis);
  check('Beam is only proposed (unconfirmed)',
    byEn.Beam.status === 'proposed');
  check('every term records a basis',
    terms.every(t => t.basis && t.basis.length > 0));
  check('German LLM notice present',
    /LLM/.test(glossary.languages.de.translationNotice));
}

// ---- request generation ----
{
  const tables = freshTables();
  const entries = tool.collectEntries(tables);
  check('collects catalog 336 + apps 629',
    entries.length === 965, String(entries.length));
  const req = tool.buildRequest(entries, 'de', glossary, {});
  check('request format/versions',
    req.format === tool.REQUEST_FORMAT &&
    req.promptVersion === tool.PROMPT_VERSION &&
    req.glossaryVersion === glossary.version);
  check('request carries all entries', req.entries.length === 965);
  check('instructions state placeholder/encoding/width rules',
    /\{name\}/.test(req.instructions) &&
    /Palm Latin/.test(req.instructions) &&
    /maxWidthPx/.test(req.instructions) &&
    /Kategorie/.test(req.instructions));
  const cancel = req.entries.find(e => e.id === 'os.button.cancel');
  check('entry context and width budget carried',
    cancel.en === 'Cancel' && cancel.maxWidthPx === 72 &&
    cancel.encoding === 'palm-latin');
  const merge = req.entries.find(e => e.id === 'os.category.mergeInto');
  check('placeholder list carried',
    merge.placeholders.join(' ') === '{name}');
  const appsOnly = tool.buildRequest(entries, 'de', glossary,
    { scope: 'apps' });
  check('scope filter', appsOnly.entries.length === 629 &&
    appsOnly.entries.every(e => e.source === 'apps'));
}

// ---- validation: each failure kind actually fires ----
{
  const tables = freshTables();
  const v = (id, text) => tool.validateTranslation(
    entryById(tables, id), text, glossary, 'de');
  check('good translation passes',
    v('os.button.cancel', 'Abbrechen').length === 0);
  check('placeholder dropped is an error',
    kinds(v('os.category.mergeInto', 'Zusammenführen?'))
      .includes('placeholder-mismatch'));
  check('placeholder kept passes',
    !kinds(v('os.category.mergeInto', 'Mit "{name}" zusammenführen?'))
      .includes('placeholder-mismatch'));
  check('caret placeholder dropped is an error',
    kinds(v('app.datebook.tSTR.128.text', 'Jeden Tag'))
      .includes('placeholder-mismatch'));
  check('caret placeholder kept passes',
    v('app.datebook.tSTR.128.text', 'Jeden ^f. Tag').length === 0);
  // 599-14: standalone '#' is Memo's record-number placeholder;
  // dropping it made German Memo log Missing '#'.
  check('hash placeholder dropped is an error',
    kinds(v('app.memo.tSTR.1112.text', 'Memo Nr. von '))
      .includes('placeholder-mismatch'));
  check('hash placeholder kept passes',
    v('app.memo.tSTR.1112.text', 'Memo # von ').length === 0);
  check('Ž is an encoding error',
    kinds(v('os.button.cancel', 'Žrušit')).includes('encoding'));
  check('umlauts encode fine',
    !kinds(v('os.button.cancel', 'Ü Abbrechen')).includes('encoding'));
  check('width overflow is an error when English fits',
    kinds(v('os.month.short.1', 'Januarlangwort'))
      .includes('width-exceeded'));
  check('glossary violation is an error (Cancel)',
    kinds(v('os.button.cancel', 'Stopp'))
      .includes('glossary-violation'));
  check('glossary violation is an error (Category)',
    kinds(v('app.address.tFRM.1200.obj1.text', 'Klasse:'))
      .includes('glossary-violation'));
  check('glossary-compliant Category passes',
    v('app.address.tFRM.1200.obj1.text', 'Kategorie:').length === 0);
  const beam = entryById(tables, 'app.address.tSTR.1608.text');
  const beamProblems = tool.validateTranslation(beam,
    beam.en.replace('HotSync', 'Synchronisation'), glossary, 'de');
  check('keep-term removal is an error',
    beamProblems.some(p => p.kind === 'glossary-violation' &&
      p.severity === 'error'));
  check('untranslated leftover warns',
    v('os.button.cancel', 'Cancel')
      .some(p => p.kind === 'untranslated' &&
        p.severity === 'warning'));
  check('empty translation is an error',
    kinds(v('os.button.cancel', '')).includes('empty'));
  check('control-char count mismatch is an error',
    kinds(v('app.address.tSTR.1608.text', 'Text ohne Umbruch.'))
      .includes('control-char-mismatch'));
}

// ---- import: valid in, invalid out, confirmed protected ----
{
  const tables = freshTables();
  // Pre-seed a hand-confirmed translation.
  const cancelRaw = tables.catalog.entries
    .find(e => e.id === 'os.button.cancel');
  cancelRaw.translations = { de: { text: 'Abbrechen',
    confirmed: true } };
  const response = {
    format: tool.RESPONSE_FORMAT, lang: 'de',
    model: 'dummy-model-1', promptVersion: tool.PROMPT_VERSION,
    glossaryVersion: glossary.version,
    translations: {
      'os.button.cancel': 'Stopp', // confirmed: must not overwrite
      'os.category.mergeInto': 'Mit "{name}" zusammenführen?',
      'os.month.short.1': 'Januarlangwort', // width: rejected
      'app.memo.tAIN.1000.name': 'Notizen2',
      'app.address.tFRM.1200.obj1.text': 'Klasse:', // glossary: rejected
      'no.such.id': 'X', // unknown
    },
  };
  const req = tool.buildRequest(tool.collectEntries(tables),
    'de', glossary, { ids: ['os.button.cancel',
      'os.category.mergeInto', 'os.weekday.long.1'] });
  const report = tool.importResponse(tables, response, glossary,
    { lang: 'de', request: req, now: '2026-12-26T00:00:00Z' });
  check('valid entries imported',
    report.imported.includes('os.category.mergeInto') &&
    report.imported.includes('app.memo.tAIN.1000.name'),
    report.imported.join(','));
  check('confirmed translation not overwritten',
    report.skippedConfirmed.includes('os.button.cancel') &&
    cancelRaw.translations.de.text === 'Abbrechen');
  check('width/glossary violations rejected, not imported',
    report.rejected.map(r => r.id).sort().join(',') ===
      'app.address.tFRM.1200.obj1.text,os.month.short.1' &&
    !entryById(tables, 'os.month.short.1').raw.translations.de);
  check('unknown id reported', report.unknown.join(',') === 'no.such.id');
  check('missing id vs request reported',
    report.missing.join(',') === 'os.weekday.long.1');
  const stored = entryById(tables, 'os.category.mergeInto')
    .raw.translations.de;
  check('provenance recorded per entry',
    stored.confirmed === false && stored.model === 'dummy-model-1' &&
    stored.promptVersion === tool.PROMPT_VERSION &&
    stored.glossaryVersion === glossary.version &&
    stored.importedAt === '2026-12-26T00:00:00Z');
  check('provenance summary in both tables',
    tables.catalog.meta.translationProvenance.de.model ===
      'dummy-model-1' &&
    tables.appStrings.translationProvenance.de.method === 'llm');

  // ---- stats / stored validation / pack / PRC connection ----
  const stats = tool.languageStats(tables, 'de');
  check('stats count imported + confirmed',
    stats.catalog.translated === 2 && stats.catalog.confirmed === 1 &&
    stats.apps.translated === 1,
    JSON.stringify(stats));
  const storedCheck = tool.validateStored(tables, glossary, 'de');
  check('stored translations re-validate clean',
    storedCheck.problems.filter(p => p.severity === 'error')
      .length === 0);
  check('untranslated remainder listed',
    storedCheck.untranslated.length === 965 - 3);

  const pack = tool.buildPack(tables, glossary,
    { locale: 'deDE', packVersion: 1 });
  check('pack carries imported string, notice, keyboard, provenance',
    pack.strings['os.category.mergeInto'] ===
      'Mit "{name}" zusammenführen?' &&
    /LLM/.test(pack.translationNotice) &&
    pack.keyboard.rows[0].join('') === 'qwertzuiopü' &&
    pack.translation.models.includes('dummy-model-1') &&
    pack.translation.glossaryVersion === glossary.version);
  check('pack omits untranslated ids (English fallback)',
    !('os.month.short.2' in pack.strings));
  check('pack passes the 599-5 validator',
    parmValidateLangPack(pack, {}).ok,
    parmValidateLangPack(pack, {}).errors.join(','));

  // App-string translation flows into PRC generation (599-10).
  const { perApp } = prcTool.extractAll();
  const texts = {};
  for (const e of tables.appStrings.entries) {
    const t = e.translations && e.translations.de;
    if (t) texts[e.id] = t.text;
  }
  const memoPrc = prcTool.generatePrc('memo', perApp, texts);
  check('generated Memo PRC carries translated display name',
    Buffer.from(memoPrc).includes(Buffer.from('Notizen2')));
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
