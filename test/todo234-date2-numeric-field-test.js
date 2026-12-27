'use strict';
/*
 * ToDo 234: Date2 app-error cluster left after ToDo 228
 * (monkey input #28765: "Error Querying record" x4 +
 * "zero repeat frequency" x1 over the run).
 *
 * Deterministic replay with the monkey driver itself (the
 * virtual-clock replay diverges over 28k inputs) showed the
 * first two errors at a tap on Details (form 1300) Delete,
 * right after an "Invalid Alarm" alert was dismissed:
 * DmQueryRecord(db, 0xFFFF) -> NULL, then the delete dialog
 * (form 1600) still opened. Minimal sequence: appointment,
 * Details, Alarm on, type letters into the alarm-advance
 * field, OK -> Invalid Alarm alert, dismiss, Delete -> the
 * two app errors.
 *
 * Root cause is Parm-side, in the general field path: the
 * alarm-advance field is a numeric field (FieldAttrType
 * numeric bit 0x0002, attr 0xB262 once shown), and on
 * hardware FldHandleEvent accepts digits only there --
 * letters and symbols (- . , + space) are rejected, verified
 * against the reference emulator (OS 3.5 ROM) with the same
 * Datebook.prc: typing "a" after checking Alarm leaves the
 * advance at "5" and OK succeeds. Parm inserted the letters
 * ("a5"), so Datebook's validation raised Invalid Alarm;
 * after the alert, its FrmUpdateForm(DayView, 0) ran the
 * day-view handler while Details was still the active form
 * (Parm dispatches frmUpdateEvent by formID), the handler's
 * FrmGetActiveForm object lookup failed, CurrentRecord was
 * reset to 0xFFFF, and Delete queried that.
 *
 * Fix: _fldHandleEvent rejects non-digit printable keys in
 * a numeric field (consumed, no insertion, no fldChanged),
 * and FldNewField records the numeric attribute bit so
 * dynamically created numeric fields behave the same.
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
    (extra !== undefined ? ' — ' + extra : ''));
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
const advanceText = () => palm._fldText(obj(1300, 1308));

tap(80, 30);
for (const c of 'Alpha') key(c.charCodeAt(0));
tap(80, 145); // Done
tap(80, 30); // select the row
tapObj(1000, 1016); // Details
check('details open', palm.activeForm && palm.activeForm.id === 1300);
tapObj(1300, 1307); // Alarm checkbox
check('alarm advance defaults to 5', advanceText() === '5',
  JSON.stringify(advanceText()));
check('advance field is numeric',
  (obj(1300, 1308).attr & 0x0002) !== 0,
  'attr 0x' + obj(1300, 1308).attr.toString(16));

for (const c of 'ab-.,+ ') key(c.charCodeAt(0));
check('letters and symbols rejected in numeric field',
  advanceText() === '5', JSON.stringify(advanceText()));

key('7'.charCodeAt(0));
check('digit accepted in numeric field', advanceText() === '75',
  JSON.stringify(advanceText()));
key(0x08); // backspace removes the digit again
check('backspace still edits numeric field', advanceText() === '5',
  JSON.stringify(advanceText()));

tapObj(1300, 1316); // OK
check('OK succeeds, no Invalid Alarm alert',
  !palm.alert && palm.activeForm && palm.activeForm.id === 1000,
  'alert=' + (palm.alert && palm.alert.title) +
  ' form=' + (palm.activeForm && palm.activeForm.id));

tap(80, 30);
tapObj(1000, 1016); // Details again
tap(105, 143); // Delete...
check('delete dialog opens with no app errors',
  palm.activeForm && palm.activeForm.id === 1600 &&
  palm.errorLog.length === 0,
  'form=' + (palm.activeForm && palm.activeForm.id) + ' err=' +
  JSON.stringify(palm.errorLog.map((e) => e.detail + ' x' + e.count)));

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
