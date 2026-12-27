'use strict';
/* ToDo 510: SiEd CPU fault in the internal 355 monkey run
 * (shard006 seed 0xda3b5000, input 9629, immediate op to An
 * @PC=0x22 inside the form handler).
 *
 * Root cause chain, from the instrumented replay: SiEd called
 * DmResizeRecord(ref, 1, 65528) on its sied-scratch0 record and
 * Parm accepted it. On a later visit its frmOpen handler copied
 * the whole record with MemMove into a stack buffer, overwriting
 * the saved frame/return address (A6 became ASCII 'NLgl'), and
 * the handler returned into low memory.
 *
 * Hardware never creates that record: a Palm OS chunk is at most
 * memMaxChunkAllocSize = 65505 bytes (Programmer's Companion,
 * Memory: chunks are "between 1 byte and slightly less than
 * 64 KB"; the only escape is MemChunkNew's
 * memNewChunkFlagAllowLarge 0x1000). DmResizeRecord(65528)
 * returns NULL on hardware, so the scratch record stays small.
 * Parm had no chunk cap at all ("Parm's heap has no 64 KB chunk
 * cap, so AllowLarge needs no gate"), so every guest allocation
 * path accepted sizes hardware rejects.
 *
 * This test pins the cap on the guest allocation traps:
 * DmNewRecord / DmResizeRecord / DmNewHandle / MemHandleNew /
 * MemPtrNew / MemChunkNew (without AllowLarge) fail above
 * 65505 and succeed at 65505; MemChunkNew with AllowLarge still
 * allocates above the cap. */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const REAL = path.join(__dirname, '../bundleApp');
const SYS = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let vnow = 0;
palm.nowFn = () => vnow;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, 'MemoPad.prc'))),
  { systemBytes: SYS });
const run = (n) => {
  for (let i = 0; i < n && !cpu.error && !palm.appExited; i++) {
    cpu.step();
    if ((i & 16383) === 0) vnow += 10;
  }
};
run(3000000);
const db = palm.databases.find(d => d.name === 'MemoDB');
const dbRef = [...palm.openDbs.entries()].find(([, d]) => d === db)[0];
function callTrap(word, words) {
  if (palm.timedWait && !palm.timedWait.done) vnow = Math.max(vnow, palm.timedWait.deadline + 1);
  for (let g = 0; cpu.suspended && g < 100; g++) cpu.step();
  const scratch = palm.heap.alloc(64);
  cpu.w16(scratch, word); cpu.w16(scratch + 2, 0x60FE);
  words.forEach((w, i) => cpu.w16(scratch + 16 + i * 2, w & 0xFFFF));
  cpu.a[7] = scratch + 16; cpu.pc = scratch; cpu.d[0] = 0x5A5A;
  run(100000);
  return cpu.d[0] >>> 0;
}
const hi = (v) => (v >>> 16) & 0xFFFF, lo = (v) => v & 0xFFFF;
const indexP = palm.heap.alloc(4);
const MAX = 65505;

// DmNewRecord at the cap succeeds; above it returns NULL and
// adds no record (the SiEd 65528 case).
cpu.w16(indexP, 0xFFFF);
let h = callTrap(0xA055, [hi(dbRef), lo(dbRef), hi(indexP), lo(indexP), hi(MAX), lo(MAX)]);
check('DmNewRecord(65505) succeeds', h !== 0, 'h=0x' + h.toString(16));
const nAfterMax = db.records.length;
cpu.w16(indexP, 0xFFFF);
h = callTrap(0xA055, [hi(dbRef), lo(dbRef), hi(indexP), lo(indexP), hi(65528), lo(65528)]);
check('DmNewRecord(65528) returns NULL', h === 0, 'h=0x' + h.toString(16));
check('failed DmNewRecord adds no record', db.records.length === nAfterMax,
  'records=' + db.records.length);

// DmResizeRecord above the cap returns NULL and keeps the size.
cpu.w16(indexP, 0xFFFF);
h = callTrap(0xA055, [hi(dbRef), lo(dbRef), hi(indexP), lo(indexP), 0, 16]);
const idx = cpu.r16(indexP);
check('DmNewRecord(16) succeeds', h !== 0 && idx === db.records.length - 1);
let r = callTrap(0xA05D, [hi(dbRef), lo(dbRef), idx, hi(65528), lo(65528)]);
check('DmResizeRecord(65528) returns NULL', r === 0, 'r=0x' + r.toString(16));
const sizeAfter = callTrap(0xA02D, [hi(h), lo(h)]); // MemHandleSize
check('record size unchanged after failed resize', sizeAfter === 16,
  'size=' + sizeAfter);
r = callTrap(0xA05D, [hi(dbRef), lo(dbRef), idx, hi(MAX), lo(MAX)]);
check('DmResizeRecord(65505) succeeds', r !== 0, 'r=0x' + r.toString(16));

// Dynamic/storage handle and pointer allocations share the cap.
check('MemHandleNew(65528) returns NULL',
  callTrap(0xA01E, [hi(65528), lo(65528)]) === 0);
check('MemPtrNew(65528) returns NULL',
  callTrap(0xA013, [hi(65528), lo(65528)]) === 0);
check('DmNewHandle(65528) returns NULL',
  callTrap(0xA059, [hi(dbRef), lo(dbRef), hi(65528), lo(65528)]) === 0);
const hp = callTrap(0xA01E, [hi(MAX), lo(MAX)]);
check('MemHandleNew(65505) succeeds', hp !== 0, 'h=0x' + hp.toString(16));
if (hp) callTrap(0xA02B, [hi(hp), lo(hp)]); // MemHandleFree

// MemChunkNew: AllowLarge (0x1000) is the documented escape.
check('MemChunkNew(70000) without AllowLarge returns NULL',
  callTrap(0xA011, [0, hi(70000), lo(70000), 0]) === 0);
const big = callTrap(0xA011, [0, hi(70000), lo(70000), 0x1000]);
check('MemChunkNew(70000) with AllowLarge succeeds', big !== 0,
  'p=0x' + big.toString(16));
if (big) callTrap(0xA012, [hi(big), lo(big)]); // MemChunkFree

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
