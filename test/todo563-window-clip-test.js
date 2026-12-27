'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDo 563: guest Win* drawing is clipped to the draw window's
 * bounds (its clippingBounds, SDK 3.5 Window.h WindowType),
 * intersected with any WinSetClip rectangle.
 *
 * Measured on CChess (Chinese Chess, rotation35 comparison test,
 * internal 367): the About dialog is form 1100, bounds
 * (2,2,156,156), dialogFrame outset 2px. The app composes a
 * 160x105 bitmap in an offscreen window and WinCopyRectangles it
 * into the form window at window-relative (0,16). Parm clipped
 * only to the destination target -- the whole screen for a form
 * window -- so the excess columns painted over the purple dialog
 * frame at x=158,159, y=18..122 (210 px). The ROM reference
 * clips at the form bounds and keeps the frame. WinGetClip
 * already reported the form bounds; the painters ignored them.
 *
 * Fix: while a guest Win* drawing trap runs (_guestDrawDepth),
 * _pxVal/_px/_invertPx and the rect/bitmap fast paths clip to
 * the draw window's bounds; WinCopyRectangle clips to the
 * DESTINATION window's bounds intersected with its WinSetClip
 * rect. OS-internal drawing (dialog frame outset, menus, alerts)
 * does not go through those traps and stays unclipped.
 * Official prototypes (SDK 3.5 Window.h):
 *   void WinCopyRectangle(WinHandle srcWin, WinHandle dstWin,
 *     const RectangleType *srcRect, Coord destX, Coord destY,
 *     WinDrawOperation mode)
 *   void WinDrawBitmap(BitmapPtr bitmapP, Coord x, Coord y)
 *   void WinSetClip(const RectangleType *rP)
 *   void WinResetClip(void)
 * Trap count unchanged (742). */
const fs = require('fs');
const path = require('path');
const { CPU68K, FB_ADDR } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const SYS = new Uint8Array(fs.readFileSync(
  path.join(__dirname, '../bundleApp/System.prc')));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  return { cpu, palm };
}
const px = (cpu, x, y) => cpu.mem[FB_ADDR + y * 160 + x];
const SP = 0x2F0000, RECT = 0x2D0000, FORM = 0x2E0000;
// Dispatch through _dispatchHle so the guest-draw clip arms,
// exactly as a guest A-line trap does.
function call(cpu, palm, trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 32; i++) cpu.w8(SP + i, 0);
  if (setup) setup();
  palm._dispatchHle(trap);
  return cpu.d[0];
}
function setRect(cpu, x, y, w, h) {
  cpu.w16(RECT, x & 0xFFFF); cpu.w16(RECT + 2, y & 0xFFFF);
  cpu.w16(RECT + 4, w); cpu.w16(RECT + 6, h);
}
// A dialog form window like CChess's About: bounds (2,2,156,156).
function dialogOs() {
  const { cpu, palm } = makeOs();
  palm.formsByPtr.set(FORM, {
    id: 1100, ptr: FORM, bounds: { x: 2, y: 2, w: 156, h: 156 },
    modal: true, frameType: 0x0302, objects: [],
  });
  palm.drawWinPtr = FORM;
  palm.foreColor = 84; palm.backColor = 0; palm.drawMode = 0;
  return { cpu, palm };
}

{ // WinPaintRectangle spilling past every side clips to the bounds
  const { cpu, palm } = dialogOs();
  setRect(cpu, -10, -10, 200, 200); // window-relative, oversized
  call(cpu, palm, 0xA389, () => { cpu.w32(SP, RECT); cpu.w16(SP + 4, 0); });
  check('563 paint inside bounds (2,2)', px(cpu, 2, 2) === 84, px(cpu, 2, 2));
  check('563 paint inside bounds (157,157)', px(cpu, 157, 157) === 84, px(cpu, 157, 157));
  check('563 left frame outset untouched (0,60)', px(cpu, 0, 60) === 0, px(cpu, 0, 60));
  check('563 left frame outset untouched (1,60)', px(cpu, 1, 60) === 0, px(cpu, 1, 60));
  check('563 right frame outset untouched (158,60)', px(cpu, 158, 60) === 0, px(cpu, 158, 60));
  check('563 right frame outset untouched (159,60)', px(cpu, 159, 60) === 0, px(cpu, 159, 60));
  check('563 top frame outset untouched (60,0)', px(cpu, 60, 0) === 0, px(cpu, 60, 0));
  check('563 bottom frame outset untouched (60,159)', px(cpu, 60, 159) === 0, px(cpu, 60, 159));
  check('563 guest depth unwound', palm._guestDrawDepth === 0, palm._guestDrawDepth);
}

{ // WinDrawBitmap (8bpp fast path) clips at the right bound
  const { cpu, palm } = dialogOs();
  const BMP = 0x2C0000;
  cpu.w16(BMP, 10); cpu.w16(BMP + 2, 10); cpu.w16(BMP + 4, 10);
  cpu.w16(BMP + 6, 0); cpu.w8(BMP + 8, 8); cpu.w8(BMP + 9, 0);
  for (let i = 0; i < 100; i++) cpu.w8(BMP + 16 + i, 84);
  // Window-relative (150,10) = absolute x 152..161; bound ends 157.
  call(cpu, palm, 0xA226, () => {
    cpu.w32(SP, BMP); cpu.w16(SP + 4, 150); cpu.w16(SP + 6, 10);
  });
  check('563 bitmap inside bound (157,15)', px(cpu, 157, 15) === 84, px(cpu, 157, 15));
  check('563 bitmap clipped at frame (158,15)', px(cpu, 158, 15) === 0, px(cpu, 158, 15));
  check('563 bitmap clipped at frame (159,15)', px(cpu, 159, 15) === 0, px(cpu, 159, 15));
}

{ // WinCopyRectangle into the form window (the CChess mechanism)
  const { cpu, palm } = dialogOs();
  const errP = SP + 0x40;
  const off = call(cpu, palm, 0xA1F7, () => { // WinCreateOffscreenWindow 20x20
    cpu.w16(SP, 20); cpu.w16(SP + 2, 20);
    cpu.w16(SP + 4, 0x0200); cpu.w32(SP + 6, errP);
  }) >>> 0;
  check('563 offscreen created', off !== 0, off.toString(16));
  call(cpu, palm, 0xA1FD, () => cpu.w32(SP, off)); // WinSetDrawWindow
  setRect(cpu, 0, 0, 20, 20);
  call(cpu, palm, 0xA389, () => { cpu.w32(SP, RECT); cpu.w16(SP + 4, 0); });
  palm.drawWinPtr = FORM;
  palm.drawTarget = palm._screenTarget();
  setRect(cpu, 0, 0, 20, 20);
  // dest window-relative (150,16) = absolute x 152..171, y 18..37.
  call(cpu, palm, 0xA209, () => {
    cpu.w32(SP, off); cpu.w32(SP + 4, FORM); cpu.w32(SP + 8, RECT);
    cpu.w16(SP + 12, 150); cpu.w16(SP + 14, 16); cpu.w16(SP + 16, 0);
  });
  check('563 copy inside bound (157,20)', px(cpu, 157, 20) === 84, px(cpu, 157, 20));
  check('563 copy clipped at frame (158,20)', px(cpu, 158, 20) === 0, px(cpu, 158, 20));
  check('563 copy clipped at frame (159,20)', px(cpu, 159, 20) === 0, px(cpu, 159, 20));
  // A WinSetClip rect on the destination narrows the copy further.
  palm.clipRect = { x: 10, y: 10, w: 10, h: 10 }; // absolute, dst is draw window
  setRect(cpu, 0, 0, 20, 20);
  call(cpu, palm, 0xA209, () => {
    cpu.w32(SP, off); cpu.w32(SP + 4, FORM); cpu.w32(SP + 8, RECT);
    cpu.w16(SP + 12, 0); cpu.w16(SP + 14, 0); cpu.w16(SP + 16, 0);
  });
  check('563 copy inside WinSetClip (15,15)', px(cpu, 15, 15) === 84, px(cpu, 15, 15));
  check('563 copy outside WinSetClip untouched (25,15)', px(cpu, 25, 15) === 0, px(cpu, 25, 15));
  palm.clipRect = null;
}

{ // OS-internal drawing stays unclipped: the dialog frame outset
  const { cpu, palm } = dialogOs();
  palm._drawDialogFrame(palm.formsByPtr.get(FORM));
  check('563 OS dialog frame paints outset (0,60)', px(cpu, 0, 60) === 84, px(cpu, 0, 60));
  check('563 OS dialog frame paints outset (159,60)', px(cpu, 159, 60) === 84, px(cpu, 159, 60));
  // Full-screen form: guest drawing reaches the corners.
  palm.formsByPtr.set(FORM, {
    id: 1000, ptr: FORM, bounds: { x: 0, y: 0, w: 160, h: 160 }, objects: [],
  });
  setRect(cpu, 150, 150, 20, 20);
  call(cpu, palm, 0xA389, () => { cpu.w32(SP, RECT); cpu.w16(SP + 4, 0); });
  check('563 full-screen form corner painted (159,159)', px(cpu, 159, 159) === 84, px(cpu, 159, 159));
  check('563 trap count unchanged matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
}

{ // CChess integration: About dialog frame survives the blit
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm._setScreenMode(8, true);
  launchApp(cpu, palm,
    new Uint8Array(fs.readFileSync(path.join(__dirname, '../testapp/CChess.prc'))),
    { systemBytes: SYS });
  let done = 0, idle = 0;
  while (done < 4000000 && !cpu.error && !palm.appExited) {
    for (let i = 0; i < 50000; i++) {
      try { cpu.step(); } catch (e) { if (!cpu.error) cpu.error = e.message; break; }
      if (cpu.halted || palm.appExited) break;
    }
    done += 50000;
    if (cpu.suspended) { if (++idle >= 3) break; } else idle = 0;
  }
  check('563 CChess About form up', palm.activeForm && palm.activeForm.id === 1100,
    palm.activeForm && palm.activeForm.id);
  const t = palm._screenTarget();
  const at = (x, y) => cpu.mem[t.base + y * t.rowBytes + x];
  check('563 CChess right frame = left frame (158,60)',
    at(158, 60) === at(0, 60), at(158, 60) + ' vs ' + at(0, 60));
  check('563 CChess right frame = left frame (159,122)',
    at(159, 122) === at(1, 122), at(159, 122) + ' vs ' + at(1, 122));
  check('563 CChess bitmap still inside (157,60) differs from frame',
    at(157, 60) !== at(158, 60), at(157, 60) + ' vs ' + at(158, 60));
}

console.log(fails ? ('FAILURES ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
