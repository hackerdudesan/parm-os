'use strict';
/*
 * ToDo 599-27: localized Preferences.prc (deDE/frFR/itIT/jaJP)
 * regenerated on the 599-25 scheme by tools/i18n-prefs.js.
 *
 * Each language set's Prefs must behave like the bundled one:
 * the language popup is built at panel open from the OS-owned
 * available-language list ('Parm' feature 4), not from a list
 * baked into the binary, and picking an entry stores its
 * LanguageType. The baked fallback items in form 2000 are the
 * current LANG_TABLE names. Provided translation bytes (forms,
 * category names, Licences text) are carried over unchanged;
 * that byte-level preservation is checked at generation time,
 * here we check the shipped binaries' observable behavior.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, LANG_TABLE } = require('../parmos.js');
const { parsePrc, resource, formObjects, objectStrings, LOCALES } =
  require('../tools/i18n-prefs.js');
const ROOT = path.join(__dirname, '..');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const systemBytes = new Uint8Array(
  fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc')));

for (const locale of LOCALES) {
  const file = path.join(ROOT, 'i18n/out', locale, 'Preferences.prc');
  if (!fs.existsSync(file)) {
    check(locale + ' Preferences.prc present', false, file);
    continue;
  }
  const bytes = new Uint8Array(fs.readFileSync(file));
  const prc = parsePrc(bytes);
  check(locale + ' identity Prefs/appl/pref',
    prc.name === 'Prefs' && prc.type === 'appl' && prc.creator === 'pref');
  const form2000 = formObjects(resource(prc, 'tFRM', 2000));
  const fallback = objectStrings(form2000[6]).map(s => s.toString('latin1'));
  check(locale + ' baked fallback is the current LANG_TABLE',
    JSON.stringify(fallback) ===
      JSON.stringify(LANG_TABLE.map(e => e.name)),
    JSON.stringify(fallback));
  const form3000 = formObjects(resource(prc, 'tFRM', 3000));
  const version = objectStrings(form3000[5])[0].toString('latin1');
  check(locale + ' version label refreshed', /^0\.1\.\d+$/.test(version),
    version);
  const code = resource(prc, 'code', 1);
  check(locale + ' Licences text carried over, no LLM notice added',
    code.includes(Buffer.from('Special thanks')) &&
    !code.includes(Buffer.from('Translations were made')));

  // Runtime: only the reported available languages are offered.
  const { launchApp } = require('../prcloader.js');
  const { virtualRun } = require('./vclock.js');
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.setAvailableLanguages(['enUS', 'jaJP', 'deDE']);
  const vrun = virtualRun(cpu, palm);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, bytes, { systemBytes, installedApps: [bytes] });
  const run = (n) => vrun(n || 400000);
  const PEN = 0xFF0000;
  const setPen = (x, y, down) => {
    cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  };
  const tap = (x, y) => { setPen(x, y, true); run(); setPen(x, y, false); run(); };
  run(2000000);
  tap(130, 6); tap(130, 6 + 11); run(500000); // category -> Language
  check(locale + ' Language form (2000) opens',
    palm.activeForm && palm.activeForm.id === 2000);
  const langList = palm._formById(2000).objects.find(o => o.id === 1201);
  check(locale + ' popup shows only available languages (no fr/it)',
    JSON.stringify(langList && langList.items) ===
      JSON.stringify(['English', 'Japanese', 'German']),
    JSON.stringify(langList && langList.items));
  tap(115, 24); run(500000); // open language popup
  tap(115, 18 + 2 * 11 + 5); run(500000); // pick German (row 2)
  check(locale + ' selecting German stores lGerman (2)',
    palm.getLangType() === 2, String(palm.getLangType()));
  check(locale + ' no unimplemented traps', palm.trapLog.length === 0,
    JSON.stringify(palm.trapLog.slice(0, 3)));
  check(locale + ' no cpu error', !cpu.error, cpu.error || '');
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
