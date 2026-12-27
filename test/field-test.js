'use strict';
/*
 * PARM OS 3.5 - Field processing tests (2026-11-22).
 *
 * Part A - field underlines on real apps. Every editable field in the
 * built-in apps carries FieldAttrType.underlined = grayUnderline (1):
 * the note editor field 10901 (attr 0xA24C), Address Book's look-up
 * field 1007 (0xB240, single-line). Rule per the SDK Field reference:
 * each line of the field, including blank lines, is underlined on the
 * last pixel row of the line's cell, across the field's full width;
 * gray = Palm's dotted stipple. Before this fix _fldDraw drew no
 * rules at all (bottom rows measured 0 dark pixels).
 *
 * Part B - dynamic-size fields, verified with a synthetic app
 * (testapp/fieldapp.asm + buildFieldPrc): a field with the
 * dynamicSize bit (attr 0xE440) must post fldHeightChangedEvent
 * (newHeight = needed LINE count, per FldSendHeightChangeNotification)
 * when its wrapped line count changes; the app answers with
 * FldSetBounds and the field's bounds + FieldType struct rect follow.
 * Measured beforehand: NO field in any bundled app sets dynamicSize
 * (note/Memo edit fields are fixed-height hasScrollBar fields), so
 * real-app behaviour must be unchanged -- Part A + the regression
 * suites cover that.
 *
 * Part C - pop-up list auto-adjustment (LstPopupList / CategorySelect
 * / table pop-ups) and post-selection display:
 *  - Memo category pop-up: height fits the 5 items; the box widens
 *    until the longest item fits (the real List Manager copies the
 *    list bounds verbatim, but the user asked for full names, so this
 *    is a deliberate deviation; for the built-in categories the
 *    longest item "Edit Categories..." (67px) + 5 lands exactly on
 *    the 72px resource width). Choosing "Business" updates the
 *    trigger with the REAL OS semantics (Palm OS 3.5 Category.c /
 *    Control.c): the name is truncated to maxCategoryWidth (70px,
 *    'tint' 10001) and CtlSetLabel RESIZES the right-anchored trigger
 *    (extent = textWidth + 17), so it shows "Business" in full at
 *    {109,0,51,13}; reopening shows the new selection; outside tap
 *    cancels without change.
 *  - A list with a long custom name widens the pop-up box to fit it
 *    (C4; capped by the 160px screen, clamped on screen).
 *  - Address Book phone-type pop-up: box anchored on the table cell,
 *    choosing "Main" rewrites the cell (intVal + redrawn label), and
 *    reopening aligns the selected row over the cell.
 *  - A 20-item list in a 5-row list resource scrolls: window/top and
 *    scroll arrows follow the selection (driven at OS level on Memo's
 *    list object; the trap path itself is covered by the cases above).
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const { PARM_FONTS } = require('../parmfont.js');
const { buildFieldPrc } = require('../testapp/make-prc.js');
const { saveFbPng } = require('./dump-png.js');
const D = __dirname + '/../bundleApp/';
const PEN = 0xFF0000;
const FB = 0xF00000;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS' : 'FAIL') + ' ' + m); if (!c) fails++; };

function boot(bytes, sysBytes) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  // Depth-explicit (SS4-31): this test's pixel expectations (the px
  // reader below, the alternating-dot gray-underline stipple) are
  // 1bpp measurements from when 1bpp was the power-on mode. The
  // device default is 8bpp color now, so pin the mode here.
  palm._setScreenMode(1, false);
  // §4-36: virtual clock advancing with executed steps at the CPU's
  // native tick rate (~10 ms per 16384 steps: 4 cycles/step, 100
  // ticks/s), so the timed waits' tick bonuses track the cycle clock
  // instead of swamping it (a faster clock made ctlRepeat fire dozens
  // of times per tap). The EvtGetEvent pacing (§4-103; formerly
  // the §4-36 rate limit) and the timed waits read this clock
  // through palm.nowFn, so both resolve in virtual time inside
  // this suite's step budgets; on
  // the real clock a budget is consumed by wait polls before a
  // single pacing wait elapses, starving the app of iterations.
  launchApp(cpu, palm, bytes, sysBytes ? { systemBytes: sysBytes } : {});
  const run = virtualRun(cpu, palm, { base: 0 });
  const setPen = (d, x, y) => { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, s) => { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); };
  const typeStr = (str) => { for (const ch of str) { palm.queueKey(ch.charCodeAt(0)); run(120000); } };
  const px = (x, y) => (cpu.mem[FB + y * 20 + (x >> 3)] & (0x80 >> (x & 7))) !== 0;
  const rowDark = (x0, x1, y) => { let n = 0; for (let x = x0; x < x1; x++) if (px(x, y)) n++; return n; };
  // §4-103: resolve any pending timed wait on the virtual clock,
  // leaving the CPU unsuspended and the wait done (its re-dispatch
  // happens on the app's next executed step): jump past the
  // deadline and poll until it resolves, without running the app
  // any further. For OS-level drives that take over the suspend
  // machinery themselves (Part C3's popup).
  const unpark = () => run.unpark();
  return { cpu, palm, run, setPen, tap, typeStr, px, rowDark, unpark };
}
const sysBytes = () => new Uint8Array(fs.readFileSync(D + 'System.prc'));
const appBytes = (name) => new Uint8Array(fs.readFileSync(D + name + '.prc'));

// ================= Part A1: Datebook note editor underlines =================
{
  const { cpu, palm, run, tap, typeStr, px, rowDark } = boot(appBytes('Datebook'), sysBytes());
  run(3000000);
  tap(55, 153, 400000);            // NEW
  run(3000000);
  tap(25, 146, 400000);            // OK in the Set Time dialog (NEW opens it, as on hardware)
  run(1500000);
  tap(80, 23, 400000);             // select the appointment
  run(1000000);
  tap(86, 153, 400000);            // Details...
  run(1000000);
  tap(139, 147, 400000);           // Note
  run(1000000);
  ok(palm.activeForm && palm.activeForm.id === 10950, 'A1: note editor open');
  const fld = palm._formById(10950).objects.find(o => o.type === 0);
  ok(fld.bounds.w === 153 && fld.bounds.h === 121, 'A1: note field bounds 153x121 @0,16');
  tap(40, 30, 300000);             // focus
  typeStr('Hello');
  palm.queueKey(0x0A); run(120000);
  typeStr('World');
  palm.queueKey(0x0A); run(120000); // trailing newline: line 3 is blank
  run(500000);
  // 11 line cells fit in 121px; each cell's last row (y = 16 + i*11 + 10)
  // must carry the gray rule (~half of 153 px) -- text lines included,
  // blank lines included.
  let allRuled = true;
  for (let i = 0; i < 11; i++) {
    const y = 16 + i * 11 + 10, n = rowDark(0, 153, y);
    if (!(n >= 55 && n <= 95)) { allRuled = false; console.log('  line', i, 'row', y, 'dark', n); }
  }
  ok(allRuled, 'A1: all 11 line rows carry the gray underline');
  // Gray stipple parity on a blank line (line index 5, y = 81):
  // the dots anchor at the FIELD's left edge (ink at even
  // (x - bounds.x)), NOT at screen parity -- measured on the ROM
  // reference (Memo Pad memo field, bounds.x = 0: ink at even x on
  // every underline row, odd rows included; 2026-11-25, SS4-29).
  // This field sits at x = 0, so ink belongs on even x here too.
  const y5 = 16 + 5 * 11 + 10;
  let parity = true;
  for (let x = 0; x < 153; x++) if (px(x, y5) !== ((x & 1) === 0)) { parity = false; break; }
  ok(parity, 'A1: gray underline is the alternating-dot stipple');
  // The rule must not bleed into the row above (text row) as a solid line:
  ok(rowDark(0, 153, y5 - 1) < 20, 'A1: row above the rule stays (nearly) empty on a blank line');
  saveFbPng(cpu, __dirname + '/shots/note-after-underline.png', 2);
  ok(palm.trapLog.length === 0, 'A1: zero unimplemented traps');
  ok(!cpu.error, 'A1: no CPU error');
}

// ================= Part A2: single-line field underline (Address look-up) ====
{
  const { cpu, palm, run, rowDark } = boot(appBytes('AddressBook'), sysBytes());
  run(20000000);
  const f = palm.activeForm;
  const fld = f.objects.find(o => o.type === 0 && o.id === 1007);
  ok(!!fld, 'A2: look-up field present on form 1000');
  // bounds {36,149,55,11}: one line, rule on its last row y=159.
  const n = rowDark(fld.bounds.x, fld.bounds.x + fld.bounds.w, fld.bounds.y + 10);
  ok(n >= 20 && n <= 34, 'A2: single-line field shows one gray rule (dark=' + n + ' of 55)');
  ok(palm.trapLog.length === 0, 'A2: zero unimplemented traps');
  ok(!cpu.error, 'A2: no CPU error');
}

// ================= Part B: dynamic-size field (synthetic app) ===============
{
  const { cpu, palm, run, tap, typeStr, rowDark } = boot(new Uint8Array(buildFieldPrc()));
  run(2000000);
  const form = palm.activeForm;
  ok(form && form.id === 1000, 'B: field app form open');
  const fld = form.objects.find(o => o.id === 1001);
  const plain = form.objects.find(o => o.id === 1003);
  ok(fld.bounds.h === 11, 'B: dynamic field starts 1 line high');
  ok(rowDark(8, 148, 130) === 0, 'B: non-underlined field (0xE400) has no rule');
  const ruleN = rowDark(8, 148, 40);
  ok(ruleN >= 55 && ruleN <= 85, 'B: dynamic field itself is gray-underlined (dark=' + ruleN + ' of 140)');
  tap(20, 35, 300000);             // focus the dynamic field
  const cnt = () => cpu.r16(0x52062), lastH = () => cpu.r16(0x52060);
  typeStr('a'.repeat(30));         // 30 * 5px = 150 > 140 -> wraps to 2 lines
  run(1000000);
  ok(palm._fldText(fld).length === 30, 'B: typed 30 chars');
  ok(cnt() >= 1 && lastH() === 2, 'B: fldHeightChangedEvent posted, newHeight = 2 lines (count=' + cnt() + ')');
  ok(fld.bounds.h === 22 && cpu.r16(fld.ptr + 8) === 22, 'B: app resized via FldSetBounds: bounds + struct rect h = 22');
  typeStr('a'.repeat(30));         // 60 chars -> 3 lines
  run(1000000);
  ok(lastH() === 3 && fld.bounds.h === 33 && cpu.r16(fld.ptr + 8) === 33, 'B: growth to 3 lines follows (h=33)');
  const c3 = cnt();
  typeStr('a');                    // 61 chars: still 3 lines -> NO new event
  run(1000000);
  ok(cnt() === c3, 'B: no event when the line count does not change');
  for (let i = 0; i < 56; i++) { palm.queueKey(0x08); run(60000); } // down to 5 chars -> 1 line
  run(1000000);
  ok(palm._fldText(fld).length === 5 && lastH() === 1 && fld.bounds.h === 11, 'B: shrink back to 1 line follows (h=11)');
  ok(palm.trapLog.length === 0, 'B: zero unimplemented traps (got ' + JSON.stringify(palm.trapLog.slice(0, 3)) + ')');
  ok(!cpu.error && !palm.appExited, 'B: no CPU error, app still running');
}

// ================= Part C1: Memo category pop-up ============================
{
  const { cpu, palm, run, tap } = boot(appBytes('MemoPad'), sysBytes());
  run(20000000);
  const f0 = palm.activeForm;
  const trig = f0.objects.find(o => o.type === 1 && o.id === 1003);
  tap(trig.bounds.x + 6, trig.bounds.y + 6, 400000); // open the category pop-up
  run(1000000);
  const p = palm.popList;
  ok(!!p, 'C1: category pop-up open');
  if (p) {
    ok(p.items.length === 5, 'C1: 5 items (All/Unfiled/Business/Personal/Edit...)');
    ok(p.box.h === 5 * 11 + 2, 'C1: height auto-fits item count (h=' + p.box.h + ')');
    ok(p.box.y === 1, 'C1: selection row 0 aligned on the list position (y=' + p.box.y + ')');
    ok(p.box.w === 72, 'C1: box width 72 = resource floor (longest item 67px + 5 fits exactly, w=' + p.box.w + ')');
    ok(p.box.x + p.box.w <= 160 && p.box.y + p.box.h <= 160, 'C1: box stays on screen');
    saveFbPng(cpu, __dirname + '/shots/popup-category-memo-after.png', 2);
    // choose "Business" (index 2)
    tap(p.box.x + 10, p.box.y + 1 + 2 * 11 + 5, 400000);
    run(1000000);
    ok(!palm.popList, 'C1: pop-up closed after selection');
    ok(trig.text === 'Business', 'C1: trigger shows the full name after Business (text=' + JSON.stringify(trig.text) + ')');
    ok(trig.bounds.x === 109 && trig.bounds.w === 51 && trig.bounds.x + trig.bounds.w === 160,
      'C1: trigger resized by CtlSetLabel (text 34px + 17), right edge kept at 160 (bounds=' + JSON.stringify(trig.bounds) + ')');
    saveFbPng(cpu, __dirname + '/shots/memo-trigger-business.png', 2);
    // reopen: the current selection is Business; cancel from outside
    tap(trig.bounds.x + 6, trig.bounds.y + 6, 400000);
    run(1000000);
    const p2 = palm.popList;
    ok(!!p2 && p2.sel === 2, 'C1: reopened pop-up selection is Business (sel=' + (p2 && p2.sel) + ')');
    if (p2) {
      const rowY = p2.box.y + 1 + (p2.sel - p2.top) * 11;
      ok(rowY >= 0 && rowY + 11 <= 160, 'C1: selected row visible inside the box');
      tap(10, 150, 400000);        // outside tap -> cancel
      run(1000000);
      ok(!palm.popList && trig.text === 'Business', 'C1: outside tap cancels, label unchanged');
    }
  }
  ok(palm.trapLog.length === 0, 'C1: zero unimplemented traps');
  ok(!cpu.error, 'C1: no CPU error');
}

// ================= Part C2: Address Book phone-type pop-up ==================
{
  const { cpu, palm, run, tap } = boot(appBytes('AddressBook'), sysBytes());
  run(20000000);
  const f0 = palm.activeForm;
  const nw = f0.objects.find(o => o.type === 1 && o.text === 'New');
  tap(nw.bounds.x + 5, nw.bounds.y + 5, 400000);
  run(1500000);
  const ef = palm.activeForm;
  ok(ef && ef.id === 1800, 'C2: address edit form open');
  const tbl = ef.objects.find(o => o.type === 3);
  const cellB = palm._tblItemBounds(tbl, 4, 0); // first phone label cell {0,66,49,11}, intVal 0 = Work
  tap(cellB.x + 24, cellB.y + 5, 400000);
  run(1000000);
  const p = palm.popList;
  ok(!!p, 'C2: phone-type pop-up open');
  if (p) {
    ok(p.items.length === 8, 'C2: 8 phone types');
    ok(p.box.h === 8 * 11 + 2, 'C2: height auto-fits 8 items (h=' + p.box.h + ')');
    ok(p.box.y === cellB.y && p.box.x === cellB.x, 'C2: box anchored on the cell (sel 0 aligned)');
    ok(p.box.w >= cellB.w, 'C2: width at least the cell width (w=' + p.box.w + ')');
    saveFbPng(cpu, __dirname + '/shots/addr-phone-popup-after.png', 2);
    tap(p.box.x + 10, p.box.y + 1 + 5 * 11 + 5, 400000); // "Main" (index 5)
    run(1000000);
    ok(!palm.popList, 'C2: pop-up closed after selection');
    const it = palm._tblState(tbl).items[4][0];
    ok(it.intVal === 5, 'C2: cell intVal updated to Main (5)');
    saveFbPng(cpu, __dirname + '/shots/addr-phone-after-select.png', 2);
    // reopen: selected row (Main) must lie over the cell (re-measure
    // the cell: the app re-lays out the table after the first edit)
    const cellB2 = palm._tblItemBounds(tbl, 4, 0);
    tap(cellB2.x + 24, cellB2.y + 5, 400000);
    run(1000000);
    const p2 = palm.popList;
    ok(!!p2 && p2.sel === 5, 'C2: reopened pop-up selection is Main');
    if (p2) {
      const rowTop = p2.box.y + 1 + (p2.sel - p2.top) * 11;
      ok(rowTop === cellB2.y + 1, 'C2: selected row aligned over the cell (rowTop=' + rowTop + ', cell y=' + cellB2.y + ')');
      tap(120, 20, 400000);        // outside tap -> cancel
      run(1000000);
      ok(!palm.popList && palm._tblState(tbl).items[4][0].intVal === 5, 'C2: cancel keeps Main');
    }
  }
  ok(palm.trapLog.length === 0, 'C2: zero unimplemented traps');
  ok(!cpu.error, 'C2: no CPU error');
}

// ================= Part C3: long list scrolling (OS-level drive) ============
{
  const { cpu, palm, run, setPen, px, unpark } = boot(appBytes('MemoPad'), sysBytes());
  run(20000000);
  const form = palm.activeForm;
  const lo = form.objects.find(o => o.type === 2 && o.id === 1004);
  lo.items = Array.from({ length: 20 }, (_, i) => 'Item ' + String(i + 1).padStart(2, '0'));
  lo.bounds.h = 55;                // the app asks for 5 visible rows
  lo.selection = 15;
  // §4-103: the OS-level popup drive below presumes the popup's
  // suspend is the only unfinished one: suspendPoll polls a
  // pending timed wait before the popup, and the wait's
  // resolution un-suspends the CPU, after which the popup is
  // never polled again. Under the pacing the idle app is parked
  // in an EvtGetEvent wait at this point, so resolve that wait
  // first (unpark): a done wait no longer preempts the popup in
  // suspendPoll, and its re-dispatch reaches the app only after
  // the popup is gone.
  unpark();
  palm._showPopList(lo, form, 'lst');
  const p = palm.popList;
  ok(!!p && p.vis === 5 && p.box.h === 57, 'C3: visible rows capped by list height (vis=' + (p && p.vis) + ')');
  ok(p.top === 15 && p.hi === 15, 'C3: window scrolled so the selection (15) is visible (top=' + p.top + ')');
  ok(p.box.w === 72, 'C3: width is the list resource width here (short items do not widen it, w=' + p.box.w + ')');
  let upArrow = 0;
  for (let y = p.box.y + 2; y < p.box.y + 8; y++) for (let x = p.box.x + p.box.w - 10; x < p.box.x + p.box.w - 3; x++) if (px(x, y)) upArrow++;
  ok(upArrow > 0, 'C3: up scroll arrow drawn when scrolled down');
  // back to the top, then scroll down one row via the down arrow
  palm._dismissPopList(); cpu.suspended = false; cpu.pc = (cpu.pc + 2) & 0xFFFFFF;
  lo.selection = 0;
  palm._showPopList(lo, form, 'lst');
  const p2 = palm.popList;
  ok(p2.top === 0, 'C3: top back to 0 for selection 0');
  setPen(true, p2.box.x + p2.box.w - 6, p2.box.y + p2.box.h - 6); run(300000);
  setPen(false, p2.box.x + p2.box.w - 6, p2.box.y + p2.box.h - 6); run(300000);
  ok(palm.popList && palm.popList.top === 1, 'C3: down-arrow tap scrolls one row (top=' + (palm.popList && palm.popList.top) + ')');
  palm._dismissPopList(); cpu.suspended = false; cpu.pc = (cpu.pc + 2) & 0xFFFFFF;
  run(500000);
  ok(!cpu.error, 'C3: no CPU error after OS-level drive cleanup');
}

// ============ Part C4: long custom category name widens the pop-up ==========
{
  const { cpu, palm, run } = boot(appBytes('MemoPad'), sysBytes());
  run(20000000);
  const form = palm.activeForm;
  const lo = form.objects.find(o => o.type === 2 && o.id === 1004);
  lo.items = ['All', 'Unfiled', 'A very long category', 'Personal', 'Edit Categories\x85'];
  lo.selection = 0;
  lo.bounds.h = 0; // §4-87: this part drives the open-height (h == 0)
  // auto-fit path explicitly; MemoPad2 authors the list 12 tall,
  // which is the authored-height path C3 covers.
  palm._showPopList(lo, form, 'lst');
  const p = palm.popList;
  ok(!!p, 'C4: pop-up open with a long custom name');
  if (p) {
    // longest item "A very long category" = 86px -> box 86 + 5 = 91,
    // clamped so the box stays on screen (x = 160 - 91 = 69)
    ok(p.box.w === 91, 'C4: box widened to fit the longest item in full (w=' + p.box.w + ')');
    ok(p.box.x === 69 && p.box.x + p.box.w === 160, 'C4: widened box clamped on screen (x=' + p.box.x + ')');
    ok(p.box.h === 5 * 11 + 2, 'C4: height still fits the 5 items (h=' + p.box.h + ')');
    saveFbPng(cpu, __dirname + '/shots/popup-category-long.png', 2);
  }
  palm._dismissPopList(); cpu.suspended = false; cpu.pc = (cpu.pc + 2) & 0xFFFFFF;
  run(500000);
  ok(!cpu.error, 'C4: no CPU error after cleanup');
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
