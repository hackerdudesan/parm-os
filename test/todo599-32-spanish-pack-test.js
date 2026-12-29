'use strict';
/*
 * ToDo 599-32 (Spanish esES): locale definition, catalog
 * coverage, built pack (keyboard + translation notice), and
 * the user-supplied initial-app set under i18n/out/esES/ when
 * present (gitignored; absent set is reported as SKIP, not
 * PASS). Preferences.prc in the set is the 599-27/599-29
 * regenerated build (OS language list, full-height popup).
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

const e = LANG_TABLE.find(q => q.code === 'es');
check('es LANG_TABLE entry exists', !!e);
if (e) {
  check('es locale/language/country (SDK values)',
    e.localeCode === 'esES' && e.language === 4 &&
    e.country === 19 && e.countryCode === 'ES' &&
    e.encoding === 3 && e.sjis === false);
  check('es currency (cnty 3.5-era value)',
    e.currencySymbol === 'Pts' &&
    e.currencyUniqueSymbol === 'Pts' &&
    e.currencyDecimalPlaces === 0);
  check('es format defaults (cnty entry)',
    e.defaults.dateFormat === 1 && e.defaults.longDateFormat === 8 &&
    e.defaults.weekStartDay === 1 && e.defaults.timeFormat === 2 &&
    e.defaults.numberFormat === 1 &&
    e.defaults.measurementSystem === 1 &&
    e.defaults.timeZoneMinutesWest === -60 &&
    e.defaults.lmTimeZoneMinutesEast === 60,
    JSON.stringify(e.defaults));
  const tables = translate.loadTables();
  const glossary = translate.loadGlossary();
  const stats = translate.languageStats(tables, 'es');
  check('es catalog fully translated (336/336)',
    stats.catalog.translated === 336 && stats.catalog.total === 336,
    stats.catalog.translated + '/' + stats.catalog.total);
  const stored = translate.validateStored(tables, glossary, 'es');
  const errs = stored.problems.filter(p => p.severity === 'error');
  check('es stored validation has no errors (catalog scope)',
    errs.filter(p => !p.id.startsWith('app.')).length === 0,
    JSON.stringify(errs.slice(0, 3)));
  const pack = translate.buildPack(tables, glossary,
    { locale: 'esES', packVersion: 1 });
  check('es pack carries all 336 catalog strings',
    Object.keys(pack.strings).length === 336,
    String(Object.keys(pack.strings).length));
  check('es pack localeRef',
    pack.localeRef.language === 4 &&
    pack.localeRef.country === 19 &&
    pack.localeRef.encoding === 3);
  check('es pack keyboard has ñ and accented vowels',
    pack.keyboard &&
    pack.keyboard.rows[1].includes('ñ') &&
    pack.keyboard.rows.flat().some(k => 'áéíóú'.includes(k)) &&
    pack.keyboard.symbols.v === '¡' &&
    pack.keyboard.symbols.n === '¿',
    pack.keyboard ? pack.keyboard.rows.map(r => r.join('')).join('/') :
      'no keyboard');
  check('es pack translation notice present',
    typeof pack.translationNotice === 'string' &&
    pack.translationNotice.length > 20);
  const dir = path.join(ROOT, 'i18n/out', 'esES');
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.log('SKIP es placement package (i18n/out/esES absent; ' +
      'not counted as pass)');
  } else {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    check('es manifest locale/lang', manifest.locale === 'esES' &&
      manifest.lang === 'es');
    const names = manifest.files.filter(f => f.role === 'initialApp')
      .map(f => f.displayName);
    check('es initial-app display names',
      ['Direcciones2', 'Agenda2', 'Notas2', 'Tareas2']
        .every(n => names.includes(n)), names.join(', '));
  }
}
console.log(failures ? failures + ' FAIL' : 'ALL PASS');
process.exit(failures ? 1 : 0);
