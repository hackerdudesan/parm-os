'use strict';
/*
 * ToDos 660-662: unimplemented-trap batch from the 2026-12-30
 * app-rotation probe (reference ROM fatal-alerts on all three;
 * OS 5-era traps).
 * 660 $A3B0 DmOpenDBNoOverlay (CallRec Installer): official
 *   DmOpenRef DmOpenDBNoOverlay(UInt16 cardNo, LocalID dbID,
 *     UInt16 mode) (SDK Reference, Data Manager; DataMgr.h) --
 *   DmOpenDatabase without merging a locale overlay database.
 * 661 $A443 OEMDispatch2 (PocketJam/multiform): selector in D2,
 *   vendor-private OEM layer; no OEM layer in Parm, errNone.
 * 662 $A470 PinsDispatch (PocketJam/multiform): Pen Input
 *   Manager, selector in D2 (PenInputMgr.h PINS_TRAP):
 *   UInt16 PINGetInputAreaState(void) sel 0,
 *   Err PINSetInputAreaState(UInt16) sel 1,
 *   UInt16 PINGetInputTriggerState(void) sel 2,
 *   Err PINSetInputTriggerState(UInt16) sel 3,
 *   Err StatShow(void)/StatHide(void) sel 4/5.
 *   Fixed 160x160, no DIA/status bar: None states, setters
 *   accepted with errNone.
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

{ const { palm } = makeOs();
  for (const [t, n] of [[0xA3B0, 'DmOpenDBNoOverlay'],
      [0xA443, 'OEMDispatch2'], [0xA470, 'PinsDispatch']]) {
    check('trap ' + n, typeof palm.traps[t] === 'function' &&
      trapName(t) === n, trapName(t));
  }
  check('trap count derived', EXPECTED_TRAP_COUNT ===
    implementedTrapCount(palm), EXPECTED_TRAP_COUNT);
}
{ const { cpu, palm } = makeOs();
  const writeStr = (p, s) => {
    for (let i = 0; i < s.length; i++) cpu.w8(p + i, s.charCodeAt(i));
    cpu.w8(p + s.length, 0);
  };
  writeStr(BUF, 'NoOverlayDB');
  let err = call(cpu, palm, 0xA041, () => { // DmCreateDatabase
    cpu.w16(SP, 0); cpu.w32(SP + 2, BUF);
    cpu.w32(SP + 6, FCC('TEST')); cpu.w32(SP + 10, FCC('DATA'));
    cpu.w16(SP + 14, 0);
  }) & 0xFFFF;
  check('660 create db', err === 0, err);
  const db = palm.databases.find(d => d.name === 'NoOverlayDB');
  // dmModeReadOnly open succeeds and is a real open ref.
  call(cpu, palm, 0xA3B0, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, db.localId); cpu.w16(SP + 6, 1);
  });
  const ref = cpu.a[0] >>> 0;
  check('660 open read-only', ref !== 0 && palm._dbFromRef(ref) === db);
  check('660 dmErr cleared on success', palm._dmErr === 0, palm._dmErr);
  // Read-only ref rejects writes like a DmOpenDatabase ref.
  err = call(cpu, palm, 0xA051, () => { cpu.w32(SP, ref); cpu.w16(SP + 4, 0); }) & 0xFFFF;
  check('660 read-only ref enforced (DmSetRecordInfo)',
    err === 0x0204, err.toString(16));
  err = call(cpu, palm, 0xA04A, () => cpu.w32(SP, ref)) & 0xFFFF;
  check('660 close', err === 0, err);
  // Unknown dbID: NULL + dmErrCantFind for DmGetLastErr.
  call(cpu, palm, 0xA3B0, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, 0x00ABCDEF); cpu.w16(SP + 6, 1);
  });
  check('660 unknown dbID NULL', (cpu.a[0] >>> 0) === 0);
  const lastErr = call(cpu, palm, 0xA04E) & 0xFFFF; // DmGetLastErr
  check('660 dmErrCantFind', lastErr === 0x0207, lastErr.toString(16));
}
{ const { cpu, palm } = makeOs();
  for (const sel of [0x0000, 0x0200, 0x020F, 0xFFFF]) {
    const err = call(cpu, palm, 0xA443, () => { cpu.d[2] = sel; }) & 0xFFFF;
    check('661 OEMDispatch2 sel ' + sel.toString(16) + ' errNone', err === 0);
  }
}
{ const { cpu, palm } = makeOs();
  const pins = (sel, arg) => call(cpu, palm, 0xA470, () => {
    cpu.d[2] = sel; if (arg !== undefined) cpu.w16(SP, arg);
  }) & 0xFFFF;
  check('662 PINGetInputAreaState = pinInputAreaNone(2)', pins(0) === 2);
  check('662 PINSetInputAreaState(closed) errNone', pins(1, 0) === 0);
  check('662 area state still None after set', pins(0) === 2);
  check('662 PINGetInputTriggerState = pinInputTriggerNone(2)', pins(2) === 2);
  check('662 PINSetInputTriggerState(disabled) errNone', pins(3, 1) === 0);
  check('662 trigger state still None after set', pins(2) === 2);
  check('662 StatShow errNone', pins(4) === 0);
  check('662 StatHide errNone', pins(5) === 0);
  check('662 unknown selector returns 0', pins(0x7F) === 0);
}
console.log(fails ? ('FAILURES ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
