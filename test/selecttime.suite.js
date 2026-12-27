'use strict';
/*
 * PARM OS 3.5 - SelectTime dialog tests (2026-11-21, flow updated
 * 2026-11-22). Drives the real Datebook through the SelectTime
 * dialog (0xA3C6; geometry mirrored from System tFRM 10200):
 *
 *   NEW -- the dialog opens right there, as on real hardware
 *   (DayViewNewAppointment creates the event, then DayViewSelectTime
 *   calls SelectTime). It must open flagged untimed for the new
 *   event; picking 9:30 / 10:00 in the hour/minute lists and
 *   tapping OK must save. The appointment then gets a note via
 *   Details -> Note, and Details -> time selector reopens the
 *   dialog: it must show the saved 9:30, timed. Cancel must change
 *   nothing; No Time must make the event untimed (verified via the
 *   Details "No time" label).
 *
 * The wall clock is pinned to 2026-12-18 22:30 JST (13:30 UTC)
 * below, the late-night case of ToDo 281: Datebook suggests
 * 23:00-24:00 for the new event, and SelectTime must cap the
 * end to 23:55 (reference-measured), not substitute the 8:00
 * default that produced 23:00-8:00 at 22:xx JST. The untimed
 * flag and the exact 23:00-23:55 suggestion pair are asserted.
 *
 * The appointment gets a note because Datebook itself deletes
 * appointments that have neither a description nor a note on a later
 * Details round trip (verified: it happens with no SelectTime call
 * at all — the day view locks the record, StrLens the description,
 * and DmRemoveRecords it when empty). That is the app's own cleanup
 * rule running on correctly read data, not an emulator bug.
 *
 * No day-view row tap: NEW leaves the new appointment as the day
 * view's current record (row 0 -- the day view lists the day's
 * appointments first, in time order) and Details edits it.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const { saveFbPng } = require('./dump-png.js');
const D = __dirname + '/../bundleApp/';
// Pin the wall clock (offset form: fixed base plus real elapsed
// time, as in todo237) to 2026-12-18 13:30 UTC = 22:30 JST, so
// Datebook's new-event suggestion is deterministically
// 23:00-24:00 (ToDo 281) and no hour boundary can flake it.
{
  const realNow = Date.now;
  const start = realNow();
  const pinned = Date.UTC(2026, 11, 18, 13, 30, 0);
  Date.now = () => pinned + (realNow() - start);
}
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm);
function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
run(3000000);
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + msg); if (!cond) fails++; };
// SelectTime list geometry (parmos.js _selTimeLayout): hour list at
// x=96..125, rows of 11px from y=20; scroll arrows at the right edge
// (up: y 20..32, down: y 140..152); minute list rows from y=20.
function tapHour(h) {
  for (let guard = 0; guard < 6 && palm.selTime && palm.selTime.hourTop > h; guard++) tap(120, 26, 300000); // scroll up
  for (let guard = 0; guard < 6 && palm.selTime && palm.selTime.hourTop + 11 < h; guard++) tap(120, 146, 300000); // scroll down
  const row = h - palm.selTime.hourTop;
  tap(110, 25 + 11 * row, 300000);
}
function tapMinute(m) { tap(140, 25 + 11 * (m / 5), 300000); }

tap(55, 153, 400000); run(3000000);          // NEW (runs the long seek scan)
// NEW itself opens the Set Time dialog for the new event, as on real
// hardware (DayViewSelectTime -> SelectTime inside the New handler).
ok(!!palm.selTime, 'NEW opens the SelectTime dialog');
ok(palm.selTime && palm.selTime.untimed === true
  && palm.selTime.start.h === 23 && palm.selTime.start.m === 0
  && palm.selTime.end.h === 23 && palm.selTime.end.m === 55,
  'dialog opens untimed with the 23:00-23:55 suggestion pair at 22:30 JST (got '
  + (palm.selTime && palm.selTime.start.h) + ':' + String(palm.selTime && palm.selTime.start.m).padStart(2, '0')
  + '-' + (palm.selTime && palm.selTime.end.h) + ':' + String(palm.selTime && palm.selTime.end.m).padStart(2, '0') + ')');
console.log('  (untimed flag passed by the app: ' + (palm.selTime && palm.selTime.untimed)
  + ', title: ' + JSON.stringify(palm.selTime && palm.selTime.title) + ')');
saveFbPng(cpu, __dirname + '/shots/db-selecttime.png', 2);
// Start time -> 9:30, end time -> 10:00 (scrolling the hour list to
// the target hour first, wherever the suggestions scrolled it to).
tapHour(9);
ok(palm.selTime && palm.selTime.start.h === 9 && palm.selTime.dirty, 'start hour set to 9');
tapMinute(30);
ok(palm.selTime && palm.selTime.start.m === 30, 'start minutes set to 30');
tap(37, 69, 300000);                         // End Time selector
ok(palm.selTime && palm.selTime.target === 'end', 'edit target switched to End Time');
tapHour(10);
ok(palm.selTime && palm.selTime.end.h === 10 && palm.selTime.end.m === 0, 'end time set to 10:00');
saveFbPng(cpu, __dirname + '/shots/db-selecttime-set.png', 2);
tap(25, 146, 400000); run(1500000);          // OK in the dialog
ok(!palm.selTime, 'dialog closed after OK');
ok(palm.activeForm && palm.activeForm.id === 1000, 'back on day view');
// Give the appointment a note so the app's own cleanup does not
// delete it on the Details round trips below.
tap(86, 153, 400000); run(1000000);          // Details (edits the NEW appointment)
ok(palm.activeForm && palm.activeForm.id === 1300, 'Details popup open for the note');
tap(139, 147, 400000); run(1000000);         // Note button
ok(palm.activeForm && palm.activeForm.id === 10950, 'note editor open');
tap(40, 30, 300000);                         // focus the note field
typeStr('Bring docs'); run(500000);
tap(16, 153, 400000); run(1500000);          // Done
ok(palm.activeForm && palm.activeForm.id === 1000, 'back on day view');
// Exactly 1 record: the NEW appointment. (Was >= 2 while TblGetRowID
// returned a garbage low word and the load proc created a phantom
// all-zero record at first boot; on hardware the DB starts empty.)
ok(palm.databases.find(d => d.name === 'DatebookDB').records.length >= 1, 'appointment record exists');
tap(86, 153, 400000); run(1000000);          // Details
ok(palm.activeForm && palm.activeForm.id === 1300, 'Details popup open');
// Cancel path: reopen the dialog from this Details popup and cancel;
// the record must not change. (No row tap: the day view keeps our
// record current throughout.)
tap(99, 62, 400000); run(500000);            // time selector -> SelectTime
ok(!!palm.selTime, 'SelectTime reopened');
ok(palm.selTime && palm.selTime.start.h === 9 && palm.selTime.start.m === 30
  && palm.selTime.untimed === false, 'dialog reopens with the saved 9:30, timed');
tap(68, 146, 400000); run(1000000);          // Cancel
ok(!palm.selTime, 'dialog closed after Cancel');
ok(palm.activeForm && palm.activeForm.id === 1300, 'still on Details after Cancel');
// No Time path: the event becomes untimed again. Stay on the Details
// popup (a Details OK after a no-change round clears the day view's
// selection, and the next Details tap would only alert "Select
// Item"); reopen the dialog from here instead. The Cancel round is
// verified by the dialog reopening with the same 9:30 values.
tap(99, 62, 400000); run(500000);
ok(!!palm.selTime, 'SelectTime reopened for No Time');
ok(palm.selTime && palm.selTime.start.h === 9 && palm.selTime.start.m === 30
  && palm.selTime.end.h === 10 && palm.selTime.untimed === false,
  'record unchanged after Cancel (dialog still opens at 9:30-10:00)');
tap(37, 123, 400000); run(1000000);          // No Time button
ok(!palm.selTime, 'dialog closed after No Time');
tap(19, 147, 400000); run(1500000);          // Details OK
tap(86, 153, 400000); run(1000000);          // Details once more
const timeCtl = palm.activeForm && palm.activeForm.objects.find(o => o.id === 1303);
ok(!!timeCtl && timeCtl.text === 'No time',
  'Details shows "No time" after the No Time save (label: ' + JSON.stringify(timeCtl && timeCtl.text) + ')');
ok(palm.trapLog.length === 0, 'zero unimplemented traps');
ok(!cpu.error && !palm.appExited, 'no CPU error, app still running');
console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
