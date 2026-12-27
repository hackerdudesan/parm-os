'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/MiniGolf.prc', 'testapp/Hanoi.prc');
/*
 * §4-97 (ToDo 25): trap $A093 SysGetTrapAddress -- the user reversed
 * the §4-61 decision ("do not implement; fatal-stop the app when it
 * is called") and asked for the call to end normally with no error.
 * Public signature: void *SysGetTrapAddress(UInt16 trapNum).
 *
 * On hardware the return value is the trap routine's ROM address,
 * and the standard existence test compares it against the address
 * of sysTrapSysUnimplemented ($A08A): an unimplemented trap resolves
 * to that same address. Parm is HLE and has no real code addresses,
 * so the implementation hands out stable synthetic ones from
 * 0x10000000 (the DragonBall ROM base on hardware; this emulator's
 * RAM map ends at 0xFFFFFF): one distinct address per implemented
 * trap, the $A08A address for everything else.
 *
 * Verification: testapp/gtatest.asm performs the comparison pattern
 * in-app for six trap numbers and records the raw addresses; the
 * real apps that motivated both policies are booted too -- MiniGolf
 * (the §4-61 fatal-stop example) and Hanoi (whose SysFatalAlert
 * loop §4-61 feared) must now run with no halt and no error log.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

check('trap $A093 is named SysGetTrapAddress', trapName(0xA093) === 'SysGetTrapAddress', trapName(0xA093));

const src = fs.readFileSync(path.join(__dirname, '../testapp/gtatest.asm'), 'utf8');
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('GtaTest', 'GTAT', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
check('SysGetTrapAddress is registered', typeof palm.traps[0xA093] === 'function');
check('implemented trap count matches source definitions', Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  'count=' + Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

launchApp(cpu, palm, prcBytes);
let steps = 0;
while (!cpu.halted && steps < 2000000) { cpu.step(); steps++; }
check('app exits cleanly', palm.appExited === true && !cpu.error, cpu.error || '');
check('app completed (GTAK magic)', cpu.r32(0x52000) === 0x4754414B,
  'magic=0x' + cpu.r32(0x52000).toString(16));
check('SysGetTrapAddress called 6 times', (palm.callCounts.get(0xA093) || 0) === 6,
  'calls=' + (palm.callCounts.get(0xA093) || 0));
check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no errors logged', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
check('no fatal stop', !palm.fatalStop, palm.fatalStop || '');

const ADDR = (n) => 0x10000000 + (n - 0xA000) * 4;
const unimpl = cpu.r32(0x52008) >>> 0;
check('SysUnimplemented address is the synthetic $A08A address', unimpl === ADDR(0xA08A), 'addr=0x' + unimpl.toString(16));
check('implemented trap (StrToLower) differs from SysUnimplemented', (cpu.r32(0x52004) >>> 0) !== unimpl, 'addr=0x' + (cpu.r32(0x52004) >>> 0).toString(16));
check('implemented trap (StrToLower) gets its own synthetic address', (cpu.r32(0x52004) >>> 0) === ADDR(0xA0CF), 'addr=0x' + (cpu.r32(0x52004) >>> 0).toString(16));
check('unimplemented trap (MemPtrCardNo) equals the SysUnimplemented address', (cpu.r32(0x5200C) >>> 0) === unimpl, 'addr=0x' + (cpu.r32(0x5200C) >>> 0).toString(16));
check('same trap returns the same address every time', (cpu.r32(0x52010) >>> 0) === (cpu.r32(0x52004) >>> 0));
check('each implemented trap gets a distinct address (StrCopy)', (cpu.r32(0x52014) >>> 0) === ADDR(0xA0C5) && (cpu.r32(0x52014) >>> 0) !== (cpu.r32(0x52004) >>> 0), 'addr=0x' + (cpu.r32(0x52014) >>> 0).toString(16));
check('SysGetTrapAddress itself counts as implemented', (cpu.r32(0x52018) >>> 0) === ADDR(0xA093), 'addr=0x' + (cpu.r32(0x52018) >>> 0).toString(16));
check('synthetic addresses stay outside the 16 MiB RAM map', unimpl >= 0x1000000 && (cpu.r32(0x52004) >>> 0) >= 0x1000000);

// ---------- the real apps behind §4-61 ----------
// Both call $A093 at boot. Under §4-61 MiniGolf fatal-stopped there
// and Hanoi was expected to run into a SysFatalAlert loop; with the
// comparison semantics above, both must simply run.
const systemBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')));
for (const appFile of ['MiniGolf.prc', 'Hanoi.prc']) {
  const c = new CPU68K();
  const p = new PalmOS(c);
  launchApp(c, p, new Uint8Array(fs.readFileSync(path.join(__dirname, '../testapp', appFile))), { systemBytes });
  let n = 0;
  while (n < 6000000 && !c.halted && !p.appExited && !c.error) { c.step(); n++; }
  check(appFile + ' calls SysGetTrapAddress', (p.callCounts.get(0xA093) || 0) >= 1, 'calls=' + (p.callCounts.get(0xA093) || 0));
  check(appFile + ' is NOT halted by the call', c.halted === false && !p.fatalStop, p.fatalStop || '');
  check(appFile + ' logs no error', p.errorLog.length === 0 && !c.error, JSON.stringify(p.errorLog) + (c.error || ''));
}

console.log(fails === 0 ? 'SYSGETTRAPADDRESS ALL PASS' : ('SYSGETTRAPADDRESS FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
