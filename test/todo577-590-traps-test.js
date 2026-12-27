'use strict';
/* ToDo 577-590 (2026-12-25): unimplemented traps found by the
 * uploaded-candidate 300-input probe, implemented in one batch.
 * Documented prototypes (Palm OS SDK Reference / SDK headers):
 *   577 MemPtr MemHeapPtr(UInt16 heapID)                 $A00A
 *   578 Err MemHeapScramble(UInt16 heapID)               $A038
 *   579 Err DmMoveCategory(DmOpenRef, UInt16 to,
 *         UInt16 from, Boolean dirty)                    $A074
 *   580 Err SysSetPerformance(UInt16) (undocumented)     $A0B5
 *   581 Err SysLaunchConsole(void) (undocumented)        $A0BE
 *   582 void WinEnableWindow(WinHandle)                  $A202
 *   583 void HwrEnableDataWrites(void)                   $A24A
 *   584 void FntGetScrollValues(const Char*, UInt16 width,
 *         UInt16 scrollPos, UInt16*, UInt16*)            $A2E4
 *   585 ProgressPtr PrgStartDialogV31(Char*,
 *         PrgCallbackFuncV31)                            $A312
 *   586 Err FrmRemoveObject(FormType**, UInt16 index)    $A345
 *   587 UInt16 ErrAlertCustom(Err, const Char*, const
 *         Char*, const Char*)                            $A365
 *   588 void WinPaintLines(UInt16, WinLineType[])        $A387
 *   589 HighDensityDispatch (selector in d2)             $A3EC
 *   590 UInt32 PceNativeCall(NativeFuncType*, void*)     $A45A
 * 589 answers standard-density (72) semantics; 590 cannot run
 * ARM code on a 68k machine and returns a defined 0.
 * Also: $A089 was carrying the ErrAlertCustom body; it is
 * SysBroadcastActionCode and now answers as such. */
const { CPU68K, FB_ADDR } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { EXPECTED_TRAP_COUNT, implementedTrapCount } = require('./trap-count.js');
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
const SP = 0x2F0000, BUF = 0x2D0000;
function call(cpu, palm, trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 32; i++) cpu.w8(SP + i, 0);
  if (setup) setup();
  palm._dispatchHle(trap);
  return cpu.d[0] & 0xFFFF;
}
const px = (cpu, x, y) => cpu.mem[FB_ADDR + y * 160 + x];
function writeStr(cpu, p, s) {
  for (let i = 0; i < s.length; i++) cpu.w8(p + i, s.charCodeAt(i));
  cpu.w8(p + s.length, 0);
}

{ const { palm } = makeOs();
  check('trap count 764', EXPECTED_TRAP_COUNT === 764 &&
    implementedTrapCount(palm) === 764, EXPECTED_TRAP_COUNT);
  const names = { 0xA00A: 'MemHeapPtr', 0xA038: 'MemHeapScramble',
    0xA074: 'DmMoveCategory', 0xA0B5: 'SysSetPerformance',
    0xA0BE: 'SysLaunchConsole', 0xA202: 'WinEnableWindow',
    0xA24A: 'HwrEnableDataWrites', 0xA2E4: 'FntGetScrollValues',
    0xA312: 'PrgStartDialogV31', 0xA345: 'FrmRemoveObject',
    0xA365: 'ErrAlertCustom', 0xA387: 'WinPaintLines',
    0xA3EC: 'HighDensityDispatch', 0xA45A: 'PceNativeCall' };
  for (const [t, n] of Object.entries(names))
    check('name ' + n, trapName(+t) === n, trapName(+t));
}
{ const { cpu, palm } = makeOs();
  const p0 = call(cpu, palm, 0xA00A, () => cpu.w16(SP, 0));
  check('577 heap0 ptr in a0', cpu.a[0] !== 0, cpu.a[0].toString(16));
  call(cpu, palm, 0xA00A, () => cpu.w16(SP, 9));
  check('577 unknown heap NULL', cpu.a[0] === 0);
  check('578 scramble ok', call(cpu, palm, 0xA038,
    () => cpu.w16(SP, 0)) === 0);
  check('578 scramble bad heap', call(cpu, palm, 0xA038,
    () => cpu.w16(SP, 9)) === 0x0103);
  check('580 set performance ok', call(cpu, palm, 0xA0B5,
    () => cpu.w16(SP, 1)) === 0);
  check('581 launch console ok', call(cpu, palm, 0xA0BE) === 0);
  call(cpu, palm, 0xA202, () => cpu.w32(SP, 0x1234));
  check('582 enable window clears set',
    palm.disabledWins && !palm.disabledWins.has(0x1234));
  call(cpu, palm, 0xA24A);
  check('583 enable data writes no-op', true);
  check('590 pce native call defined 0',
    call(cpu, palm, 0xA45A, () => { cpu.w32(SP, BUF); cpu.w32(SP + 4, 0); }) === 0);
  check('A089 broadcast ok, no alert',
    call(cpu, palm, 0xA089, () => cpu.w16(SP, 1)) === 0 && !palm.alert);
}
{ // 579 DmMoveCategory with dirty
  const { cpu, palm } = makeOs();
  const db = { name: 'T', records: [{ attr: 0x03 }, { attr: 0x43 },
    { attr: 0x05 }], localId: 0x777, resourceDb: false };
  palm.databases.push(db);
  const ref = 0x2E0000;
  palm.openDbs.set(ref, db); // the map DmOpenDatabase registers in
  if (palm._dbFromRef(ref) !== db) {
    check('579 db ref setup', false, 'unresolved');
  } else {
    const r = call(cpu, palm, 0xA074, () => {
      cpu.w32(SP, ref); cpu.w16(SP + 4, 7); cpu.w16(SP + 6, 3);
      cpu.w8(SP + 8, 1); // Boolean dirty, high byte
    });
    check('579 move ok', r === 0, r);
    check('579 records moved+dirty',
      db.records[0].attr === 0x47 && db.records[1].attr === 0x47 &&
      db.records[2].attr === 0x05,
      db.records.map(x => x.attr.toString(16)).join(','));
    check('579 bad category', call(cpu, palm, 0xA074, () => {
      cpu.w32(SP, ref); cpu.w16(SP + 4, 16); cpu.w16(SP + 6, 3);
    }) === 0x0212);
  }
}
{ // 584 FntGetScrollValues
  const { cpu, palm } = makeOs();
  writeStr(cpu, BUF, 'one two three four five six seven eight');
  call(cpu, palm, 0xA2E4, () => {
    cpu.w32(SP, BUF); cpu.w16(SP + 4, 40); cpu.w16(SP + 6, 0);
    cpu.w32(SP + 8, BUF + 0x100); cpu.w32(SP + 12, BUF + 0x102);
  });
  const lines = cpu.r16(BUF + 0x100), top = cpu.r16(BUF + 0x102);
  check('584 lines > 1', lines > 1, lines);
  check('584 topLine 0 at pos 0', top === 0, top);
  call(cpu, palm, 0xA2E4, () => {
    cpu.w32(SP, BUF); cpu.w16(SP + 4, 40); cpu.w16(SP + 6, 30);
    cpu.w32(SP + 8, BUF + 0x100); cpu.w32(SP + 12, BUF + 0x102);
  });
  check('584 topLine advances', cpu.r16(BUF + 0x102) > 0,
    cpu.r16(BUF + 0x102));
}
{ // 585 PrgStartDialogV31 + stop
  const { cpu, palm } = makeOs();
  writeStr(cpu, BUF, 'Working');
  call(cpu, palm, 0xA312, () => { cpu.w32(SP, BUF); cpu.w32(SP + 4, 0); });
  const ptr = cpu.a[0] >>> 0;
  check('585 dialog started', ptr !== 0 && palm.prgDialogs.has(ptr));
  check('585 v31 flag', palm.prgDialogs.get(ptr).v31 === true);
  call(cpu, palm, 0xA313, () => { cpu.w32(SP, ptr); cpu.w8(SP + 4, 1); });
  check('585 dialog stopped', !palm.prgDialogs.has(ptr));
}
{ // 586 FrmRemoveObject
  const { cpu, palm } = makeOs();
  const FORM = 0x2E0000;
  const objs = [0, 1, 2].map(i => ({
    id: 1000 + i, type: 1, ptr: 0, attr: 0x8000,
    bounds: { x: 10, y: 10 + i * 20, w: 40, h: 12 },
  }));
  const form = { id: 1000, ptr: FORM, bounds: { x: 0, y: 0, w: 160, h: 160 },
    objects: objs, drawn: false, focusIndex: 2 };
  palm.formsByPtr.set(FORM, form);
  cpu.w32(BUF, FORM);
  const r = call(cpu, palm, 0xA345, () => {
    cpu.w32(SP, BUF); cpu.w16(SP + 4, 0);
  });
  check('586 remove ok', r === 0 && form.objects.length === 2 &&
    form.objects[0].id === 1001);
  check('586 focus index shifted', form.focusIndex === 1, form.focusIndex);
  check('586 formPP written back', cpu.r32(BUF) === FORM);
  check('586 bad index', call(cpu, palm, 0xA345, () => {
    cpu.w32(SP, BUF); cpu.w16(SP + 4, 9);
  }) !== 0);
}
{ // 587 ErrAlertCustom shows alert; 588 WinPaintLines paints
  const { cpu, palm } = makeOs();
  writeStr(cpu, BUF, 'Custom error');
  call(cpu, palm, 0xA365, () => { cpu.w16(SP, 0x1234); cpu.w32(SP + 2, BUF); });
  check('587 alert shown', !!palm.alert && palm.alert.id === -7);
  const { cpu: c2, palm: p2 } = makeOs();
  p2.foreColor = 255; p2.backColor = 0; p2.drawMode = 0;
  const L = BUF;
  [[10, 10, 150, 10], [10, 10, 10, 150]].forEach((l, i) =>
    l.forEach((v, j) => c2.w16(L + i * 8 + j * 2, v)));
  call(c2, p2, 0xA387, () => { c2.w16(SP, 2); c2.w32(SP + 2, L); });
  check('588 horizontal line painted', px(c2, 80, 10) === 255, px(c2, 80, 10));
  check('588 vertical line painted', px(c2, 10, 80) === 255, px(c2, 10, 80));
  check('588 off-line untouched', px(c2, 80, 80) === 0, px(c2, 80, 80));
}
{ // 589 HighDensityDispatch selectors
  const { cpu, palm } = makeOs();
  const hd = (sel, setup) => { cpu.d[2] = sel; return call(cpu, palm, 0xA3EC, setup); };
  check('589 get coord system 72', hd(9) === 72);
  check('589 set coord system stays 72', hd(8, () => cpu.w16(SP, 144)) === 72);
  check('589 supported density', hd(16, () => cpu.w32(SP, BUF)) === 0 &&
    cpu.r16(BUF) === 72);
  check('589 screen width', hd(14, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, BUF);
  }) === 0 && cpu.r32(BUF) === 160);
  check('589 screen density', hd(14, () => {
    cpu.w16(SP, 5); cpu.w32(SP + 2, BUF);
  }) === 0 && cpu.r32(BUF) === 72);
  check('589 scale coord identity', hd(18, () => cpu.w16(SP, 42)) === 42);
  // bitmap selectors on a v2 header
  cpu.w16(BUF, 8); cpu.w16(BUF + 2, 8); cpu.w16(BUF + 4, 1);
  cpu.w16(BUF + 6, 0); cpu.w8(BUF + 8, 1); cpu.w8(BUF + 9, 2);
  cpu.w16(BUF + 10, 0);
  check('589 bmp version', hd(1, () => cpu.w32(SP, BUF)) === 2);
  check('589 bmp density 72', hd(3, () => cpu.w32(SP, BUF)) === 72);
  check('589 bmp next none', (hd(0, () => cpu.w32(SP, BUF)), cpu.a[0] === 0));
  check('589 set density 144 refused',
    hd(4, () => { cpu.w32(SP, BUF); cpu.w16(SP + 4, 144); }) !== 0);
}
console.log(fails ? fails + ' FAILURES' : 'ALL PASS');
process.exit(fails ? 1 : 0);
