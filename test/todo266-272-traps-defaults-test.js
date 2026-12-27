'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDos 266-272 (internal 288 pre-test):
 *  266 $A1F9 WinInitializeWindow / 267 $A1FA WinAddWindow
 *      (Robot Attack! called each 3,380 times in the monkey run;
 *      同種横展開: $A1FB WinRemoveWindow)
 *  268 $A07D DmFindSortPositionV10 (Robot Attack! 34 times)
 *  269 $A2E1 SysGraffitiReferenceDialog
 *  270 $A2E2 SysKeyboardDialog
 *      (同種横展開: $A0B3 SysKeyboardDialogV10)
 *  271 $A3E3 BmpColortableSize (ToDo PLUS 3 times)
 *  272 factory defaults: Language Japanese, time zone UTC+09:00
 *      (prefTimeZone = -540 minutes west of GMT); a stored
 *      sysPrefs image is honoured verbatim, never overwritten.
 *
 * Documented prototypes (SDK 3.5 headers in ~/workspace/sdk-ref,
 * verified before implementing, per the user's API-doc rule):
 *   void WinInitializeWindow(WinHandle winHandle)   Window.h
 *   void WinAddWindow(WinHandle winHandle)          Window.h
 *   void WinRemoveWindow(WinHandle winHandle)       Window.h
 *   UInt16 DmFindSortPositionV10(DmOpenRef dbP, void *newRecord,
 *          DmComparF *compar, Int16 other)          DataMgr.h
 *   UInt16 BmpColortableSize(BitmapType *bitmapP)   Bitmap.h
 * CoreTraps.h (3.5): sysTrapWinInitializeWindow 0xA1F9,
 * sysTrapWinAddWindow 0xA1FA, sysTrapWinRemoveWindow 0xA1FB,
 * sysTrapDmFindSortPositionV10 0xA07D,
 * sysTrapSysGraffitiReferenceDialog 0xA2E1,
 * sysTrapSysKeyboardDialog 0xA2E2, sysTrapBmpColortableSize
 * 0xA3E3, sysTrapSysKeyboardDialogV10 0xA0B3.
 * SysGraffitiReferenceDialog / SysKeyboardDialog have no
 * prototype in the 3.5/5r4 public headers shipped here (only the
 * CoreTraps.h numbers); the Palm OS SDK Reference documents
 *   void SysGraffitiReferenceDialog(ReferenceType referenceType)
 *   void SysKeyboardDialog(KeyboardType keyboardType)
 * (single word-sized enum argument, void result, modal system
 * dialog). Parm has no Graffiti recognition (user decision) and
 * the host page always shows its on-screen keyboard, so both are
 * a recorded no-op: the app is not told an error and no dialog
 * state is left behind.
 *
 * WinInitializeWindow/WinAddWindow are internal-leaning Window
 * Manager calls: a caller hand-builds a WindowType (Window.h:
 * displayWidthV20 @0, displayHeightV20 @2, displayAddrV20 @4,
 * windowFlags @8, windowBounds @10, clippingBounds @18,
 * bitmapP @26, frameType @30, drawStateP @32, nextWindow @36),
 * initializes it and adds it to the window list. Measured on
 * Robot Attack!: five structs at startup, extent 160x160,
 * flags 0x1200, bounds (0,0,160,160), bitmapP/displayAddr NULL
 * -- an on-screen window the OS is expected to wire to the
 * display. Parm adopts such a struct into its window registry
 * (offscreen when bitmapP names a non-screen bitmap, on-screen
 * otherwise, filling displayAddr from the bitmap/framebuffer),
 * so WinSetDrawWindow and friends work on it exactly as on a
 * WinCreateWindow/WinCreateOffscreenWindow result.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const SP = 0x8000;
cpu.a[7] = SP;
for (const [trap, name] of [
  [0xA1F9, 'WinInitializeWindow'], [0xA1FA, 'WinAddWindow'],
  [0xA1FB, 'WinRemoveWindow'], [0xA07D, 'DmFindSortPositionV10'],
  [0xA2E1, 'SysGraffitiReferenceDialog'], [0xA2E2, 'SysKeyboardDialog'],
  [0xA0B3, 'SysKeyboardDialogV10'], [0xA3E3, 'BmpColortableSize'],
]) {
  check(name + ' trap is implemented and named',
    typeof palm.traps[trap] === 'function' && trapName(trap) === name,
    trapName(trap));
}
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

function call1(trap, arg) {
  cpu.a[7] = SP;
  cpu.w32(SP, arg >>> 0);
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}

// ---------- 266/267: hand-built offscreen window ----------
{
  const BMP = 0x60000, WIN = 0x60100;
  for (let i = 0; i < 0x200; i++) cpu.w8(BMP + i, 0);
  cpu.w16(BMP, 16); cpu.w16(BMP + 2, 16); cpu.w16(BMP + 4, 2); // w/h/rowBytes
  cpu.w8(BMP + 8, 1); cpu.w8(BMP + 9, 2); // pixelSize/version
  cpu.w16(WIN, 16); cpu.w16(WIN + 2, 16);
  cpu.w16(WIN + 8, 0x4000); // windowFlags.offscreen
  cpu.w16(WIN + 14, 16); cpu.w16(WIN + 16, 16); // bounds extent
  cpu.w16(WIN + 22, 16); cpu.w16(WIN + 24, 16); // clipping extent
  cpu.w32(WIN + 26, BMP);
  call1(0xA1F9, WIN); // WinInitializeWindow
  check('WinInitializeWindow adopts the hand-built window',
    palm.windows.has(WIN));
  check('displayAddrV20 filled from the bitmap bits',
    cpu.r32(WIN + 4) === BMP + 16, cpu.r32(WIN + 4).toString(16));
  call1(0xA1FA, WIN); // WinAddWindow
  call1(0xA1FA, WIN); // again: idempotent, no duplicate/self-link
  check('WinAddWindow is idempotent', palm.windows.has(WIN) &&
    cpu.r32(WIN + 36) !== WIN);
  call1(0xA1FD, WIN); // WinSetDrawWindow
  check('draw target is the adopted bitmap',
    palm.drawTarget && palm.drawTarget.base === BMP + 16,
    palm.drawTarget && palm.drawTarget.base.toString(16));
  call1(0xA1FB, WIN); // WinRemoveWindow (同種横展開)
  check('WinRemoveWindow unregisters the window',
    !palm.windows.has(WIN));
  check('removing the draw window falls back to the screen',
    palm.drawWinPtr !== WIN);
}

// ---------- 266/267: Robot Attack! shape (on-screen, NULL bitmap) ----------
{
  const WIN = 0x60200;
  for (let i = 0; i < 68; i++) cpu.w8(WIN + i, 0);
  cpu.w16(WIN, 160); cpu.w16(WIN + 2, 160);
  cpu.w16(WIN + 8, 0x1200); // measured Robot Attack! flags
  cpu.w16(WIN + 14, 160); cpu.w16(WIN + 16, 160);
  cpu.w16(WIN + 22, 160); cpu.w16(WIN + 24, 160);
  call1(0xA1F9, WIN);
  call1(0xA1FA, WIN);
  const rec = palm.windows.get(WIN);
  check('on-screen hand-built window adopted as display window',
    !!rec && rec.display === true && rec.w === 160 && rec.h === 160,
    JSON.stringify(rec && { display: rec.display, w: rec.w, h: rec.h }));
  check('displayAddrV20 wired to the framebuffer',
    cpu.r32(WIN + 4) === 0xF00000, cpu.r32(WIN + 4).toString(16));
  call1(0xA1F9, 0); call1(0xA1FA, 0); call1(0xA1FB, 0); // NULL tolerated
  check('NULL window tolerated by all three calls', true);
}

// ---------- 269/270: system dialogs are recorded no-ops ----------
{
  palm.lastSysDialog = null;
  cpu.a[7] = SP; cpu.w16(SP, 1); // referenceAlpha-ish enum word
  palm.traps[0xA2E1](palm);
  check('SysGraffitiReferenceDialog records the request, no error state',
    palm.lastSysDialog && palm.lastSysDialog.kind === 'graffiti' &&
    palm.lastSysDialog.arg === 1 && !palm.alert,
    JSON.stringify(palm.lastSysDialog));
  cpu.a[7] = SP; cpu.w16(SP, 2);
  palm.traps[0xA2E2](palm);
  check('SysKeyboardDialog records the request, no error state',
    palm.lastSysDialog && palm.lastSysDialog.kind === 'keyboard' &&
    palm.lastSysDialog.arg === 2 && !palm.alert,
    JSON.stringify(palm.lastSysDialog));
  cpu.a[7] = SP;
  palm.traps[0xA0B3](palm); // V10 form (no argument)
  check('SysKeyboardDialogV10 is the same no-op',
    palm.lastSysDialog && palm.lastSysDialog.kind === 'keyboard' &&
    !palm.alert);
}

// ---------- 271: BmpColortableSize ----------
{
  const BMP = 0x61000;
  for (let i = 0; i < 0x200; i++) cpu.w8(BMP + i, 0);
  cpu.w16(BMP, 8); cpu.w16(BMP + 2, 8); cpu.w16(BMP + 4, 8);
  cpu.w8(BMP + 8, 8); cpu.w8(BMP + 9, 2);
  check('no color table -> size 0', call1(0xA3E3, BMP) === 0,
    call1(0xA3E3, BMP));
  cpu.w16(BMP + 6, 0x4000); // hasColorTable
  cpu.w16(BMP + 16, 0); // zero-entry table: just the count word
  check('zero-entry table -> 2 bytes (bits follow at +18)',
    call1(0xA3E3, BMP) === 2, call1(0xA3E3, BMP));
  cpu.w16(BMP + 16, 4); // numEntries
  check('4-entry table -> 2 + 4*4 = 18 bytes',
    call1(0xA3E3, BMP) === 18, call1(0xA3E3, BMP));
  cpu.w16(BMP + 16, 256);
  check('256-entry table -> 2 + 256*4 = 1026 bytes',
    call1(0xA3E3, BMP) === 1026, call1(0xA3E3, BMP));
  check('NULL bitmap -> 0', call1(0xA3E3, 0) === 0);
  // Consistency with the sibling size calls (same bitmap):
  // BmpSize = 16-byte header + color table + bits.
  cpu.w16(BMP + 16, 4);
  const total = call1(0xA3E1, BMP), bits = call1(0xA3E2, BMP);
  check('BmpSize = 16 + BmpColortableSize + BmpBitsSize',
    total === 16 + 18 + bits, total + '/' + bits);
}

// ---------- 272: factory defaults + stored image respected ----------
function prefGet(p, c, choice) {
  c.a[7] = SP; c.w8(SP, choice);
  p.traps[0xA2D1](p);
  return c.d[0] | 0;
}
{
  const c2 = new CPU68K(); const p2 = new PalmOS(c2);
  check('factory prefLanguage is lJapanese (6)',
    prefGet(p2, c2, 48) === 6, prefGet(p2, c2, 48));
  check('factory prefTimeZone is -540 (UTC+09:00)',
    prefGet(p2, c2, 43) === -540, prefGet(p2, c2, 43));
  check('factory prefMinutesWestOfGMT (legacy) is 540',
    prefGet(p2, c2, 17) === 540, prefGet(p2, c2, 17));
  const img = p2.sysPrefsBytes();
  check('factory image carries language 6 and tz 0xFDE4',
    img[10] === 6 && img[18] === 0xFD && img[19] === 0xE4,
    img[10] + '/' + img[18].toString(16) + img[19].toString(16));
  // Stored image (English + UTC, as an existing user may have
  // saved) is honoured verbatim -- never overwritten.
  const stored = img.slice();
  stored[2] = 23; stored[10] = 0; stored[18] = 0; stored[19] = 0;
  const c3 = new CPU68K(); const p3 = new PalmOS(c3);
  p3.setSysPrefsBytes(stored);
  check('stored English/UTC settings are respected',
    prefGet(p3, c3, 48) === 0 && prefGet(p3, c3, 43) === 0,
    prefGet(p3, c3, 48) + '/' + prefGet(p3, c3, 43));
}

// ---------- 268: DmFindSortPositionV10 from guest code ----------
// Records hold one byte each: 10, 20, 30. The V10 compar is the
// old 3-argument form Int16 (*)(void*, void*, Int16 other); it
// also verifies `other` arrives (returns a sentinel order when
// other != 7, which would move the answer).
{
  const src = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        move.w  #0, -(sp)          ; resDB = false
        move.l  #$44415441, -(sp)     ; type
        move.l  #$50535254, -(sp)     ; creator
        pea     pm_name
        move.w  #0, -(sp)          ; cardNo
        sys     #$041              ; DmCreateDatabase
        lea     16(sp), sp
        move.w  d0, $52000
        move.w  #3, -(sp)          ; dmModeReadWrite
        move.l  #$50535254, -(sp)
        move.l  #$44415441, -(sp)
        sys     #$075              ; DmOpenDatabaseByTypeCreator
        lea     10(sp), sp
        move.l  d0, $52010         ; dbRef
        move.l  d0, a4
        moveq   #10, d5
        bsr     pm_add
        moveq   #20, d5
        bsr     pm_add
        moveq   #30, d5
        bsr     pm_add
        move.b  #5, $52100
        moveq   #7, d6
        bsr     pm_find
        move.w  d0, $52002         ; expect 0
        move.b  #25, $52100
        bsr     pm_find
        move.w  d0, $52004         ; expect 2
        move.b  #99, $52100
        bsr     pm_find
        move.w  d0, $52006         ; expect 3
        move.b  #20, $52100
        bsr     pm_find
        move.w  d0, $52008         ; expect 2 (after the equal record)
        move.l  a4, -(sp)
        sys     #$04A              ; DmCloseDatabase
        addq.l  #4, sp
        moveq   #0, d0
        rts
pm_add:                            ; d5.b = value, a4 = dbRef
        move.w  #$FFFF, $52110     ; atP = dmMaxRecordIndex
        move.l  #1, -(sp)          ; size
        pea     $52110
        move.l  a4, -(sp)
        sys     #$055              ; DmNewRecord
        lea     12(sp), sp
        move.l  d0, a3             ; record handle
        move.l  d0, -(sp)
        sys     #$021              ; MemHandleLock
        addq.l  #4, sp
        move.l  d0, a2             ; record ptr
        move.b  d5, $52111
        move.l  #1, -(sp)          ; bytes
        pea     $52111             ; srcP
        move.l  #0, -(sp)          ; offset
        move.l  a2, -(sp)
        sys     #$076              ; DmWrite
        lea     16(sp), sp
        move.l  a3, -(sp)
        sys     #$022              ; MemHandleUnlock
        addq.l  #4, sp
        move.w  #0, -(sp)          ; dirty = false
        move.w  $52110, -(sp)      ; index
        move.l  a4, -(sp)
        sys     #$05E              ; DmReleaseRecord
        lea     8(sp), sp
        rts
pm_find:                           ; new record byte at $52100, other in d6
        move.w  d6, -(sp)          ; other
        pea     pm_compar
        pea     $52100
        move.l  a4, -(sp)
        sys     #$07D              ; DmFindSortPositionV10
        lea     14(sp), sp
        rts
pm_compar:                         ; (newP, recP, other) -> Int16
        move.l  4(sp), a0
        move.l  8(sp), a1
        move.w  12(sp), d0
        cmp.w   #7, d0
        beq     pm_cmp_ok
        moveq   #1, d0             ; wrong other: claim new > rec
        rts
pm_cmp_ok:
        moveq   #0, d0
        move.b  (a0), d0
        moveq   #0, d1
        move.b  (a1), d1
        sub.w   d1, d0
        rts
pm_name:
        .dc.b "SortV10DB", 0
`;
  const { bytes, symbols } = assembleWithSymbols(src);
  check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
  const prcBytes = wrapPrc('SortV10Test', 'PSRT', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
  ]);
  const c4 = new CPU68K(); const p4 = new PalmOS(c4);
  launchApp(c4, p4, prcBytes);
  let steps = 0;
  while (!c4.halted && !p4.appExited && steps < 2000000) { c4.step(); steps++; }
  check('guest DmCreateDatabase errNone', c4.r16(0x52000) === 0, c4.r16(0x52000));
  check('DmFindSortPositionV10: 5 inserts at 0', c4.r16(0x52002) === 0, c4.r16(0x52002));
  check('DmFindSortPositionV10: 25 inserts at 2', c4.r16(0x52004) === 2, c4.r16(0x52004));
  check('DmFindSortPositionV10: 99 inserts at 3', c4.r16(0x52006) === 3, c4.r16(0x52006));
  check('DmFindSortPositionV10: 20 inserts after equal (2)', c4.r16(0x52008) === 2, c4.r16(0x52008));
  check('no CPU error in guest Dm test', !c4.error, c4.error || '');
  check('no unimplemented traps in guest Dm test', p4.trapLog.length === 0,
    JSON.stringify(p4.trapLog));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
