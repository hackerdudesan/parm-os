'use strict';
/*
 * §4-111 (ToDo 62): the hardware key-state byte must serve live values.
 *
 * User instruction 2026-12-01: record which apps read hardware memory
 * directly (and which addresses), and make Parm return appropriate
 * values for those reads. Target machine: Palm IIIc + OS 3.5.
 *
 * Survey (headless runs with the CPU read functions wrapped, plus a
 * static decode of Galax's HandleKbd): of all bundled/test games,
 * exactly one direct hardware read needs a live value --
 *
 *   Galax, on its first-generation machine path (taken when
 *   FtrGet('psys', sysFtrNumProcessorID) reports the original 68328;
 *   since §4-109 Parm reports the 68EZ328, so this path is dormant
 *   here, but any app that reads the byte unconditionally hits it):
 *       move.b $F419.w, d0 / andi.w #$007F, d0
 *   abs.W sign-extends, so the byte lives at 0xFFFFF419 -- an I/O-port
 *   data byte in the DragonBall register window, 0xFFF419 on Parm's
 *   24-bit bus. Forcing Galax down that path in a harness measured
 *   1,552 polls of the byte during one demo cycle and ZERO
 *   KeyCurrentState calls; with Parm never maintaining the byte it
 *   stayed 0 and the demo could never be broken by a key press.
 *   Writing the KeyCurrentState bit layout into it (0x10 = hard
 *   button 2) broke the demo into PlayGame, proving the port byte
 *   carries the same bits as KeyCurrentState.
 *
 * Other survey hits, all judged NOT hardware reads needing values:
 *   - 0x000000-7 / 0x002008-9 in most apps: the CPU reset vectors and
 *     the prcloader's own sentinel area (Parm-internal reads).
 *   - TapStepMusic: 0xFF0002/0xFF0004 polled millions of times are
 *     Parm's own pen registers read through the firmware; its
 *     0xFFB446+ reads are its own pointer table (values are heap
 *     pointers it stored itself).
 *   - Lemmings 0xFFFC02, TapStepMusic 0xFFFA36/0xFFF004: one-shot
 *     reads that expect 0.
 *   - NapalmRacing: a linear scan of 0x000000-0x000205 at startup.
 *   - STASOL_GRAY: a strided scan of 0x00191C-0x003837 (its splash
 *     bitmap source; that defect is ToDo 51, a different matter).
 *
 * Fix (general path, no per-app branches): cpu68k gains a generic
 * memory-mapped I/O read mechanism (ioRead: addr -> () => byte), and
 * PalmOS registers the key-state byte to serve the live
 * KeyCurrentState bits on every read -- so direct readers observe
 * presses, holds and the 120 ms queueKey pulse expiry exactly like
 * KeyCurrentState callers do.
 *
 * This suite pins, on a synthetic app polling the byte both ways
 * (abs.W and via a 32-bit pointer): 0 with no key, the held hard
 * button's bit while held, 0 again after release, and the page-down
 * bit during a queueKey pulse. Before the fix every sample stayed 0.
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

const src = fs.readFileSync(path.join(__dirname, '../testapp/keyregtest.asm'), 'utf8');
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('KeyRegTest', 'KRGT', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
check('key-state byte is registered as memory-mapped I/O',
  !!cpu.ioRead && typeof cpu.ioRead.get(0xFFF419) === 'function');
check('byte reads 0 with no key held', cpu.r8(0xFFF419) === 0, 'v=0x' + cpu.r8(0xFFF419).toString(16));
check('word read across the byte is 0 too', cpu.r16(0xFFF418) === 0);

launchApp(cpu, palm, prcBytes);
function run(n) { for (let i = 0; i < n && !cpu.error && !cpu.halted; i++) cpu.step(); }
function ring(base) { const out = []; for (let i = 0; i < 64; i++) out.push(cpu.mem[base + i]); return out; }
function resetRings() { cpu.mem.fill(0xEE, 0x50000, 0x500C0); }

// Phase 1: no input -- every sample of both rings must be 0.
resetRings(); run(200000);
check('abs.W samples all 0 with no key', ring(0x50000).every(v => v === 0),
  'distinct=' + [...new Set(ring(0x50000))].join(','));
check('pointer samples all 0 with no key', ring(0x50080).every(v => v === 0),
  'distinct=' + [...new Set(ring(0x50080))].join(','));

// Phase 2: hold hard button 2 (chr 0x0205 -> keyBitHard2 0x0010).
resetRings();
palm.setKeyState(0x0205, true);
run(200000);
check('byte serves the held bit directly', cpu.r8(0xFFF419) === 0x10, 'v=0x' + cpu.r8(0xFFF419).toString(16));
check('abs.W samples see 0x10 while held', ring(0x50000).every(v => v === 0x10),
  'distinct=' + [...new Set(ring(0x50000))].join(','));
check('pointer samples see 0x10 while held', ring(0x50080).every(v => v === 0x10),
  'distinct=' + [...new Set(ring(0x50080))].join(','));
check('KeyCurrentState agrees', palm._keyState() === 0x10);

// Phase 3: release -- samples return to 0.
palm.setKeyState(0x0205, false);
resetRings(); run(200000);
check('abs.W samples back to 0 after release', ring(0x50000).every(v => v === 0),
  'distinct=' + [...new Set(ring(0x50000))].join(','));

// Phase 4: a queueKey page-down press pulses keyBitPageDown (0x0004)
// for ~120 ms of wall time; the polling app must observe it.
resetRings();
palm.queueKey(0x0C);
const t0 = Date.now();
let saw = false;
while (Date.now() - t0 < 100) { run(20000); if (ring(0x50000).includes(0x04)) { saw = true; break; } }
check('queueKey pulse is visible to the direct reader', saw,
  'distinct=' + [...new Set(ring(0x50000))].join(','));
check('no errors logged', palm.errorLog.length === 0 && !cpu.error,
  JSON.stringify(palm.errorLog) + (cpu.error || ''));

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
