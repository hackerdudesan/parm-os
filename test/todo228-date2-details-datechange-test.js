'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * ToDo 228 residual (81 app errors left after internal 254):
 * deterministic replay of the Date2 100,000-input monkey test
 * showed every early cluster at a Details (form 1300) OK that
 * changed the appointment date so the record moved past other
 * records (first at input #11725: "Record not on day" x2 +
 * "Error Querying record" x1, day title corrupted to
 * "undefined 0, ", the moved empty record deleted).
 *
 * Root cause was Parm-side, in the general form path:
 * FrmReturnToForm queued a frmUpdateEvent with updateCode 0 to
 * the form underneath. Released OS 3.5 sends no frmUpdateEvent
 * from FrmReturnToForm (only debug ROMs did); apps that need a
 * refresh call FrmUpdateForm themselves -- Datebook's Details OK
 * calls FrmUpdateForm(1000, 4). Datebook's day-view handler
 * reads updateCode 0 as its own update code and ran it against
 * the stale day list before its own code-4 update rebuilt it.
 * The reference emulator (PalmVx, OS 3.5 ROM) with the seeded
 * monkey DatebookDB returns cleanly to the new date, record
 * retained and selected.
 *
 * Fix: FrmReturnToForm sends no frmUpdateEvent when the
 * save-behind bits were restored; only when the popup area had
 * to be erased does the exposed form get frmRedrawUpdateCode
 * (0x8000). _eraseForm's exposed-form update likewise uses
 * 0x8000 instead of 0xFFFF.
 *
 * Minimal sequence pinned here: Alpha/Bravo/Charlie today,
 * Delta next week; move Bravo via Details date change to
 * 2027-07-27 (past Delta). Before the fix: the three app
 * errors above and title "undefined 0, ". After: no errors,
 * title "Jul 27, 27", Bravo retained at the end.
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
const makeAppt = (y, text) => {
  tap(80, y);
  for (const c of text) key(c.charCodeAt(0));
  tap(80, 145); // Done
};

makeAppt(30, 'Alpha');
makeAppt(42, 'Bravo');
makeAppt(54, 'Charlie');
tap(154, 6); // next week
makeAppt(30, 'Delta');
tap(65, 6); // back a week
check('setup: back on the first day, no errors',
  palm.errorLog.length === 0,
  JSON.stringify(palm.errorLog.map((e) => e.detail)));

tap(80, 42); // select Bravo's row
tapObj(1000, 1016); // Details
check('details open', palm.activeForm && palm.activeForm.id === 1300);
tapObj(1300, 1305); // date selector
if (palm.selDay) {
  while (palm.selDay && palm.selDay.dispYear < 2027) tap(102, 23);
  tap(22, 53); // July
  const cell = palm._weekdayOf(2027, 7, 1) + 26;
  tap(9 + (cell % 7) * 20 + 10, 75 + Math.floor(cell / 7) * 10 + 5);
}
check('details date is 7/27/27',
  /7\/27\/27/.test(obj(1300, 1305).text || ''), obj(1300, 1305).text);
tapObj(1300, 1316); // OK
if (palm.alert) {
  const b = palm.alert.buttons[0];
  tap(b.x + b.w / 2, b.y + b.h / 2);
}

const db = palm.databases.find((d) => d.name === 'DatebookDB');
const texts = db.records.filter((r) => !(r.attr & 0x80)).map((r) => {
  const p = r.cell && cpu.r32(r.cell);
  return p ? Buffer.from(cpu.mem.slice(p, p + 32)).toString('latin1') : '';
});
check('no app errors after Details date-change OK',
  palm.errorLog.length === 0,
  JSON.stringify(palm.errorLog.map((e) => e.detail + ' x' + e.count)));
check('day view shows the new date',
  palm._formById(1000).titleText === '7\x8c\x8e' + ' 27, 27',
  palm._formById(1000).titleText);
check('moved record retained',
  texts.some((t) => t.includes('Bravo')), texts.length + ' live records');

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
