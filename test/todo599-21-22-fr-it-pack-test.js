'use strict';
/*
 * ToDo 599-21 (French frFR) / 599-22 (Italian itIT): locale
 * definitions, catalog coverage, built packs (keyboard +
 * translation notice), and the user-supplied initial-app sets
 * under i18n/out/<locale>/ when present (gitignored; absent
 * sets are reported as SKIP, not PASS).
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const { LANG_TABLE } = require('../parmos.js');
const translate = require('../tools/i18n-translate.js');

const EXPECT = {
  fr: { locale: 'frFR', language: 1, country: 7, countryCode: 'FR',
    currencySymbol: 'F', currencyUniqueSymbol: 'FRF', decimals: 2,
    defaults: { dateFormat: 1, longDateFormat: 8, weekStartDay: 1,
      timeFormat: 2, numberFormat: 2, measurementSystem: 1 },
    kbFirst: 'azertyuiop', displayNames: ['Adresses2', 'Agenda2', 'Mémo2', 'Tâches2'] },
  it: { locale: 'itIT', language: 3, country: 12, countryCode: 'IT',
    currencySymbol: 'L.', currencyUniqueSymbol: 'L.', decimals: 0,
    defaults: { dateFormat: 1, longDateFormat: 8, weekStartDay: 1,
      timeFormat: 5, numberFormat: 1, measurementSystem: 1 },
    kbFirst: 'qwertyuiop', displayNames: ['Indirizzi2', 'Agenda2', 'Memo2', 'Impegni2'] },
};

for (const [lang, exp] of Object.entries(EXPECT)) {
  const e = LANG_TABLE.find(q => q.code === lang);
  check(lang + ' LANG_TABLE entry exists', !!e);
  if (!e) continue;
  check(lang + ' locale/language/country (SDK values)',
    e.localeCode === exp.locale && e.language === exp.language &&
    e.country === exp.country && e.countryCode === exp.countryCode &&
    e.encoding === 3 && e.sjis === false);
  check(lang + ' currency (cnty 3.5-era value)',
    e.currencySymbol === exp.currencySymbol &&
    e.currencyUniqueSymbol === exp.currencyUniqueSymbol &&
    e.currencyDecimalPlaces === exp.decimals);
  check(lang + ' format defaults (cnty entry)',
    Object.entries(exp.defaults).every(([k, v]) => e.defaults[k] === v),
    JSON.stringify(e.defaults));
  const tables = translate.loadTables();
  const glossary = translate.loadGlossary();
  const stats = translate.languageStats(tables, lang);
  check(lang + ' catalog fully translated (336/336)',
    stats.catalog.translated === 336 && stats.catalog.total === 336,
    stats.catalog.translated + '/' + stats.catalog.total);
  const stored = translate.validateStored(tables, glossary, lang);
  const errs = stored.problems.filter(p => p.severity === 'error');
  check(lang + ' stored validation has no errors (catalog scope)',
    errs.filter(p => !p.id.startsWith('app.')).length === 0,
    JSON.stringify(errs.slice(0, 3)));
  const pack = translate.buildPack(tables, glossary, { locale: exp.locale, packVersion: 1 });
  check(lang + ' pack carries all 336 catalog strings',
    Object.keys(pack.strings).length === 336,
    String(Object.keys(pack.strings).length));
  check(lang + ' pack localeRef',
    pack.localeRef.language === exp.language &&
    pack.localeRef.country === exp.country &&
    pack.localeRef.encoding === 3);
  check(lang + ' pack keyboard first row',
    pack.keyboard && pack.keyboard.rows[0].join('').startsWith(exp.kbFirst),
    pack.keyboard ? pack.keyboard.rows[0].join('') : 'no keyboard');
  check(lang + ' pack translation notice present',
    typeof pack.translationNotice === 'string' &&
    pack.translationNotice.length > 20);
  // Supplied initial-app set (gitignored placement package).
  const dir = path.join(ROOT, 'i18n/out', exp.locale);
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.log('SKIP ' + lang + ' placement package (i18n/out/' +
      exp.locale + ' absent; not counted as pass)');
    continue;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  check(lang + ' manifest locale/lang', manifest.locale === exp.locale &&
    manifest.lang === lang);
  const names = manifest.files.filter(f => f.role === 'initialApp')
    .map(f => f.displayName);
  check(lang + ' initial-app display names',
    exp.displayNames.every(n => names.includes(n)), names.join(', '));
}
console.log(failures ? failures + ' FAIL' : 'ALL PASS');
process.exit(failures ? 1 : 0);
