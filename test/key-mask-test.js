'use strict';
/*
 * §4-112 (ToDo 61): KeySetMask must NOT filter KeyCurrentState.
 *
 * User report 2026-12-01: Climb2002's title screen says PUSH START
 * but no button press ever started the game on his phone.
 *
 * Root cause (measured):
 * Climb2002 polls KeyCurrentState in its title loop and ANDs the
 * result with 0x7E itself (two call sites decoded). At startup it
 * calls KeySetMask(0xFFFFFF81) -- the game keys (page up/down,
 * hard 1-4) masked OUT -- because it wants those keys to stop
 * generating keyDown events (and stop switching apps) while it
 * polls them directly. SDK KeyMgr.h defines the mask as exactly
 * that: "the hardware key mask which controls if the key generates
 * a keyDownEvent". Parm applied the mask to KeyCurrentState (and
 * to the §4-111 hardware key byte) instead, so under the game's
 * own mask every poll read 0 and the game could never start. On
 * the real OS the same binary starts fine.
 *
 * Fix (general path): _keyState() returns the raw physical state;
 * KeyCurrentState and the 0xFFF419 byte serve it unmasked. The
 * mask now gates only keyDown event generation in queueKey (the
 * state pulse still happens). KeySetMask stores/returns the full
 * UInt32 (keyBitsAll = 0xFFFFFFFF default), and the mask resets
 * at every SysAppStartup so a masking app cannot leave the
 * Launcher/PIMs without key events after it exits.
 *
 * This suite pins, on a synthetic app with hard button 2 held by
 * the host: KeyCurrentState and the hardware byte stay 0x10 under
 * a 0xFFFFFF81 mask, the mask round-trips as UInt32, and (driving
 * the trap handler directly) a masked-out key generates no
 * keyDown event while its state pulse remains visible and text
 * keys are unaffected. The Climb2002 behaviour itself is pinned
 * by test/climb2002-start-test.js.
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

const src = fs.readFileSync(path.join(__dirname, '../testapp/keymasktest.asm'), 'utf8');
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('KeyMaskTest', 'KMGT', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.setKeyState(0x0205, true); // host holds hard button 2 (bit 0x10)
launchApp(cpu, palm, prcBytes);
let steps = 0;
while (!cpu.halted && !palm.appExited && steps < 500000) { cpu.step(); steps++; }
check('app exits cleanly', palm.appExited === true && !cpu.error, cpu.error || '');
check('app completed (KMOK magic)', cpu.r32(0x50100) === 0x4B4D4F4B,
  'magic=0x' + cpu.r32(0x50100).toString(16));

const rec = (i) => cpu.r32(0x50000 + i * 4) >>> 0;
check('rec0 KeyCurrentState before mask = 0x10', rec(0) === 0x10, hex(rec(0)));
check('rec1 KeySetMask returns previous mask 0xFFFFFFFF', rec(1) === 0xFFFFFFFF, hex(rec(1)));
check('rec2 KeyCurrentState UNDER mask 0xFFFFFF81 still = 0x10', rec(2) === 0x10, hex(rec(2)));
check('rec3 hardware byte $F419 under mask still = 0x10', rec(3) === 0x10, hex(rec(3)));
check('rec4 second KeySetMask returns 0xFFFFFF81', rec(4) === 0xFFFFFF81, hex(rec(4)));
check('rec5 KeyCurrentState after restore = 0x10', rec(5) === 0x10, hex(rec(5)));

// Event gating, driving the KeySetMask trap handler directly
// (a7 points at the argument, per the trap ABI).
function callKeySetMask(mask) {
  cpu.a[7] = 0x4F000;
  cpu.w32(0x4F000, mask >>> 0);
  palm.traps[0xA2CF](palm);
  return cpu.d[0] >>> 0;
}
check('trap KeySetMask(0xFFFFFF81) returns 0xFFFFFFFF', callKeySetMask(0xFFFFFF81) === 0xFFFFFFFF);
check('keyMask field holds the full UInt32', palm.keyMask === 0xFFFFFF81, hex(palm.keyMask || 0));
const q0 = palm.eventQueue.length;
palm.queueKey(0x0C); // page down: bit 0x04, masked out
check('masked-out key generates NO keyDown event', palm.eventQueue.length === q0,
  `queue ${q0} -> ${palm.eventQueue.length}`);
check('masked-out key state pulse still visible', (palm._keyState() & 0x04) !== 0,
  'state=0x' + palm._keyState().toString(16));
palm.queueKey(0x61); // 'a': not a hard key, never gated
check('text key still generates an event', palm.eventQueue.length === q0 + 1);
check('trap restore returns 0xFFFFFF81', callKeySetMask(0xFFFFFFFF) === 0xFFFFFF81);
palm.queueKey(0x0C);
check('unmasked key generates an event again', palm.eventQueue.length === q0 + 2);
check('no errors logged', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
