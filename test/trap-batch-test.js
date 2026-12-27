'use strict';
/*
 * ToDos 26/69/71: the unimplemented-trap batch. Pins the documented
 * behaviour of the traps implemented in this batch with a synthetic
 * probe (testapp/traptest.asm) that issues 42 calls and stores every
 * result at $52000; the harness pre-writes the probe's inputs
 * (strings, va_list block, event structs, rectangles, ROM-token out
 * cells, a synthetic FontType image) and asserts the outputs.
 *
 * Documented prototypes (Palm OS SDK headers; Palm OS Programmer's
 * API Reference):
 *   Err    MemCardInfo(UInt16 cardNo, Char *cardNameP, Char *manufNameP,
 *            UInt16 *versionP, UInt32 *crDateP, UInt32 *romSizeP,
 *            UInt32 *ramSizeP, UInt32 *freeBytesP)   (MemoryMgr.h)
 *   UInt16 MemNumCards(void)                          (MemoryMgr.h)
 *   UInt16 MemNumRAMHeaps(UInt16 cardNo)              (MemoryMgr.h)
 *   Err    MemPtrSetOwner(MemPtr p, UInt16 owner)     (MemoryMgr.h)
 *   UInt16 MemPtrOwner(MemPtr p)                      (MemoryMgr.h)
 *   MemPtr MemLocalIDToPtr(LocalID local, UInt16 cardNo) (MemoryMgr.h)
 *   Err    DmWriteCheck(void *recordP, UInt32 offset, UInt32 bytes)
 *                                                     (DataMgr.h)
 *   Char  *StrLocalizeNumber(Char *s, Char thousandSeparator,
 *            Char decimalSeparator)                   (StringMgr.h)
 *   Int16  StrVPrintF(Char *s, const Char *formatStr,
 *            _Palm_va_list arg)                       (StringMgr.h)
 *   void   EvtAddUniqueEventToQueue(const EventType *eventP,
 *            UInt32 id, Boolean inPlace)              (Event.h)
 *   void   WinSetBounds(WinHandle winHandle, const RectangleType *rP)
 *   void   WinGetBounds(WinHandle winH, RectangleType *rP) (Window.h)
 *   void   WinIndexToRGB(IndexedColorType i, RGBColorType *rgbP)
 *                                                     (Window.h)
 *   Err    FntDefineFont(FontID font, FontPtr fontP)  (Font.h)
 *   void   InsPtEnable(Boolean enableIt)              (InsPoint.h)
 *   Boolean InsPtEnabled(void)                        (InsPoint.h)
 *   Err    SysGetROMToken(UInt16 cardNo, UInt32 token,
 *            UInt8 **dataP, UInt16 *sizeP)            (SystemMgr.h)
 *   MemPtr TblGetItemPtr(const TableType *tableP, Int16 row,
 *            Int16 column)                            (Table.h)
 *
 * Error values: memErrCardNotPresent 0x0105, memErrInvalidParam
 * 0x0103 (ErrorBase.h, memErrorClass 0x0100); dmErrWriteOutOfBounds
 * 0x0214 (dmErrorClass 0x0200).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const hex = (v) => '0x' + (v >>> 0).toString(16).padStart(8, '0');

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  // ToDo 439 one clock: nowFn also drives TimGetSeconds/MemCardInfo
  // dates, so the virtual clock starts at a real date, not 0.
  let vnow = Date.UTC(2026, 11, 20, 12, 0, 0);
  palm.nowFn = () => vnow;
  const run = (n) => {
    let i = 0;
    while (i < n && !cpu.halted && !palm.appExited && !cpu.error) {
      try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
      i++;
      if ((i & 8191) === 0) vnow += 5;
    }
    return i;
  };
  return { cpu, palm, run };
}

function probePrc() {
  const src = fs.readFileSync(path.join(__dirname, '../testapp/traptest.asm'), 'utf8');
  const { bytes, symbols } = assembleWithSymbols(src);
  check('probe PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
  return wrapPrc('TrapTest', 'TRPT', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
  ]);
}

const { cpu, palm, run } = boot();
launchApp(cpu, palm, probePrc());

// ---------- probe inputs ----------
const wStr = (addr, s) => { for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i)); cpu.w8(addr + s.length, 0); };
wStr(0x53200, '1,234.5');            // StrLocalizeNumber target 1
wStr(0x53220, '12,345');             // StrLocalizeNumber target 2
wStr(0x53300, '%d-%s-%ld');          // StrVPrintF format
wStr(0x53320, 'xy');                 // %s argument
wStr(0x53340, 'AB');                 // FntCharsWidth / WinDrawChars text
cpu.w16(0x53400, 42);                // va_list: Int16 42
cpu.w32(0x53402, 0x53320);           // va_list: Char* "xy"
cpu.w32(0x53406, 70000);             // va_list: Int32 70000
[0xAAAA, 0xBBBB, 0xCCCC, 0xDDDD].forEach((marker, k) => {
  const base = 0x53600 + k * 0x20;   // EventType structs, eType 0x6001
  cpu.w16(base, 0x6001);
  cpu.w16(base + 8, marker);
});
[10, 20, 100, 50].forEach((v, i) => cpu.w16(0x53810 + 2 * i, v)); // WinSetBounds source rect
cpu.w32(0x53900, 0xDEADBEEF);        // ROM token dataP cell (preset junk)
cpu.w16(0x53908, 0x7777);            // ROM token sizeP cell (preset junk)
// Synthetic FontType at $54000: chars 'A'..'C' (n = 3), height 5,
// rowWords 2, advances A=6, B=7, C=8, missing=5, sentinel width -1.
// Layout: 26-byte header, strip (2 words x 5 rows), location table
// (n+2 UInt16s), offset/width table at owTLoc*2 (n+2 Int8 pairs).
{
  const A = 0x54000, W = (o, v) => cpu.w16(A + o, v);
  W(0, 0x9000); W(2, 65); W(4, 67); W(6, 8); W(8, 0); W(10, 0); W(12, 8);
  W(14, 5);                       // fRectHeight
  W(16, 13 + 2 * 5 + 5);          // owTLoc = 28
  W(18, 5); W(20, 0); W(22, 0);   // ascent, descent, leading
  W(24, 2);                       // rowWords
  cpu.w16(A + 26, 0xF800);        // strip row 0: 'A' bits 0..4 set
  cpu.w16(A + 30, 0x8800);        // strip row 1: 'A' bits 0 and 4 set
  [0, 5, 10, 15, 19].forEach((v, i) => cpu.w16(A + 46 + 2 * i, v)); // location table
  [6, 7, 8, 5, -1].forEach((v, i) => { cpu.w8(A + 56 + 2 * i, 0); cpu.w8(A + 56 + 2 * i + 1, v & 0xFF); }); // offset/width table
}
cpu.w16(0x54100, 0x1234);          // garbage "font" (fontType != 0x9000)

run(3000000);

// ---------- completion ----------
check('probe completed (TBOK magic)', cpu.r32(0x52100) === 0x54424F4B, 'magic=' + hex(cpu.r32(0x52100)));
check('all 42 probe calls returned', cpu.r16(0x52040) === 42, 'counter=' + cpu.r16(0x52040));
check('no CPU error', !cpu.error, cpu.error || '');
check('probe logged no errors', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));

// ---------- card / heap census ----------
check('MemNumCards() == 1', cpu.r16(0x52000) === 1, cpu.r16(0x52000));
check('MemNumRAMHeaps(0) == 2 (RAM heaps only; MemNumHeaps == 3 with ROM, §4-250)', cpu.r16(0x52002) === 2, cpu.r16(0x52002));
check('MemNumRAMHeaps(1) == 0 (no such card)', cpu.r16(0x52004) === 0, cpu.r16(0x52004));
check('MemCardInfo(0) returns errNone', cpu.r16(0x52006) === 0, hex(cpu.r16(0x52006)));
check('MemCardInfo card name is "PalmCard"', palm.readStr(0x53000) === 'PalmCard', palm.readStr(0x53000));
check('MemCardInfo manufacturer is "Palm Computing"', palm.readStr(0x53040) === 'Palm Computing', palm.readStr(0x53040));
check('MemCardInfo version == 1', cpu.r16(0x53100) === 1, cpu.r16(0x53100));
check('MemCardInfo creation date is a Palm-epoch timestamp', (cpu.r32(0x53104) >>> 0) > 3800000000, cpu.r32(0x53104) >>> 0);
check('MemCardInfo ROM size == 0x180000 (OS 3.5 ROM image)', cpu.r32(0x53108) === 0x180000, hex(cpu.r32(0x53108)));
check('MemCardInfo RAM size == 16 MiB', cpu.r32(0x5310C) === 0x1000000, hex(cpu.r32(0x5310C)));
// §4-146 (ToDo 91): MemCardInfo's freeBytes reports the real
// figure -- capacity minus the bytes the database store actually
// holds (the sum of DmDatabaseSize totals) -- not the old constant
// 8 MB, so this pin compares against the live store, exactly like
// memheap-layout-test's FreeBytes(storage) pin. (This check still
// pinned the pre-§4-146 constant; v136 shipped with the regression
// waived, so the stale pin surfaced only in the v138 full run. It
// fails byte-identically on the v136 baseline 97644f3.)
const expFreeCard = palm._storageFreeBytes(); // ToDo 474: LocalStorage residual (4 MiB model)
check('MemCardInfo free bytes == capacity - store usage (storage model)', (cpu.r32(0x53110) >>> 0) === expFreeCard,
  hex(cpu.r32(0x53110)) + ' expected=' + hex(expFreeCard));
check('MemCardInfo(1) returns memErrCardNotPresent (0x0105)', cpu.r16(0x52008) === 0x0105, hex(cpu.r16(0x52008)));

// ---------- chunk ownership + LocalID ----------
const chunkPtr = cpu.r32(0x52010);
check('MemPtrNew(64) returned a chunk', chunkPtr !== 0, hex(chunkPtr));
check('MemPtrSetOwner returns errNone', cpu.r16(0x5200A) === 0, hex(cpu.r16(0x5200A)));
check('MemPtrOwner reads the owner back (7)', cpu.r16(0x5200C) === 7, cpu.r16(0x5200C));
check('MemPtrSetOwner on a non-chunk returns memErrInvalidParam (0x0103)', cpu.r16(0x5200E) === 0x0103, hex(cpu.r16(0x5200E)));
const lockPtr = cpu.r32(0x52024);
check('MemHandleLock returned a pointer', lockPtr !== 0, hex(lockPtr));
check('MemLocalIDToPtr round-trips MemHandleToLocalID -> MemHandleLock pointer',
  cpu.r32(0x52030) === lockPtr && lockPtr !== 0, hex(cpu.r32(0x52030)) + ' vs ' + hex(lockPtr));
check('MemLocalIDToPtr of an unknown LocalID is NULL', cpu.r32(0x52034) === 0, hex(cpu.r32(0x52034)));

// ---------- DmWriteCheck ----------
check('DmWriteCheck in-range (0, 64) is errNone', cpu.r16(0x52038) === 0, hex(cpu.r16(0x52038)));
check('DmWriteCheck out-of-range (60, 8) is dmErrWriteOutOfBounds (0x0214)', cpu.r16(0x5203A) === 0x0214, hex(cpu.r16(0x5203A)));
check('DmWriteCheck zero-length at the end (64, 0) is errNone', cpu.r16(0x5203C) === 0, hex(cpu.r16(0x5203C)));

// ---------- strings ----------
check('StrLocalizeNumber returns its string pointer', cpu.r32(0x52044) === 0x53200, hex(cpu.r32(0x52044)));
check('StrLocalizeNumber swaps separators in place ("1,234.5" -> "1.234,5")',
  palm.readStr(0x53200) === '1.234,5', palm.readStr(0x53200));
check('StrLocalizeNumber replaces the thousands separator ("12,345" -> "12\'345")',
  palm.readStr(0x53220) === "12'345", palm.readStr(0x53220));
check('StrVPrintF formats through the va_list ("%d-%s-%ld")', palm.readStr(0x53500) === '42-xy-70000', palm.readStr(0x53500));
check('StrVPrintF returns the character count (11)', cpu.r16(0x52048) === 11, cpu.r16(0x52048));

// ---------- unique events ----------
// Sequence: AAAA(77) queued; BBBB(77, not in place) replaces it at the
// end; CCCC(88) is appended; DDDD(id 0, in place) matches on type
// alone and replaces BBBB where it sits -> [DDDD, CCCC].
const uniq = palm.eventQueue.filter(b => ((b[0] << 8) | b[1]) === 0x6001);
const markers = uniq.map(b => (b[8] << 8) | b[9]);
check('EvtAddUniqueEventToQueue leaves exactly the two surviving events',
  JSON.stringify(markers) === JSON.stringify([0xDDDD, 0xCCCC]), JSON.stringify(markers.map(m => m.toString(16))));

// ---------- windows ----------
const rect = (a) => [cpu.r16(a), cpu.r16(a + 2), cpu.r16(a + 4), cpu.r16(a + 6)];
check('WinGetBounds on the display window reports (0,0,160,160)',
  JSON.stringify(rect(0x53800)) === JSON.stringify([0, 0, 160, 160]), JSON.stringify(rect(0x53800)));
check('WinSetBounds + WinGetBounds round-trips (10,20,100,50)',
  JSON.stringify(rect(0x53820)) === JSON.stringify([10, 20, 100, 50]), JSON.stringify(rect(0x53820)));
const pal = palm._sysPalette();
const rgbAt = (a) => [cpu.r8(a), cpu.r8(a + 1), cpu.r8(a + 2), cpu.r8(a + 3)];
check('WinIndexToRGB(255) resolves through the live palette',
  JSON.stringify(rgbAt(0x53700)) === JSON.stringify([255, pal[255][0], pal[255][1], pal[255][2]]), JSON.stringify(rgbAt(0x53700)));
check('WinIndexToRGB(0) resolves through the live palette',
  JSON.stringify(rgbAt(0x53704)) === JSON.stringify([0, pal[0][0], pal[0][1], pal[0][2]]), JSON.stringify(rgbAt(0x53704)));

// ---------- custom font ----------
check('FntDefineFont(0x80, valid FontType) returns errNone', cpu.r16(0x52050) === 0, hex(cpu.r16(0x52050)));
check('FntCharWidth uses the defined font (A advance 6)', cpu.r16(0x52052) === 6, cpu.r16(0x52052));
check('FntCharsWidth sums the defined advances (6+7=13)', cpu.r16(0x52054) === 13, cpu.r16(0x52054));
{
  let ink = 0;
  for (let x = 0; x < 5; x++) if (cpu.r8(0xF00000 + x) === 255) ink++;
  check('WinDrawChars draws the defined glyph (row 0 has 5 ink pixels)', ink === 5, 'ink=' + ink);
}
check('FntDefineFont on a system font ID (0x02) is rejected', cpu.r16(0x52056) === 0x0203, hex(cpu.r16(0x52056)));
check('FntDefineFont on a malformed image is rejected', cpu.r16(0x52058) === 0x0203, hex(cpu.r16(0x52058)));

// ---------- insertion point ----------
check('InsPtEnabled defaults to true', cpu.r16(0x5205A) === 1, cpu.r16(0x5205A));
check('InsPtEnable(false) turns InsPtEnabled off', cpu.r16(0x5205C) === 0, cpu.r16(0x5205C));
check('InsPtEnable(true) turns InsPtEnabled back on', cpu.r16(0x5205E) === 1, cpu.r16(0x5205E));

// ---------- ROM token ----------
check('SysGetROMToken for an unavailable token returns an error', cpu.r16(0x52060) !== 0, hex(cpu.r16(0x52060)));
check('SysGetROMToken sets *dataP to NULL', cpu.r32(0x53900) === 0, hex(cpu.r32(0x53900)));
check('SysGetROMToken sets *sizeP to 0', cpu.r16(0x53908) === 0, cpu.r16(0x53908));
check('SysGetROMToken on card 1 returns memErrCardNotPresent (0x0105)', cpu.r16(0x52062) === 0x0105, hex(cpu.r16(0x52062)));

// ---------- the batch is registered ----------
for (const w of [0xA004, 0xA008, 0xA017, 0xA01B, 0xA025, 0xA03A, 0xA079, 0xA0A7, 0xA1AB, 0xA1AC,
                 0xA2DF, 0xA2F6, 0xA2F7, 0xA300, 0xA321, 0xA340, 0xA39F, 0xA3AA, 0xA456]) {
  check('trap $' + w.toString(16).toUpperCase() + ' is implemented', typeof palm.traps[w] === 'function');
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
