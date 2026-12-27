'use strict';
// PARM OS table-edit regression test (2026-11-22 fixes):
//  1. TblInsertRow/TblRemoveRow keep the resource row count (rows
//     shift, last row discarded, new row's items are customTableItem)
//     -- Datebook prepends 8:00/9:00 to the day view this way; the
//     old splice-and-grow left checkbox items in the first two rows
//     and the 8:00/9:00 labels were never drawn.
//  2. The cell being edited is drawn as the edit FIELD (text + gray
//     underline + caret), not as display text under an inversion --
//     tapping an empty Datebook slot showed a solid black bar.
//  3. The table edit field is dynamicSize, so typing a long
//     description posts fldHeightChangedEvent and the app grows the
//     row via TblSetRowHeight while editing (and shrinks it back
//     when the text shortens); the committed cell wraps its text.
//  4. (2026-11-23) Column widths/spacings come from the tFRM
//     resource's TableType template (Datebook day table stores
//     [0, 22, 136] / [1, 1, 1]); the old even-split start pushed the
//     day view ~30px right (wide blank at the left edge). After the
//     app's runtime overrides the day geometry is [2, 22, 134] /
//     [0, 2, 1]: times right-align inside x=2..23 and the
//     description column spans x=26..159.
//  5. (2026-11-23) Display text cells draw the table field's gray
//     underlines (the manager draws text items through its internal
//     field, whose attr keeps grayUnderline), so every day-view row
//     -- empty ones included -- is ruled in the description column,
//     not just the row being edited.
//  6. (2026-11-23) The day view's four view-switch icons render with
//     their real glyphs (two are ScanLine-compressed; the decoder
//     must skip the compressed-size word and apply the flag byte to
//     the first row too), each in its push-button frame, the current
//     view's icon inverted, and the triangle repeaters
//     (attr.frame = noButtonFrame) draw without a frame.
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
// Depth-explicit (SS4-31): the geometry checks below (dark() and
// the 1bpp icon frames of SS4-30) are 1bpp measurements; the
// power-on default is 8bpp color now, so pin 1bpp.
palm._setScreenMode(1, false);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm);
function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
const dark = (x0, x1, y) => { let n = 0; for (let x = x0; x < x1; x++) if (cpu.r8(0xF00000 + ((y * 160 + x) >> 3)) & (0x80 >> (x & 7))) n++; return n; };
run(3000000);
const form = palm._formById(1000);
const tblObj = form.objects.find(o => o.type === 3);
const t = tblObj.table;
// --- issue 1: fixed row count, custom items, 8:00/9:00 drawn
check('1: day table keeps the resource row count (11)', t.rows.length === 11, 'rows=' + t.rows.length);
check('1: inserted rows 0/1 col0/col1 items are custom (1), not checkbox (0)',
  t.items[0][0].style === 1 && t.items[0][1].style === 1 && t.items[1][0].style === 1 && t.items[1][1].style === 1,
  'styles=' + t.items[0].map(i => i.style).join(',') + '/' + t.items[1].map(i => i.style).join(','));
check('1: 8:00 label drawn in row 0 time column', dark(2, 24, 23) > 5, 'dark=' + dark(2, 24, 23));
check('1: 9:00 label drawn in row 1 time column', dark(2, 24, 34) > 5, 'dark=' + dark(2, 24, 34));
// --- issue 4: resource column geometry (widths/spacings + positions)
check('4: day table widths after app overrides are [2, 22, 134]',
  JSON.stringify(t.colWidth) === '[2,22,134]', 'w=' + JSON.stringify(t.colWidth));
check('4: day table spacings after app overrides are [0, 2, 1]',
  JSON.stringify(t.colSpacing) === '[0,2,1]', 'sp=' + JSON.stringify(t.colSpacing));
check('4: no time text in the old (shifted) position', dark(30, 56, 23) === 0, 'dark=' + dark(30, 56, 23));
// --- issue 5: underlines on a display (non-editing) empty row
// row 3 (11:00) spans y=51..61; its description cell is x=26..159 and
// the underline sits on the row's last pixel row (y=61) as a stipple.
const ulRow = dark(26, 160, 61);
check('5: empty display row has a dotted underline across the description column',
  ulRow >= 40 && ulRow <= 90, 'dark=' + ulRow + '/134');
check('5: underline reaches both ends of the description column',
  dark(26, 60, 61) >= 10 && dark(126, 160, 61) >= 10,
  'left=' + dark(26, 60, 61) + ' right=' + dark(126, 160, 61));
check('5: the row above the underline is blank (a rule, not a band)', dark(26, 160, 60) === 0, 'dark=' + dark(26, 160, 60));
// --- create an appointment, then tap an EMPTY slot (issue 2)
tap(55, 153, 400000); run(3000000);       // New -> Set Time dialog
tap(25, 146, 400000); run(1500000);       // OK
tap(80, 62, 400000); run(1000000);        // empty slot (row 4)
check('2: empty-slot tap starts editing', t.editing === true && t.currentRow === 4, 'row=' + t.currentRow);
const ef = t.editField, ulY = ef.bounds.y + 10;
const ulDark = dark(ef.bounds.x, ef.bounds.x + ef.bounds.w, ulY);
check('2: gray dotted underline present at edit start', ulDark >= 30 && ulDark <= 75, 'dark=' + ulDark + '/' + ef.bounds.w);
const midDark = dark(ef.bounds.x, ef.bounds.x + ef.bounds.w, ef.bounds.y + 5);
check('2: cell is not a solid inverted bar', midDark < 90, 'dark=' + midDark + '/' + ef.bounds.w);
// --- issue 3: long description grows the row while editing
// (the string must wrap to 3 lines at the description column's real
// 132px wrap width; the shorter string used before only wrapped to
// 2 lines once the column geometry was fixed)
const LONG = 'This is a very long description that should wrap and keep on going further still';
tap(80, 23, 400000); run(1000000);        // commit + tap row 0
typeStr(LONG);
run(800000);
check('3: row grows to 33 while editing long text', t.rows[0].height === 33, 'h=' + t.rows[0].height);
check('3: edit field height follows the row', ef.bounds.h === 33, 'h=' + ef.bounds.h);
check('3: third wrapped line is drawn', dark(27, 160, 45) > 5, 'dark=' + dark(27, 160, 45));
for (let i = 0; i < LONG.length + 5; i++) { palm.queueKey(8); run(120000); }
run(800000);
check('3: row shrinks back to 11 when text shortens', t.rows[0].height === 11, 'h=' + t.rows[0].height);
// commit and check the wrapped display in a regrown row
typeStr(LONG);
run(800000);
tap(80, 62, 400000); run(1000000);
check('3: committed row stays grown', t.rows[0].height === 33, 'h=' + t.rows[0].height);
check('3: committed cell draws wrapped line 3', dark(27, 160, 45) > 5, 'dark=' + dark(27, 160, 45));
check('zero unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no CPU error', !cpu.error, cpu.error || '');
// --- issue 4 (cont.): the other built-in apps' resource geometry
// Memo Pad stores a single 153-wide column (same as the old fallback,
// so its list is unchanged); To Do stores [12, 10, 96, 27, 24] /
// [1, 1, 1, 1, 1], overrides col1's width and col0/col1 spacings at
// runtime, then derives col2 from TblGetColumnWidth(0)/(1) -- with
// the resource-true col0 (12) that lands on 134, not the 115 the old
// even-split start produced: [12, 11, 134, 27, 24] / [0, 2, 1, 1, 1].
function bootGeom(appFile) {
  const c2 = new CPU68K();
  const p2 = new PalmOS(c2);
  p2._setScreenMode(1, false); // depth-explicit, as in the main boot (SS4-31)
  launchApp(c2, p2, new Uint8Array(fs.readFileSync(D + appFile)), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
  virtualRun(c2, p2)(20000000);
  const f = p2._formById(1000);
  const o = f.objects.find(x => x.type === 3);
  return { t: o.table, trapLog: p2.trapLog, err: c2.error };
}
{
  const m = bootGeom('MemoPad.prc');
  check('4: Memo list geometry is [153] / [1]',
    JSON.stringify(m.t.colWidth) === '[153]' && JSON.stringify(m.t.colSpacing) === '[1]',
    'w=' + JSON.stringify(m.t.colWidth) + ' sp=' + JSON.stringify(m.t.colSpacing));
  check('4: Memo boots clean', m.trapLog.length === 0 && !m.err, m.err || '');
  const d = bootGeom('ToDo.prc');
  check('4: To Do list geometry after app overrides is [12, 11, 134, 27, 24] / [0, 2, 1, 1, 1]',
    JSON.stringify(d.t.colWidth) === '[12,11,134,27,24]' && JSON.stringify(d.t.colSpacing) === '[0,2,1,1,1]',
    'w=' + JSON.stringify(d.t.colWidth) + ' sp=' + JSON.stringify(d.t.colSpacing));
  check('4: To Do boots clean', d.trapLog.length === 0 && !d.err, d.err || '');
}
// --- issue 6 (2026-11-23): view icons + frameless triangle repeaters
// The four view-switch icons (ctl 1011-1014 at x=1/11/21/31) use Tbmp
// 2000-2003; 2000/2001 are ScanLine-compressed. The compressed-bitmap
// decoder originally skipped the UInt16 compressed-size word at the
// start of the bits AND forced the first row to be all-literal, which
// shifted the stream and smeared the icons into vertical stripes (the
// OS rule, ScrUtils.c ScrDeCompressScanLine + Blitter.c: skip the
// size word; every row -- the first included -- uses its flag byte
// against the previous row, initially zeros). Correct glyphs: day =
// one center dot, week = one row of 4 dots, month = a 4x4 dot grid,
// list = a dot over two ruled lines. The icons are graphical PUSH
// buttons; their frame is the gray-shaded one measured on the ROM
// reference at 2bpp (2026-11-25, SS4-29): one pixel outside the
// bounds, top edge dark gray with black corners, sides black,
// bottom edge (at bounds.y + h - 1) light gray with black corners,
// plus a light-gray shadow row under it; the selected (current
// view) icon fills that area black with its glyph left white. This
// test runs at 1bpp, where dark gray renders black and light gray
// renders as the 50% dither, so the top row is solid and the
// bottom/shadow rows are dithered. The triangle repeaters (ctl
// 1002/1010 and 1018/1019) carry noButtonFrame; PM draws their
// symbol7 glyphs bare, but the reference shows NOTHING at their
// bounds -- an open difference recorded in SS4-29 (the font-4
// left/right repeaters on the same form DO appear on both).
{
  const darkIn = (x0, y0, x1, y1) => { let n = 0; for (let y = y0; y < y1; y++) n += dark(x0, x1, y); return n; };
  check('6: all four view icons drawn at the left edge (x=1/11/21/31)',
    [1, 11, 21, 31].every(x => darkIn(x - 1, 147, x + 10, 160) > 10),
    'dark=' + [1, 11, 21, 31].map(x => darkIn(x - 1, 147, x + 10, 160)).join('/'));
  check('6: selected day icon is inverted (mostly dark)',
    darkIn(1, 148, 10, 159) > 60, 'dark=' + darkIn(1, 148, 10, 159));
  // §4-30 re-measurement (ROM reference, Palm OS 3.5 at 1bpp): the
  // icons carry the PLAIN rectangle frame -- solid top row (147) and
  // solid bottom row (159), no gray shading and no shadow row. The
  // old expectation (dithered bottom at 158 + shadow at 159) pinned
  // the §4-29 color-device stencil leaking into 1bpp via the
  // checkerboard dither -- the same artifact as the user's dotted
  // button bottoms.
  check('6: all four icons carry the plain rect frame at 1bpp (solid top + bottom, no shadow)',
    [1, 11, 21, 31].every(x => dark(x - 1, x + 10, 147) === 11 &&
      dark(x - 1, x + 10, 159) === 11),
    'top=' + [1, 11, 21, 31].map(x => dark(x - 1, x + 10, 147)).join('/') +
    ' bottom=' + [1, 11, 21, 31].map(x => dark(x - 1, x + 10, 159)).join('/'));
  // Interior glyph patterns (inside the frame), pinned to the real
  // bitmaps: week 4 dots, month 16 grid dots, list dot + 2 lines (13),
  // day inverted -- interior fully dark except its single center dot.
  const interior = (x) => darkIn(x + 1, 149, x + 8, 158);
  // §4-87 KNOWN DIFFERENCE (resolved at v120, §4-122 / ToDo 70):
  // the §4-93 Datebook2 did not ship Tbmp 2000-2003 at all, so its
  // icon interiors measured empty (week/month/list = 0) and the day
  // icon solid dark (63). The user's rebuilt Datebook2 ships the
  // bitmaps, and the interiors now measure exactly the genuine
  // app's glyph values: week = a row of 4 dots, month = a 4x4 grid
  // (16), list = a dot over two ruled lines (13), day = inverted
  // with a single white center dot (62 of 63).
  check('6: week icon glyph interior is the 4-dot row',
    interior(11) === 4, 'dark=' + interior(11));
  check('6: month icon glyph interior is the 4x4 dot grid',
    interior(21) === 16, 'dark=' + interior(21));
  check('6: list icon glyph interior is dot + two ruled lines',
    interior(31) === 13, 'dark=' + interior(31));
  check('6: day icon interior is inverted with its white center dot',
    interior(1) === 62, 'dark=' + interior(1));
  check('6: left date repeater has no frame (left edge column empty)',
    darkIn(59, 0, 60, 13) === 0 && darkIn(65, 0, 66, 13) > 0,
    'edge=' + darkIn(59, 0, 60, 13) + ' glyph=' + darkIn(65, 0, 66, 13));
  check('6: bottom-right up/down repeaters have no frame (left edge column empty)',
    darkIn(147, 144, 148, 160) === 0, 'edge=' + darkIn(147, 144, 148, 160));
  // FrmUpdateScrollers model (measured on the ROM reference):
  // the day view fits all 11 rows, the app passes
  // scrollableUp/scrollableDown = false/false, and the reference
  // shows NO triangles at all -- the controls are unusable and
  // erased. The old check pinned Parm's previous behaviour
  // (triangles always drawn); updated for the measured model.
  check('6: scrollers hidden while the whole day fits (FrmUpdateScrollers false/false)',
    darkIn(147, 144, 160, 160) === 0, 'ink=' + darkIn(147, 144, 160, 160));
}
console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
