'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * ToDo 235: Date2 app-error cluster left after ToDo 234
 * (internal 260 PIM monkey, 100,000 inputs: 27 errors --
 * "Error Querying record" x1 at input #70583, "Record not
 * on day" x25 from #70592, "Wrong record" x1 at #70659).
 *
 * Deterministic replay showed the first error at the tap
 * dismissing a "Private Records" FrmAlert over Details
 * (form 1300), after the appointment's date had been changed
 * so the record moved past other records. A chrPageDown
 * keyDown queued while the alert was up survived in Parm's
 * event queue: _drainModalTextKeys drains text keys during
 * modals but kept chrPageUp/chrPageDown for the OS-drawn
 * modal pollers that scroll with them (help, popup list,
 * SelectTime, Phone Lookup -- ToDo 230). The alert poller
 * never consumes them, so on dismissal the queued pageDown
 * was delivered to the day view BEFORE Datebook's own
 * FrmUpdateForm(1000, 4) frmUpdateEvent; the day handler
 * rebuilt its list around a current record that was no
 * longer on the displayed day, reset CurrentRecord to
 * 0xFFFF, and the update handler then queried 0xFFFF
 * ("Error Querying record"), with "Record not on day" /
 * "Wrong record" following on later row taps.
 *
 * On hardware the alert's modal loop consumes the key:
 * verified against the reference emulator (OS 3.5 ROM,
 * same Datebook.prc) -- pageDown during the Private
 * Records alert, then OK, returns to the same day with the
 * appointments intact, where Parm advanced to the next day.
 * FrmAlert is documented as a modal dialog that does not
 * return until a button is tapped (Palm OS SDK Reference,
 * Forms chapter: "UInt16 FrmAlert(UInt16 alertID)").
 *
 * Fix: _drainModalTextKeys keeps chrPageUp/chrPageDown
 * only while the topmost modal is one whose poller
 * consumes them (help / popup list / SelectTime / Phone
 * Lookup, plus category edit, whose poller takes every
 * keyDown itself); under any other modal (alert,
 * SelectDay, FontSelect, SecSelect, UIPickColor,
 * field-less FrmDoDialog) page keys drain like text keys.
 *
 * Minimal sequence pinned here: Alpha/Bravo/Charlie plus
 * more today, Delta next week; move Bravo via Details to
 * 2027-07-27 and mark it Private; OK raises the Private
 * Records alert; press pageDown during the alert; dismiss
 * it. Before the fix: "Error Querying record" x1. After:
 * no app errors, and a pageDown pressed after the alert
 * still reaches the day view.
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
const makeAppt = (y, text) => {
  tap(80, y);
  for (const c of text) key(c.charCodeAt(0));
  tap(80, 145); // Done
};
const errText = () =>
  JSON.stringify(palm.errorLog.map((e) => e.detail + ' x' + e.count));

makeAppt(30, 'Alpha');
makeAppt(42, 'Bravo');
makeAppt(54, 'Charlie');
makeAppt(66, 'D1');
makeAppt(78, 'E1');
makeAppt(90, 'F1');
tap(154, 6); // next week
makeAppt(30, 'Delta');
tap(65, 6); // back a week
check('setup: no errors', palm.errorLog.length === 0, errText());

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
tapObj(1300, 1315); // Private on
tapObj(1300, 1316); // OK -> Private Records alert
check('private records alert up',
  !!palm.alert && /Private/.test(palm.alert.title || ''),
  palm.alert && palm.alert.title);

key(0x0C); // chrPageDown while the alert is up
check('pageDown during alert does not queue for the app behind it',
  palm.eventQueue.length === 0, 'queue=' + palm.eventQueue.length);
const b = palm.alert.buttons[0];
tap(b.x + b.w / 2, b.y + b.h / 2); // dismiss the alert
check('back on day view with no app errors',
  palm.activeForm && palm.activeForm.id === 1000 &&
  palm.errorLog.length === 0,
  'form=' + (palm.activeForm && palm.activeForm.id) + ' err=' + errText());
check('day view shows the moved record\'s new day, uncorrupted',
  palm._formById(1000).titleText === '7\x8c\x8e' + ' 27, 27',
  palm._formById(1000).titleText);

tap(94, 71); // row taps like the monkey's afterwards
tap(115, 41);
check('row taps afterwards raise no app errors',
  palm.errorLog.length === 0, errText());

key(0x0C); // pageDown with no modal up still reaches the day view
check('pageDown after the alert advances the day',
  palm._formById(1000).titleText === '7\x8c\x8e' + ' 28, 27' &&
  palm.errorLog.length === 0,
  palm._formById(1000).titleText + ' err=' + errText());

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
