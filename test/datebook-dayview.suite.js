'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
// Parm OS Date Book day-view regression test (§4-80, 2026-11-28):
// the user's phone showed appointment text large/bold, sitting at a
// different position while editing than while displayed, with the
// rows' dotted rules overlapping the text. Two root causes, both in
// general OS paths:
//
//  1. FtrGet('psys', sysFtrDefaultFont=12) was unimplemented, so it
//     returned ftrErrNoSuchFeature WITHOUT writing *valueP. Date Book
//     reads that feature twice while building its preference defaults
//     at startup and copies the value's low byte into the field that
//     becomes the day view's item font — the unwritten stack long left
//     a garbage byte there (146 in the dev VM; on the user's phone it
//     landed on a valid-but-wrong font, hence the big bold text and
//     the display/edit mismatch). sysFtrDefaultFont is stdFont (0) on
//     this device class, sysFtrDefaultBoldFont (13) is boldFont (1);
//     both are now answered. Verified against the ROM reference
//     (Cloudpilot, Palm Vx + 3.5 ROM): the real day view draws
//     appointments in stdFont, display origin == edit origin, dotted
//     rule on the band's last row.
//
//  2. TblGrabFocus set the table's selection highlight. Date Book
//     edits through TblGrabFocus alone (it never calls TblSelectItem),
//     so the highlight is a Parm OS fiction; every later
//     TblRedrawTable then re-inverted the previously edited
//     description cell (draw-item tail) and left it solid black.
//     Focus is not selection: TblGrabFocus and the key-auto-edit path
//     no longer set `highlighted`.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const REAL = __dirname + '/../bundleApp';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(__dirname + '/../bundleApp/Launcher.prc'));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(REAL + '/' + f)))];

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')),
  { systemBytes, installedApps: installed });
const PEN = 0xFF0000, FB = 0xF00000;
const run = virtualRun(cpu, palm);
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 300000); setPen(x, y, false); run(s || 300000); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
function px(x, y) { return cpu.r8(FB + y * 160 + x); }
function tapHour(h) {
  for (let g = 0; g < 8 && palm.selTime && palm.selTime.hourTop > h; g++) tap(120, 26, 300000);
  for (let g = 0; g < 8 && palm.selTime && palm.selTime.hourTop + 11 < h; g++) tap(120, 146, 300000);
  tap(110, 25 + 11 * (h - palm.selTime.hourTop), 300000);
}
const tbl = () => palm._formById(1000).objects.find(o => o.type === 3).table;
function newAppt(hour, text) {
  tap(55, 153, 400000); run(2000000);
  if (palm.selTime) { tapHour(hour); tap(25, 146, 400000); run(1500000); }
  typeStr(text); run(500000);
  tap(120, 140, 400000); run(800000);
}
// Description-area ink stats for one table row band (rows are 11px
// from y=18). Returns {ink, top, bottom} over x=26..100. Columns that
// are inked (nearly) full-height are excluded from top/bottom: in the
// edit state the field's caret is such a column (it spans the line
// from the band top), and it is not part of the text's origin.
function descInk(r) {
  let ink = 0, top = -1, bottom = -1;
  for (let x = 26; x < 100; x++) {
    let colInk = 0, cTop = -1, cBottom = -1;
    for (let y = 18 + r * 11; y < 18 + r * 11 + 10; y++) if (px(x, y) > 127) { colInk++; if (cTop < 0) cTop = y; cBottom = y; }
    ink += colInk;
    if (colInk > 0 && colInk <= 8) { if (top < 0 || cTop < top) top = cTop; if (cBottom > bottom) bottom = cBottom; }
  }
  return { ink, top, bottom };
}
function rowOfText() { // first row whose description area has real ink
  for (let r = 0; r < 11; r++) if (descInk(r).ink > 10) return r;
  return -1;
}

run(5000000);
check('boots to the day view (form 1000)', palm._formById(1000) !== undefined && !cpu.error, String(cpu.error || ''));

newAppt(6, '33err6');
let t = tbl();
check('first edit used stdFont item font (§4-80 FtrGet)', t.items[t.currentRow][2].font === 0,
  'item font=' + t.items[t.currentRow][2].font);
check('edit field font is stdFont', t.editField && t.editField.font === 0,
  'ef.font=' + (t.editField && t.editField.font));

newAppt(8, 'ttqfd');
t = tbl();
// No description cell may be left inverted (full inversion ~1280 px).
let worst = 0, worstRow = -1;
for (let r = 0; r < 11; r++) {
  let black = 0;
  for (let y = 18 + r * 11; y < 18 + r * 11 + 10; y++) for (let x = 26; x < 160; x++) if (px(x, y) > 127) black++;
  if (black > worst) { worst = black; worstRow = r; }
}
check('no inverted description cell after two edits (§4-80 GrabFocus)', worst < 400,
  'worst row ' + worstRow + ' black=' + worst);
check('selection highlight stays unset in the New-driven flow', t.highlighted === false, 'hl=' + t.highlighted);

// Geometry of the first appointment in DISPLAY state.
const r0 = rowOfText();
check('first appointment row found', r0 >= 0, 'row=' + r0);
const disp = descInk(r0), bandTop = 18 + r0 * 11;
check('display text ink sits at band top + 2', disp.top === bandTop + 2, 'top=' + disp.top + ' bandTop=' + bandTop);
let dots = 0;
for (let x = 26; x < 160; x++) if (px(x, bandTop + 10) !== 0) dots++; // IIIc field-line gray (472)
check('dotted rule on the band\'s last row', dots >= 20, 'dots=' + dots);

// Tap the appointment row: EDIT state must show the same text at the
// same origin.
tap(60, bandTop + 5, 400000); run(800000);
t = tbl();
check('tapping the appointment starts editing it', t.editing === true && t.currentRow === r0,
  'editing=' + t.editing + ' curRow=' + t.currentRow);
check('edit field holds the appointment text', palm._fldText(t.editField) === '33err6',
  JSON.stringify(palm._fldText(t.editField)));
const ed = descInk(r0);
check('edit text ink top matches display', ed.top === disp.top, 'edit top=' + ed.top + ' disp top=' + disp.top);
check('edit text ink bottom matches display', ed.bottom === disp.bottom, 'edit bottom=' + ed.bottom + ' disp bottom=' + disp.bottom);

check('zero unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('app still running', !palm.appExited && !cpu.error, String(cpu.error || ''));

// =====================================================================
// §4-84: with a TALL item font (largeBold, picked in Date Book's own
// Options > Font dialog -- the fourth "A"), the displayed appointment
// text sat 2px BELOW its editing position on the user's phone: the
// edit field draws at the cell top, but _tblDrawItem's single-line
// text anchor used (rowH - 11) / 2, hard-coding an 11px font cell,
// so a 15px row pushed display text down 2px. Measured on the ROM
// reference (Cloudpilot + OS 3.5, Palm Vx): display origin == edit
// origin == cell top at stdFont/11px and at largeBoldFont/15px
// (ink 23..29 in the band 18..32 in both states). Text items are now
// top-anchored like the edit field. Fresh boot for clean geometry.
{
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  palm2.evtRateLimit = false;
  launchApp(cpu2, palm2, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')),
    { systemBytes, installedApps: installed });
  const run2 = (n) => { let i = 0; while (i < n && !cpu2.halted && !palm2.appExited && !cpu2.error) { cpu2.step(); i++; } };
  const setPen2 = (x, y, down) => { cpu2.mem[PEN] = down ? 1 : 0; cpu2.w16(PEN + 2, x); cpu2.w16(PEN + 4, y); };
  const tap2 = (x, y, s) => { setPen2(x, y, true); run2(s || 300000); setPen2(x, y, false); run2(s || 300000); };
  const type2 = (s) => { for (const ch of s) { palm2.queueKey(ch.charCodeAt(0)); run2(120000); } };
  const px2 = (x, y) => cpu2.r8(FB + y * 160 + x);
  const tbl2 = () => palm2._formById(1000).objects.find(o => o.type === 3).table;
  function bands2() {
    const rules = [];
    for (let y = 15; y < 146; y++) {
      let cnt = 0;
      for (let x = 26; x < 156; x++) if (px2(x, y) !== 0) cnt++; // dotted rules are IIIc field-line gray, not black (472)
      if (cnt >= 35 && cnt <= 75) rules.push(y);
    }
    const bs = []; let start = 18;
    for (const r of rules) { bs.push([start, r]); start = r + 1; }
    return bs;
  }
  function ink2(bt, bb) { // desc ink, caret columns excluded
    let top = -1, bot = -1, ink = 0;
    for (let x = 26; x < 110; x++) {
      let cTop = -1, cBot = -1, c = 0;
      for (let y = bt; y < bb; y++) if (px2(x, y) !== 0) { c++; if (cTop < 0) cTop = y; cBot = y; }
      if (c > 0 && c <= (bb - bt) - 2) { ink += c; if (top < 0 || cTop < top) top = cTop; if (cBot > bot) bot = cBot; }
    }
    return ink > 3 ? { top, bot } : null;
  }
  function tapHour2(h) {
    for (let g = 0; g < 8 && palm2.selTime && palm2.selTime.hourTop > h; g++) tap2(120, 26, 300000);
    for (let g = 0; g < 8 && palm2.selTime && palm2.selTime.hourTop + 11 < h; g++) tap2(120, 146, 300000);
    tap2(110, 25 + 11 * (h - palm2.selTime.hourTop), 300000);
  }
  function newAppt2(hour, text) {
    tap2(55, 153, 400000); run2(2000000);
    if (palm2.selTime) { tapHour2(hour); tap2(25, 146, 400000); run2(1500000); }
    type2(text); run2(500000);
    tap2(120, 140, 400000); run2(800000);
  }
  run2(5000000);
  check('§4-84: fresh boot to the day view', palm2._formById(1000) !== undefined && !cpu2.error, String(cpu2.error || ''));
  // Options > Font... -> fourth "A" (largeBold) -> OK.
  palm2.pressMenuButton(); run2(400000);
  const ui = palm2.menuUI;
  const oi = ui.bar.pulldowns.findIndex(p => /Option/.test(p.title));
  tap2(ui.titleXs[oi].x + (ui.titleXs[oi].w >> 1), 5, 300000); run2(300000);
  const pull = palm2.menuUI.pull;
  const fj = ui.bar.pulldowns[oi].items.findIndex(i => /Font/.test(i.text));
  tap2(pull.x + 12, pull.y + 1 + fj * 11 + 5, 300000); run2(600000);
  tap2(109, 123, 300000); run2(300000);         // fourth "A" push button (largeBold; moved 94->109 by the ToDo 99 four-font dialog, as in font-select-test)
  tap2(26, 146, 300000); run2(800000);          // OK
  newAppt2(6, 'se');
  let t = tbl2();
  check('§4-84: item font is largeBold (7) after the Font dialog', t.items[t.currentRow][2].font === 7,
    'font=' + t.items[t.currentRow][2].font);
  const bsA = bands2();
  const bandA = bsA.find(b => ink2(b[0], b[1]));
  check('§4-84: appointment band found', !!bandA, JSON.stringify(bsA));
  check('§4-84: largeBold row height is 15', bandA && (bandA[1] - bandA[0] + 1) === 15,
    'h=' + (bandA && (bandA[1] - bandA[0] + 1)));
  const edNew = ink2(bandA[0], bandA[1]);
  check('§4-84: edit ink at cell top (top=bandTop+5, bottom=bandTop+11)',
    edNew && edNew.top === bandA[0] + 5 && edNew.bot === bandA[0] + 11,
    JSON.stringify(edNew) + ' bandTop=' + bandA[0]);
  // A second appointment forces a full redraw: A becomes DISPLAY.
  newAppt2(8, 'se');
  const bsB = bands2();
  const bandA2 = bsB.find(b => ink2(b[0], b[1]));
  const disp2 = ink2(bandA2[0], bandA2[1]);
  check('§4-84: display ink matches edit ink (no 2px drop)',
    disp2 && disp2.top === edNew.top && disp2.bot === edNew.bot,
    'disp=' + JSON.stringify(disp2) + ' edit=' + JSON.stringify(edNew));
  // Re-edit A: same origin again, field bounds on the band top.
  tap2(60, (bandA2[0] + bandA2[1]) >> 1, 400000); run2(800000);
  t = tbl2();
  const ed2 = ink2(bandA2[0], bandA2[1]);
  check('§4-84: re-edit ink matches display ink',
    ed2 && ed2.top === disp2.top && ed2.bot === disp2.bot,
    'edit=' + JSON.stringify(ed2) + ' disp=' + JSON.stringify(disp2));
  check('§4-84: edit field bounds start at the band top',
    t.editField && t.editField.bounds.y === bandA2[0],
    'ef.y=' + (t.editField && t.editField.bounds.y) + ' bandTop=' + bandA2[0]);
  check('§4-84: zero unimplemented traps', palm2.trapLog.length === 0, JSON.stringify(palm2.trapLog));
  check('§4-84: app still running', !palm2.appExited && !cpu2.error, String(cpu2.error || ''));
}

console.log(fails === 0 ? 'DATEBOOK-DAYVIEW ALL PASS' : ('DATEBOOK-DAYVIEW FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
