'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('bundleApp/Datebook.prc');
/*
 * ToDo 132 (§4-200): PIM monkey test at 20000 inputs/app (§4-199,
 * seed 0xc11edd) logged Date2 app errors "Record not on day" x89
 * (first input #2174), "Wrong record" x4 (#2176), the §4-58 pair
 * (#10610) and "Error Querying record" (#11725).
 *
 * Root cause (general event path): text keys typed while a
 * field-less FrmDoDialog form was up survived the dialog in Parm's
 * event queue and were delivered to the app behind it after it
 * closed. In the monkey run, "P"/"h"/"i"/"V" were queued during
 * Date Book's delete confirmation (form 1600, inputs #1191-#1199);
 * after OK archived the last live record, the leaked "P" reached
 * the day view, whose save path copied from the now-deleted
 * current record (DmQueryRecord NULL) and attached a zero-date
 * record in the middle of DatebookDB. That broke the database's
 * sort order, so later day scans and DmFindSortPosition binary
 * searches probed records off the displayed day and the app
 * logged the errors above.
 *
 * On hardware FrmDoDialog runs a modal event loop (Palm OS SDK
 * Reference: UInt16 FrmDoDialog(FormType *formP) -- "Display a
 * modal dialog until the user taps a button in the dialog"), so
 * those keys are consumed by the dialog and never reach the app
 * behind it -- the same class as the SelectTime key drain of
 * §4-180, which deliberately excluded FrmDoDialog. Parm now
 * drains text keys while a FrmDoDialog form with no text field
 * is up (_drainModalTextKeys). A dialog form with a field keeps
 * its keys queued (delivering keys to the dialog form is not yet
 * implemented).
 *
 * This test pins the minimized sequence: create an appointment,
 * open Record > Delete Event, type keys while the confirmation
 * dialog is up, confirm with OK, and verify no leaked key creates
 * a record and no app error is logged. Keys typed after the
 * dialog closes must still work.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
const { virtualRun } = require('./vclock.js');
const REAL = path.join(BASE, 'bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, 'Datebook.prc'))),
  { systemBytes, installedApps: installed });
const run = virtualRun(cpu, palm);
const setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
const tap = (x, y) => { setPen(x, y, true); run(400000); setPen(x, y, false); run(400000); };
const key = (k) => { palm.queueKey(k); run(200000); };
const type = (s) => { for (const ch of s) key(ch.charCodeAt(0)); };
const fid = () => (palm.activeForm ? palm.activeForm.id : null);
const db = () => palm.databases.find(d => d.name === 'DatebookDB');
const recBytes = (r) => {
  const a = cpu.r32(r.cell);
  if (!a) return [];
  const n = palm.heap.logicalSizeOf(a);
  return Array.from(cpu.mem.subarray(a, a + n));
};
const recText = (r) => recBytes(r).map(c => (c >= 32 && c < 127) ? String.fromCharCode(c) : '.').join('');
function tapObj(formId, oid) {
  const f = palm._formById(formId);
  const o = f && f.objects.find(q => q.id === oid);
  if (!o) return false;
  tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1));
  run(1000000);
  return true;
}
function menuTap(ti, ii) {
  palm.pressMenuButton(); run(400000);
  const ui = palm.menuUI;
  if (!ui) return false;
  if (ui.open !== ti) { const t = ui.titleXs[ti]; tap(t.x + (t.w >> 1), 5); run(400000); }
  const pull = palm.menuUI && palm.menuUI.pull;
  if (!pull) return false;
  tap(pull.x + 12, pull.y + 1 + ii * 11 + 5); run(1500000);
  return true;
}

run(3000000);
check('boots to the day view (form 1000)', fid() === 1000, 'form=' + fid());

// Create a plain appointment and commit it.
tap(55, 153); run(2000000);
if (palm.selTime) { tap(25, 146); run(1500000); }
type('DeleteMe'); run(500000);
tap(80, 23); run(800000);
const before = db().records.length;
check('appointment created', db().records.some(r => recText(r).includes('DeleteMe')),
  'records=' + before);

// Open the delete confirmation (FrmDoDialog, form 1600, no field),
// type keys while it is up, then confirm with OK.
menuTap(0, 1); // Record > Delete Event
check('delete dialog opens via FrmDoDialog (1600)', fid() === 1600 && !!palm.doDialog,
  'form=' + fid());
type('PhiV'); run(500000);
tapObj(1600, 1606); // OK (confirm delete)
run(1000000);
check('dialog closed back to the day view', fid() === 1000, 'form=' + fid());
const leaked = db().records.filter(r => !(r.attr & 0x80)
  && /PhiV|Phi|hiV/.test(recText(r)));
check('keys typed during the dialog create no record', leaked.length === 0,
  leaked.map(recText).join(' | '));
const zeroDate = db().records.filter(r => !(r.attr & 0x80)
  && recBytes(r).length >= 6 && recBytes(r)[4] === 0 && recBytes(r)[5] === 0);
check('no zero-date live record', zeroDate.length === 0,
  zeroDate.map(recText).join(' | '));
check('record count unchanged by leaked keys', db().records.length === before,
  'before=' + before + ' after=' + db().records.length);
const appErrs = palm.errorLog.filter(e => e.kind === 'app');
check('no app errors', appErrs.length === 0, JSON.stringify(appErrs.map(e => e.detail)));
check('app still running', !palm.appExited && !cpu.error, String(cpu.error || ''));

// Keys typed after the dialog closes still reach the app.
type('Z'); run(500000);
check('key after dialog still creates an appointment',
  db().records.some(r => !(r.attr & 0x80) && recText(r).includes('Z')),
  db().records.map(recText).join(' | '));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
