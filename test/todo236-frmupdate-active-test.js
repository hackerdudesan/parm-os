'use strict';
/*
 * ToDo 236: Date2 app-error cluster left after ToDo 235
 * (internal 261 PIM monkey, 100,000 inputs: 10 errors --
 * "Error Querying record" x3 at input #28838, "Error saving
 * appointment" + "Invalid index" at #28855, "Record not on
 * day" x5 from #41378).
 *
 * Deterministic replay showed the first cluster at Details
 * OK for a repeating occurrence after the Repeating Event
 * dialog (form 2100, FrmDoDialog) had been cancelled earlier
 * in the same Details session. On cancel, Date Book calls
 * FrmUpdateForm(dayViewForm, 0) while Event Details is still
 * the active form. Parm's _frmDispatchEvent routed
 * frmUpdateEvent to the handler of the form NAMED in the
 * event, so the day view's update processing ran behind
 * Details and reset CurrentRecord to 0xFFFF; the next
 * Details OK then queried 0xFFFF ("Error Querying record"
 * x3 + Storage Full alert).
 *
 * On hardware FrmDispatchEvent delivers to the ACTIVE
 * form's handler only. Palm Programming: The Developer's
 * Guide: "The handler of the currently active form is
 * called by FrmDispatchEvent each time it gets an event."
 * Verified against the reference emulator (OS 3.5 ROM, same
 * Datebook.prc, tools/compare scenario
 * compare-repeat-cancel.json): monthly occurrence, Details,
 * toggle Alarm, OK (Repeating Event dialog), Cancel, OK
 * again re-shows the Repeating Event dialog; Parm reported
 * the app errors instead.
 *
 * Fix: _frmDispatchEvent no longer re-routes frmUpdateEvent
 * to the named form; it goes to the active form (frmOpen /
 * frmClose keep their named-form routing, which
 * FrmCloseAllForms' synchronous per-form dispatch relies
 * on).
 *
 * Minimal sequence pinned here: monthly appointment 30 days
 * ago, open the occurrence today, Details, toggle Alarm,
 * OK, Cancel the Repeating Event dialog, OK again. Before
 * the fix: "Error Querying record" x3 + Storage Full.
 * After: the Repeating Event dialog is shown again, no app
 * errors. Date2 monkey rerun (100,000 inputs, same seed):
 * 10 errors -> 1 ("Record not on day" x1 at #63264, a
 * separate cluster still under investigation).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' : '') + (extra || ''));
  if (!cond) fails++;
}

const EMU = path.join(__dirname, '..');
const REAL = path.join(EMU, 'bundleApp');
const SYS = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const FILES = [
  'bundleApp/Launcher.prc', 'bundleApp/Datebook.prc',
  'bundleApp/MemoPad.prc', 'bundleApp/ToDo.prc',
  'bundleApp/AddressBook.prc', 'bundleApp/Snakey.prc',
];
const installed = FILES.map((f) =>
  new Uint8Array(fs.readFileSync(path.join(EMU, f))));
const PEN = 0xFF0000;

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const run = virtualRun(cpu, palm);
launchApp(cpu, palm, installed[1],
  { systemBytes: SYS, installedApps: installed });
run(3000000);

const setPen = (x, y, down) => {
  cpu.mem[PEN] = down ? 1 : 0;
  cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
};
const tap = (x, y) => {
  setPen(x, y, true); run(400000);
  setPen(x, y, false); run(400000); run(1000000);
};
const key = (chr) => { palm.queueKey(chr); run(600000); };
const obj = (fid, oid) => {
  const f = palm._formById(fid);
  return f && f.objects.find((o) => o.id === oid);
};
const tapObj = (fid, oid) => {
  const o = obj(fid, oid);
  tap(o.bounds.x + o.bounds.w / 2, o.bounds.y + o.bounds.h / 2);
};
const errText = () =>
  JSON.stringify(palm.errorLog.map((e) => e.detail + ' x' + e.count));
const formId = () => palm.activeForm && palm.activeForm.id;

for (let i = 0; i < 30; i++) key(0x0B); // chrPageUp: 30 days ago
tap(80, 42);
for (const c of 'Alpha') key(c.charCodeAt(0));
tapObj(1000, 1016); // Details
tapObj(1300, 1313); // Repeat selector
tapObj(1400, 1405); // Month
tapObj(1400, 1430); // Repeat OK
check('details shows Monthly',
  /Monthly/.test(obj(1300, 1313).text || ''), obj(1300, 1313).text);
tapObj(1300, 1316); // Details OK: save the series
check('series saved, back on day view, no errors',
  formId() === 1000 && palm.errorLog.length === 0,
  'form=' + formId() + ' err=' + errText());

for (let i = 0; i < 30; i++) key(0x0C); // chrPageDown: back to today
tap(80, 42); // select the occurrence row
tapObj(1000, 1016); // Details
check('occurrence details open, Monthly',
  formId() === 1300 && /Monthly/.test(obj(1300, 1313).text || ''),
  'form=' + formId() + ' repeat=' + obj(1300, 1313).text);

tapObj(1300, 1307); // Alarm checkbox: a change to apply
tapObj(1300, 1316); // OK -> Repeating Event dialog
check('repeating event dialog up', formId() === 2100,
  'form=' + formId());

tapObj(2100, 2106); // Cancel
check('cancel returns to Details, no app errors',
  formId() === 1300 && palm.errorLog.length === 0,
  'form=' + formId() + ' err=' + errText());

tapObj(1300, 1316); // OK again
check('OK again re-shows the dialog, no app errors (was: ' +
  'Error Querying record x3 + Storage Full)',
  formId() === 2100 && !palm.alert && palm.errorLog.length === 0,
  'form=' + formId() + ' alert=' + (palm.alert && palm.alert.title) +
  ' err=' + errText());

tapObj(2100, 2105); // All: apply to all occurrences
check('applying to All returns to day view, no app errors',
  formId() === 1000 && palm.errorLog.length === 0,
  'form=' + formId() + ' err=' + errText());

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
