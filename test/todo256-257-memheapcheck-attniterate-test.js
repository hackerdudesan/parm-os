'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 256: $A039 MemHeapCheck was unimplemented;
 * OpenChess called it 47 times in the focus-22 monkey
 * run (§4-373, internal 279, 1,000,000 inputs).
 * ToDo 257: $A42D AttnIterate was unimplemented; it
 * surfaced once in the same run, recorded against Date2
 * (most likely a runaway execution -- Date2 predates
 * the Attention Manager).
 *
 * Documented prototypes:
 *   Err MemHeapCheck(UInt16 heapID)
 *     (SDK 3.5/5r4 MemoryMgr.h, Debugging Support;
 *      CoreTraps.h sysTrapMemHeapCheck 0xA039)
 *   void AttnIterate(UInt16 cardNo, LocalID dbID,
 *     UInt32 iterationData)
 *     (OS 4.0+ Attention Manager; CoreTraps.h 5r4
 *      sysTrapAttnIterate 0xA42D. Corrected in ToDos
 *      284-290 against the API Reference: it returns
 *      nothing and takes iteration data, not a callback.)
 *
 * Parm models: heap 0 = dynamic, 1 = storage, 2 = ROM.
 * MemHeapCheck validates the JS-side block tiling (and
 * master-pointer cells) of heaps 0/1, returns errNone
 * for the ROM heap, and memErrInvalidParam (0x0103)
 * for an unknown heapID or a broken tiling. Parm has
 * no Attention Manager and no attention request can
 * exist, so AttnIterate iterates an empty set and
 * returns void (D0 unchanged), whatever garbage the
 * arguments hold.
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
check('MemHeapCheck trap is implemented and named',
  typeof palm.traps[0xA039] === 'function' &&
  trapName(0xA039) === 'MemHeapCheck', trapName(0xA039));
check('AttnIterate trap is implemented and named',
  typeof palm.traps[0xA42D] === 'function' &&
  trapName(0xA42D) === 'AttnIterate', trapName(0xA42D));
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);

function heapCheck(id) {
  cpu.w16(SP, id);
  cpu.d[0] = 0xDEAD;
  palm.traps[0xA039](palm);
  return cpu.d[0] & 0xFFFF;
}
check('dynamic heap (0) checks sound', heapCheck(0) === 0);
check('storage heap (1) checks sound', heapCheck(1) === 0);
check('ROM heap (2) checks sound', heapCheck(2) === 0);
check('unknown heap 3 is memErrInvalidParam',
  heapCheck(3) === 0x0103, heapCheck(3).toString(16));
check('unknown heap 0xFFFF is memErrInvalidParam',
  heapCheck(0xFFFF) === 0x0103);

// Still sound after allocations on both RAM heaps:
// a movable dynamic chunk (MemHandleNew $A01E) and a
// storage chunk (MemChunkNew $A011, heapID 1).
cpu.w32(SP, 100);
palm.traps[0xA01E](palm); // MemHandleNew(100)
check('MemHandleNew returned a handle', (cpu.d[0] >>> 0) !== 0);
cpu.w16(SP, 1); cpu.w32(SP + 2, 64); cpu.w16(SP + 6, 0);
palm.traps[0xA011](palm); // MemChunkNew(1, 64, 0)
check('storage MemChunkNew returned a chunk', (cpu.d[0] >>> 0) !== 0);
check('dynamic heap still sound after alloc', heapCheck(0) === 0);
check('storage heap still sound after alloc', heapCheck(1) === 0);

// A broken tiling is reported, not papered over: shrink
// a block so the arena no longer tiles, then restore.
const blk = palm.heap.blocks[0];
const savedSize = blk.size;
blk.size = savedSize - 2;
check('broken tiling is memErrInvalidParam',
  heapCheck(0) === 0x0103, heapCheck(0).toString(16));
blk.size = savedSize;
check('restored tiling checks sound again', heapCheck(0) === 0);

// AttnIterate: empty set and void return (D0 unchanged)
// for sane and for garbage arguments alike. The third
// argument is iterationData, not a callback; the marker
// at $52010 must remain untouched.
cpu.w16(0x52010, 0x1234);
function attnIterate(cardNo, dbID, cb, userDataP) {
  cpu.w16(SP, cardNo); cpu.w32(SP + 2, dbID);
  cpu.w32(SP + 6, cb); cpu.w32(SP + 10, userDataP);
  cpu.d[0] = 0xDEAD;
  palm.traps[0xA42D](palm);
  return cpu.d[0] & 0xFFFF;
}
check('AttnIterate returns void (D0 unchanged)',
  attnIterate(0, 0x12345678, 0x100000, 0) === 0xDEAD);
check('AttnIterate tolerates garbage arguments',
  attnIterate(0xFFFF, 0xFFFFFFFF, 0xDEADBEEF, 0xFFFFFFFF) === 0xDEAD);
check('AttnIterate tolerates zero arguments',
  attnIterate(0, 0, 0, 0) === 0xDEAD);
check('callback marker untouched', cpu.r16(0x52010) === 0x1234);

// Guest code path: call both traps, store D0 each time;
// must return normally with no unimplemented-trap log.
const src = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        move.w  #0, -(sp)
        sys     #$039
        addq.l  #2, sp
        move.w  d0, $52000
        move.w  #1, -(sp)
        sys     #$039
        addq.l  #2, sp
        move.w  d0, $52002
        move.w  #9, -(sp)
        sys     #$039
        addq.l  #2, sp
        move.w  d0, $52004
        pea     $52010
        pea     pm_cb
        move.l  #0, -(sp)
        move.w  #0, -(sp)
        sys     #$42D
        lea     14(sp), sp
        move.w  d0, $52006
        moveq   #0, d0
        rts
pm_cb:
        move.w  #$7777, $52010
        moveq   #1, d0
        rts
`;
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('HeapAttnTest', 'PNHT', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
launchApp(cpu2, palm2, prcBytes);
let steps = 0;
while (!cpu2.halted && !palm2.appExited && steps < 2000000) { cpu2.step(); steps++; }
check('guest MemHeapCheck(0) returns errNone', cpu2.r16(0x52000) === 0,
  'd0=' + cpu2.r16(0x52000));
check('guest MemHeapCheck(1) returns errNone', cpu2.r16(0x52002) === 0,
  'd0=' + cpu2.r16(0x52002));
check('guest MemHeapCheck(9) is memErrInvalidParam',
  cpu2.r16(0x52004) === 0x0103,
  'd0=' + cpu2.r16(0x52004).toString(16));
check('guest AttnIterate returns void (prior D0 stored)', cpu2.r16(0x52006) === 0x0103,
  'd0=' + cpu2.r16(0x52006));
check('guest iterationData not treated as callback', cpu2.r16(0x52010) !== 0x7777);
check('no CPU error', !cpu2.error, cpu2.error || '');
check('no unimplemented traps logged', palm2.trapLog.length === 0,
  JSON.stringify(palm2.trapLog));
check('MemHeapCheck counted as implemented calls',
  (palm2.callCounts.get(0xA039) || 0) === 3,
  'calls=' + (palm2.callCounts.get(0xA039) || 0));
check('AttnIterate counted as implemented call',
  (palm2.callCounts.get(0xA42D) || 0) === 1,
  'calls=' + (palm2.callCounts.get(0xA42D) || 0));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
