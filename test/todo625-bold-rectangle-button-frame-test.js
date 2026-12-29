'use strict';
/*
 * ToDo 625: boldButtonFrame (attr.frame=2) and
 * rectangleButtonFrame (attr.frame=3) drawing.
 *
 * Official spec (Palm OS Programmer's API Reference, Control.h):
 *   enum buttonFrames {noButtonFrame, standardButtonFrame,
 *     boldButtonFrame, rectangleButtonFrame};
 *   standard = "Standard button rectangular border with rounded
 *     corners", bold = "Bolded rectangular border with rounded
 *     corners", rectangle = "Rectangular border with square
 *     corners". ControlAttrType.frame is 3 bits; only button
 *     controls use it.
 *
 * Before: every framed button/repeater drew the standard 1px
 * rounded stencil regardless of attr.frame, so NR Editor's bold
 * buttons came out thin (comparison 2026-12-28). The bold
 * stencil below is measured pixel-for-pixel on the reference
 * (NR Editor Create button, bounds (102,83,55,15)): 2px thick,
 * outset 2px, corner rows inset 5/3/2/1/1/0.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function fresh(depth) {
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm._setScreenMode(depth, depth >= 8);
  const t = palm._screenTarget();
  const ink = (x, y) => palm._getVal(t, x, y) !== 0;
  return { cpu, palm, ink };
}

// ---------- 1. bold stencil, reference-measured pixels ----------
for (const depth of [1, 8]) {
  const { palm, ink } = fresh(depth);
  palm._withScreen(() => palm._withObjColors(0, 1,
    () => palm._drawBoldButtonFrame(102, 83, 55, 15)));
  // frame rect (100,81,59,19), rows 81..99
  check(`bold depth ${depth}: top rows inset 5 then 3`,
    ink(105, 81) && ink(153, 81) && !ink(104, 81) && !ink(154, 81) &&
    ink(103, 82) && ink(155, 82) && !ink(102, 82));
  check(`bold depth ${depth}: corner steps`,
    ink(102, 83) && ink(105, 83) && !ink(101, 83) &&
    ink(101, 84) && ink(103, 84) && !ink(100, 84) &&
    ink(101, 85) && ink(102, 85) && !ink(100, 85) &&
    ink(100, 86) && ink(102, 86));
  check(`bold depth ${depth}: sides 2px thick`,
    ink(100, 90) && ink(101, 90) && !ink(102, 90) &&
    ink(157, 90) && ink(158, 90) && !ink(156, 90));
  check(`bold depth ${depth}: bottom mirrors top`,
    ink(105, 99) && ink(153, 99) && !ink(104, 99) &&
    ink(103, 98) && ink(100, 94) && ink(102, 94));
  check(`bold depth ${depth}: nothing outside outset 2`,
    !ink(99, 90) && !ink(159, 90) && !ink(129, 80) && !ink(129, 100));
}

// ---------- 2. dispatch by attr.frame ----------
{
  const { palm, ink } = fresh(8);
  const draw = (frameBits, r) => palm._withScreen(() =>
    palm._withObjColors(0, 1, () => palm._drawCtlButtonFrame(frameBits, r)));
  // rectangle (3): square corners, 1px outset
  draw(3, { x: 20, y: 20, w: 30, h: 12 });
  check('rectangle frame: square corners at outset 1',
    ink(19, 19) && ink(50, 19) && ink(19, 32) && ink(50, 32) &&
    ink(19, 25) && ink(50, 25) && !ink(18, 25) && !ink(35, 18));
  // standard (1): rounded, corner gap
  draw(1, { x: 20, y: 60, w: 30, h: 12 });
  check('standard frame: rounded corner gap kept',
    !ink(19, 59) && ink(22, 59) && ink(19, 65));
  // none (0): nothing
  draw(0, { x: 20, y: 100, w: 30, h: 12 });
  check('no frame: nothing drawn', !ink(19, 99) && !ink(35, 99) && !ink(19, 105));
}

// ---------- 3. control path + erase outset ----------
{
  const { palm, ink } = fresh(8);
  const mk = (frameBits, y) => ({
    style: 0, bounds: { x: 102, y, w: 55, h: 15 },
    attr: 0x8000 | (frameBits << 8), text: 'Create', font: 0,
  });
  palm._withScreen(() => palm._drawControlInner(mk(2, 83)));
  check('bold text button: 2px frame through control path',
    ink(100, 90) && ink(101, 90) && ink(105, 81));
  palm._withScreen(() => palm._drawControlInner(mk(3, 120)));
  check('rectangle text button: square frame through control path',
    ink(101, 119) && ink(157, 119) && ink(101, 135));
  check('erase outset: bold 2, rectangle/standard 1, none 0',
    palm._objectEraseOutset({ type: 1, style: 0, attr: 2 << 8 }) === 2 &&
    palm._objectEraseOutset({ type: 1, style: 0, attr: 3 << 8 }) === 1 &&
    palm._objectEraseOutset({ type: 1, style: 5, attr: 1 << 8 }) === 1 &&
    palm._objectEraseOutset({ type: 1, style: 0, attr: 0 }) === 0);
}

console.log(failures ? `${failures} FAIL` : 'ALL PASS');
process.exit(failures ? 1 : 0);
