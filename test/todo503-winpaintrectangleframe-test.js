'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDo 503: WinPaintRectangleFrame ($A38A), detected
 * unimplemented in the internal 345 monkey run (SiEd, 19 calls).
 * Documented prototype (Palm OS SDK 3.5, Window.h):
 *   void WinPaintRectangleFrame(FrameType frame,
 *                               const RectangleType *rP)
 *     SYS_TRAP(sysTrapWinPaintRectangleFrame)  // 0xA38A
 * FrameType (Window.h): noFrame 0, simpleFrame/rectangleFrame 1,
 * popupFrame 0x0205, dialogFrame 0x0302 (low two bits = width,
 * bit 2 = shadow). The Paint family honours the current pattern
 * and WinDrawOperation (cf. WinPaintRectangle $A389 /
 * WinPaintLine $A388): pattern bit 1 is the fore color, bit 0
 * the back color, combined with the destination per draw mode.
 * With the default all-ones pattern and winPaint mode it draws
 * the same frame as WinDrawRectangleFrame ($A21B). */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000, RECT = 0x2D0000;
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  palm.foreColor = 255; palm.backColor = 0;
  palm.drawMode = 0;
  palm.pattern = [0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF];
  return { cpu, palm };
}
function call(cpu, palm, frame, x, y, w, h) {
  cpu.w16(RECT, x); cpu.w16(RECT + 2, y);
  cpu.w16(RECT + 4, w); cpu.w16(RECT + 6, h);
  cpu.a[7] = SP;
  cpu.w16(SP, frame); cpu.w32(SP + 2, RECT);
  if (typeof palm.traps[0xA38A] !== 'function') return false;
  palm.traps[0xA38A](palm);
  return true;
}
const ink = (palm, x, y) => palm._getVal(palm._screenTarget(), x, y) !== 0;
{
  const { palm } = makeOs();
  check('WinPaintRectangleFrame trap handler exists',
    typeof palm.traps[0xA38A] === 'function');
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);
}
{
  const { cpu, palm } = makeOs();
  check('call succeeds', call(cpu, palm, 1, 20, 20, 40, 30));
  // ToDo 520: the frame ring sits OUTSIDE the rect.
  check('top and bottom edges painted (outset)',
    ink(palm, 19, 19) && ink(palm, 40, 19) && ink(palm, 60, 19) &&
    ink(palm, 19, 50) && ink(palm, 60, 50));
  check('side edges painted, interior untouched',
    ink(palm, 19, 35) && ink(palm, 60, 35) && !ink(palm, 40, 35) &&
    !ink(palm, 20, 20));
  check('outside untouched', !ink(palm, 18, 19) && !ink(palm, 19, 18));
}
{
  const { cpu, palm } = makeOs();
  call(cpu, palm, 0, 20, 20, 40, 30); // noFrame
  check('noFrame paints nothing', !ink(palm, 20, 20) && !ink(palm, 40, 20));
}
{
  const { cpu, palm } = makeOs();
  palm.drawMode = 3; // winInvert
  call(cpu, palm, 1, 20, 20, 40, 30);
  check('winInvert paints the frame', ink(palm, 40, 19));
  call(cpu, palm, 1, 20, 20, 40, 30);
  check('winInvert again restores', !ink(palm, 40, 19));
}
{
  const { cpu, palm } = makeOs();
  palm.drawMode = 2; // winMask: destination untouched
  call(cpu, palm, 1, 20, 20, 40, 30);
  check('winMask leaves destination untouched', !ink(palm, 40, 19));
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
