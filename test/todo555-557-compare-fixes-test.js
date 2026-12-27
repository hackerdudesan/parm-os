'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDos 555-557: 2026-12-24 comparison-test fixes (internal 367,
 * rotation35 pool).
 * 555 EvtWakeup ($A12F) implemented (Lock'em up probe, 8 calls):
 *     SDK 3.5 SysEvtMgr.h `Err EvtWakeup(void)` -- a nilEvent is
 *     sent to the current app; returns errNone.
 * 556 WinCopyRectangle NULL srcWin/dstWin = current draw window
 *     (matrix composed in a full-screen offscreen and showed all
 *     black because NULL resolved to the screen).
 * 557 Pattern type selects the Paint-family source (McEcho
 *     grayPattern pads): WinSetPatternType reads the byte enum
 *     from the high byte of its word slot, the default type is
 *     blackPattern while patternData defaults all zero,
 *     WinGetPatternType ($A39B) implemented, WinSetPattern makes
 *     the type customPattern, Push/PopDrawState save the pattern. */
const { CPU68K, FB_ADDR } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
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
const SP = 0x2F0000, RECT = 0x2D0000;
function call(cpu, palm, trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 32; i++) cpu.w8(SP + i, 0);
  if (setup) setup();
  palm.traps[trap](palm);
  return cpu.d[0];
}
function rectTrap(cpu, palm, trap, x, y, w, h, diam = 0) {
  cpu.w16(RECT, x); cpu.w16(RECT + 2, y);
  cpu.w16(RECT + 4, w); cpu.w16(RECT + 6, h);
  call(cpu, palm, trap, () => { cpu.w32(SP, RECT); cpu.w16(SP + 4, diam); });
}

{ // 555: EvtWakeup queues a nilEvent and returns errNone
  const { cpu, palm } = makeOs();
  const before = palm.eventQueue.length;
  const r = call(cpu, palm, 0xA12F);
  check('555 EvtWakeup returns errNone', (r & 0xFFFF) === 0, r);
  check('555 EvtWakeup queued one event',
    palm.eventQueue.length === before + 1, palm.eventQueue.length);
  const ev = palm.eventQueue[palm.eventQueue.length - 1];
  check('555 queued event is nilEvent (eType 0)',
    ((ev[0] << 8) | ev[1]) === 0, ev[0] + ',' + ev[1]);
  check('555 implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
}

{ // 556: WinCopyRectangle NULL dstWin copies into the draw window
  const { cpu, palm } = makeOs();
  // Offscreen draw window 20x20 via WinCreateOffscreenWindow.
  const errP = SP + 0x40;
  const off = call(cpu, palm, 0xA1F7, () => {
    cpu.w16(SP, 20); cpu.w16(SP + 2, 20);
    cpu.w16(SP + 4, 0x0200); cpu.w32(SP + 6, errP);
  }) >>> 0;
  check('556 offscreen window created', off !== 0, off.toString(16));
  // Paint a fore-color block on the screen as the copy source.
  palm.foreColor = 84; palm.backColor = 0; palm.drawMode = 0;
  rectTrap(cpu, palm, 0xA389, 0, 0, 10, 10); // WinPaintRectangle
  check('556 source block painted', px(cpu, 5, 5) === 84, px(cpu, 5, 5));
  const screenWin = palm._screenWindow();
  // Switch the draw window to the offscreen, then copy
  // screen -> NULL: must land in the offscreen, not the screen.
  call(cpu, palm, 0xA1FD, () => cpu.w32(SP, off)); // WinSetDrawWindow
  cpu.w16(RECT, 0); cpu.w16(RECT + 2, 0);
  cpu.w16(RECT + 4, 10); cpu.w16(RECT + 6, 10);
  call(cpu, palm, 0xA209, () => { // WinCopyRectangle(screen, NULL, ...)
    cpu.w32(SP, screenWin); cpu.w32(SP + 4, 0); cpu.w32(SP + 8, RECT);
    cpu.w16(SP + 12, 2); cpu.w16(SP + 14, 3); cpu.w16(SP + 16, 0);
  });
  const t = palm._windowTarget(off);
  check('556 NULL dstWin landed in draw window (offscreen)',
    palm._getVal(t, 7, 8) === 84, palm._getVal(t, 7, 8));
  check('556 screen untouched by NULL-dst copy at (7,8) offset area',
    px(cpu, 7, 8) === 84 && px(cpu, 11, 12) === 0, px(cpu, 11, 12));
  // NULL srcWin reads from the draw window: erase the screen
  // block, copy NULL -> screen, the offscreen block reappears
  // shifted by the copy destination.
  palm.foreColor = 0;
  call(cpu, palm, 0xA1FD, () => cpu.w32(SP, screenWin));
  rectTrap(cpu, palm, 0xA389, 0, 0, 20, 20);
  check('556 screen erased', px(cpu, 5, 5) === 0, px(cpu, 5, 5));
  call(cpu, palm, 0xA1FD, () => cpu.w32(SP, off));
  cpu.w16(RECT, 2); cpu.w16(RECT + 2, 3);
  cpu.w16(RECT + 4, 10); cpu.w16(RECT + 6, 10);
  call(cpu, palm, 0xA209, () => { // WinCopyRectangle(NULL, screen, ...)
    cpu.w32(SP, 0); cpu.w32(SP + 4, screenWin); cpu.w32(SP + 8, RECT);
    cpu.w16(SP + 12, 40); cpu.w16(SP + 14, 50); cpu.w16(SP + 16, 0);
  });
  check('556 NULL srcWin read from draw window (offscreen)',
    px(cpu, 45, 55) === 84, px(cpu, 45, 55));
}

{ // 557: pattern type is the Paint source; byte enum high byte
  const { cpu, palm } = makeOs();
  palm.foreColor = 84; palm.backColor = 0; palm.drawMode = 0;
  check('557 default patternType blackPattern', palm.patternType === 0);
  check('557 default patternData all zero',
    [...palm.pattern].every(b => b === 0));
  check('557 WinGetPatternType default',
    call(cpu, palm, 0xA39B) === 0);
  // McEcho passes grayPattern as word 0x0200.
  call(cpu, palm, 0xA39C, () => cpu.w16(SP, 0x0200)); // WinSetPatternType
  check('557 grayPattern read from high byte', palm.patternType === 2,
    palm.patternType);
  check('557 WinGetPatternType gray',
    call(cpu, palm, 0xA39B) === 2);
  rectTrap(cpu, palm, 0xA389, 10, 10, 16, 12); // WinPaintRectangle
  let fore = 0, back = 0;
  for (let y = 10; y < 22; y++) for (let x = 10; x < 26; x++) {
    if (px(cpu, x, y) === 84) fore++; else if (px(cpu, x, y) === 0) back++;
  }
  check('557 grayPattern paint is half fore / half back',
    fore === 96 && back === 96, fore + '/' + back);
  // whitePattern paints solid back; blackPattern solid fore.
  call(cpu, palm, 0xA39C, () => cpu.w16(SP, 0x0100));
  rectTrap(cpu, palm, 0xA389, 40, 10, 8, 8);
  check('557 whitePattern paint is back', px(cpu, 44, 14) === 0);
  call(cpu, palm, 0xA39C, () => cpu.w16(SP, 0x0000));
  rectTrap(cpu, palm, 0xA389, 40, 10, 8, 8);
  check('557 blackPattern paint is fore', px(cpu, 44, 14) === 84);
  // WinSetPattern installs custom bytes and type customPattern.
  const patP = SP + 0x80;
  for (let i = 0; i < 8; i++) cpu.w8(patP + i, 0xF0);
  call(cpu, palm, 0xA224, () => cpu.w32(SP, patP)); // WinSetPattern
  check('557 WinSetPattern type custom', palm.patternType === 3);
  rectTrap(cpu, palm, 0xA389, 64, 16, 8, 8);
  check('557 custom pattern left half fore', px(cpu, 65, 17) === 84);
  check('557 custom pattern right half back', px(cpu, 69, 17) === 0);
  // Push/PopDrawState save and restore the pattern.
  call(cpu, palm, 0xA395); // WinPushDrawState
  call(cpu, palm, 0xA39C, () => cpu.w16(SP, 0x0200));
  check('557 pattern changed after push', palm.patternType === 2);
  call(cpu, palm, 0xA396); // WinPopDrawState
  check('557 pattern restored after pop', palm.patternType === 3,
    palm.patternType);
  // WinFillRectangle still reads patternData: after
  // WinSetPatternType(gray) the bytes are the checkerboard.
  const os2 = makeOs();
  os2.palm.foreColor = 84; os2.palm.backColor = 0;
  call(os2.cpu, os2.palm, 0xA39C, () => os2.cpu.w16(SP, 0x0200));
  rectTrap(os2.cpu, os2.palm, 0xA229, 10, 10, 16, 12); // WinFillRectangle
  let f2 = 0;
  for (let y = 10; y < 22; y++) for (let x = 10; x < 26; x++)
    if (px(os2.cpu, x, y) === 84) f2++;
  check('557 fill rect gray checkerboard', f2 === 96, f2);
}

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
