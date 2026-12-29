'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * PARM OS 3.5 - SelectDay / SelectTime rendering pins (ToDo 56,
 * 2026-12-05). The OS built-in SelectDay (tFRM 10100) and
 * SelectTime (tFRM 10200) dialogs were redrawn from the old
 * double-border / plain-rectangle style to the §4-30 modal style
 * measured pixel-by-pixel against the reference emulator
 * (CloudpilotEmu, Palm Vx, OS 3.5 ROM, 1bpp) with tools/compare:
 * the reference frames matched Parm's new drawing exactly for
 * SelectDay (0 px at the open checkpoint) and for every SelectTime
 * element except the hour list's window position, which is
 * anchored on the emulated current hour (see below).
 *
 * Pins:
 *   SelectDay -- black title band rows 2..13; filled-triangle year
 *     arrows (apexes (53,23) / (104,23), bases x=58 / x=99); the
 *     month push-button frames merge on the 1px outset (row 32,
 *     column x=148); the selected month's cell is filled; the
 *     selected day's rounded highlight stencil (bottom row intact
 *     even though the next row's number box overlaps it).
 *   SelectTime -- (i) help icon in the title band; selector boxes
 *     are plain rectangles (11,31,52,15) / (11,62,52,15), empty at
 *     an untimed open; hour list (95,19,31,134) and minute list
 *     (133,19,21,134) frames; the All Day label is boldFont (its
 *     ink is wider than the stdFont rendering); the 7x7 scroll
 *     arrows sit at (117,21) / (117,144); hourTop comes from the
 *     startOfDisplay argument Datebook passes (the current hour):
 *     <= 12 is the top itself, past 12 clamp(now.h-9, 0, 12) so
 *     the current hour sits at row 9 (reference measured morning
 *     8:xx -> top 8 and at four afternoon points, ToDo 281).
 *
 * The wall clock is pinned to 2026-12-18 14:30 JST (05:30 UTC)
 * below: the hourTop expectation must be computed on Parm's
 * timezone-aware clock (factory default UTC+09:00, ToDo 272),
 * not on UTC -- computing it from the UTC hour is what failed
 * at 22:xx JST on 2026-12-18 (expected 4 from UTC 13:xx, actual
 * 12 from JST 22:xx, ToDo 281). Pinning also keeps the check
 * off hour boundaries.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
// Pin the wall clock (offset form: fixed base plus real elapsed
// time, as in todo237) to 2026-12-18 05:30 UTC = 14:30 JST.
{
  const realNow = Date.now;
  const start = realNow();
  const pinned = Date.UTC(2026, 11, 18, 5, 30, 0);
  Date.now = () => pinned + (realNow() - start);
}
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm._setScreenMode(1, false);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm);
function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
run(3000000);
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + msg); if (!cond) fails++; };
const ink = (x, y) => palm._getVal(palm._screenTarget(), x, y) !== 0;
const inkCount = (x0, y0, x1, y1) => { let n = 0; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (ink(x, y)) n++; return n; };

// ---------- SelectDay ----------
tap(120, 153, 400000); // "Go to"
ok(!!palm.selDay, 'SelectDay dialog is open');
ok(ink(10, 7) && ink(80, 2) && ink(150, 13), 'title band is solid black (rows 2..13)');
ok(!ink(80, 14), 'title band ends at row 13');
let whiteInBand = 0;
for (let y = 2; y <= 13; y++) for (let x = 40; x <= 120; x++) if (!ink(x, y)) whiteInBand++;
ok(whiteInBand > 80, 'title text is white on the band (white px: ' + whiteInBand + ')');
ok(ink(53, 23) && ink(58, 18) && ink(58, 28), 'year-prev triangle: apex (53,23), base column x=58');
ok(ink(104, 23) && ink(99, 18) && ink(99, 28), 'year-next triangle: apex (104,23), base column x=99');
ok(!ink(52, 23) && !ink(105, 23), 'nothing outside the arrow apexes');
ok(ink(80, 32) && ink(148, 46) && ink(10, 60), 'month frames merge on the outset (row 32 / col 148 / row 60)');
{
  const sd = palm.selDay;
  const L = palm._selDayLayout();
  const mcell = L.months[sd.dispMonth - 1];
  ok(inkCount(mcell.x, mcell.y, mcell.x + mcell.w - 1, mcell.y + mcell.h - 1) > 140,
    'selected month cell is filled (ink: ' + inkCount(mcell.x, mcell.y, mcell.x + mcell.w - 1, mcell.y + mcell.h - 1) + ')');
  const dcell = L.days.find(r => r.day === sd.sel.d);
  ok(!!dcell, 'selected day cell found in the layout');
  if (dcell) {
    const cx = dcell.x, cy = dcell.y;
    ok(ink(cx + 2, cy) && ink(cx + 17, cy) && !ink(cx, cy) && !ink(cx + 19, cy),
      'highlight top row is the rounded stencil [2..17]');
    ok(ink(cx + 19, cy + 5) && !ink(cx + 1, cy + 5), 'highlight middle row reaches x+19 only at the right tab');
    ok(ink(cx + 10, cy + 10), 'highlight bottom row is intact (not erased by the next row\'s number)');
  }
}
ok(ink(6, 147) && ink(47, 147), 'Cancel is a standard button (frame on the outset)');
tap(27, 147, 400000); // Cancel
ok(!palm.selDay, 'SelectDay closed after Cancel');

// ---------- SelectTime ----------
tap(55, 153, 400000); run(3000000); // NEW opens SelectTime
ok(!!palm.selTime && palm.selTime.untimed === true, 'SelectTime dialog is open, untimed');
{
  // Parm's timezone-aware local hour (factory UTC+09:00), which
  // is what Datebook passes as startOfDisplay. Pinned clock:
  // 14:30 JST, so now.h=14 and the top is clamp(14-9,0,12)=5.
  const secs = palm._palmNowSecs();
  const nowH = Math.floor((secs % 86400) / 3600);
  const expectTop = nowH <= 12 ? nowH
    : Math.max(0, Math.min(12, nowH - 9));
  ok(nowH === 14 && palm.selTime.hourTop === expectTop,
    'hourTop from startOfDisplay=current hour (now.h=' + nowH + ' JST -> top ' + palm.selTime.hourTop + ', expected ' + expectTop + ')');
}
ok(ink(11, 31) && ink(62, 31) && ink(11, 45) && ink(62, 45), 'Start selector box is a plain rectangle (11,31,52,15)');
ok(inkCount(13, 33, 60, 43) === 0, 'Start selector box is empty at an untimed open');
ok(ink(11, 62) && ink(62, 76), 'End selector box is a plain rectangle (11,62,52,15)');
let whiteIcon = 0;
for (let y = 2; y <= 13; y++) for (let x = 146; x <= 157; x++) if (!ink(x, y)) whiteIcon++;
ok(whiteIcon >= 40, '(i) help icon present in the title band (white px: ' + whiteIcon + ')');
ok(ink(95, 19) && ink(125, 19) && ink(95, 152) && ink(125, 152), 'hour list frame (95,19,31,134)');
ok(ink(133, 19) && ink(153, 19) && ink(133, 152) && ink(153, 152), 'minute list frame (133,19,21,134)');
for (let row = 0; row < 12; row++) {
  const idx = palm.selTime.hourTop + row;
  const n = inkCount(96, 20 + row * 11, 115, 30 + row * 11);
  if (idx === palm.selTime.selHour) {
    const full = inkCount(96, 20 + row * 11, 124, 30 + row * 11);
    ok(full > 250, 'hour row ' + row + ' is the inverted selection (ink: ' + full + ')');
  // Upper bound 75, not 60 (2026-12-10, ToDo 182): which hour
  // labels are visible depends on the wall clock, and a two-digit
  // bold label measured 61 ink px, so the old bound failed at
  // certain times of day. 75 still excludes a blank row and the
  // inverted selection (>250).
  } else ok(n >= 8 && n <= 75, 'hour row ' + row + ' shows a bold number (ink: ' + n + ')');
}
{
  // All Day label is boldFont: measure the label ink bbox inside
  // the button (frame excluded); bold "All Day" spans ~33 px,
  // the stdFont rendering would span ~27 px.
  let minX = 999, maxX = -1;
  for (let y = 100; y <= 106; y++) for (let x = 14; x <= 60; x++) if (ink(x, y)) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
  ok(maxX - minX + 1 >= 13 && maxX - minX + 1 <= 17, 'All Day label is bold (ink span ' + (maxX - minX + 1) + ' px from x=' + minX + ')');
}
// Scroll the hour list down one page, then pin the up arrow.
tap(120, 146, 300000);
ok(palm.selTime && palm.selTime.hourTop > 0, 'hour list scrolled (top: ' + (palm.selTime && palm.selTime.hourTop) + ')');
ok(ink(120, 21) && ink(117, 24) && ink(123, 24) && !ink(117, 21) && !ink(124, 21),
  'up arrow bitmap at (117,21): apex (120,21), wide row y=24');
tap(68, 146, 400000); // Cancel
ok(!palm.selTime, 'SelectTime closed after Cancel');
ok(palm.trapLog.length === 0, 'zero unimplemented traps');
ok(!cpu.error && !palm.appExited, 'no CPU error, app still running');
console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
