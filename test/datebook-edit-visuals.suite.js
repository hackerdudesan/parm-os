'use strict';
// PARM OS Date Book day-view editing visuals regression test
// (2026-11-30, ToDo 57): the comparison harness (datebook-font
// scenario, --parm-depth 1) showed Parm's C02 (typed) / C03
// (committed) checkpoints differing from the ROM reference by
// 1.30% / 1.51% while C01 (launch) sat at 0.28%. Pixel decomposition
// of that report (tools/compare/out/Datebook-20261130-091211) found
// five OS-side defects, each pinned here on the real Datebook.prc
// at depth 1:
//  1. FrmUpdateScrollers drew the up/down repeater triangles even
//     when the app passed scrollableUp/scrollableDown = false
//     (72 stray px at the bottom right from C01 on). On hardware the
//     call makes a non-scrollable scroller unusable and erases it
//     (the CtlSetUsable model).
//  2. The app's time bar at x=0 (WinDrawLine bracket beside the
//     edited / selected rows) never appeared: the app colors it
//     with WinSetForeColor(UIColorGetTableEntryIndex(2)), and the
//     Parm stub returned palette index 0 (white). Entry 2 resolves
//     to black on the reference (measured: the bar renders black).
//  3. The selected/edited row's custom-drawn time cell was not
//     inverted. The app's draw proc draws the label plainly (traced:
//     no color/invert traps on either side); the real Table Manager
//     inverts the current row's custom cells while the table is
//     editing. Parm only inverted the single current-column cell.
//  4. The field caret was 1px wide and ascent+descent-2 tall;
//     hardware draws it 2px wide and a full font line tall, ending
//     at the insertion x (columns cx-1..cx).
//  5. The form's Graffiti State Indicator object (type 11 at
//     (137,150)) was never drawn: when the empty row-4 field took
//     the focus after the commit, the reference shows the 8x9
//     temp-shift arrow (40 px); Parm has no GSI rendering and its
//     GrfSetState was a no-op stub.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm._setScreenMode(1, false); // the comparison runs at --parm-depth 1
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm);
function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y) { setPen(true, x, y); run(400000); setPen(false, x, y); run(400000); }
function typeText(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(400000); } }
const T = palm._screenTarget();
function inkRect(x0, y0, w, h) { let n = 0; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (palm._getVal(T, x, y) !== 0) n++; return n; }
function inkCol(x, y0, h) { let n = 0; for (let y = y0; y < y0 + h; y++) if (palm._getVal(T, x, y) !== 0) n++; return n; }

run(20000000);
check('boots to the day view (form 1000)', palm.activeForm && palm.activeForm.id === 1000);
check('scrollers hidden when the day view cannot scroll', inkRect(147, 144, 13, 16) === 0, 'ink=' + inkRect(147, 144, 13, 16));

tap(80, 44); // row 2 (10:00) -- starts the in-place edit
typeText('Font test mtg');
check('time bar drawn beside the edited row', inkRect(0, 46, 2, 10) >= 10, 'ink=' + inkRect(0, 46, 2, 10));
check('edited row time cell inverted', inkRect(2, 40, 22, 11) >= 180 && inkRect(2, 40, 22, 11) < 230, 'ink=' + inkRect(2, 40, 22, 11));
check('caret is 2px wide at the text end', inkCol(81, 40, 11) >= 10 && inkCol(82, 40, 11) >= 10,
  'col81=' + inkCol(81, 40, 11) + ' col82=' + inkCol(82, 40, 11));
check('no GSI arrow while a lowercase field edits', inkRect(137, 150, 8, 9) === 0, 'ink=' + inkRect(137, 150, 8, 9));

tap(80, 66); // row 4 -- commits row 2, focus moves to the empty slot
run(1000000);
check('new current row time cell inverted', inkRect(2, 62, 22, 11) >= 180 && inkRect(2, 62, 22, 11) < 230, 'ink=' + inkRect(2, 62, 22, 11));
check('committed row time cell plain again', inkRect(2, 40, 22, 11) <= 100, 'ink=' + inkRect(2, 40, 22, 11));
check('time bars beside both the appointment and the selected row',
  inkRect(0, 46, 2, 10) >= 10 && inkRect(0, 68, 2, 10) >= 10,
  'row2=' + inkRect(0, 46, 2, 10) + ' row4=' + inkRect(0, 68, 2, 10));
// ToDo 333 (user instruction 2026-12-20): the Graffiti Shift
// Indicator is never displayed; internal shift state is kept.
check('no GSI arrow for the empty focused field (ToDo 333)', inkRect(137, 150, 8, 9) === 0, 'ink=' + inkRect(137, 150, 8, 9));
check('empty-field caret is 2px wide at the field left', inkCol(25, 62, 11) >= 10 && inkCol(26, 62, 11) >= 10,
  'col25=' + inkCol(25, 62, 11) + ' col26=' + inkCol(26, 62, 11));

// Caret residue (follow-up found on the user's phone, 2026-11-30):
// the 2px caret of an empty slot occupies x=25..26, but the commit
// repaint covers the time cell (x<=24) and the text cell (x>=26)
// only -- the caret's left column at x=25 belongs to neither, so
// without an explicit caret erase it survives the commit as a 1px
// vertical line on every edited row, and day switches (which
// repaint the same cells) never clear it either. The v112 1px
// caret sat at x=26, inside the text cell's repaint, and left
// nothing.
tap(80, 88); // row 6 -- commits the empty row-4 edit
run(1000000);
check('committed empty edit leaves no caret residue in the gap column', inkCol(25, 62, 11) === 0,
  'col25=' + inkCol(25, 62, 11));
tap(99, 7); tap(110, 7); // switch days: the day view redraws end to end
run(1000000);
check('no caret residue survives a day switch (first edited row)', inkCol(25, 62, 11) === 0,
  'col25=' + inkCol(25, 62, 11));
check('no caret residue survives a day switch (second edited row)', inkCol(25, 84, 11) === 0,
  'col25=' + inkCol(25, 84, 11));

// Column-gap residue (follow-up found on the user's phone,
// 2026-11-30): the day view's table changes its column widths with
// the day's content -- with Show Time Bars on, an empty day lays
// out as [0,22,136] and a day with timed appointments as [4,22,132]
// (the app widens the bar column via TblSetColumnWidth). A row
// redraw repaints the CELLS of the new layout only; the inter-
// column spacing strips belong to no cell, so glyph pixels the
// previous layout left in what is now a spacing strip survive:
// switching from the appointments day (labels ending at x=24) to
// an empty day (labels ending at x=20, spacing strip at x=22..23)
// left the old final "0"'s top/bottom arc pixels at (22..23,
// rowTop+2) and (22..23, rowTop+8) on every row -- the "0
// fragments" in the user's screenshot. The same hole leaves the
// old layout's "0" right stroke at x=22 after the Display Options
// dialog redraws the day at the bars-on layout (a 5px vertical
// segment on every row that the ROM reference never draws: the
// reference's bars-on empty day is pixel-identical before and
// after the same transition, and carries no x=22 ink at all).
// The real Table Manager repaints the spacing strips with the
// row; Parm's _tblDrawRow now erases them before the cells.
function snapFrame() { const a = new Uint8Array(160 * 160); for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) a[y * 160 + x] = palm._getVal(T, x, y); return a; }
function frameDiff(a, b) { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; }
function dayTable() { const o = palm.activeForm.objects.find(o2 => o2.type === 3); return palm._tblState(o); }
// Options menu -> Display Options: enable Show Time Bars.
tap(30, 5); tap(100, 6); tap(110, 43); run(1000000);
tap(13, 48); // Show Time Bars checkbox
tap(19, 149); // OK
run(1000000);
check('no leftover stroke in the spacing strip after the bars-on redraw', inkCol(22, 18, 121) === 0,
  'col22=' + inkCol(22, 18, 121));
// Baseline: an empty day (Thu) reached from another empty day
// (Fri), so the capture is a clean same-layout redraw.
tap(121, 7); run(1000000); // Thu
tap(132, 7); run(1000000); // Fri
tap(121, 7); run(1000000); // Thu again
const cleanEmpty = snapFrame();
check('empty day uses the narrow bar column', dayTable().colWidth[0] === 0, 'colW=' + dayTable().colWidth.join(','));
// Fri: four appointments with explicit durations via New/Set Time.
tap(132, 7); run(1000000);
const HOUR_Y = { '12p': 81, '1p': 92, '2p': 103, '3p': 114, '4p': 125, '5p': 136 };
function newAppt(startH, endH, text) {
  tap(55, 153); run(1000000);            // New -> Set Time dialog
  tap(37, 38); tap(110, HOUR_Y[startH]); tap(143, 26);   // start time
  tap(37, 69); tap(110, HOUR_Y[endH]); tap(143, 26);     // end time
  tap(25, 146); run(1000000);            // OK
  typeText(text);
  tap(130, 143); run(1000000);           // commit
}
newAppt('12p', '1p', 'fr');
newAppt('12p', '2p', 'rr');
newAppt('3p', '5p', '77');
newAppt('4p', '5p', '877');
check('appointments day uses the wide bar column', dayTable().colWidth[0] === 4, 'colW=' + dayTable().colWidth.join(','));
tap(121, 7); run(1000000); // back to the empty day
const afterEmpty = snapFrame();
check('empty day after a wide-layout day is pixel-identical to the clean capture',
  frameDiff(afterEmpty, cleanEmpty) === 0, 'diff=' + frameDiff(afterEmpty, cleanEmpty));

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
