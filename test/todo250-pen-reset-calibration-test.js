'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 250: $A274 PenResetCalibration was unimplemented;
 * Enigma called it once in the focus-32 monkey run
 * (§4-345, internal 265, 91,564 inputs).
 *
 * Documented prototype (SDK 3.5 PenMgr.h; CoreTraps.h
 * numbers it sysTrapPenResetCalibration 0xA274):
 *   Err PenResetCalibration(void)
 * "Reset calibration in preparation for setting it again."
 *
 * User instruction (2026-12-17): implement it as a dummy
 * that does nothing. That matches Parm's pen model: there
 * is no separate digitizer coordinate space and no
 * calibration state -- pen input arrives already in screen
 * coordinates, and PenRawToScreen/PenScreenToRaw ($A272/
 * $A273, ToDo 219) are the identity. So there is no
 * calibration to reset; the call succeeds as a no-op
 * (errNone) and the identity conversion is untouched,
 * including penErrBadParam for a NULL point afterwards.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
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
check('PenResetCalibration trap is implemented and named',
  typeof palm.traps[0xA274] === 'function' &&
  trapName(0xA274) === 'PenResetCalibration',
  trapName(0xA274));
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);

// Direct calls: no arguments, always errNone, repeatable.
for (let i = 0; i < 3; i++) {
  cpu.d[0] = 0xDEAD;
  palm.traps[0xA274](palm);
  check('call ' + (i + 1) + ' returns errNone',
    (cpu.d[0] & 0xFFFF) === 0,
    'd0=' + (cpu.d[0] >>> 0).toString(16));
}

// The dummy must not disturb the identity pen conversion:
// a point passes through PenRawToScreen untouched, and a
// NULL point is still penErrBadParam.
const PT = 0x9000;
cpu.w16(PT, (-5) & 0xFFFF); // x = -5 (out of screen, kept)
cpu.w16(PT + 2, 200);       // y = 200
cpu.w32(SP, PT);
palm.traps[0xA272](palm); // PenRawToScreen
check('PenRawToScreen still errNone after reset',
  (cpu.d[0] & 0xFFFF) === 0);
check('point untouched (identity)',
  cpu.r16(PT) === 0xFFFB && cpu.r16(PT + 2) === 200);
cpu.w32(SP, 0);
palm.traps[0xA272](palm);
check('NULL point still penErrBadParam',
  (cpu.d[0] & 0xFFFF) === 0x0B01,
  'd0=' + (cpu.d[0] & 0xFFFF).toString(16));

// Guest code path: call the trap twice with no arguments,
// store D0 each time; must return normally with no
// unimplemented-trap log entry.
const src = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        sys     #$274
        move.w  d0, $52000
        sys     #$274
        move.w  d0, $52002
        moveq   #0, d0
        rts
`;
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('PenResetTest', 'PNRT', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
launchApp(cpu2, palm2, prcBytes);
let steps = 0;
while (!cpu2.halted && !palm2.appExited && steps < 2000000) { cpu2.step(); steps++; }
check('guest first call returns errNone', cpu2.r16(0x52000) === 0,
  'd0=' + cpu2.r16(0x52000));
check('guest second call returns errNone', cpu2.r16(0x52002) === 0,
  'd0=' + cpu2.r16(0x52002));
check('no CPU error', !cpu2.error, cpu2.error || '');
check('no unimplemented traps logged', palm2.trapLog.length === 0,
  JSON.stringify(palm2.trapLog));
check('trap counted as implemented call',
  (palm2.callCounts.get(0xA274) || 0) === 2,
  'calls=' + (palm2.callCounts.get(0xA274) || 0));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
