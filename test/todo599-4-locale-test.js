'use strict';
/*
 * ToDo 599-4: locale definition format + German (deDE) SDK values.
 *
 * Pins:
 *  1. LANG_TABLE carries one definition set per locale (identity,
 *     encoding, format defaults, currency, collation, time-zone
 *     default); deDE values are the SDK ones (Preferences.h
 *     lGerman 2 / cGermany 8, TextMgr.h charEncodingPalmLatin 3,
 *     System 'cnty' 10000 cGermany entry for formats/currency).
 *  2. Selecting a locale through PrefSetPreference(prefLanguage)
 *     applies its defaults: prefCountry, date/long-date/week-start/
 *     time/number formats, measurement system, prefTimeZone, and
 *     the sysFtrNumCountry/Language/Encoding identity follows.
 *  3. English/Japanese identity and factory defaults are unchanged
 *     (en<->ja switching keeps the current US-style formats and
 *     UTC+09:00).
 *  4. Om/Lm enumerate enUS/jaJP/deDE and LmGetLocaleSetting answers
 *     from the definition (deDE country/currency/formats).
 *  5. A locale without a loaded string pack (de until 599-12)
 *     falls back to English strings.
 *  6. English-mode host display (599-3 leftover): every host.*
 *     string in the en pack is free of Japanese, and every
 *     template.html data-i18n id resolves in the en pack; target
 *     screens (menu, backup, error log, remote apps) spot-checked.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, LANG_TABLE } = require('../parmos.js');
const { PARM_I18N_PACKS, parmT, parmI18nSetLang, parmI18nGetLang } =
  require('../i18n/packs.js');

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
}
const SCRATCH = 0x2F0000;
function prefGet(cpu, palm, choice) {
  cpu.a[7] = SCRATCH;
  cpu.w8(SCRATCH, choice);
  palm.traps[0xA2D1](palm); // PrefGetPreference
  return cpu.d[0] | 0;
}
function prefSet(cpu, palm, choice, value) {
  cpu.a[7] = SCRATCH;
  cpu.w8(SCRATCH, choice);
  cpu.w32(SCRATCH + 2, value >>> 0);
  palm.traps[0xA2D2](palm); // PrefSetPreference
}
function ftrGet(cpu, palm, num) {
  cpu.a[7] = SCRATCH;
  cpu.w32(SCRATCH, 0x70737973); // 'psys'
  cpu.w16(SCRATCH + 4, num);
  cpu.w32(SCRATCH + 6, SCRATCH + 64);
  palm.traps[0xA27B](palm); // FtrGet
  return cpu.r32(SCRATCH + 64) | 0;
}
function lmSetting(cpu, palm, locIdx, choice) {
  const buf = SCRATCH + 128;
  cpu.a[7] = SCRATCH;
  cpu.d[2] = 3; // LmGetLocaleSetting
  cpu.w16(SCRATCH, locIdx);
  cpu.w16(SCRATCH + 4, choice);
  cpu.w32(SCRATCH + 6, buf);
  cpu.w16(SCRATCH + 10, 64);
  const err = palm.traps[0xA40A](palm), ret = cpu.d[0] | 0;
  return { err: ret, buf };
}
function freshOS() {
  const cpu = new CPU68K();
  return { cpu, palm: new PalmOS(cpu) };
}

// ---------- 1: definition set ----------
{
  check('LANG_TABLE has en/ja/de/fr/it/es in order',
    LANG_TABLE.map(e => e.localeCode).join(',') === 'enUS,jaJP,deDE,frFR,itIT,esES',
    LANG_TABLE.map(e => e.localeCode).join(','));
  const de = LANG_TABLE[2];
  check('deDE identity: lGerman 2 / cGermany 8 / PalmLatin 3 / flags 0x01',
    de.language === 2 && de.country === 8 && de.encoding === 3 &&
    de.encodingFlags === 0x01 && de.sjis === false);
  check('deDE defaults: dfDMYWithDots 2 / dfDMYLongWithDot 9 / Monday / tfColon24h 2 / nfPeriodComma 1 / metric / UTC+01:00',
    de.defaults.dateFormat === 2 && de.defaults.longDateFormat === 9 &&
    de.defaults.weekStartDay === 1 && de.defaults.timeFormat === 2 &&
    de.defaults.numberFormat === 1 && de.defaults.measurementSystem === 1 &&
    de.defaults.timeZoneMinutesWest === -60 &&
    de.defaults.lmTimeZoneMinutesEast === 60);
  check('deDE currency: Deutsche Mark / DM / DM / 2 places (cnty value)',
    de.currencyNameId === 'os.locale.currency.deutscheMark' &&
    de.currencySymbol === 'DM' && de.currencyUniqueSymbol === 'DM' &&
    de.currencyDecimalPlaces === 2);
  check('deDE collation palmLatin', de.collation === 'palmLatin');
  const en = LANG_TABLE[0], ja = LANG_TABLE[1];
  check('en/ja identity unchanged',
    en.language === 0 && en.country === 23 && en.encoding === 3 &&
    ja.language === 6 && ja.country === 13 && ja.encoding === 8 &&
    ja.encodingFlags === 0x0A && ja.sjis === true);
  check('en/ja format defaults keep current factory values (formats 0/7/0/1/0, unitsEnglish)',
    [en, ja].every(e => e.defaults.dateFormat === 0 &&
      e.defaults.longDateFormat === 7 && e.defaults.weekStartDay === 0 &&
      e.defaults.timeFormat === 1 && e.defaults.numberFormat === 0 &&
      e.defaults.measurementSystem === 0));
  // ToDo 599-26: time-zone defaults are the cnty values, applied
  // at the first-launch selection only.
  check('en/ja time-zone defaults are cnty values (enUS UTC-05:00, jaJP UTC+09:00)',
    en.defaults.timeZoneMinutesWest === 300 &&
    en.defaults.lmTimeZoneMinutesEast === -300 &&
    ja.defaults.timeZoneMinutesWest === -540 &&
    ja.defaults.lmTimeZoneMinutesEast === 540);
}

// ---------- 2/3: locale selection applies defaults ----------
{
  const { cpu, palm } = freshOS();
  // Factory: Japanese, current formats, UTC+09:00.
  check('factory prefLanguage 6 / prefCountry 13 / prefTimeZone -540',
    prefGet(cpu, palm, 48) === 6 && prefGet(cpu, palm, 1) === 13 &&
    prefGet(cpu, palm, 43) === -540);
  // Customise a format, then select German: defaults take over.
  prefSet(cpu, palm, 2, 4); // prefDateFormat = dfYMDWithSlashes
  prefSet(cpu, palm, 48, 2); // prefLanguage = lGerman
  check('de selected: prefLanguage 2 / prefCountry 8',
    prefGet(cpu, palm, 48) === 2 && prefGet(cpu, palm, 1) === 8);
  check('de formats: date 2 / long 9 / week 1 / time 2 / number 1 / metric 1',
    prefGet(cpu, palm, 2) === 2 && prefGet(cpu, palm, 3) === 9 &&
    prefGet(cpu, palm, 4) === 1 && prefGet(cpu, palm, 5) === 2 &&
    prefGet(cpu, palm, 6) === 1 && prefGet(cpu, palm, 40) === 1,
    [2, 3, 4, 5, 6, 40].map(c => prefGet(cpu, palm, c)).join('/'));
  // ToDo 599-26: a Prefs language change keeps the user time
  // zone (factory UTC+09:00 here); only the first-launch
  // selection sets the locale zone (todo599-25-26 test).
  check('de selected via Prefs: time zone kept (prefTimeZone -540)',
    prefGet(cpu, palm, 43) === -540);
  check('de identity features: country 8 / language 2 / encoding 3 / flags 1',
    ftrGet(cpu, palm, 5) === 8 && ftrGet(cpu, palm, 6) === 2 &&
    ftrGet(cpu, palm, 11) === 3 && ftrGet(cpu, palm, 16) === 1);
  check('de struct country byte follows (image offset 2 = 8)',
    palm.sysPrefsBytes()[2] === 8);
  // Back to Japanese: current factory values return.
  prefSet(cpu, palm, 48, 6);
  check('ja reselected: country 13 / formats 0/7/0/1/0 / units 0 / tz -540',
    prefGet(cpu, palm, 1) === 13 && prefGet(cpu, palm, 2) === 0 &&
    prefGet(cpu, palm, 3) === 7 && prefGet(cpu, palm, 4) === 0 &&
    prefGet(cpu, palm, 5) === 1 && prefGet(cpu, palm, 6) === 0 &&
    prefGet(cpu, palm, 40) === 0 && prefGet(cpu, palm, 43) === -540);
  check('ja identity features: country 13 / language 6 / encoding 8 / flags 0x0A',
    ftrGet(cpu, palm, 5) === 13 && ftrGet(cpu, palm, 6) === 6 &&
    ftrGet(cpu, palm, 11) === 8 && ftrGet(cpu, palm, 16) === 0x0A);
  // English: same formats as Japanese; time zone kept (599-26).
  prefSet(cpu, palm, 48, 0);
  check('en selected: country 23 / formats unchanged / tz -540 / encoding 3',
    prefGet(cpu, palm, 1) === 23 && prefGet(cpu, palm, 2) === 0 &&
    prefGet(cpu, palm, 5) === 1 && prefGet(cpu, palm, 43) === -540 &&
    ftrGet(cpu, palm, 11) === 3 && ftrGet(cpu, palm, 6) === 0);
  // Unknown LanguageType: byte stored, formats untouched (as before).
  prefSet(cpu, palm, 48, 99);
  check('unknown language 99: stored, country/formats untouched, identity falls back to enUS',
    prefGet(cpu, palm, 48) === 99 && prefGet(cpu, palm, 1) === 23 &&
    prefGet(cpu, palm, 2) === 0 && ftrGet(cpu, palm, 6) === 0);
}

// ---------- 4: Om/Lm ----------
{
  const { cpu, palm } = freshOS();
  cpu.a[7] = SCRATCH; cpu.d[2] = 1;
  palm.traps[0xA40A](palm); // LmGetNumLocales
  check('LmGetNumLocales = 6', (cpu.d[0] | 0) === 6, cpu.d[0] | 0);
  const readLoc = (p) => String.fromCharCode(
    cpu.r8(p), cpu.r8(p + 1), cpu.r8(p + 2), cpu.r8(p + 3));
  cpu.a[7] = SCRATCH; cpu.d[2] = 5; // OmGetIndexedLocale(2)
  cpu.w16(SCRATCH, 2); cpu.w32(SCRATCH + 2, SCRATCH + 128);
  palm.traps[0xA3AF](palm);
  check('OmGetIndexedLocale(2) = deDE', readLoc(SCRATCH + 128) === 'deDE',
    readLoc(SCRATCH + 128));
  // deDE settings while Japanese is current (non-current locale
  // answers from its definition). Display language is Japanese, so
  // names come back as Shift_JIS byte strings.
  let r = lmSetting(cpu, palm, 2, 5); // country name
  check('Lm deDE country name (ja display) = ドイツ (SJIS bytes)',
    palm.readStr(r.buf) === '\x83h\x83C\x83c', JSON.stringify(palm.readStr(r.buf)));
  r = lmSetting(cpu, palm, 2, 6);
  check('Lm deDE dateFormat 2', cpu.r8(r.buf) === 2, cpu.r8(r.buf));
  r = lmSetting(cpu, palm, 2, 8);
  check('Lm deDE timeFormat 2 (24h)', cpu.r8(r.buf) === 2, cpu.r8(r.buf));
  r = lmSetting(cpu, palm, 2, 9);
  check('Lm deDE weekStartDay 1 (Monday)', cpu.r8(r.buf) === 1, cpu.r8(r.buf));
  r = lmSetting(cpu, palm, 2, 10);
  check('Lm deDE timeZone +60', ((cpu.r16(r.buf) << 16) >> 16) === 60,
    cpu.r16(r.buf));
  r = lmSetting(cpu, palm, 2, 11);
  check('Lm deDE numberFormat 1', cpu.r8(r.buf) === 1, cpu.r8(r.buf));
  r = lmSetting(cpu, palm, 2, 13);
  check('Lm deDE currencySymbol DM', palm.readStr(r.buf) === 'DM',
    palm.readStr(r.buf));
  r = lmSetting(cpu, palm, 2, 14);
  check('Lm deDE uniqueCurrencySymbol DM', palm.readStr(r.buf) === 'DM',
    palm.readStr(r.buf));
  r = lmSetting(cpu, palm, 2, 15);
  check('Lm deDE currencyDecimalPlaces 2', cpu.r16(r.buf) === 2, cpu.r16(r.buf));
  r = lmSetting(cpu, palm, 2, 16);
  check('Lm deDE measurementSystem metric', cpu.r8(r.buf) === 1, cpu.r8(r.buf));
  // en/ja Lm identity unchanged.
  r = lmSetting(cpu, palm, 0, 10);
  check('Lm enUS timeZone -300 (cnty UTC-05:00, 599-26)', ((cpu.r16(r.buf) << 16) >> 16) === -300);
  r = lmSetting(cpu, palm, 1, 10);
  check('Lm jaJP timeZone +540 (unchanged)', ((cpu.r16(r.buf) << 16) >> 16) === 540);
  r = lmSetting(cpu, palm, 1, 16);
  check('Lm jaJP measurementSystem metric (unchanged)', cpu.r8(r.buf) === 1);
  r = lmSetting(cpu, palm, 0, 14);
  check('Lm enUS uniqueCurrencySymbol $US', palm.readStr(r.buf) === '$US',
    palm.readStr(r.buf));
}

// ---------- 5: pack fallback ----------
{
  parmI18nSetLang('ja');
  check('pack fallback: de (no pack yet) -> en strings',
    parmI18nSetLang('de') === 'en' && parmI18nGetLang() === 'en' &&
    parmT('os.button.cancel') === 'Cancel');
  check('pack fallback: ja still selectable',
    parmI18nSetLang('ja') === 'ja');
}

// ---------- 6: English-mode host display ----------
{
  const en = PARM_I18N_PACKS.packs.en.strings;
  const hostIds = Object.keys(en).filter(k => k.startsWith('host.'));
  const jpRe = /[぀-ヿ一-鿿]/;
  // Sole exception (599-6): the language-selection title is shown
  // before any language is chosen, so it is deliberately in
  // English and identical in every pack (user report 2026-12-27:
  // the Japanese text garbled on the phone). Pin its exact value instead of
  // exempting it silently.
  const withJp = hostIds.filter(k => k !== 'host.langSelect.title' && jpRe.test(en[k]));
  check('en pack host strings contain no Japanese (' + hostIds.length + ' ids)',
    withJp.length === 0, withJp.join(','));
  check('language-selection title is the exact English string',
    en['host.langSelect.title'] === 'Language',
    en['host.langSelect.title']);
  const tpl = fs.readFileSync(path.join(__dirname, '../template.html'), 'utf8');
  const tplIds = [...new Set([...tpl.matchAll(
    /data-i18n(?:-aria-label|-placeholder|-title)?="([^"]+)"/g)].map(m => m[1]))];
  const missing = tplIds.filter(id => !(id in en));
  check('template data-i18n ids all resolve in en pack (' + tplIds.length + ' ids)',
    missing.length === 0, missing.join(','));
  parmI18nSetLang('en');
  const spots = [
    ['host.menu.softReset', 'Soft reset'],
    ['host.menu.install', 'Install'],
    ['host.menu.backup', 'Backup...'],
    ['host.remoteApps.reinstallTitle', null],
    ['host.backup.restore', 'Restore'],
    ['host.errorLog.copied', null],
  ];
  for (const [id, want] of spots) {
    const got = parmT(id);
    check('en host spot ' + id + ' = ' + JSON.stringify(got),
      want === null ? (got !== id && !jpRe.test(got)) : got === want);
  }
  parmI18nSetLang('ja');
}

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
