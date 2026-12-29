'use strict';
/* ToDo 559: dynamic-heap allocations are zero-initialized.
 * Lock'em up's constructor leaves descriptor fields +4/+8 unset,
 * expecting 0; in accumulated monkey state the reused block held
 * a previous session's 0xFFFFFFFF, so it drew through a -1
 * descriptor and entered a do-while bitmap loop with count 0
 * (0 -> -1 -> ...), never returning to EvtGetEvent (5 hangs in
 * internal 368). Zeroing fresh dynamic chunks (not storage, not
 * allocAt resident carry-over) matches fresh-boot behaviour and
 * keeps one session's residue out of the next. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, Heap } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const cpu = new CPU68K();
const heap = new Heap(cpu);
const allZero = (addr, n) => cpu.mem.slice(addr, addr + n).every(b => b === 0);

// Alloc -> fill 0xFF -> free -> realloc same size: zeroed.
const a1 = heap.alloc(44);
cpu.mem.fill(0xFF, a1, a1 + 44);
heap.free(a1);
const a2 = heap.alloc(44);
check('reused dynamic block zeroed', a2 === a1 && allZero(a2, 44),
  'a1=' + a1.toString(16) + ' a2=' + a2.toString(16));

// Storage arena IS zeroed too (ToDo 645: TakoShi DmNewRecord residue).
const s1 = heap.allocStorage(44);
cpu.mem.fill(0xFF, s1, s1 + 44);
heap.free(s1);
const s2 = heap.allocStorage(44);
check('storage block zeroed (645)', s2 === s1 && cpu.mem[s2] === 0);

// In-place grow: extension zeroed, old content kept.
const g1 = heap.alloc(16);
cpu.mem.fill(0xAB, g1, g1 + 16);
const blk = heap._find(g1);
check('grow in place', heap.resizeInPlace(blk, 64) >= 0);
check('grow keeps old bytes', cpu.mem[g1] === 0xAB && cpu.mem[g1 + 15] === 0xAB);
check('grow extension zeroed', allZero(g1 + 16, 48));

// PalmOS-level: MemPtrNew path via _newHandleBlock dynamic.
const palm = new PalmOS(new CPU68K());
const h1 = palm._newHandleBlock(44, false);
palm.cpu.mem.fill(0xFF, h1.addr, h1.addr + 44);
palm.heap.free(h1.addr);
const h2 = palm._newHandleBlock(44, false);
check('handle block zeroed', palm.cpu.mem.slice(h2.addr, h2.addr + 44).every(b => b === 0));

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
