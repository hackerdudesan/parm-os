'use strict';
/*
 * ToDo 599-25 / 599-26: OS-owned language list + first-launch
 * time-zone auto-set.
 *
 * 599-25: the language list lives in parmos.js (LANG_TABLE);
 * the host reports available locales (embedded + cached +
 * server index languages.json) through setAvailableLanguages,
 * and Prefs builds its popup from 'Parm' feature 4 at panel
 * open -- no language list is baked into any Prefs binary, so
 * adding a language needs no Prefs rebuild. Index fetch
 * failure offers embedded + cached only (spec).
 * 599-26: the locale time zone is set automatically only at
 * the first-launch selection; a later language change keeps
 * the user's own time-zone setting.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, LANG_TABLE } = require('../parmos.js');
const {
  parmValidateLangIndex, parmCreateLangPackStore,
} = require('../i18n/langpack.js');
const { buildLangIndex } = require('../tools/i18n-manifest.js');
const ROOT = path.join(__dirname, '..');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const SCRATCH = 0x2F0000;
function prefGet(cpu, palm, choice) {
  cpu.a[7] = SCRATCH;
  cpu.w8(SCRATCH, choice);
  palm.traps[0xA2D1](palm);
  return cpu.d[0] | 0;
}
function prefSet(cpu, palm, choice, value) {
  cpu.a[7] = SCRATCH;
  cpu.w8(SCRATCH, choice);
  cpu.w32(SCRATCH + 2, value >>> 0);
  palm.traps[0xA2D2](palm);
}
function parmFtrGet(cpu, palm, num) {
  cpu.a[7] = SCRATCH;
  cpu.w32(SCRATCH, 0x5061726D); // 'Parm'
  cpu.w16(SCRATCH + 4, num);
  cpu.w32(SCRATCH + 6, SCRATCH + 64);
  palm.traps[0xA27B](palm); // FtrGet
  return { err: cpu.d[0] & 0xFFFF, value: cpu.r32(SCRATCH + 64) };
}

(async () => {
  // ---- index format + generation ----
  const index = buildLangIndex(['deDE', 'frFR', 'itIT']);
  check('index lists placed locales in LANG_TABLE order',
    JSON.stringify(index.languages.map(l => l.locale)) ===
      JSON.stringify(['deDE', 'frFR', 'itIT']));
  check('index native names decoded',
    index.languages[1].nativeName === 'Français',
    index.languages[1].nativeName);
  check('index validates', parmValidateLangIndex(index).ok);
  check('index rejects duplicate locale',
    !parmValidateLangIndex({ format: 'parmos-i18n-index/1', languages: [
      index.languages[0], index.languages[0]] }).ok);
  let threw = false;
  try { buildLangIndex(['xxXX']); } catch (e) { threw = true; }
  check('index generation rejects unknown locale', threw);

  // ---- store fetchIndex / cachedLocales ----
  const okStore = parmCreateLangPackStore({
    fetchFn: async (url) => ({
      ok: url.endsWith('/languages.json'), status: 200,
      arrayBuffer: async () =>
        new TextEncoder().encode(JSON.stringify(index)).buffer,
    }),
    storage: { get: async () => null, put: async () => {},
               list: async () => [] },
    internal: 390,
  });
  const fetched = await okStore.fetchIndex();
  check('fetchIndex returns server locales',
    fetched.ok && fetched.languages.length === 3);
  const downStore = parmCreateLangPackStore({
    fetchFn: async () => { throw new Error('offline'); },
    storage: { get: async () => null, put: async () => {},
               list: async () => [] },
    internal: 390,
  });
  const down = await downStore.fetchIndex();
  check('fetchIndex failure is a result, not a rejection',
    !down.ok && down.languages.length === 0);

  // ---- OS availability + feature-4 block ----
  {
    const cpu = new CPU68K();
    const palm = new PalmOS(cpu);
    check('unreported availability offers every LANG_TABLE entry',
      palm.availableLanguages().length === LANG_TABLE.length);
    palm.setAvailableLanguages(['enUS', 'jaJP', 'deDE']);
    check('reported availability filters the list',
      JSON.stringify(palm.availableLanguages().map(e => e.localeCode)) ===
        JSON.stringify(['enUS', 'jaJP', 'deDE']));
    const f = parmFtrGet(cpu, palm, 4);
    check('Parm feature 4 readable', f.err === 0 && f.value !== 0);
    const count = cpu.r16(f.value);
    const names = [];
    const types = [];
    for (let i = 0; i < count; i++) {
      types.push(cpu.r8(f.value + 2 + i * 32));
      names.push(palm.readStr(f.value + 2 + i * 32 + 1));
    }
    check('feature-4 block carries count/names/langTypes',
      count === 3 &&
      JSON.stringify(names) ===
        JSON.stringify(['English', 'Japanese', 'German']) &&
      JSON.stringify(types) === JSON.stringify([0, 6, 2]),
      JSON.stringify({ count, names, types }));
    // Current language stays offered even if not reported.
    palm.setLangType(2);
    palm.setAvailableLanguages(['enUS', 'jaJP']);
    check('current language always offered',
      palm.availableLanguages().some(e => e.localeCode === 'deDE'));
    // Guest writes to the host-owned feature are refused.
    cpu.a[7] = SCRATCH;
    cpu.w32(SCRATCH, 0x5061726D);
    cpu.w16(SCRATCH + 4, 4);
    cpu.w32(SCRATCH + 6, 12345);
    palm.traps[0xA27C](palm); // FtrSet
    check('guest FtrSet on Parm feature 4 refused',
      (cpu.d[0] & 0xFFFF) === 0x0C01, String(cpu.d[0] & 0xFFFF));
  }

  // ---- 599-26 time zone ----
  {
    const cpu = new CPU68K();
    const palm = new PalmOS(cpu);
    check('factory prefTimeZone is UTC+09:00 (west -540)',
      prefGet(cpu, palm, 43) === -540);
    // First-launch selection of English: cnty UTC-05:00.
    palm.setLangType(0, { applyTimeZone: true });
    check('first-launch English sets time zone UTC-05:00 (west 300)',
      prefGet(cpu, palm, 43) === 300, String(prefGet(cpu, palm, 43)));
    // Later change to German (Prefs path): user zone kept.
    prefSet(cpu, palm, 48, 2);
    check('later language change keeps the user time zone',
      palm.getLangType() === 2 && prefGet(cpu, palm, 43) === 300,
      String(prefGet(cpu, palm, 43)));
    // First-launch selection of German: UTC+01:00.
    palm.setLangType(2, { applyTimeZone: true });
    check('first-launch German sets time zone UTC+01:00 (west -60)',
      prefGet(cpu, palm, 43) === -60);
    palm.setLangType(6, { applyTimeZone: true });
    check('first-launch Japanese sets time zone UTC+09:00 (west -540)',
      prefGet(cpu, palm, 43) === -540);
  }

  // ---- Prefs panel builds its popup from the OS list ----
  {
    const { launchApp } = require('../prcloader.js');
    const { virtualRun } = require('./vclock.js');
    const systemBytes = new Uint8Array(
      fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc')));
    const prefsBytes = new Uint8Array(
      fs.readFileSync(path.join(ROOT, 'bundleApp/Preferences.prc')));
    const cpu = new CPU68K();
    const palm = new PalmOS(cpu);
    palm.setAvailableLanguages(['enUS', 'jaJP', 'deDE']);
    const vrun = virtualRun(cpu, palm);
    palm.evtRateLimit = false;
    launchApp(cpu, palm, prefsBytes, {
      systemBytes, installedApps: [prefsBytes] });
    const run = (n) => vrun(n || 400000);
    const PEN = 0xFF0000;
    const setPen = (x, y, down) => {
      cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
    };
    const tap = (x, y) => { setPen(x, y, true); run(); setPen(x, y, false); run(); };
    const objText = (formId, id) => {
      const f = palm._formById(formId);
      const o = f && f.objects.find(q => q.id === id);
      return o ? o.text : null;
    };
    run(2000000);
    tap(130, 6); tap(130, 6 + 11); run(500000); // category -> Language
    check('Language form (2000) opens',
      palm.activeForm && palm.activeForm.id === 2000);
    const langList = palm._formById(2000).objects.find(o => o.id === 1201);
    check('Prefs list shows only available languages (no fr/it)',
      JSON.stringify(langList && langList.items) ===
        JSON.stringify(['English', 'Japanese', 'German']),
      JSON.stringify(langList && langList.items));
    check('language trigger seeded to Japanese',
      objText(2000, 1200) === 'Japanese', String(objText(2000, 1200)));
    tap(115, 24); run(500000); // open language popup
    tap(115, 18 + 2 * 11 + 5); run(500000); // pick German (row 2)
    check('selecting German stores lGerman (2)',
      palm.getLangType() === 2, String(palm.getLangType()));
    check('no unimplemented traps in the panel',
      palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
    check('no cpu error in the panel', !cpu.error, cpu.error || '');
  }

  console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
