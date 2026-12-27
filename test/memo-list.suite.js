'use strict';
// PARM OS Memo Pad list regression test (2026-11-22 fixes):
//  1. With 12+ memos the list showed the SAME record ("1. ...") on
//     every row: Memo's custom draw proc reads TblGetRowID into a
//     UInt16 (the record index), but the trap served the raw 32-bit
//     slot value, whose low word was stack residue (0), so every
//     row drew record 0. Fixed by serving the clean UInt16
//     (idClean) in TblGetRowID and the TableType sync -- for every
//     app since §4-86 (it was initially gated to the PIM creators).
//  2. Only the last-edited row loaded: the list-open routine seeks
//     backward from index 0xFFFF and reads *indexP even when the
//     seek fails; DmSeekRecordInCategory left *indexP untouched on
//     failure. It now reports the farthest in-category record
//     reached (still returning dmErrIndexOutOfRange 0x0215).
//  3. The list could not be scrolled: scroll-bar objects were never
//     drawn or pen-tracked, no scl events existed, the scl event
//     numbers were wrong (real: sclEnter 32, sclExit 33,
//     sclRepeat 34 -- apps scroll on sclRepeat's newValue-value),
//     and hardware key events lacked the 0x0200 modifier bit Memo's
//     handler requires before chrPageUp/chrPageDown scroll.
//     Also adds WinSaveBits/WinRestoreBits/WinScrollRectangle/
//     WinPaintRectangle/WinSetPatternType, which Memo's table pen
//     tracking and scrolling call.
//  4. A realistic thumb DRAG (many small penMoves, like a finger)
//     left the list blank except the last row: Memo's incremental
//     scroll calls WinScrollRectangle and erases only the *vacatedP
//     strip before drawing the exposed row, but the direction arg
//     is a byte-sized enum in the HIGH byte of its slot (winUp
//     arrives as 0x0099, winDown as 0x0199). Reading the low byte
//     (153) matched no direction, so the vacated rect came back as
//     the whole table and Memo erased everything. Key scrolls were
//     unaffected (they redraw the whole table), and the old checks
//     missed it because they re-drew via _drawForm before looking.
//     The drag checks below compare the RAW framebuffer against
//     key-scroll references instead.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const { saveFbPng } = require('./dump-png.js');
const D = __dirname + '/../bundleApp/';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
// §4-36: virtual clock advancing with executed steps at the CPU's
// native tick rate (~10 ms per 16384 steps: 4 cycles/step, 100
// ticks/s), so the timed waits' tick bonuses track the cycle clock
// instead of swamping it (a faster clock made ctlRepeat fire
// dozens of times per tap). The EvtGetEvent pacing (§4-103;
// formerly the §4-36 rate limit) and the timed waits read this
// clock through palm.nowFn, so both resolve in virtual time
// inside this suite's step budgets; on the real clock a budget
// is consumed by wait polls before a single pacing wait elapses,
// starving the app of iterations.
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'MemoPad.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm, { base: 0 });
function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o, steps) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), steps); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
// §4-103: resolve any pending timed wait on the virtual clock so
// the CPU is unsuspended for direct callback invocations (the
// _drawForm captures below): jump past the wait's deadline and
// poll until it resolves, without running the app any further.
function unpark() { run.unpark(); }
function listRows() { const f = palm._formById(1000); const t = f && f.objects.find(o => o.table); return t ? t.table.rows.filter(r => r.usable).map(r => r.idClean) : []; }
function sclObj() { const f = palm._formById(1000); return f && f.objects.find(o => o.type === 13); }
// Ink-pixel count in a screen region, depth-aware since SS4-31
// (was a 1bpp bit reader from when 1bpp was the power-on mode).
const dark = (x0, x1, y0, y1) => { const t = palm._screenTarget(); let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (palm._getVal(t, x, y) !== 0) n++; return n; };
// Capture what the app's custom draw proc actually paints: the row
// number right-aligned ending at x=16 and the memo title at x=17
// (WinDrawChars trap).
const draws = [];
const origDrawChars = palm.traps[0xA220];
palm.traps[0xA220] = (os) => {
  const x = os.a16(6), y = os.a16(8);
  if (x <= 17 && y >= 18 && y < 139) draws.push({ x, y, s: os.readStr(os.a32(0), os.a16(4)) });
  return origDrawChars(os);
};
function drawnRows() { // last complete page of number/title draws, top to bottom
  const byY = new Map();
  for (const d of draws) { if (!byY.has(d.y)) byY.set(d.y, {}); byY.get(d.y)[d.x === 17 ? 't' : 'n'] = d.s; }
  return [...byY.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => (v.n || '?') + ' ' + (v.t || '?'));
}
run(20000000);
check('boots to the memo list (form 1000)', palm.activeForm && palm.activeForm.id === 1000);
// --- create 13 memos with distinct titles through the UI
for (let i = 1; i <= 13; i++) {
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  const ef = palm.activeForm;
  const fld = ef && ef.objects.find(o => o.type === 0);
  if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); typeStr('Memo ' + String(i).padStart(2, '0')); run(500000); }
  tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
}
const db = [...palm.databases.values()].find(d => d.name === 'MemoDB');
check('13 memos stored as 13 records', !!db && db.records.length === 13, db ? 'records=' + db.records.length : 'no db');
// --- bug 1+2: the last page is loaded and every row is distinct
check('list shows the last page (records 2..12)', JSON.stringify(listRows()) === JSON.stringify([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 'rows=' + listRows().join(','));
// §4-103: the direct _drawForm below runs the table's draw proc
// as a callback, which cannot execute while the CPU is suspended
// -- and under the EvtGetEvent pacing the idle app is parked in
// a no-event wait at almost any observation point, so the
// callback would be discarded and the capture would stay empty.
// Un-park first (see unpark above), then draw before the app
// can park again.
unpark();
draws.length = 0;
const frm = palm._formById(1000);
if (frm) { palm._drawForm(frm); }
const page2 = drawnRows();
check('drawn rows are "3. Memo 03" .. "13. Memo 13"',
  page2.length === 11 && page2[0] === '3. Memo 03' && page2[10] === '13. Memo 13' && new Set(page2).size === 11,
  'first=' + page2[0] + ' last=' + page2[page2.length - 1]);
saveFbPng(cpu, __dirname + '/shots/memo-list-fixed.png', 2);
// --- bug 3a: PageUp / PageDown hard keys scroll (page buttons)
palm.queueKey(0x0B); run(1500000);
check('PageUp key scrolls to the first page (records 0..10)', JSON.stringify(listRows()) === JSON.stringify([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 'rows=' + listRows().join(','));
unpark(); // §4-103: un-park for the direct draw (see above)
draws.length = 0; if (frm) palm._drawForm(frm);
const page1 = drawnRows();
check('first page draws "1. Memo 01" .. "11. Memo 11"', page1.length === 11 && page1[0] === '1. Memo 01' && page1[10] === '11. Memo 11', 'first=' + page1[0] + ' last=' + page1[page1.length - 1]);
saveFbPng(cpu, __dirname + '/shots/memo-list-pageup.png', 2);
palm.queueKey(0x0C); run(1500000);
check('PageDown key scrolls back to the last page', JSON.stringify(listRows()) === JSON.stringify([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 'rows=' + listRows().join(','));
// --- bug 3b: the scroll bar is drawn and pen-tracked
const bar = sclObj();
check('scroll bar state is set (value 2, max 2, page 11)', !!bar && bar.sclValue === 2 && bar.sclMax === 2 && bar.sclPage === 11,
  bar ? `val=${bar.sclValue} max=${bar.sclMax} page=${bar.sclPage}` : 'no bar');
check('scroll bar thumb is drawn at the bottom of the bar', dark(154, 159, 125, 138) > 10, 'dark=' + dark(154, 159, 125, 138));
tap(156, 22, 400000); run(1000000); // tap the track above the thumb: page up
check('track tap above the thumb pages up', JSON.stringify(listRows()) === JSON.stringify([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 'rows=' + listRows().join(','));
setPen(true, 156, 30); run(400000); setPen(true, 156, 130); run(400000); setPen(false, 156, 130); run(1500000); // drag the thumb down
check('thumb drag scrolls back to the last page', JSON.stringify(listRows()) === JSON.stringify([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 'rows=' + listRows().join(','));
saveFbPng(cpu, __dirname + '/shots/memo-list-scrolled.png', 2);
// --- bug 4: a realistic drag must leave the RAW screen pixel-identical
// to the key-scrolled page (no erased rows, no garbage). References are
// captured from the key path, which redraws the whole table.
function fbCopy() { const a = new Uint8Array(3200); for (let i = 0; i < 3200; i++) a[i] = cpu.r8(0xF00000 + i); return a; }
function fbDiff(a, b) { let n = 0; for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) { const i = (y * 160 + x) >> 3, m = 0x80 >> (x & 7); if (!!(a[i] & m) !== !!(b[i] & m)) n++; } return n; }
function dragThumb(toY, steps) {
  const b = sclObj(); const t = palm._sclThumb(b); if (!t) return;
  const fromY = t.ty + (t.th >> 1);
  setPen(true, 156, fromY); run(300000);
  for (let i = 1; i <= steps; i++) { setPen(true, 156, Math.round(fromY + (toY - fromY) * i / steps)); run(200000); }
  setPen(false, 156, toY); run(2000000);
}
palm.queueKey(0x0B); run(1500000); // first page via key (full redraw)
const refFirst = fbCopy();
palm.queueKey(0x0C); run(1500000); // last page via key
const refLast = fbCopy();
dragThumb(25, 14); // drag the thumb up in small steps, like a finger
check('drag up lands on the first page', JSON.stringify(listRows()) === JSON.stringify([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 'rows=' + listRows().join(','));
check('drag up leaves no garbage (raw fb == key reference)', fbDiff(fbCopy(), refFirst) === 0, 'diff=' + fbDiff(fbCopy(), refFirst));
dragThumb(128, 14); // and back down
check('drag down lands back on the last page', JSON.stringify(listRows()) === JSON.stringify([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 'rows=' + listRows().join(','));
check('drag down leaves no garbage (raw fb == key reference)', fbDiff(fbCopy(), refLast) === 0, 'diff=' + fbDiff(fbCopy(), refLast));
saveFbPng(cpu, __dirname + '/shots/memo-list-drag.png', 2);
check('zero unimplemented traps in the whole flow', palm.trapLog.length === 0, 'count=' + palm.trapLog.length);
check('no CPU error', !cpu.error, String(cpu.error || ''));
console.log(fails === 0 ? 'MEMO-LIST ALL PASS' : ('MEMO-LIST FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
