'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDos 512-514: unimplemented traps from the 2026-12-23
 * rotation-40 monkey run (120,000 inputs completed):
 *   512 $A3AD EvtSetAutoOffTimer (PocketDoan, 6 calls)
 *   513 $A297 PwdExists (SysInfo, 3 calls)
 *   514 $A271 PenCalibrate (SysInfo, 1 call)
 * Documented prototypes (Palm OS SDK 3.5 headers):
 *   Err EvtSetAutoOffTimer(EvtSetAutoOffCmd cmd, UInt16 timeout)
 *     SYS_TRAP(sysTrapEvtSetAutoOffTimer)  // SysEvtMgr.h
 *     cmd: SetAtLeast=0, SetExactly=1, SetAtMost=2,
 *          SetDefault=3, ResetTimer=4
 *   Boolean PwdExists() SYS_TRAP(sysTrapPwdExists) // Password.h
 *   Err PenCalibrate(PointType *digTopLeftP,
 *     PointType *digBotRightP, PointType *scrTopLeftP,
 *     PointType *scrBotRightP)
 *     SYS_TRAP(sysTrapPenCalibrate) // PenMgr.h
 * Parm has no real power-off, no password system and no
 * digitizer coordinate space (raw == screen), so: SetDefault
 * updates the auto-off default state, the other commands
 * succeed as timer no-ops, an unknown command is
 * evtErrParamErr (0x0701); PwdExists is false; PenCalibrate
 * validates its four points (NULL -> penErrBadParam 0x0B01)
 * and otherwise succeeds as an identity calibration. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000;
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  return { cpu, palm };
}
function call(cpu, palm, trap, words) {
  cpu.a[7] = SP;
  words.forEach((w, i) => cpu.w16(SP + 2 * i, w & 0xFFFF));
  if (typeof palm.traps[trap] !== 'function') return null;
  palm.traps[trap](palm);
  return cpu.d[0] & 0xFFFF;
}
function callPtrs(cpu, palm, trap, ptrs) {
  cpu.a[7] = SP;
  ptrs.forEach((p, i) => cpu.w32(SP + 4 * i, p >>> 0));
  if (typeof palm.traps[trap] !== 'function') return null;
  palm.traps[trap](palm);
  return cpu.d[0] & 0xFFFF;
}
{
  const { palm } = makeOs();
  for (const [trap, name] of [[0xA3AD, 'EvtSetAutoOffTimer'],
      [0xA297, 'PwdExists'], [0xA271, 'PenCalibrate']])
    check(name + ' trap handler exists',
      typeof palm.traps[trap] === 'function');
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);
}
{ // 512 EvtSetAutoOffTimer
  const { cpu, palm } = makeOs();
  const before = palm.autoOffSecs;
  check('SetAtLeast succeeds', call(cpu, palm, 0xA3AD, [0, 60]) === 0);
  check('SetExactly succeeds', call(cpu, palm, 0xA3AD, [1, 60]) === 0);
  check('SetAtMost succeeds', call(cpu, palm, 0xA3AD, [2, 60]) === 0);
  check('timer commands keep the default', palm.autoOffSecs === before,
    palm.autoOffSecs);
  check('SetDefault succeeds', call(cpu, palm, 0xA3AD, [3, 300]) === 0);
  check('SetDefault updates auto-off state', palm.autoOffSecs === 300,
    palm.autoOffSecs);
  check('ResetTimer succeeds', call(cpu, palm, 0xA3AD, [4, 0]) === 0);
  check('ResetTimer keeps the default', palm.autoOffSecs === 300);
  check('unknown command is evtErrParamErr',
    call(cpu, palm, 0xA3AD, [9, 60]) === 0x0701);
}
{ // 513 PwdExists: no password system, like a device with none set
  const { cpu, palm } = makeOs();
  check('PwdExists is false', call(cpu, palm, 0xA297, []) === 0);
}
{ // 514 PenCalibrate
  const { cpu, palm } = makeOs();
  const pts = [0x2E1000, 0x2E1004, 0x2E1008, 0x2E100C];
  check('four points succeed',
    callPtrs(cpu, palm, 0xA271, pts) === 0);
  for (let i = 0; i < 4; i++) {
    const bad = pts.slice(); bad[i] = 0;
    check('NULL point ' + i + ' is penErrBadParam',
      callPtrs(cpu, palm, 0xA271, bad) === 0x0B01);
  }
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
