'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
// Address Book New/Done speed regression (2026-11-23).
//
// The user reported New and Done in Address Book taking seconds.
// Root cause: TblFindRowID read its UInt16 id argument as a 32-bit
// value at @4 (folding the high word of the rowP pointer into the
// search key) and compared it against the raw 32-bit row IDs (whose
// low word is stack residue), so the search could never match.
// Address Book's edit form does
//   while (!TblFindRowID(table, fieldID, &row)) RelayoutTable();
// so every New spun that loop ~19k times (33.6M steps) and every
// Done on a named record ~89M steps (the save path re-enters the
// same layout code while scanning records with DmSeekRecordIn-
// Category). This test pins both flows to a step budget under page
// conditions (Launcher + all built-in apps registered) and checks
// the record actually saves and shows in the list.
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, parsePrc } = require('../prcloader.js');
const REAL = path.join(__dirname, '../bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
const byCreator = {};
for (const b of installed) byCreator[parsePrc(b).creator] = b;
const PEN = 0xFF0000;
const IDLE = new Set([0xA11D, 0xA0A9, 0xA1BF, 0xA1A0]);
const LIMIT = 3000000; // pre-fix: New 34.3M / Done 89.2M true steps
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  ok ' : '  FAIL ') + name + (extra !== undefined ? ' (' + extra + ')' : ''));
  if (!cond) failures++;
}
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let trueSteps = 0;
const origStep = cpu.step.bind(cpu);
cpu.step = () => { trueSteps++; origStep(); };
launchApp(cpu, palm, byCreator['addr'], { systemBytes, installedApps: installed });
function runWork(budget, quietWin) {
  quietWin = quietWin || 1000000;
  let steps = 0, sinceWork = 0;
  const workTotal = () => { let t = 0; for (const [w, c] of palm.callCounts) if (!IDLE.has(w)) t += c; return t; };
  let lastWork = workTotal();
  while (steps < budget) {
    if (cpu.error || palm.appExited) break;
    const chunk = Math.min(50000, budget - steps);
    for (let i = 0; i < chunk; i++) { origStep(); steps++; if (cpu.error || palm.appExited) break; }
    const w = workTotal();
    if (w === lastWork) { sinceWork += chunk; if (sinceWork >= quietWin) break; }
    else { lastWork = w; sinceWork = 0; }
  }
  return steps;
}
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y) { setPen(x, y, true); runWork(20000000); setPen(x, y, false); runWork(250000000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o) { tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1)); }
function measure(label, fn) {
  palm.callCounts.clear();
  const s0 = trueSteps;
  fn();
  const used = trueSteps - s0;
  check(label + ' under step budget', used < LIMIT, used + ' steps, budget ' + LIMIT);
  return used;
}
runWork(60000000);
check('boots to the list form', palm.activeForm && palm.activeForm.id === 1000, 'form ' + (palm.activeForm && palm.activeForm.id));
measure('New', () => tapCtl(ctlByText(palm.activeForm, 'New')));
check('edit form opened', palm.activeForm && palm.activeForm.id === 1800, 'form ' + (palm.activeForm && palm.activeForm.id));
const tbl = palm.activeForm.objects.find(o => o.type === 3);
tap(tbl.bounds.x + 100, tbl.bounds.y + 5); // tap the Last name cell
check('cell editing started', tbl.table.editing === true);
for (const ch of 'Yamada') { palm.queueKey(ch.charCodeAt(0)); runWork(20000000); }
measure('Done', () => tapCtl(ctlByText(palm.activeForm, 'Done')));
check('back to the list form', palm.activeForm && palm.activeForm.id === 1000, 'form ' + (palm.activeForm && palm.activeForm.id));
const db = palm.databases.find(d => d.name === 'AddressDB');
check('one record saved', !!db && db.records.length === 1, db ? db.records.length + ' records' : 'no db');
if (db && db.records.length === 1) {
  const r = db.records[0];
  check('record not marked deleted', !(r.attr & 0x80), 'attr 0x' + r.attr.toString(16));
  const addr = cpu.r32(r.cell);
  let text = '';
  if (addr) for (let k = 0; k < 64; k++) { const b = cpu.mem[addr + k]; if (b >= 32 && b < 127) text += String.fromCharCode(b); }
  check('record contains the typed name', text.indexOf('Yamada') >= 0, JSON.stringify(text));
}
const ltbl = palm.activeForm.objects.find(o => o.type === 3);
check('list row 0 usable (record visible)', !!(ltbl && ltbl.table.rows[0] && ltbl.table.rows[0].usable));
measure('Open record (row tap)', () => tap(ltbl.bounds.x + 30, ltbl.bounds.y + 5));
check('view form opened', palm.activeForm && palm.activeForm.id === 1700, 'form ' + (palm.activeForm && palm.activeForm.id));
check('no cpu error', !cpu.error, cpu.error || '');
console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
