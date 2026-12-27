'use strict';
// PARM OS Date Book large-font vacated-rows regression test
// (2026-11-30, ToDo 17): on an empty day, switching the day view
// to the large font and entering appointments from the top leaves
// dashed-line garbage at the bottom of the screen (reported on
// v94 in 2026-11-28; concrete reproduction supplied by the user
// 2026-11-30). Measured mechanism, all in the Table Manager:
//  - Each edit grows its row to the large-font height (11 -> 15
//    px). After six entries the rows no longer fit the table
//    (bounds y=18, h=121), and the app pushes the trailing rows
//    out with TblSetRowUsable(false) -- rows 8..10 after six
//    entries, so the last usable row ends at y=130 instead of
//    the table's bottom edge at y=139.
//  - The app marks rows invalid only up to the last usable row,
//    and Parm's TblSetRowUsable did not mark the pushed-out rows
//    invalid either, so TblRedrawTable passed over them without
//    erasing anything: the previous layout's dotted separators
//    (y=136 and y=138, 67 px each) and a time-label fragment
//    (32 px) survived in the vacated band y=130..138. The ROM
//    reference leaves that band white.
// Fix pinned here: TblSetRowUsable(false) also marks the row
// invalid, and TblRedrawTable erases an invalid-but-unusable
// row's rect in the current layout (clipped to the table
// bounds). The standard-font run is the control: rows stay 11 px,
// nothing is pushed out, and the same assertions must hold.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

function runFlow(large) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm._setScreenMode(1, false); // depth 1, like the investigation
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
  const PEN = 0xFF0000;
  const run = virtualRun(cpu, palm);
  function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y) { setPen(true, x, y); run(400000); setPen(false, x, y); run(400000); }
  function typeText(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(400000); } }
  const T = palm._screenTarget();
  const val = (x, y) => palm._getVal(T, x, y);
  const tblObj = () => palm.activeForm.objects.find(o => o.type === 3);
  const rowTop = (t, o, idx) => { let y = o.bounds.y; for (let r = t.topRow; r < idx; r++) y += t.rows[r].height; return y; };

  run(20000000);
  const booted = !!(palm.activeForm && palm.activeForm.id === 1000);
  if (large) {
    // Options -> Font... -> large font sample -> OK (the same
    // coordinates the investigation's repro flow used).
    tap(30, 5); run(1000000);
    tap(100, 6); run(1000000);
    tap(95, 22); run(1000000);
    tap(109, 124); run(500000); // fourth "A" push button (largeBold; moved 94->109 by the ToDo 99 four-font dialog, as in datebook-dayview-test)
    tap(26, 147); run(2000000);
  }
  const texts = ['111', 'q12w', '3333', '4444', '5t555', '66666'];
  for (let i = 0; i < texts.length; i++) {
    const o = tblObj(), t = palm._tblState(o);
    tap(80, rowTop(t, o, i) + (t.rows[i].height >> 1)); // commits the previous row's edit
    typeText(texts[i]);
  }
  { // commit the last edit by tapping the first row again
    const o = tblObj(), t = palm._tblState(o);
    tap(80, rowTop(t, o, 0) + (t.rows[0].height >> 1));
  }
  run(1000000);

  const o = tblObj(), t = palm._tblState(o), b = o.bounds;
  // Expected separator lines: the last pixel line of every usable
  // row (the day view draws its dotted separator there).
  const expected = [];
  let lastUsableBottom = b.y;
  t.rows.forEach((r, i) => {
    if (!r.usable) return;
    const bot = rowTop(t, o, i) + r.height;
    expected.push(bot - 1);
    if (bot > lastUsableBottom) lastUsableBottom = bot;
  });
  // Detected separator lines inside the table bounds: a dotted
  // line has ink in every 6px window across the text column, a
  // dotted total (about half the span), and no run over 3px.
  const detected = [];
  for (let y = b.y; y < b.y + b.h; y++) {
    let ok = true;
    for (let wx = 27; wx + 6 <= 159 && ok; wx += 3) {
      let w = 0;
      for (let x = wx; x < wx + 6; x++) if (val(x, y) !== 0) w++;
      if (!w) ok = false;
    }
    if (!ok) continue;
    let ink = 0, runL = 0, maxRun = 0;
    for (let x = 27; x < 159; x++) {
      if (val(x, y) !== 0) { ink++; runL++; if (runL > maxRun) maxRun = runL; } else runL = 0;
    }
    if (ink >= 50 && ink <= 85 && maxRun <= 3) detected.push(y);
  }
  let bandInk = 0;
  for (let y = lastUsableBottom; y < b.y + b.h; y++)
    for (let x = b.x; x < b.x + b.w; x++) if (val(x, y) !== 0) bandInk++;
  return {
    booted, t, expected, detected, bandInk, lastUsableBottom,
    usableCount: t.rows.filter(r => r.usable).length,
    heights: t.rows.map(r => r.height),
  };
}

const lg = runFlow(true);
check('large font: boots to the day view (form 1000)', lg.booted);
check('large font: edited rows grew to the large-font height', lg.heights.slice(0, 6).every(h => h === 15),
  'heights=' + lg.heights.join(','));
check('large font: trailing rows pushed out of the table', lg.usableCount === 8 && lg.lastUsableBottom === 130,
  'usable=' + lg.usableCount + ' lastBottom=' + lg.lastUsableBottom);
check('large font: dotted lines are exactly the usable rows\u2019 bottom lines',
  JSON.stringify(lg.detected) === JSON.stringify(lg.expected),
  'detected=' + lg.detected.join(',') + ' expected=' + lg.expected.join(','));
check('large font: no ink in the vacated band below the last usable row', lg.bandInk === 0,
  'bandInk=' + lg.bandInk);

const st = runFlow(false);
check('standard font (control): boots to the day view (form 1000)', st.booted);
check('standard font (control): all rows stay usable at 11px', st.usableCount === 11 && st.heights.every(h => h === 11),
  'usable=' + st.usableCount + ' heights=' + st.heights.join(','));
check('standard font (control): dotted lines are exactly the rows\u2019 bottom lines',
  JSON.stringify(st.detected) === JSON.stringify(st.expected),
  'detected=' + st.detected.join(',') + ' expected=' + st.expected.join(','));
check('standard font (control): no ink below the last row', st.bandInk === 0, 'bandInk=' + st.bandInk);

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
