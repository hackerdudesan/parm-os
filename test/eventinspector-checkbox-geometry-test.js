'use strict';
/* EventInspector checkbox display offset (user report 2026-12-25,
 * comparison-test diff): the checkbox rows sat 2-3px left of the
 * reference emulator and the boxes were too big.
 *
 * Cause: _drawControlInner drew a checkboxCtl as an 11x11 box at
 * the bounds origin with the label at bounds.x+14. Measured on
 * the reference (CloudpilotEmu + user ROM) for EventInspector's
 * form 1000 -- checkbox bounds (8,26,89,12), text
 * "Inspect nil events" -- the box is 8x8 at bounds+(2,2)
 * (pixels x10..17, y28..35) and the label starts at bounds.x+17
 * (x25). The check mark is a thick glyph overshooting the box
 * top-right corner (1px up, 2px right) and knocking two frame
 * pixels out. This is the general Control Manager geometry, the
 * same 8x8-at-+2 box the table checkbox already used; no
 * per-app patch. Official API surface: checkboxCtl is a
 * ControlStyleType drawn by the Control Manager from the
 * control's bounds/text (Palm OS Programmer's API Reference,
 * Control Manager); the pixel geometry is reference-measured.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs(depth) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(depth, depth > 1);
  palm.drawTarget = palm._screenTarget();
  return palm;
}
// Ink = darkest palette value at 8bpp (255), 1 at 1bpp.
function ink(palm, x, y) {
  const t = palm._screenTarget();
  return palm._getVal(t, x, y) >= (t.depth > 1 ? 200 : 1);
}

// EventInspector's exact first checkbox, unchecked then checked.
{
  const palm = makeOs(8);
  const cb = {
    type: 1, style: 2, attr: 0xc800, font: 0,
    text: 'Inspect nil events',
    bounds: { x: 8, y: 26, w: 89, h: 12 }, state: 0, value: 0,
  };
  palm._drawControl(cb);
  check('box top-left at bounds+(2,2)', ink(palm, 10, 28) && !ink(palm, 8, 26));
  check('box is 8x8 (right/bottom edges)', ink(palm, 17, 28) && ink(palm, 10, 35) &&
    ink(palm, 17, 35) && !ink(palm, 18, 28) && !ink(palm, 10, 36));
  check('label starts at bounds.x+17', ink(palm, 25, 29) || ink(palm, 25, 30) ||
    ink(palm, 25, 31));
  check('no label ink at old +14 position column', !ink(palm, 22, 29) &&
    !ink(palm, 22, 30) && !ink(palm, 22, 31) && !ink(palm, 22, 32));

  cb.value = 1;
  palm._drawControl(cb);
  check('check mark overshoots top-right', ink(palm, 18, 27) && ink(palm, 19, 27) &&
    ink(palm, 19, 28));
  check('glyph knocks out top frame pixel at +6', !ink(palm, 16, 28));
  check('mark body pixels', ink(palm, 12, 30) && ink(palm, 14, 32) &&
    !ink(palm, 17, 31));

  cb.value = 0;
  palm._drawControl(cb);
  check('unchecking erases the overshoot', !ink(palm, 18, 27) &&
    !ink(palm, 19, 27) && !ink(palm, 19, 28) && ink(palm, 16, 28));
}

// 1bpp keeps the same geometry.
{
  const palm = makeOs(1);
  const cb = {
    type: 1, style: 2, attr: 0xc800, font: 0, text: 'On',
    bounds: { x: 8, y: 26, w: 40, h: 12 }, state: 0, value: 1,
  };
  palm._drawControl(cb);
  check('1bpp box 8x8 at bounds+(2,2)', ink(palm, 10, 28) && ink(palm, 17, 35) &&
    !ink(palm, 18, 35));
  check('1bpp mark overshoot', ink(palm, 19, 27));
}

console.log(fails ? fails + ' FAILURES' : 'ALL PASS');
process.exit(fails ? 1 : 0);
