'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 243: $A08C SysReset was unimplemented; BGammon called
 * it 287 times in the focus-32 monkey run (§4-345) after its
 * "insufficient memory, killed by death" alert.
 *
 * Documented prototype (SystemMgr.h, CoreTraps.h
 * sysTrapSysReset 0xA08C):
 *   void SysReset(void)
 * A soft reset: the device reboots and the call never
 * returns -- no appStopEvent, no cleanup, unsaved in-memory
 * state lost, resident system state dropped, Launcher from
 * the stored databases.
 *
 * Parm models it as a reset request to the host
 * (palm.resetRequested): CPU halted sticky, appExited set
 * with exit code 0, pending launch request dropped. The
 * page frame loop then runs the same doReset as the
 * ⋯-menu soft reset; the monkey harness counts it as a
 * normal 'sys-reset' exit and reboots to the Launcher with
 * resident state dropped.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, SESSION_RESET_MANIFEST } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// Guest app: writes a magic, calls SysReset, and would write
// a second magic if the call ever returned.
const src = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        move.l  #$53524553, $52000
        sys     #$8C
        move.l  #$DEADBEEF, $52004
        moveq   #0, d0
        rts
`;
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('SysResetTest', 'SRST', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
check('SysReset trap is implemented',
  typeof palm.traps[0xA08C] === 'function');
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
check('resetRequested starts false', palm.resetRequested === false);
check('resetRequested is session state (cleared between sessions)',
  SESSION_RESET_MANIFEST.session.includes('resetRequested'));

// A pending launch request must die with the old OS.
palm.launchRequest = { creator: 'test', type: 'appl', cmd: 0 };
launchApp(cpu, palm, prcBytes);
let steps = 0;
while (!cpu.halted && steps < 2000000) { cpu.step(); steps++; }
check('guest ran up to the SysReset call', cpu.r32(0x52000) === 0x53524553,
  'magic=0x' + cpu.r32(0x52000).toString(16));
check('SysReset never returns to guest code', cpu.r32(0x52004) !== 0xDEADBEEF,
  'after=0x' + cpu.r32(0x52004).toString(16));
check('resetRequested is set for the host', palm.resetRequested === true);
check('appExited is set (hosts watching only that still leave)',
  palm.appExited === true);
check('exit code is 0 (not an abnormal exit)', palm.exitCode === 0);
check('CPU is halted', cpu.halted === true);
check('no CPU error', !cpu.error, cpu.error || '');
check('pending launch request is dropped', palm.launchRequest === null);
check('no unimplemented traps logged', palm.trapLog.length === 0,
  JSON.stringify(palm.trapLog));
check('SysReset was counted as an implemented trap call',
  (palm.callCounts.get(0xA08C) || 0) === 1,
  'calls=' + (palm.callCounts.get(0xA08C) || 0));

// Direct call on a fresh instance: same contract, and a
// second call is harmless (the device is already resetting).
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
palm2.traps[0xA08C](palm2);
check('direct call sets resetRequested', palm2.resetRequested === true);
check('direct call halts the CPU', cpu2.halted === true);
palm2.traps[0xA08C](palm2);
check('second call stays resetting', palm2.resetRequested === true &&
  palm2.appExited === true && palm2.exitCode === 0);

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
