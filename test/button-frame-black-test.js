'use strict';
/*
 * §4-56: standard button frames are ALL BLACK at every depth.
 *
 * User report 2026-11-27 21:56: in each PIM app the buttons (To Do
 * list's New / Details... / Show..., ...) have a GRAY bottom edge.
 * Instruction: "普通のボタン（すべて黒枠）にして" -- standard
 * buttons must have all-black frames.
 *
 * Origin: the >= 2bpp button stencil dated from §4-29, measured on
 * the IIIc COLOR profile: corner anti-aliasing in dark gray (85),
 * the bottom edge and a shadow row under it in light gray (170).
 * §4-30 branched depth 1 to an all-black stencil (the color rows
 * dithered into the dotted bottom edge reported then) but kept the
 * color stencil at >= 2bpp; §4-31 made 8bpp the power-on default,
 * so the gray bottom returned on the phone.
 *
 * Fix: the all-black stencil (measured against the reference
 * reference, §4-30) is now used at EVERY depth in _drawButtonFrame
 * (form buttons, dialog buttons, alert buttons, Tips Done), and the
 * graphical push-button / selector-trigger frame plus the selected
 * graphical fill follow their measured all-black forms at every
 * depth too (plain rectangle frame; selected block = frame width x
 * bounds rows, no shadow row). Ground truth re-verified 2026-11-27
 * on Cloudpilot + 3.5 ROM / PalmVx (grayscale): Memo Pad's "New"
 * button (bounds (1,147,26,12)) and Date Book's "Go to..." button
 * match the all-black stencil pixel-for-pixel, the day-view icons
 * carry plain black rectangle frames, the selected icon's block
 * has no shadow row, and the whole bottom strip contains no gray
 * values at all (only LCD background and rgb(0,0,0)).
 *
 * Coverage: the raw stencil at depths 1/2/4/8 (frame ring contains
 * no gray-valued pixel; bottom edge solid black; nothing below the
 * frame), a form button on a real screen at the default 8bpp
 * (Memo Pad "New"), the graphical view icons + selected fill
 * (Date Book day view, 8bpp), and an alert button (To Do
 * "Select Item", 8bpp).
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

const FB = 0xF00000;
const DIR = __dirname + '/../bundleApp/';
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const vruns = new WeakMap();
function run(cpu, palm, n) {
  let r = vruns.get(palm);
  if (!r) { r = virtualRun(cpu, palm); vruns.set(palm, r); }
  r(n);
}

// ---------- 1. the stencil itself, at every depth ----------
for (const depth of [1, 2, 4, 8]) {
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm._setScreenMode(depth, depth >= 8);
  palm._withScreen(() => palm._withObjColors(0, 1, () => palm._drawButtonFrame(20, 20, 26, 12))); // real path wraps UIObjectFrame (0); _withScreen alone now carries the IIIc purple form frame (ToDo 472)
  const t = palm._screenTarget();
  const pal = palm.screenPaletteRGB();
  const val = (x, y) => palm._getVal(t, x, y);
  const isBlack = (x, y) => { const rgb = pal[val(x, y)]; return !!rgb && rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 0; };
  const isInk = (x, y) => val(x, y) !== 0;
  // frame for bounds (20,20,26,12): fx=19, fy=19, fw=28, fh=14 (rows 19..32)
  let grayPx = 0, inkPx = 0;
  for (let y = 18; y <= 34; y++) for (let x = 18; x <= 48; x++) {
    if (!isInk(x, y)) continue;
    inkPx++;
    if (!isBlack(x, y)) grayPx++;
  }
  check(`depth ${depth}: frame ring has no gray pixel`, grayPx === 0 && inkPx > 40, `gray=${grayPx} ink=${inkPx}`);
  check(`depth ${depth}: bottom edge solid black`, isBlack(22, 32) && isBlack(32, 32) && isBlack(43, 32));
  check(`depth ${depth}: no bottom edge / shadow below the frame`, !isInk(32, 31) && !isInk(22, 33) && !isInk(32, 33) && !isInk(43, 33));
  check(`depth ${depth}: stepped corners black, corner gaps empty`,
    isBlack(20, 20) && isBlack(21, 20) && isBlack(20, 21) && !isInk(21, 21) && isBlack(44, 31) && isBlack(45, 31) && isBlack(46, 25) && !isInk(46, 31));
}

// ---------- 2. form button on a real screen, default 8bpp ----------
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  launchApp(cpu, palm, fs.readFileSync(DIR + 'MemoPad.prc'));
  run(cpu, palm, 20000000);
  const pal = palm.screenPaletteRGB();
  const val = (x, y) => cpu.mem[FB + y * 160 + x];
  const isBlack = (x, y) => { const rgb = pal[val(x, y)]; return !!rgb && rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 0; };
  // "New" button bounds (1,147,26,12) -> frame (0,146,28,14), rows 146..159
  let grayPx = 0;
  for (let y = 145; y <= 159; y++) for (let x = 0; x <= 28; x++)
    if (val(x, y) !== 0 && !isBlack(x, y)) grayPx++;
  check('memo New (8bpp): no gray pixel around the frame', grayPx === 0, 'gray=' + grayPx);
  check('memo New (8bpp): bottom edge solid black', isBlack(3, 159) && isBlack(14, 159) && isBlack(24, 159));
  check('memo New (8bpp): top edge + sides black', isBlack(14, 146) && isBlack(0, 152) && isBlack(27, 152));
}

// ---------- 3. graphical view icons + selected fill, default 8bpp ----------
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  launchApp(cpu, palm, fs.readFileSync(DIR + 'Datebook.prc'));
  run(cpu, palm, 20000000);
  const pal = palm.screenPaletteRGB();
  const val = (x, y) => cpu.mem[FB + y * 160 + x];
  const isBlack = (x, y) => { const rgb = pal[val(x, y)]; return !!rgb && rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 0; };
  // four view icons: frames (0,147,11,13) shared edges -> union x0..40, rows 147..159
  // ToDo 449: the selected icon's block is UIObjectSelectedFill
  // purple (51,0,153) measured on the IIIc ROM, not gray frame
  // shading; allow exactly that color, nothing else non-black.
  const isSelFill = (x, y) => { const rgb = pal[val(x, y)];
    return !!rgb && rgb[0] === 51 && rgb[1] === 0 && rgb[2] === 153; };
  let grayPx = 0;
  for (let y = 147; y <= 159; y++) for (let x = 0; x <= 40; x++)
    if (val(x, y) !== 0 && !isBlack(x, y) && !isSelFill(x, y)) grayPx++;
  check('date view icons (8bpp): no gray pixel in the icon frames', grayPx === 0, 'gray=' + grayPx);
  let bottomOk = true;
  for (let x = 0; x <= 40; x++) if (!isBlack(x, 159)) bottomOk = false;
  check('date view icons (8bpp): bottom frame row solid black x0..40', bottomOk);
  check('date view icons (8bpp): top frame row solid black', isBlack(5, 147) && isBlack(15, 147) && isBlack(35, 147));
}

// ---------- 4. alert button, default 8bpp ----------
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, fs.readFileSync(DIR + 'ToDo.prc'));
  run(cpu, palm, 20000000);
  const PEN = 0xFF0000;
  const tap = (x, y) => {
    cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(cpu, palm, 300000);
    cpu.mem[PEN] = 0; run(cpu, palm, 300000);
  };
  tap(54, 153); // Details... with no record selected -> "Select Item" alert
  run(cpu, palm, 1000000);
  const a = palm.alert;
  check('alert is up', !!a && a.buttons.length === 1, a && a.title);
  if (a) {
    const b = a.buttons[0];
    const pal = palm.screenPaletteRGB();
    const val = (x, y) => cpu.mem[FB + y * 160 + x];
    const isBlack = (x, y) => { const rgb = pal[val(x, y)]; return !!rgb && rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 0; };
    // frame: (b.x-1, b.y-1, b.w+2, b.h+2); bottom edge at b.y + b.h
    let grayPx = 0;
    for (let y = b.y - 2; y <= b.y + b.h + 1; y++) for (let x = b.x - 2; x <= b.x + b.w + 1; x++)
      if (val(x, y) !== 0 && !isBlack(x, y)) grayPx++;
    check('alert OK (8bpp): no gray pixel around the frame', grayPx === 0, 'gray=' + grayPx);
    check('alert OK (8bpp): bottom edge solid black', isBlack(b.x + 3, b.y + b.h) && isBlack(b.x + 16, b.y + b.h) && isBlack(b.x + b.w - 4, b.y + b.h));
    check('alert OK (8bpp): nothing under the frame', val(b.x + 16, b.y + b.h + 1) === 0);
  }
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
