'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDos 297-302 (internal 295 pre-test):
 *  297 $A315 PrgHandleEvent (Note Studio)
 *  298 $A366 PrgStartDialog (Note Studio)
 *  299 $A388 WinPaintLine (DualDate)
 *  300 $A212 WinClipRectangle (TimeBoard color, startup probe)
 *  301 $A0B7 SysLibInstall (MegaMemo2, startup probe)
 *  302 $A0B9 SysLibTblEntry (MegaMemo2, startup probe)
 * Same-kind lifecycle companions implemented with 297/298:
 *  $A313 PrgStopDialog, $A314 PrgUpdateDialog.
 *
 * Official prototypes verified before implementation against
 * the Palm OS SDK Reference (Progress Manager / Window) and the
 * SDK 3.5 headers (Progress.h / Window.h / SystemMgr.h):
 *   ProgressPtr PrgStartDialog(Char *title,
 *     PrgCallbackFunc textCallback, void *userDataP)
 *   Boolean PrgHandleEvent(ProgressPtr prgP, EventType *eventP)
 *   void PrgUpdateDialog(ProgressPtr prgP, UInt16 err,
 *     UInt16 stage, Char *messageP, Boolean updateNow)
 *   void PrgStopDialog(ProgressPtr prgP, Boolean force)
 *   Boolean (*PrgCallbackFunc)(PrgCallbackDataPtr cbP)
 *   void WinPaintLine(Coord x1, Coord y1, Coord x2, Coord y2)
 *   void WinClipRectangle(RectangleType *rP)
 *   Err SysLibInstall(SysLibEntryProcPtr libraryP,
 *     UInt16 *refNumP)
 *   SysLibTblEntryPtr SysLibTblEntry(UInt16 refNum)
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { assembleWithSymbols } = require('../asm68k.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install(); // A-line dispatch, incl. the callback sentinel
const SP = 0x80000; // above the ToDo 315 stack floor (0x8000): guest callbacks push below SP
const PEN = 0xFF0000;
const REC = 0x6000; // callback recordings
const TITLE = 0x9100;
const MSG = 0x9200;
const EVBUF = 0x9300;
const RECT = 0x9400;
const REF = 0x9500;

function call(trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 64; i++) cpu.w8(SP + i, 0);
  if (setup) setup();
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
function setStr(addr, s) {
  for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i));
  cpu.w8(addr + s.length, 0);
}
const px = (x, y) => palm._getVal(palm._screenTarget(), x, y);

for (const [trap, name] of [
  [0xA315, 'PrgHandleEvent'], [0xA366, 'PrgStartDialog'],
  [0xA313, 'PrgStopDialog'], [0xA314, 'PrgUpdateDialog'],
  [0xA388, 'WinPaintLine'], [0xA212, 'WinClipRectangle'],
  [0xA0B7, 'SysLibInstall'], [0xA0B9, 'SysLibTblEntry'],
]) {
  check(name + ' trap is implemented and named',
    typeof palm.traps[trap] === 'function' && trapName(trap) === name,
    trapName(trap));
}
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

// Guest text callback: records stage/error/bits/message[0]/
// userDataP and call count, writes "S<stage>" into textP,
// sets bitmapId, returns true. A second callback returns false.
const cbSrc = `
        .org $10000
cb:
        movea.l 4(sp), a0
        addq.w  #1, $6000
        move.w  (a0), $6002
        move.w  16(a0), $6004
        move.w  20(a0), $6006
        movea.l 12(a0), a1
        move.b  (a1), $6008
        move.l  28(a0), $600A
        move.w  8(a0), $600E
        movea.l 4(a0), a1
        move.b  #$53, (a1)+
        move.w  (a0), d0
        addi.w  #$30, d0
        move.b  d0, (a1)+
        move.b  #0, (a1)
        move.w  #1234, 18(a0)
        moveq   #1, d0
        rts
cbFalse:
        addq.w  #1, $6010
        moveq   #0, d0
        rts
`;
const { bytes: cbBytes, symbols } = assembleWithSymbols(cbSrc);
for (let i = 0; i < cbBytes.length; i++) cpu.w8(i, cbBytes[i]);
const CB = symbols.get('cb');
const CB_FALSE = symbols.get('cbFalse');
check('guest callbacks assembled', CB === 0x10000 && CB_FALSE > CB);

// ---------- 298/297: PrgStartDialog / PrgHandleEvent ----------
let prg = 0;
{
  // Mark the screen so save/restore is observable.
  palm._fillRectV(0, 0, 160, 160, 77);
  setStr(TITLE, 'Working');
  prg = call(0xA366, () => {
    cpu.w32(SP, TITLE); cpu.w32(SP + 4, CB); cpu.w32(SP + 8, 0x12345678);
  });
  check('PrgStartDialog returns a progress structure', prg !== 0, '0x' + prg.toString(16));
  check('initial stage-0 callback ran once with userDataP',
    cpu.r16(REC) === 1 && cpu.r16(REC + 2) === 0 &&
    (cpu.r32(REC + 0xA) >>> 0) === 0x12345678,
    cpu.r16(REC) + '/' + cpu.r16(REC + 2));
  check('callback saw textChanged default and a text buffer',
    (cpu.r16(REC + 6) & 0x2000) !== 0 && cpu.r16(REC + 0xE) > 0,
    'bits=0x' + cpu.r16(REC + 6).toString(16));
  const st = palm.prgDialogs.get(prg);
  check('dialog text comes from the callback', st && st.text === 'S0', st && st.text);
  check('bitmapId from the callback is kept', st && st.bitmapId === 1234);
  check('dialog is painted over the saved screen',
    px(80, 50) !== 77 && px(2, 2) === 77);
  check('PrgUserCancel field starts at 0', cpu.r16(prg) === 0);

  // Update with updateNow=false: pending until PrgHandleEvent.
  setStr(MSG, 'Hello');
  call(0xA314, () => {
    cpu.w32(SP, prg); cpu.w16(SP + 4, 0); cpu.w16(SP + 6, 2);
    cpu.w32(SP + 8, MSG); cpu.w8(SP + 12, 0);
  });
  check('deferred update does not call the callback yet',
    cpu.r16(REC) === 1 && st.updatePending === true);
  // nilEvent through PrgHandleEvent applies the pending update.
  for (let i = 0; i < 24; i++) cpu.w8(EVBUF + i, 0);
  let ret = call(0xA315, () => { cpu.w32(SP, prg); cpu.w32(SP + 4, EVBUF); });
  check('PrgHandleEvent applies pending update (stage/message)',
    cpu.r16(REC) === 2 && cpu.r16(REC + 2) === 2 &&
    cpu.r8(REC + 8) === 0x48 && st.text === 'S2',
    cpu.r16(REC) + '/' + st.text);
  check('nilEvent itself is not consumed', ret === 0, ret);
  // Same parameters again: documented no second callback.
  call(0xA314, () => {
    cpu.w32(SP, prg); cpu.w16(SP + 4, 0); cpu.w16(SP + 6, 2);
    cpu.w32(SP + 8, MSG); cpu.w8(SP + 12, 0x100 >> 8);
  });
  check('unchanged update parameters skip the callback',
    cpu.r16(REC) === 2, cpu.r16(REC));
  // NULL event forces an immediate callback + update.
  ret = call(0xA315, () => { cpu.w32(SP, prg); cpu.w32(SP + 4, 0); });
  check('NULL event forces callback and returns true',
    ret === 1 && cpu.r16(REC) === 3, ret + '/' + cpu.r16(REC));
  // appStopEvent is prevented.
  cpu.w16(EVBUF, 22);
  ret = call(0xA315, () => { cpu.w32(SP, prg); cpu.w32(SP + 4, EVBUF); });
  check('appStopEvent is handled/prevented', ret === 1, ret);
  // Hard key is swallowed (no switch/appStop while progress up).
  cpu.w16(EVBUF, 4); cpu.w16(EVBUF + 8, 0x0204);
  ret = call(0xA315, () => { cpu.w32(SP, prg); cpu.w32(SP + 4, EVBUF); });
  check('hard key is swallowed', ret === 1, ret);
  // Page down toggles showDetails into the callback.
  cpu.w16(EVBUF + 8, 0x0C);
  ret = call(0xA315, () => { cpu.w32(SP, prg); cpu.w32(SP + 4, EVBUF); });
  check('page-down sets showDetails for the callback',
    ret === 1 && (cpu.r16(REC + 6) & 0x4000) !== 0,
    'bits=0x' + cpu.r16(REC + 6).toString(16));
  cpu.w16(EVBUF + 8, 0x0B);
  call(0xA315, () => { cpu.w32(SP, prg); cpu.w32(SP + 4, EVBUF); });

  // Tap Cancel: penDown/penUp inside the button.
  const btn = st.button;
  const cx = btn.x + (btn.w >> 1), cy = btn.y + (btn.h >> 1);
  cpu.w16(EVBUF, 1); cpu.w16(EVBUF + 4, cx); cpu.w16(EVBUF + 6, cy);
  ret = call(0xA315, () => { cpu.w32(SP, prg); cpu.w32(SP + 4, EVBUF); });
  check('penDown on Cancel is handled and presses it',
    ret === 1 && st.pressed === true);
  cpu.w16(EVBUF, 2);
  const before = cpu.r16(REC);
  ret = call(0xA315, () => { cpu.w32(SP, prg); cpu.w32(SP + 4, EVBUF); });
  check('penUp on Cancel sets the cancel field (PrgUserCancel)',
    ret === 1 && cpu.r16(prg) === 1 && st.cancel === 1);
  check('callback is told canceled=true',
    cpu.r16(REC) === before + 1 && (cpu.r16(REC + 6) & 0x8000) !== 0,
    'bits=0x' + cpu.r16(REC + 6).toString(16));
  // Pen outside the dialog is not consumed.
  cpu.w16(EVBUF, 1); cpu.w16(EVBUF + 4, 2); cpu.w16(EVBUF + 6, 2);
  ret = call(0xA315, () => { cpu.w32(SP, prg); cpu.w32(SP + 4, EVBUF); });
  check('penDown outside the dialog is not consumed', ret === 0, ret);

  // Stop (no error): screen restored, structure released.
  call(0xA313, () => { cpu.w32(SP, prg); cpu.w8(SP + 4, 0); });
  check('PrgStopDialog restores the saved screen',
    px(80, 50) === 77 && px(2, 2) === 77);
  check('PrgStopDialog releases the dialog',
    !palm.prgDialogs.has(prg));
  ret = call(0xA315, () => { cpu.w32(SP, prg); cpu.w32(SP + 4, 0); });
  check('PrgHandleEvent on a stopped dialog returns false', ret === 0, ret);
  ret = call(0xA315, () => { cpu.w32(SP, 0); cpu.w32(SP + 4, 0); });
  check('PrgHandleEvent(NULL, NULL) returns false', ret === 0, ret);
}
{
  // Error mode: OK button, PrgStopDialog(false) waits for it.
  palm._fillRectV(0, 0, 160, 160, 55);
  setStr(TITLE, 'Failed');
  const p2 = call(0xA366, () => {
    cpu.w32(SP, TITLE); cpu.w32(SP + 4, CB); cpu.w32(SP + 8, 0);
  });
  setStr(MSG, 'Boom');
  call(0xA314, () => {
    cpu.w32(SP, p2); cpu.w16(SP + 4, 0x1234); cpu.w16(SP + 6, 9);
    cpu.w32(SP + 8, MSG); cpu.w8(SP + 12, 1);
  });
  const st2 = palm.prgDialogs.get(p2);
  check('error update reaches the callback',
    cpu.r16(REC + 4) === 0x1234 && cpu.r16(REC + 2) === 9);
  cpu.w8(PEN, 0);
  call(0xA313, () => { cpu.w32(SP, p2); cpu.w8(SP + 4, 0); });
  check('PrgStopDialog(false) waits on an unconfirmed error',
    cpu.suspended === true && palm.prgDialogs.has(p2));
  // Tap OK through the modal poller.
  const btn = st2.button;
  const cx = btn.x + (btn.w >> 1), cy = btn.y + (btn.h >> 1);
  cpu.w8(PEN, 1); cpu.w16(PEN + 2, cx); cpu.w16(PEN + 4, cy);
  palm._pollPrgStop();
  cpu.w8(PEN, 0);
  palm._pollPrgStop();
  check('OK tap confirms and resumes', st2.confirmed === true && cpu.suspended === false);
  call(0xA313, () => { cpu.w32(SP, p2); cpu.w8(SP + 4, 0); });
  check('confirmed error dialog stops and restores',
    !palm.prgDialogs.has(p2) && px(80, 50) === 55);
}
{
  // force=true removes an error dialog immediately; a callback
  // returning false falls back to the message text.
  setStr(TITLE, 'X');
  const p3 = call(0xA366, () => {
    cpu.w32(SP, TITLE); cpu.w32(SP + 4, CB_FALSE); cpu.w32(SP + 8, 0);
  });
  setStr(MSG, 'Fallback');
  call(0xA314, () => {
    cpu.w32(SP, p3); cpu.w16(SP + 4, 7); cpu.w16(SP + 6, 1);
    cpu.w32(SP + 8, MSG); cpu.w8(SP + 12, 1);
  });
  const st3 = palm.prgDialogs.get(p3);
  check('callback returning false uses the message text',
    st3.text === 'Fallback', st3.text);
  call(0xA313, () => { cpu.w32(SP, p3); cpu.w8(SP + 4, 1); });
  check('PrgStopDialog(true) forces error dialog removal',
    !palm.prgDialogs.has(p3) && cpu.suspended === false);
  // NULL title / NULL callback still produce a dialog.
  const p4 = call(0xA366, () => {
    cpu.w32(SP, 0); cpu.w32(SP + 4, 0); cpu.w32(SP + 8, 0);
  });
  check('NULL title/callback dialog starts', p4 !== 0 && palm.prgDialogs.has(p4));
  call(0xA313, () => { cpu.w32(SP, p4); cpu.w8(SP + 4, 1); });
  check('NULL-callback dialog stops', !palm.prgDialogs.has(p4));
}

// ---------- 299: WinPaintLine ----------
{
  const setByte = (trap, v) => call(trap, () => cpu.w8(SP, v));
  const line = (x1, y1, x2, y2) => call(0xA388, () => {
    cpu.w16(SP, x1); cpu.w16(SP + 2, y1);
    cpu.w16(SP + 4, x2); cpu.w16(SP + 6, y2);
  });
  setByte(0xA398, 10); // fore
  setByte(0xA399, 20); // back
  const modes = [
    [0, 'winPaint paints fore', 30, 10],
    [1, 'winErase paints back', 30, 20],
    [2, 'winMask leaves destination', 30, 30],
    [4, 'winOverlay paints fore', 30, 10],
    [5, 'winPaintInverse paints back', 30, 20],
  ];
  modes.forEach(([mode, name, preset, want], i) => {
    const y = 10 + i * 4;
    palm._fillRectV(10, y, 21, 1, preset);
    setByte(0xA397, mode);
    line(10, y, 30, y);
    let ok = true;
    for (let x = 10; x <= 30; x++) if (px(x, y) !== want) ok = false;
    check(name + ' pixel-exact', ok && px(9, y) !== want || px(9, y) === preset,
      'px=' + px(20, y));
  });
  // winInvert XORs each pixel.
  palm._fillRectV(10, 40, 21, 1, 0x0F);
  setByte(0xA397, 3);
  line(10, 40, 30, 40);
  check('winInvert XORs the destination', px(10, 40) === 0xF0 && px(30, 40) === 0xF0,
    px(10, 40).toString(16));
  // winSwap exchanges fore/back, leaves other colors.
  palm._fillRectV(10, 44, 7, 1, 10);
  palm._fillRectV(17, 44, 7, 1, 20);
  palm._fillRectV(24, 44, 7, 1, 30);
  setByte(0xA397, 6);
  line(10, 44, 30, 44);
  check('winSwap exchanges fore/back only',
    px(12, 44) === 20 && px(20, 44) === 10 && px(27, 44) === 30,
    [px(12, 44), px(20, 44), px(27, 44)].join('/'));
  // Diagonal Bresenham walk, endpoints included.
  palm._fillRectV(40, 40, 20, 20, 0);
  setByte(0xA397, 0);
  line(40, 40, 49, 49);
  let diag = true;
  for (let i = 0; i < 10; i++) if (px(40 + i, 40 + i) !== 10) diag = false;
  check('diagonal line paints every step', diag && px(41, 40) === 0);
  // Clip rect limits the line.
  palm._fillRectV(50, 65, 40, 1, 0);
  palm.clipRect = { x: 60, y: 60, w: 10, h: 10 };
  line(50, 65, 90, 65);
  check('clip rect limits WinPaintLine',
    px(59, 65) === 0 && px(60, 65) === 10 && px(69, 65) === 10 && px(70, 65) === 0);
  palm.clipRect = null;
  // Single point and reversed direction.
  palm._fillRectV(100, 100, 3, 3, 0);
  line(101, 101, 101, 101);
  check('single-point line paints one pixel',
    px(101, 101) === 10 && px(100, 100) === 0);
  setByte(0xA397, 0);
}

// ---------- 300: WinClipRectangle ----------
{
  const clipRectCall = (r) => {
    if (r) {
      cpu.w16(RECT, r.x); cpu.w16(RECT + 2, r.y);
      cpu.w16(RECT + 4, r.w); cpu.w16(RECT + 6, r.h);
    }
    call(0xA212, () => cpu.w32(SP, r ? RECT : 0));
    return {
      x: palm.s16(RECT), y: palm.s16(RECT + 2),
      w: palm.s16(RECT + 4), h: palm.s16(RECT + 6),
    };
  };
  palm.clipRect = { x: 20, y: 30, w: 50, h: 40 };
  let r = clipRectCall({ x: 0, y: 0, w: 100, h: 100 });
  check('rectangle is intersected with the clip region',
    r.x === 20 && r.y === 30 && r.w === 50 && r.h === 40, JSON.stringify(r));
  r = clipRectCall({ x: 25, y: 35, w: 10, h: 10 });
  check('rectangle inside the clip region is unchanged',
    r.x === 25 && r.y === 35 && r.w === 10 && r.h === 10, JSON.stringify(r));
  r = clipRectCall({ x: 60, y: 60, w: 30, h: 30 });
  check('partial overlap is trimmed',
    r.x === 60 && r.y === 60 && r.w === 10 && r.h === 10, JSON.stringify(r));
  r = clipRectCall({ x: 100, y: 100, w: 10, h: 10 });
  check('disjoint rectangle becomes zero-extent',
    r.w === 0 && r.h === 0, JSON.stringify(r));
  r = clipRectCall({ x: -10, y: -10, w: 40, h: 50 });
  check('negative origin is clipped',
    r.x === 20 && r.y === 30 && r.w === 10 && r.h === 10, JSON.stringify(r));
  check('clipping region itself is unchanged',
    palm.clipRect.x === 20 && palm.clipRect.w === 50);
  clipRectCall(null);
  check('NULL rectangle is a no-op', palm.clipRect.w === 50);
  palm.clipRect = null;
  r = clipRectCall({ x: -5, y: -5, w: 200, h: 200 });
  check('no clip set: clipped to the draw target',
    r.x === 0 && r.y === 0 && r.w === 160 && r.h === 160, JSON.stringify(r));
}

// ---------- 301/302: SysLibInstall / SysLibTblEntry ----------
{
  cpu.w16(REF, 0x1234);
  let ret = call(0xA0B7, () => { cpu.w32(SP, CB); cpu.w32(SP + 4, REF); });
  check('SysLibInstall honestly fails (sysErrNoFreeLibSlots)',
    ret === 0x0509, '0x' + ret.toString(16));
  check('SysLibInstall writes sysInvalidRefNum',
    cpu.r16(REF) === 0xFFFF, '0x' + cpu.r16(REF).toString(16));
  ret = call(0xA0B7, () => { cpu.w32(SP, 0); cpu.w32(SP + 4, 0); });
  check('SysLibInstall(NULL, NULL) fails without writing', ret === 0x0509);
  for (const refNum of [0, 1, 5, 0xFFFF]) {
    ret = call(0xA0B9, () => cpu.w16(SP, refNum));
    check('SysLibTblEntry(' + refNum + ') returns NULL', ret === 0, ret);
  }
  // ToDo 312: shared libraries are unsupported; SysLibLoad and
  // SysLibFind report sysErrLibNotFound (0x050A), not
  // sysErrNoFreeLibSlots (0x0509), and write sysInvalidRefNum.
  // SysLibLoad(UInt32 libType, UInt32 libCreator, UInt16 *refNumP)
  cpu.w16(REF, 0x1234);
  ret = call(0xA2AC, () => {
    cpu.w32(SP, 0x6C696272); cpu.w32(SP + 4, 0x4D617468);
    cpu.w32(SP + 8, REF);
  });
  check('SysLibLoad returns sysErrLibNotFound',
    ret === 0x050A, '0x' + ret.toString(16));
  check('SysLibLoad writes sysInvalidRefNum',
    cpu.r16(REF) === 0xFFFF, '0x' + cpu.r16(REF).toString(16));
  ret = call(0xA2AC, () => {
    cpu.w32(SP, 0x6C696272); cpu.w32(SP + 4, 0x4D617468);
    cpu.w32(SP + 8, 0);
  });
  check('SysLibLoad with NULL refNumP fails without writing',
    ret === 0x050A, '0x' + ret.toString(16));
  // SysLibFind(const Char *nameP, UInt16 *refNumP)
  setStr(TITLE, 'MathLib');
  cpu.w16(REF, 0x1234);
  ret = call(0xA0BA, () => { cpu.w32(SP, TITLE); cpu.w32(SP + 4, REF); });
  check('SysLibFind returns sysErrLibNotFound',
    ret === 0x050A, '0x' + ret.toString(16));
  check('SysLibFind writes sysInvalidRefNum',
    cpu.r16(REF) === 0xFFFF, '0x' + cpu.r16(REF).toString(16));
  ret = call(0xA0BA, () => { cpu.w32(SP, TITLE); cpu.w32(SP + 4, 0); });
  check('SysLibFind with NULL refNumP fails without writing',
    ret === 0x050A, '0x' + ret.toString(16));
  // Same-kind audit: SysLibRemove of a never-installed refNum.
  ret = call(0xA0B8, () => cpu.w16(SP, 1));
  check('SysLibRemove returns sysErrLibNotFound',
    ret === 0x050A, '0x' + ret.toString(16));
}

console.log(fails === 0 ? 'ALL PASS' : ('FAILURES: ' + fails));
process.exit(fails ? 1 : 0);
