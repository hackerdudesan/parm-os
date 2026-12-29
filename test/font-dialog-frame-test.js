'use strict';
// PARM OS Select Font dialog rendering regression test (2026-11-30,
// ToDo 55): the HLE FontSelect dialog (parmos.js _drawSelectFont) was
// drawn with an invented double 1px border INSIDE the form bounds and
// the title in black on white, while the real modal window -- measured
// pixel-by-pixel on the ROM reference via the comparison harness
// (ToDo / Address Book / Date Book font scenarios, --parm-depth 1) --
// erases including the 2px frame outset, fills a solid black title
// band 12 rows tall with the bold title in white, strokes the dialog
// frame on the outset, frames the push buttons / OK / Cancel 1px
// OUTSIDE their bounds (selected fill covers that frame area), and
// centers the button glyphs rounding up. The old drawing left the
// dialog region (y 95..159) at ~1,800 ink px against the reference's
// exactly 3,319 in all three PIMs (dialog checkpoints differed
// 13.7--25.6%). This test pins the measured geometry on the real
// Memo Pad at depth 1 (the comparison setup): band solidity and
// extent, frame step rows / 2px sides / bottom steps, no inner
// border, the merged push-button frame run, the selected outset
// fill, the 1px glyph shifts, the OK frame outset, and the dialog
// region ink floor -- plus the functional path (choose largeBold,
// OK, field font applied) so the redraw cannot break hit-testing.
// ToDo 99 (2026-12-05) added largeFont (2) as a fourth push button
// (a deliberate Parm extension past the resource): the button run
// now extends to x=116, the largeBold button and its "A" glyph sit
// 15px further right, and the region ink exceeds the three-button
// reference's 3,319 by the added button's frame + glyph.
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
palm._setScreenMode(1, false); // the comparison runs at --parm-depth 1
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'MemoPad.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm);
function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
const T = palm._screenTarget();
const ink = (x, y) => palm._getVal(T, x, y) !== 0;
function openFontDialog() {
  palm.pressMenuButton(); run(300000);
  const ui = palm.menuUI;
  if (!ui) return false;
  let pi = -1, ii = -1;
  ui.bar.pulldowns.forEach((p, a) => p.items.forEach((it, b) => { if (it.text.replace(/\x85$/,'') === 'Font') { pi = a; ii = b; } }));
  if (pi < 0) return false;
  const t = ui.titleXs[pi];
  tap(t.x + (t.w >> 1), 5, 300000); run(300000);
  const u2 = palm.menuUI;
  tap(u2.pull.x + 12, u2.pull.y + 1 + ii * 11 + 5, 300000);
  run(1500000);
  return !!palm.selFont;
}

run(20000000);
check('boots to the memo list (form 1000)', palm.activeForm && palm.activeForm.id === 1000);
const nw = ctlByText(palm.activeForm, 'New');
tap(nw.bounds.x + 11, nw.bounds.y + 6, 400000); run(1000000);
const ef = palm.activeForm;
check('edit form is 1100', !!ef && ef.id === 1100, 'id=' + (ef && ef.id));
const fld = ef && ef.objects.find(o => o.type === 0);
tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000);
for (const ch of 'Font dlg') { palm.queueKey(ch.charCodeAt(0)); run(60000); }
run(1000000);

check('Options > Font... opens the FontSelect dialog', openFontDialog());
check('CPU suspended while the dialog is up', cpu.suspended === true);
saveFbPng(cpu, __dirname + '/shots/font-dialog-frame.png', 2);

// --- title band: solid black, rows 97..108 across the bounds width
check('title band solid at its middle row (away from the title)', ink(20, 102) && ink(140, 102));
check('title band spans rows 97..108', ink(80, 97) && ink(80, 108) && !ink(80, 109));
let holes = 0;
for (let y = 99; y <= 105; y++) for (let x = 45; x <= 115; x++) if (!ink(x, y)) holes++;
check('title glyphs are white holes inside the band', holes > 80, 'holes=' + holes);

// --- dialog frame on the 2px outset (outer extent x 0..159, y 95..159)
check('frame top step rows', ink(2, 95) && !ink(1, 95) && ink(1, 96) && !ink(0, 96) && ink(0, 97));
check('frame sides are 2px on the outset', ink(0, 130) && ink(1, 130) && ink(158, 130) && ink(159, 130) && !ink(2, 130));
check('no inner double border', !ink(4, 130) && !ink(155, 130));
check('frame bottom step rows', ink(1, 158) && !ink(0, 158) && ink(2, 159) && !ink(1, 159));

// --- push buttons: frames on the outset merge into one run; the
// selected fill covers the frame area; glyphs centered rounding up
check('push-button top frames merge into one run (x 56..116 at y 116, ToDo 99 fourth button)', ink(56, 116) && ink(78, 116) && ink(101, 116) && ink(116, 116));
check('push-button shared edge columns', ink(71, 123) && ink(86, 123) && ink(101, 123) && ink(56, 131) && ink(116, 131));
check('selected fill covers the outset area', ink(56, 118) && ink(71, 118));
check('std "A" white glyph at the reference x', !ink(62, 122) && ink(61, 122));
check('bold "A" glyph at the reference x', ink(81, 122) && !ink(75, 122));
check('large "A" glyph at its x (ToDo 99 button at x 87)', ink(93, 124) && !ink(93, 125));
check('largeBold "A" glyph shifted +15 with its button (x 102)', ink(108, 125) && !ink(104, 125));

// --- OK / Cancel: standard button frame 1px outside the 37x12 rect
check('OK frame outset extent (39x14)', ink(6, 146) && ink(44, 146) && ink(9, 140) && ink(25, 153) && !ink(6, 140));
check('Cancel label ink inside its button (599-3: label is now the Japanese two-char form, centered)', [50,52,54,56,58,60,62].some(x => ink(x, 145)));

// --- whole-dialog ink: the three-button reference measures exactly
// 3319 px in rows 95..159 in every PIM; the old drawing landed at
// ~1,800. The ToDo 99 fourth button adds its frame + "A" glyph, so
// Parm now lands ABOVE 3319; the floor still guards the old failure.
let region = 0;
for (let y = 95; y < 160; y++) for (let x = 0; x < 160; x++) if (ink(x, y)) region++;
check('dialog region ink at/above the reference (3319 + fourth button)', region >= 3319, 'ink=' + region);

// --- functional path still works with the new drawing
tap(109, 124, 300000); run(500000);
check('working selection is largeBold (7) before OK', !!palm.selFont && palm.selFont.sel === 7,
  palm.selFont ? 'sel=' + palm.selFont.sel : 'dialog gone');
tap(25, 147, 300000); run(2000000);
check('dialog dismissed after OK', !palm.selFont);
check('field font is now largeBold (7)', fld.font === 7, 'font=' + fld.font);

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
