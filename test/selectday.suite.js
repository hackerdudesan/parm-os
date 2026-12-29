'use strict';
/*
 * PARM OS 3.5 - SelectDay dialog tests (2026-11-21).
 * Drives the real Datebook through its "Go to" button: the modal
 * SelectDay dialog (geometry mirrored from System tFRM 10100) must open
 * on the current date, Cancel must leave the view unchanged, tapping a
 * day must move the day view to that date, and the month buttons must
 * navigate months. Zero unimplemented traps expected throughout.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const { saveFbPng } = require('./dump-png.js');
const D = __dirname + '/../bundleApp/';
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm);
function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
run(3000000);
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + msg); if (!cond) fails++; };

ok(palm._weekdayOf(2026, 11, 21) === 6, 'weekday 2026-11-21 == Saturday');
ok(palm._weekdayOf(2026, 11, 1) === 0, 'weekday 2026-11-01 == Sunday');
ok(palm._daysInMonth(2026, 2) === 28 && palm._daysInMonth(2024, 2) === 29, 'days in Feb (leap)');

// Date-independent expectations: the dialog opens on the current
// date, so derive every expected month/day/title from today and
// compute tap coordinates from the dialog layout (month buttons:
// x=11+(m-1)%6*23, y=33+floor((m-1)/6)*14, 22x13; day cells:
// x=9+col*20, y=75+row*10, 20x10, cell = weekdayOf(y,m,1)+day-1).
const MN = ['1\x8c\x8e', '2\x8c\x8e', '3\x8c\x8e', '4\x8c\x8e', '5\x8c\x8e', '6\x8c\x8e', '7\x8c\x8e', '8\x8c\x8e', '9\x8c\x8e', '10\x8c\x8e', '11\x8c\x8e', '12\x8c\x8e']; // 599-3: Japanese mode month names (SJIS byte strings)
const today = palm._todayYMD();
const titleOf = (y, m, d) => MN[m - 1] + ' ' + d + ', ' + String(y % 100).padStart(2, '0');
const tapDay = (y, m, d) => {
  const cell = palm._weekdayOf(y, m, 1) + d - 1;
  tap(9 + (cell % 7) * 20 + 10, 75 + Math.floor(cell / 7) * 10 + 5, 400000);
};
const tapMonth = (m) => tap(11 + ((m - 1) % 6) * 23 + 11, 33 + Math.floor((m - 1) / 6) * 14 + 6, 400000);

tap(120, 153, 400000); // "Go to"
ok(!!palm.selDay, 'SelectDay dialog is open');
ok(palm.selDay && palm.selDay.dispYear === today.y && palm.selDay.dispMonth === today.m,
  'dialog shows current month ' + MN[today.m - 1] + ' ' + today.y);
saveFbPng(cpu, __dirname + '/shots/db-selectday.png', 2);
tap(27, 147, 400000); // Cancel
run(1000000);
ok(!palm.selDay, 'dialog closed after Cancel');
ok(palm.activeForm && palm.activeForm.id === 1000, 'back on day view');
tap(120, 153, 400000);
ok(!!palm.selDay, 'dialog reopened');
tapDay(today.y, today.m, 15);
run(1500000);
ok(!palm.selDay, 'dialog closed after day tap');
ok(palm._formById(1000).titleText === titleOf(today.y, today.m, 15),
  'day view moved to ' + titleOf(today.y, today.m, 15) + ' (title: ' + palm._formById(1000).titleText + ')');
tap(120, 153, 400000);
const nextMonth = today.m % 12 + 1; // month button changes month only, year stays
tapMonth(nextMonth);
ok(palm.selDay && palm.selDay.dispMonth === nextMonth && palm.selDay.dispYear === today.y,
  'dialog now shows ' + MN[nextMonth - 1] + ' ' + today.y);
tapDay(today.y, nextMonth, 25);
run(1500000);
ok(palm._formById(1000).titleText === titleOf(today.y, nextMonth, 25),
  'day view moved to ' + titleOf(today.y, nextMonth, 25) + ' (title: ' + palm._formById(1000).titleText + ')');
ok(palm.trapLog.length === 0, 'zero unimplemented traps');
ok(!cpu.error && !palm.appExited, 'no CPU error, app still running');
console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
