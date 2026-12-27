'use strict';
/*
 * §4-51: trap $A2B4 was unimplemented (user's error log, 2026-11-27
 * 18:16:20, Memo Pad). Identified from the public CoreTraps.h
 * numbering as DmInsertionSort -- same arguments and DmComparF
 * callback protocol as DmQuickSort (0xA06F), but returning void.
 * The phone call site: Memo Pad Preferences, changing the sort
 * order to Alphabetic and confirming the "Alphabetic Sort" alert
 * with Yes sorts MemoDB through this trap. (The (i)-help path in
 * the same dialog never calls it -- verified: the count stays 0
 * through a help open/close.) This test drives that exact flow.
 *
 * Premise updated for internal 280 (§4-374, ToDo 258):
 * MemLocalIDToGlobal now returns the handle for a handle-kind
 * LocalID, as documented, so Memo Pad can lock its AppInfo block
 * (DmGetAppInfoID -> MemLocalIDToGlobal -> MemHandleLock) and
 * read the real sortOrder. A fresh MemoDB therefore starts in
 * Alphabetic order (sortOrder=1), NOT Manual. Before §4-374 the
 * lock returned NULL, sortOrder was unreadable and treated as 0
 * (Manual), and this test was written on that buggy premise
 * (records created first, then switched to Alphabetic). The
 * flow below first switches to Manual explicitly, creates the
 * records in manual order, then switches back to Alphabetic --
 * the same DmInsertionSort path, on the correct premise.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const PEN = 0xFF0000;
const D = __dirname + '/../bundleApp/';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

check('trap $A2B4 is named DmInsertionSort', trapName(0xA2B4) === 'DmInsertionSort', trapName(0xA2B4));

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, fs.readFileSync(D + 'MemoPad.prc'), { systemBytes: fs.readFileSync(D + 'System.prc') });
let fault = null;
const vrun = virtualRun(cpu, palm);
function run(n) { try { vrun(n); } catch (e) { fault = e; } }
function tap(x, y, s2 = 300000) { cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(s2); cpu.mem[PEN] = 0; run(s2); }
function tapCtl(o, s2) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s2); }
run(25000000);

const memoDb = palm.databases.find(d => d.name === 'MemoDB');
// Memo AppInfo sortOrder byte (offset measured on this fixture:
// category labels at +2, unique IDs at +258, lastUniqueID at
// +274, sortOrder at +280; 0 = Manual, 1 = Alphabetic).
const sortOrder = () => cpu.mem[palm.heap.blockForCell(memoDb.appInfoCell).addr + 280];
function openPrefs() {
  const bar = palm._currentMenu();
  let pdIdx = -1, j = -1;
  bar.bar.pulldowns.forEach((pd, i) => { const k = pd.items.findIndex(it => it.text.replace(/\x85$/,'') === 'Preferences'); if (k >= 0) { pdIdx = i; j = k; } });
  palm.pressMenuButton(); run(200000);
  // internal 292 Memo2 has a single Options pulldown, already open
  // after the MENU button; tapping its title would close it.
  if (palm.menuUI.open !== pdIdx) {
    const t = palm.menuUI.titleXs[pdIdx];
    tap(t.x + (t.w >> 1), 5);
  }
  const ui = palm.menuUI;
  tap(ui.pull.x + 12, ui.pull.y + 1 + j * 11 + 5);
  run(300000);
}
const sortTrigger = () => palm.activeForm.objects.find(o => o.type === 1 && o.id === 1404);
// Open the sort popup and tap item idx (0 = Manual, 1 = Alphabetic).
// §4-87: MemoPad2 authors the sort list one row tall, so the other
// row starts scrolled away; scroll with the pop-up's own arrow
// strip until the row shows, then tap it (the user's gesture).
function chooseSort(idx) {
  tapCtl(sortTrigger()); run(300000);
  const dp = palm.dynPopup;
  check('sort popup opens', !!dp && JSON.stringify(dp.listObj.items) === JSON.stringify(['Manual', 'Alphabetic']), dp && JSON.stringify(dp.listObj.items));
  let guard = 0;
  while (palm.dynPopup && (idx < palm.dynPopup.top || idx >= palm.dynPopup.top + palm.dynPopup.vis) && guard++ < 24) {
    const b = palm.dynPopup.box;
    if (idx >= palm.dynPopup.top + palm.dynPopup.vis) tap(b.x + b.w - 6, b.y + b.h - 6);
    else tap(b.x + b.w - 6, b.y + 5);
    run(300000);
  }
  if (palm.dynPopup) { const b = palm.dynPopup.box; tap(b.x + 10, b.y + 1 + (idx - palm.dynPopup.top) * 11 + 5); run(300000); }
}

// Fresh MemoDB starts Alphabetic (§4-374 premise, see header):
// pin that, then switch to Manual so the records below are
// created in a known manual order. Manual needs no confirmation
// alert and must not sort.
openPrefs();
check('prefs opens (1400)', palm.activeForm && palm.activeForm.id === 1400);
check('initial sort trigger is Alphabetic', (sortTrigger() || {}).text === 'Alphabetic', (sortTrigger() || {}).text);
check('initial sortOrder is 1 (Alphabetic)', sortOrder() === 1, 'sortOrder=' + sortOrder());
chooseSort(0); // Manual
check('trigger now Manual', (sortTrigger() || {}).text === 'Manual');
tapCtl(palm.activeForm.objects.find(o => o.type === 1 && o.text === 'OK'), 400000); run(800000);
check('Manual switch needs no confirmation alert', !palm.alert, palm.alert && palm.alert.title);
check('back on the memo list after Manual switch', palm.activeForm && palm.activeForm.id === 1000, 'form=' + (palm.activeForm && palm.activeForm.id));
check('sortOrder is 0 (Manual) after switch', sortOrder() === 0, 'sortOrder=' + sortOrder());
check('DmInsertionSort not called for Manual switch', (palm.callCounts.get(0xA2B4) || 0) === 0);

for (const title of ['banana', 'apple', 'cherry']) {
  tapCtl(palm.activeForm.objects.find(o => o.type === 1 && o.text === 'New'), 400000); run(500000);
  for (const ch of title) { palm.queueKey(ch.charCodeAt(0)); run(60000); }
  run(300000);
  tapCtl(palm.activeForm.objects.find(o => o.type === 1 && o.text === 'Done'), 400000); run(500000);
}
const recTexts = () => memoDb.records.map(r => { const b = palm.heap.blockForCell(r.cell); let t = ''; if (b) for (let i = 0; i < b.size && cpu.mem[b.addr + i]; i++) t += String.fromCharCode(cpu.mem[b.addr + i]); return t; });
check('records created in manual order', JSON.stringify(recTexts()) === JSON.stringify(['banana', 'apple', 'cherry']), JSON.stringify(recTexts()));

// Preferences via the menu, then Manual -> Alphabetic: the
// confirmation alert + DmInsertionSort path under test.
openPrefs();
check('prefs opens again (1400)', palm.activeForm && palm.activeForm.id === 1400);
check('sort trigger still Manual before switch', (sortTrigger() || {}).text === 'Manual');
chooseSort(1); // Alphabetic
check('trigger now Alphabetic', (sortTrigger() || {}).text === 'Alphabetic');
check('DmInsertionSort not called yet', (palm.callCounts.get(0xA2B4) || 0) === 0);
tapCtl(palm.activeForm.objects.find(o => o.type === 1 && o.text === 'OK'), 400000); run(800000);
check('confirmation alert appears', !!palm.alert && palm.alert.title === 'Alphabetic Sort', palm.alert && palm.alert.title);
if (palm.alert) { const b = palm.alert.buttons[0]; tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 400000); run(1000000); }
check('back on the memo list', palm.activeForm && palm.activeForm.id === 1000, 'form=' + (palm.activeForm && palm.activeForm.id));
check('DmInsertionSort called exactly once', (palm.callCounts.get(0xA2B4) || 0) === 1, 'calls=' + (palm.callCounts.get(0xA2B4) || 0));
check('records sorted alphabetically', JSON.stringify(recTexts()) === JSON.stringify(['apple', 'banana', 'cherry']), JSON.stringify(recTexts()));
check('sortOrder is 1 (Alphabetic) after Yes', sortOrder() === 1, 'sortOrder=' + sortOrder());
check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no errors', palm.errorLog.length === 0 && !fault, JSON.stringify(palm.errorLog));

console.log(fails === 0 ? 'DM INSERTION SORT ALL PASS' : ('DM INSERTION SORT FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
