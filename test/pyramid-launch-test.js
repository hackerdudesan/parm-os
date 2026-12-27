'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/Pyramid.prc');
/*
 * §4-47 (2026-11-27): Pyramid Solitaire showed no cards right after
 * launch -- only the title, the "Pyramid #:/Difficulty:/Score:"
 * labels (with no values) and the Undo button. Root cause: the app
 * draws its form during startup, deals and paints the cards itself
 * (they are not form objects), and its frmOpen handler then calls
 * FrmDrawForm as usual. On hardware FrmDrawForm is a no-op when the
 * form's drawn bit is set, but Parm OS erased and redrew the whole
 * form unconditionally, wiping the painted cards (measured in the
 * dev VM: the frmOpen FrmDrawForm dropped the non-background pixel
 * count 18,610 -> 1,659). The FrmDrawForm trap now honors the drawn
 * bit, and the frmOpen dispatch fallback no longer redraws an
 * already-drawn form either.
 *
 * Pins: (1) right after launch the dealt pyramid is on screen
 * (non-background and dark pixel counts in the dealt range, not the
 * bare-form range); (2) idling in the event loop does not wipe it;
 * (3) the header values are painted (dark pixels in the header area
 * beyond the static labels).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const BASE = path.join(__dirname, '..');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(BASE, 'testapp/real/Pyramid.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/System.prc'))) });
const FB = 0xF00000;
const run = virtualRun(cpu, palm);
function nonWhite() { let n = 0; for (let i = 0; i < 160 * 160; i++) if (cpu.r8(FB + i) !== 0) n++; return n; }
// Dark = palette luminance < 100, not FB index 255: since §4-184
// the bitmap-family walk uses nextDepthOffset's true 4-byte unit,
// so the cards' 8bpp family member is selected and black/red ink
// lands in palette indices other than 255 (the deal is in color).
function darkAt(x, y) { const rgb = palm.screenPaletteRGB()[cpu.r8(FB + y * 160 + x)] || [255, 255, 255]; return (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 < 100; }
function dark() { let n = 0; for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (darkAt(x, y)) n++; return n; }
function darkIn(x0, y0, x1, y1) { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (darkAt(x, y)) n++; return n; }

run(25000000);
const nw1 = nonWhite(), dk1 = dark();
check('cards dealt at launch (non-background pixels)', nw1 > 10000, 'nonWhite=' + nw1 + ' (bare form is ~1659)');
check('cards dealt at launch (dark pixels)', dk1 > 3000, 'dark=' + dk1);
// "Pyramid #:" value digit is painted right of the label (~x 58..70, y 16..26)
check('header values painted', darkIn(55, 15, 75, 27) > 5, 'darkInHeader=' + darkIn(55, 15, 75, 27));
run(20000000);
check('idle event loop does not wipe the deal', nonWhite() === nw1 && dark() === dk1,
  'nonWhite ' + nw1 + '->' + nonWhite() + ', dark ' + dk1 + '->' + dark());
check('no errors logged', (palm.errorLog || []).length === 0, JSON.stringify(palm.errorLog || []));

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
