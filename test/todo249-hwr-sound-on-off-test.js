'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 249: $A3C2 HwrSoundOn was unimplemented; Candy
 * Cruncher called it 2x in the focus-32 monkey run
 * (§4-345, internal 265, 91,564 inputs), around its sound
 * engine initialisation.
 *
 * Official-document check (2026-12-17): this is an internal
 * HAL trap. The Palm OS 3.5 / 5 SDK CoreTraps.h defines
 * sysTrapHwrSoundOn 0xA3C2 and its pair sysTrapHwrSoundOff
 * 0xA3C3 in the "new boot-time BigROM HAL additions" block
 * (after sysTrapHwrInterruptsInit, before
 * sysTrapSysKernelClockTick), but no public SDK header
 * declares a prototype and the API Reference has no entry.
 * From the name and placement they are the Hardware
 * Manager's sound-hardware enable/disable (the DragonBall
 * PWM output / speaker amplifier), argument-less and
 * return-less.
 *
 * Parm has no PWM register or amplifier: sound leaves
 * through the Sound Manager traps and _emitSound to the
 * host. Both calls therefore only record the requested
 * state as resident hardware state (kept across app
 * switches, cleared on reset) and return 0 in D0.
 * _emitSound is deliberately not gated on the state, so an
 * app that turned sound off and exited cannot silence
 * later apps. The pair is implemented together so
 * HwrSoundOff does not surface as unimplemented next.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, SESSION_RESET_MANIFEST, trapName } = require('../parmos.js');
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
check('HwrSoundOn trap is implemented',
  typeof palm.traps[0xA3C2] === 'function');
check('HwrSoundOff trap is implemented (pair)',
  typeof palm.traps[0xA3C3] === 'function');
check('trap names resolve',
  trapName(0xA3C2) === 'HwrSoundOn' && trapName(0xA3C3) === 'HwrSoundOff',
  trapName(0xA3C2) + '/' + trapName(0xA3C3));
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
check('hwrSoundOn is resident state (kept across app switches)',
  SESSION_RESET_MANIFEST.resident.includes('hwrSoundOn'));
check('sound hardware starts on', palm.hwrSoundOn === true);

palm.traps[0xA3C3](palm);
check('HwrSoundOff records off, returns 0',
  palm.hwrSoundOn === false && (cpu.d[0] >>> 0) === 0);
palm.traps[0xA3C3](palm);
check('HwrSoundOff again is harmless', palm.hwrSoundOn === false);
palm.traps[0xA3C2](palm);
check('HwrSoundOn records on, returns 0',
  palm.hwrSoundOn === true && (cpu.d[0] >>> 0) === 0);

// _emitSound is not gated: even with sound "off", a sound
// event still reaches the host callback.
const heard = [];
palm.onSound = (evt) => heard.push(evt);
palm.traps[0xA3C3](palm);
palm._emitSound({ kind: 'sys', id: 1 });
check('sound events still emitted while HwrSoundOff state',
  heard.length === 1 && heard[0].kind === 'sys');

// Resident state: the off state carries across an app
// switch through the system resident bundle.
const exported = palm.exportSystemResidentState();
check('export carries hwrSoundOn=false', exported.hwrSoundOn === false);
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
palm2.importSystemResidentState(exported);
check('imported off state', palm2.hwrSoundOn === false);
palm2.traps[0xA3C2](palm2);
const exported2 = palm2.exportSystemResidentState();
const cpu2b = new CPU68K();
const palm2b = new PalmOS(cpu2b);
palm2b.importSystemResidentState(exported2);
check('imported on state', palm2b.hwrSoundOn === true);

// Guest code path: call both traps, store D0 each time;
// the calls must return normally with no
// unimplemented-trap log entry.
const src = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        sys     #$3C3
        move.w  d0, $52000
        sys     #$3C2
        move.w  d0, $52002
        sys     #$3C2
        moveq   #0, d0
        rts
`;
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('HwrSoundTest', 'HWRS', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);
const cpu3 = new CPU68K();
const palm3 = new PalmOS(cpu3);
launchApp(cpu3, palm3, prcBytes);
let steps = 0;
while (!cpu3.halted && !palm3.appExited && steps < 2000000) { cpu3.step(); steps++; }
check('guest HwrSoundOff returns 0', cpu3.r16(0x52000) === 0,
  'd0=' + cpu3.r16(0x52000));
check('guest HwrSoundOn returns 0', cpu3.r16(0x52002) === 0,
  'd0=' + cpu3.r16(0x52002));
check('guest final state is on', palm3.hwrSoundOn === true);
check('no CPU error', !cpu3.error, cpu3.error || '');
check('no unimplemented traps logged', palm3.trapLog.length === 0,
  JSON.stringify(palm3.trapLog));
check('traps counted as implemented calls',
  (palm3.callCounts.get(0xA3C2) || 0) === 2 &&
  (palm3.callCounts.get(0xA3C3) || 0) === 1,
  'on=' + (palm3.callCounts.get(0xA3C2) || 0) +
  ' off=' + (palm3.callCounts.get(0xA3C3) || 0));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
