'use strict';
/*
 * ToDos 642-644: traps from the internal 399 monkey run.
 * 642 $A372 HwrDisplayAttributes (TimeKp Pro): HAL trap, no
 *   public prototype; ABI Boolean set, UInt8 attr, UInt8 *valueP
 *   from call sites; attr 0x12 = backlight state.
 * 643 $A413 PhoneNumberLookupCustom (QRMail): official
 *   void PhoneNumberLookupCustom(FieldType *fldP,
 *     AddrLookupParamsType *params, Boolean useClipboard)
 *   (API Reference, Miscellaneous UI; params layout 36 bytes).
 * 644 $A069 DmSetResourceInfo (RsrcEdit): official
 *   Err DmSetResourceInfo(DmOpenRef dbP, UInt16 index,
 *     DmResType *resTypeP, DmResID *resIDP) (DataMgr.h);
 *   NULL pointer leaves that item unchanged.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { EXPECTED_TRAP_COUNT, implementedTrapCount } =
  require('./trap-count.js');
let fails = 0;
const check = (n, c, x) => {
  console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? ' — ' + x : ''));
  if (!c) fails++;
};
const FCC = (s) => { let v = 0; for (const c of s) v = ((v << 8) | c.charCodeAt(0)) >>> 0; return v; };
function makeOs() {
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm.install(); palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  return { cpu, palm };
}
const SP = 0x2F0000, BUF = 0x2D0000;
function call(cpu, palm, trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 48; i++) cpu.w8(SP + i, 0);
  if (setup) setup();
  palm._dispatchHle(trap);
  return cpu.d[0];
}
const byteSlot = (cpu, off, v) => cpu.w16(SP + off, (v & 0xFF) << 8);

{ const { palm } = makeOs();
  for (const [t, n] of [[0xA372, 'HwrDisplayAttributes'],
      [0xA413, 'PhoneNumberLookupCustom'],
      [0xA069, 'DmSetResourceInfo']]) {
    check('trap ' + n, typeof palm.traps[t] === 'function' &&
      trapName(t) === n, trapName(t));
  }
  check('trap count 768', EXPECTED_TRAP_COUNT === 768 &&
    implementedTrapCount(palm) === 768, EXPECTED_TRAP_COUNT);
}
{ const { cpu, palm } = makeOs();
  cpu.w8(BUF, 0xEE);
  let err = call(cpu, palm, 0xA372, () => {
    byteSlot(cpu, 0, 0); byteSlot(cpu, 2, 0x12); cpu.w32(SP + 4, BUF);
  }) & 0xFFFF;
  check('642 get backlight off', err === 0 && cpu.r8(BUF) === 0);
  cpu.w8(BUF, 1);
  err = call(cpu, palm, 0xA372, () => {
    byteSlot(cpu, 0, 1); byteSlot(cpu, 2, 0x12); cpu.w32(SP + 4, BUF);
  }) & 0xFFFF;
  check('642 set backlight on', err === 0 && palm.hwrBacklight === true);
  cpu.w8(BUF, 0xEE);
  call(cpu, palm, 0xA372, () => {
    byteSlot(cpu, 0, 0); byteSlot(cpu, 2, 0x12); cpu.w32(SP + 4, BUF);
  });
  check('642 get backlight on', cpu.r8(BUF) === 1);
  cpu.w8(BUF, 0xEE);
  err = call(cpu, palm, 0xA372, () => {
    byteSlot(cpu, 0, 0); byteSlot(cpu, 2, 0x7F); cpu.w32(SP + 4, BUF);
  }) & 0xFFFF;
  check('642 unknown attr errors, value untouched',
    err !== 0 && cpu.r8(BUF) === 0xEE, err.toString(16));
  const st = palm.exportSystemResidentState();
  const { palm: p2 } = makeOs();
  p2.importSystemResidentState(st);
  check('642 backlight resident round-trip', p2.hwrBacklight === true);
}
{ const { palm } = makeOs();
  const e = { display: 'Yamada, Taro', phone: '090-1',
    fields: ['Yamada', 'Taro', 'ACME', '090-1', 't@example.jp'],
    phoneFlags: (4 << 4) | 7, uniqueID: 42 };
  check('643 field email by label',
    palm._addrLookupField(e, 18) === 't@example.jp');
  check('643 field mobile by label',
    palm._addrLookupField(e, 21) === '090-1');
  check('643 format string',
    palm._addrLookupFormat(e, '^first - ^email') ===
    'Taro - t@example.jp');
  check('643 sortField/listPhone',
    palm._addrLookupField(e, 22) === 'Yamada, Taro' &&
    palm._addrLookupField(e, 23) === '090-1');
}
{ const { cpu, palm } = makeOs();
  const writeStr = (p, s) => {
    for (let i = 0; i < s.length; i++) cpu.w8(p + i, s.charCodeAt(i));
    cpu.w8(p + s.length, 0);
  };
  writeStr(BUF, 'TestResDB');
  let err = call(cpu, palm, 0xA041, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, BUF);
    cpu.w32(SP + 6, FCC('TEST')); cpu.w32(SP + 10, FCC('DATA'));
    cpu.w16(SP + 14, 1);
  }) & 0xFFFF;
  check('644 create res db', err === 0, err);
  const db = palm.databases.find(d => d.name === 'TestResDB');
  call(cpu, palm, 0xA049, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, db.localId); cpu.w16(SP + 6, 3);
  });
  const ref = cpu.a[0] >>> 0;
  call(cpu, palm, 0xA06C, () => {
    cpu.w32(SP, ref); cpu.w32(SP + 4, FCC('tSTR'));
    cpu.w16(SP + 8, 1000); cpu.w32(SP + 10, 32);
  });
  const h = cpu.a[0] >>> 0;
  check('644 new resource', h !== 0);
  cpu.w32(BUF + 0x100, FCC('data')); cpu.w16(BUF + 0x104, 2000);
  err = call(cpu, palm, 0xA069, () => {
    cpu.w32(SP, ref); cpu.w16(SP + 4, 0);
    cpu.w32(SP + 6, BUF + 0x100); cpu.w32(SP + 10, BUF + 0x104);
  }) & 0xFFFF;
  check('644 rename type+id', err === 0, err);
  let idx = call(cpu, palm, 0xA065, () => {
    cpu.w32(SP, ref); cpu.w32(SP + 4, FCC('data'));
    cpu.w16(SP + 8, 2000); cpu.w32(SP + 10, 0);
  }) | 0;
  check('644 find renamed', idx === 0, idx);
  idx = call(cpu, palm, 0xA065, () => {
    cpu.w32(SP, ref); cpu.w32(SP + 4, FCC('tSTR'));
    cpu.w16(SP + 8, 1000); cpu.w32(SP + 10, 0);
  }) | 0;
  check('644 old name gone', idx === -1, idx);
  cpu.w32(BUF + 0x100, FCC('zzzz'));
  err = call(cpu, palm, 0xA069, () => {
    cpu.w32(SP, ref); cpu.w16(SP + 4, 0);
    cpu.w32(SP + 6, BUF + 0x100); cpu.w32(SP + 10, 0);
  }) & 0xFFFF;
  check('644 NULL id unchanged', err === 0 &&
    db.runtimeRes[0].type === 'zzzz' && db.runtimeRes[0].id === 2000);
  err = call(cpu, palm, 0xA069, () => {
    cpu.w32(SP, ref); cpu.w16(SP + 4, 99);
    cpu.w32(SP + 6, BUF + 0x100); cpu.w32(SP + 10, 0);
  }) & 0xFFFF;
  check('644 index out of range errors', err !== 0, err.toString(16));
}

{ const { cpu, palm } = makeOs();
  // 645: fresh storage chunk zeroed even over residue.
  const a1 = palm.heap.allocStorage(64);
  for (let i = 0; i < 64; i++) cpu.w8(a1 + i, 0xAB);
  palm.heap.free(a1);
  const a2 = palm.heap.allocStorage(64);
  let zero = true;
  for (let i = 0; i < 64; i++) if (cpu.r8(a2 + i)) zero = false;
  check('645 storage alloc zero-initialized', zero);
  // 646: SysStringByIndex refuses low/wrapping destination.
  cpu.w16(0x2000, 0xAFFF); cpu.w16(0x2008, 0xAFFE);
  call(cpu, palm, 0xA2F5, () => {
    cpu.w16(SP, 1240); cpu.w16(SP + 2, 0);
    cpu.w32(SP + 4, 0x20002000); cpu.w16(SP + 8, 0x7FFF);
  });
  check('646 sentinels intact after wrapped strP',
    cpu.r16(0x2000) === 0xAFFF && cpu.r16(0x2008) === 0xAFFE);
}
console.log(fails ? `FAILURES ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
