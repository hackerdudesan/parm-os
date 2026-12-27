'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * ToDo 8 phase 1 — the Prefs app's Language panel (form 2000).
 *
 * Drives the real Preferences.prc through its UI (same harness style
 * as prefs-formats-test): the category popup gains a "Language"
 * panel; picking 日本語 there stores prefLanguage (choice 48) =
 * lJapanese 6 in the unified sysprefs image (byte 10), the country
 * byte follows (cJapan 13), and the choice round-trips — a fresh OS
 * instance seeded with the exported image (the page's localStorage
 * path) opens the panel showing Japanese, and switching back to
 * English restores byte 10 = 0 / country 23. The default (never
 * touched) is Japanese since the user's 2026-12-03 order (it was
 * English through v129; the default pins below were updated with
 * that order — a stored preference is still honored verbatim).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const REAL = path.join(__dirname, '../bundleApp');
const TESTAPP = path.join(__dirname, '../testapp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(TESTAPP, '../bundleApp/Launcher.prc')));
const prefsBytes = new Uint8Array(fs.readFileSync(path.join(TESTAPP, '../bundleApp/Preferences.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f)))), prefsBytes];

const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

let cpu, palm, vrun;
function startApp(seedPrefs) {
  cpu = new CPU68K();
  palm = new PalmOS(cpu);
  vrun = virtualRun(cpu, palm);
  palm.evtRateLimit = false;
  if (seedPrefs) palm.setSysPrefsBytes(seedPrefs);
  launchApp(cpu, palm, prefsBytes, { systemBytes, installedApps: installed });
}
function run(n) { vrun(n); }
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 400000); }
const store = () => palm.sysPrefsBytes();
const objText = (formId, id) => {
  const f = palm._formById(formId);
  const o = f && f.objects.find(q => q.id === id);
  return o ? o.text : null;
};
// Category popup: trigger (109,0,51,13); the list opens at (109,0)
// with 11 px rows from boxY+1 — item i taps at y = 6 + 11*i.
function pickCategory(i) { tap(130, 6); tap(130, 6 + 11 * i); run(300000); }
// Language popup on form 2000: trigger (74,18,82,13), list at (74,18).
function pickLanguage(i) { tap(115, 24); tap(115, 18 + 6 + 11 * i); run(300000); }

// --- 1: defaults ---------------------------------------------------
startApp();
run(2000000);
check('Preferences opens its Formats form', !!palm._formById(1000));
check('category trigger shows Formats', objText(1000, 1002) === 'Formats', objText(1000, 1002));
check('default language byte is Japanese (store[10] = 6, user order 2026-12-03)', store()[10] === 6, 'byte=' + store()[10]);
check('default country byte follows (store[2] = 13 = cJapan)', store()[2] === 13, 'byte=' + store()[2]);
check('OS is in Japanese mode by default', palm._langEntry().sjis === true);
check('no unimplemented traps at open', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error at open', !cpu.error, cpu.error || '');

// --- 2: switch to the Language panel and pick Japanese -------------
pickCategory(1);
run(500000);
check('Language form (2000) is open', !!palm._formById(2000) && palm.activeForm && palm.activeForm.id === 2000,
  palm.activeForm ? 'active=' + palm.activeForm.id : 'no active form');
check('category trigger now shows Language', objText(2000, 1002) === 'Language', objText(2000, 1002));
check('language trigger seeded to Japanese (the factory default)', objText(2000, 1200) === 'Japanese', objText(2000, 1200));
pickLanguage(1); // Japanese (already the default; re-picking must keep the stored values)
check('language stored (store[10] = 6 = lJapanese)', store()[10] === 6, 'byte=' + store()[10]);
check('country byte follows (store[2] = 13 = cJapan)', store()[2] === 13, 'byte=' + store()[2]);
check('language trigger updated to Japanese', objText(2000, 1200) === 'Japanese', objText(2000, 1200));
check('OS is in Japanese mode immediately', palm._langEntry().sjis === true);
check('no unimplemented traps after the switch', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error after the switch', !cpu.error, cpu.error || '');
const exported = store();

// --- 3: round-trip on a fresh OS seeded with the export ------------
tap(18, 152); // Done
run(500000);
check('Done exits the app', palm.appExited === true);
startApp(exported);
run(2000000);
pickCategory(1);
run(500000);
check('reopened panel shows Japanese (persistence round-trip)', objText(2000, 1200) === 'Japanese', objText(2000, 1200));
check('store image unchanged by the reopen', JSON.stringify(store()) === JSON.stringify(exported));

// --- 4: switch back to English, and back to Formats ----------------
pickLanguage(0); // English
check('switch back: store[10] = 0, store[2] = 23', store()[10] === 0 && store()[2] === 23,
  'b10=' + store()[10] + ' b2=' + store()[2]);
check('language trigger back to English', objText(2000, 1200) === 'English', objText(2000, 1200));
pickCategory(0); // Formats panel
run(500000);
check('category switch back to Formats form', palm.activeForm && palm.activeForm.id === 1000,
  palm.activeForm ? 'active=' + palm.activeForm.id : 'no active form');
check('Formats rows still seeded (first trigger = M/D/Y)', objText(1000, 1100) === 'M/D/Y', objText(1000, 1100));
check('no unimplemented traps at end', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error at end', !cpu.error, cpu.error || '');

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
