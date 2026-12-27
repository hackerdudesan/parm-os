'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 246/251: $A2C2 SysTaskResume / $A2C1 SysTaskSuspend
 * were unimplemented; Atomica/Candy called them around
 * their sound-engine setup in the focus-32 monkey run
 * (§4-345, internal 265, 91,564 inputs).
 *
 * User instruction (2026-12-17): implement the whole task
 * family returning dummy values the app will not judge as
 * an error. Parm is single-task (no AMX kernel, no task
 * is ever started), so every SysTask* trap except the
 * real timed wait SysTaskDelay answers with its success
 * value.
 *
 * Documented prototypes (SDK 3.5 SystemMgr.h kernel
 * section; trap numbers per CoreTraps.h):
 *   Err SysTaskCreate(UInt32 *taskIDP, UInt32 *creator,
 *     ProcPtr codeP, MemPtr stackP, UInt32 stackSize,
 *     UInt32 attr, UInt32 priority, UInt32 tSlice)  $A09B
 *   Err SysTaskDelete(UInt32 taskID, UInt32 priority) $A09C
 *   Err SysTaskTrigger(UInt32 taskID)               $A09D
 *   UInt32 SysTaskID(void)                          $A09E
 *   Err SysTaskSetTermProc(UInt32 taskID,
 *     SysTermProcPtr termProcP)                     $A0A1
 *   Err SysTaskSwitching(Boolean enable)            $A0C3
 *   Err SysTaskWait(Int32 timeout)                  $A2BE
 *   Err SysTaskWake(UInt32 taskID)                  $A2BF
 *   void SysTaskWaitClr(void)                       $A2C0
 *   Err SysTaskSuspend(UInt32 taskID)               $A2C1
 *   Err SysTaskResume(UInt32 taskID)                $A2C2
 * SysTaskUserInfoPtr ($A09F) has a CoreTraps.h number but
 * no SDK prototype; it returns a pointer to the calling
 * task's user-info cell, modelled as a zeroed scratch
 * cell. SysTaskID reports 1 (the one UI task); created
 * tasks get distinct fake IDs from 0x10000 up and their
 * codeP never runs.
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

const FAMILY = [
  [0xA09B, 'SysTaskCreate'], [0xA09C, 'SysTaskDelete'],
  [0xA09D, 'SysTaskTrigger'], [0xA09E, 'SysTaskID'],
  [0xA09F, 'SysTaskUserInfoPtr'], [0xA0A1, 'SysTaskSetTermProc'],
  [0xA0C3, 'SysTaskSwitching'], [0xA2BE, 'SysTaskWait'],
  [0xA2BF, 'SysTaskWake'], [0xA2C0, 'SysTaskWaitClr'],
  [0xA2C1, 'SysTaskSuspend'], [0xA2C2, 'SysTaskResume'],
];
for (const [word, name] of FAMILY) {
  check(name + ' trap is implemented and named',
    typeof palm.traps[word] === 'function' && trapName(word) === name,
    trapName(word));
}
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);

// Every Err-returning member answers errNone, whatever the
// (fake or garbage) task ID.
for (const word of [0xA09C, 0xA09D, 0xA0A1, 0xA0C3, 0xA2BE, 0xA2BF, 0xA2C1, 0xA2C2]) {
  cpu.w32(SP, 0xDEADBEEF);
  cpu.w32(SP + 4, 0);
  palm.traps[word](palm);
  check(trapName(word) + ' returns errNone', (cpu.d[0] & 0xFFFF) === 0,
    'd0=' + (cpu.d[0] >>> 0).toString(16));
}

// SysTaskCreate: errNone plus a distinct non-zero fake ID
// written through taskIDP; NULL taskIDP is tolerated.
const create = (taskIDP) => {
  cpu.w32(SP, taskIDP);
  palm.traps[0xA09B](palm);
  return cpu.d[0] & 0xFFFF;
};
check('SysTaskCreate returns errNone', create(0x9000) === 0);
const id1 = cpu.r32(0x9000);
check('first fake task ID is non-zero', id1 !== 0, 'id=' + id1.toString(16));
check('second SysTaskCreate returns errNone', create(0x9004) === 0);
const id2 = cpu.r32(0x9004);
check('fake task IDs are distinct', id2 !== 0 && id2 !== id1,
  id1.toString(16) + '/' + id2.toString(16));
check('SysTaskCreate with NULL taskIDP returns errNone', create(0) === 0);

// The one UI task Parm runs.
palm.traps[0xA09E](palm);
check('SysTaskID reports the UI task (1)', (cpu.d[0] >>> 0) === 1);

// User-info cell: stable non-NULL pointer, writable, and
// the value round-trips.
palm.traps[0xA09F](palm);
const uip = cpu.d[0] >>> 0;
check('SysTaskUserInfoPtr returns a non-NULL cell', uip !== 0,
  'ptr=' + uip.toString(16));
cpu.w32(uip, 0x12345678);
palm.traps[0xA09F](palm);
check('user-info cell is stable and round-trips',
  (cpu.d[0] >>> 0) === uip && cpu.r32(uip) === 0x12345678);

// Guest code path: create -> suspend -> resume -> delete,
// storing each Err; no unimplemented-trap log entries.
const src = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        pea     $52010
        sys     #$09b
        addq.l  #4, sp
        move.w  d0, $52000
        move.l  $52010, -(sp)
        sys     #$2c1
        addq.l  #4, sp
        move.w  d0, $52002
        move.l  $52010, -(sp)
        sys     #$2c2
        addq.l  #4, sp
        move.w  d0, $52004
        clr.l   -(sp)
        move.l  $52010, -(sp)
        sys     #$09c
        addq.l  #8, sp
        move.w  d0, $52006
        sys     #$09e
        move.l  d0, $52014
        moveq   #0, d0
        rts
`;
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('SysTaskTest', 'TSKT', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
launchApp(cpu2, palm2, prcBytes);
let steps = 0;
while (!cpu2.halted && !palm2.appExited && steps < 2000000) { cpu2.step(); steps++; }
check('guest SysTaskCreate returns errNone', cpu2.r16(0x52000) === 0);
check('guest fake task ID written', cpu2.r32(0x52010) !== 0,
  'id=' + cpu2.r32(0x52010).toString(16));
check('guest SysTaskSuspend returns errNone', cpu2.r16(0x52002) === 0);
check('guest SysTaskResume returns errNone', cpu2.r16(0x52004) === 0);
check('guest SysTaskDelete returns errNone', cpu2.r16(0x52006) === 0);
check('guest SysTaskID is 1', cpu2.r32(0x52014) === 1);
check('no CPU error', !cpu2.error, cpu2.error || '');
check('no unimplemented traps logged', palm2.trapLog.length === 0,
  JSON.stringify(palm2.trapLog));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
