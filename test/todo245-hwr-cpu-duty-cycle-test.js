'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 245: $A243 HwrSetCPUDutyCycle was unimplemented;
 * Atomica (4x) and Candy (1x) called it in the focus-32
 * monkey run (§4-345, internal 265, 91,564 inputs).
 *
 * Official-document check (2026-12-16): this is an internal
 * HAL trap. The Palm OS 3.5 / 5 SDK CoreTraps.h defines
 * sysTrapHwrSetCPUDutyCycle 0xA243 (in the Hwr* block
 * between sysTrapHwrSetSystemClock and
 * sysTrapHwrDisplayInit), but no public SDK header declares
 * a prototype and the API Reference has no entry for it --
 * it is the Hardware Manager's CPU burst-duty-cycle setter
 * (DragonBall power control: the CPU clock runs duty/31 of
 * the time in burst mode, 0/31 is doze).
 *
 * Parm is not cycle-accurate (instruction-set-level CPU),
 * so there is no clock to throttle: the call records the
 * requested UInt16 duty value as resident hardware state
 * (kept across app switches, cleared on reset, like the
 * register it programs) and returns the previous value in
 * D0 -- harmless if the real prototype is void, and the
 * restore-old-value pattern if it is not. No timing,
 * event, or power behaviour changes.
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

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const SP = 0x8000;
cpu.a[7] = SP;
check('HwrSetCPUDutyCycle trap is implemented',
  typeof palm.traps[0xA243] === 'function');
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
check('cpuDutyCycle is resident state (kept across app switches)',
  SESSION_RESET_MANIFEST.resident.includes('cpuDutyCycle'));

const setDuty = (v) => {
  cpu.w16(SP, v);
  palm.traps[0xA243](palm);
  return cpu.d[0] & 0xFFFF;
};
check('initial duty reads as the previous value 0', setDuty(31) === 0);
check('duty 31 recorded', palm.cpuDutyCycle === 31);
check('setting 0 returns previous 31', setDuty(0) === 31);
check('duty 0 recorded', palm.cpuDutyCycle === 0);
check('setting 16 returns previous 0', setDuty(16) === 0);
check('raw UInt16 value is kept (no clamping to 31)',
  setDuty(0x1234) === 16 && palm.cpuDutyCycle === 0x1234);

// Resident state: the value carries across an app switch
// through the system resident bundle.
const exported = palm.exportSystemResidentState();
check('export carries cpuDutyCycle', exported.cpuDutyCycle === 0x1234);
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
palm2.importSystemResidentState(exported);
check('imported duty value', palm2.cpuDutyCycle === 0x1234);

// Guest code path: push a word argument, call the trap,
// store D0; the call must return normally with no
// unimplemented-trap log entry.
const src = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        move.w  #31, -(sp)
        sys     #$243
        addq.l  #2, sp
        move.w  d0, $52000
        move.w  #7, -(sp)
        sys     #$243
        addq.l  #2, sp
        move.w  d0, $52002
        moveq   #0, d0
        rts
`;
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('DutyCycleTest', 'DUTY', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);
const cpu3 = new CPU68K();
const palm3 = new PalmOS(cpu3);
launchApp(cpu3, palm3, prcBytes);
let steps = 0;
while (!cpu3.halted && !palm3.appExited && steps < 2000000) { cpu3.step(); steps++; }
check('guest first call returns previous duty 0', cpu3.r16(0x52000) === 0,
  'd0=' + cpu3.r16(0x52000));
check('guest second call returns previous duty 31', cpu3.r16(0x52002) === 31,
  'd0=' + cpu3.r16(0x52002));
check('guest duty value recorded', palm3.cpuDutyCycle === 7);
check('no CPU error', !cpu3.error, cpu3.error || '');
check('no unimplemented traps logged', palm3.trapLog.length === 0,
  JSON.stringify(palm3.trapLog));
check('trap counted as implemented call',
  (palm3.callCounts.get(0xA243) || 0) === 2,
  'calls=' + (palm3.callCounts.get(0xA243) || 0));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
