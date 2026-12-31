'use strict';
/*
 * ToDo 79, dynamic-heap half (user order 2026-12-04): when the
 * dynamic heap (1 MiB) is used up so an app-visible allocation
 * fails, record a Fatal error in the unified error log
 * (palm.errorLog, kind 'fatal' — the ⚠ log on the user's phone).
 *
 * Contract pinned here:
 *  - The app-visible result does NOT change: MemPtrNew /
 *    MemHandleNew / DmNewHandle / DmNewRecord still return NULL,
 *    MemPtrResize / MemHandleResize still return
 *    memErrNotEnoughSpace (0x0102). Only the recording is new.
 *  - One logError call per exhaustion EPISODE: the first failure
 *    logs, repeats while the heap stays full do not (the latch
 *    re-arms on the next successful app-visible allocation; a
 *    later, distinct episode logs again and the unified log folds
 *    it into the same entry with count 2, its house style).
 *    Without the latch an app retrying in a loop would flood the
 *    log.
 *  - The entry names the API whose allocation failed.
 * Chunk sizes stay under the hardware chunk cap
 * (memMaxChunkAllocSize 65505, ToDo 510): 60000-byte chunks
 * fill the heap so failures here are genuine exhaustion.
 * Over-cap refusals are normal error returns, not heapFull
 * (ToDo 653, pinned by todo653-heapfull-classification-test).
 * The storage half of ToDo 79 is pinned by
 * storage-full-fatal-page-test.js (the database store only fails
 * at the host's localStorage persistence layer).
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const SP = 0x3000;
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  return { cpu, palm };
}
function call(palm, cpu, trap, setup) {
  cpu.a[7] = SP;
  setup();
  palm.traps[trap](palm);
  return cpu.d[0];
}
const memPtrNew = (palm, cpu, size) => call(palm, cpu, 0xA013, () => cpu.w32(SP, size));
const memPtrFree = (palm, cpu, p) => call(palm, cpu, 0xA012, () => cpu.w32(SP, p));
const memHandleNew = (palm, cpu, size) => call(palm, cpu, 0xA01E, () => cpu.w32(SP, size));
const fatalEntries = (palm) => palm.errorLog.filter(e => e.kind === 'fatal');

// ---------- MemPtrNew exhaustion: one entry per episode ----------
{
  const { cpu, palm } = makeOs();
  const ptrs = [];
  let p;
  while ((p = memPtrNew(palm, cpu, 60000)) !== 0) ptrs.push(p);
  check('MemPtrNew fills the heap then returns NULL (semantics unchanged)', ptrs.length >= 8 && p === 0,
    'chunks=' + ptrs.length);
  check('exactly one Fatal entry for the episode', fatalEntries(palm).length === 1,
    JSON.stringify(palm.errorLog));
  check('the entry names MemPtrNew and the dynamic heap',
    fatalEntries(palm).length === 1 && fatalEntries(palm)[0].detail.id === 'os.errorLog.heapFull' &&
      fatalEntries(palm)[0].detail.params.detail.includes('MemPtrNew'),
    fatalEntries(palm).length ? JSON.stringify(fatalEntries(palm)[0].detail) : 'none');
  for (let i = 0; i < 10; i++) memPtrNew(palm, cpu, 60000);
  check('repeated failures while full do not flood the log', fatalEntries(palm).length === 1,
    'entries=' + fatalEntries(palm).length);
  for (const q of ptrs) memPtrFree(palm, cpu, q);
  const one = memPtrNew(palm, cpu, 1024);
  check('allocation succeeds again after freeing', one !== 0, 'ptr=' + one);
  memPtrFree(palm, cpu, one);
  while (memPtrNew(palm, cpu, 60000) !== 0) { /* exhaust again */ }
  check('a second, distinct episode is recorded (the log folds it into the same entry, count 2)',
    fatalEntries(palm).length === 1 && fatalEntries(palm)[0].count === 2,
    'entries=' + fatalEntries(palm).length + ' count=' + (fatalEntries(palm)[0] || {}).count);
}
// ---------- MemHandleNew exhaustion ----------
{
  const { cpu, palm } = makeOs();
  let h, n = 0;
  while ((h = memHandleNew(palm, cpu, 60000)) !== 0) n++;
  check('MemHandleNew fills the heap then returns NULL', n >= 8 && h === 0, 'handles=' + n);
  check('one Fatal entry naming MemHandleNew',
    fatalEntries(palm).length === 1 && fatalEntries(palm)[0].detail.id === 'os.errorLog.heapFull' && fatalEntries(palm)[0].detail.params.detail.includes('MemHandleNew'),
    JSON.stringify(palm.errorLog));
}
// ---------- MemHandleResize failure (genuine exhaustion) ----------
{
  const { cpu, palm } = makeOs();
  const h = memHandleNew(palm, cpu, 60000);
  check('setup: a 60 KB handle allocates', h !== 0, 'h=' + h);
  while (palm.heap.alloc(60000)) { /* fill without logging */ }
  const err = call(palm, cpu, 0xA033, () => { cpu.w32(SP, h); cpu.w32(SP + 4, 65505); });
  check('MemHandleResize with a full heap returns memErrNotEnoughSpace (0x0102)', err === 0x0102, 'err=0x' + err.toString(16));
  check('one Fatal entry naming MemHandleResize',
    fatalEntries(palm).length === 1 && fatalEntries(palm)[0].detail.id === 'os.errorLog.heapFull' && fatalEntries(palm)[0].detail.params.detail.includes('MemHandleResize'),
    JSON.stringify(palm.errorLog));
}
// ---------- MemPtrResize failure (genuine exhaustion) ----------
{
  const { cpu, palm } = makeOs();
  const p = memPtrNew(palm, cpu, 60000);
  check('setup: a 60 KB chunk allocates', p !== 0, 'p=' + p);
  while (palm.heap.alloc(60000)) { /* fill without logging */ }
  const err = call(palm, cpu, 0xA01C, () => { cpu.w32(SP, p); cpu.w32(SP + 4, 65505); });
  check('MemPtrResize with a full heap returns memErrNotEnoughSpace (0x0102)', err === 0x0102, 'err=0x' + err.toString(16));
  check('one Fatal entry naming MemPtrResize',
    fatalEntries(palm).length === 1 && fatalEntries(palm)[0].detail.id === 'os.errorLog.heapFull' && fatalEntries(palm)[0].detail.params.detail.includes('MemPtrResize'),
    JSON.stringify(palm.errorLog));
}
// ---------- DmNewHandle failure (genuine exhaustion) ----------
// DmNewHandle allocates in the storage heap (8 MiB arena since
// ToDo 197), so fill it with in-cap 60000-byte handles; the
// failing allocation is then genuine exhaustion, not the cap.
{
  const { cpu, palm } = makeOs();
  let h, n = 0;
  while ((h = call(palm, cpu, 0xA059, () => { cpu.w32(SP, 0); cpu.w32(SP + 4, 60000); })) !== 0) n++;
  check('DmNewHandle fills the storage heap then returns NULL', n >= 100 && h === 0, 'handles=' + n);
  check('one Fatal entry naming DmNewHandle',
    fatalEntries(palm).length === 1 && fatalEntries(palm)[0].detail.id === 'os.errorLog.heapFull' && fatalEntries(palm)[0].detail.params.detail.includes('DmNewHandle'),
    JSON.stringify(palm.errorLog));
}
// ---------- DmNewRecord failure ----------
{
  const { cpu, palm } = makeOs();
  const NP = 0x3200, IP = 0x3300;
  const name = 'FatalRecDB';
  for (let i = 0; i < name.length; i++) cpu.w8(NP + i, name.charCodeAt(i));
  cpu.w8(NP + name.length, 0);
  const cerr = call(palm, cpu, 0xA041, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, NP);
    cpu.w32(SP + 6, 0x4641544C); cpu.w32(SP + 10, 0x44415441); // 'FATL' / 'DATA'
    cpu.w16(SP + 14, 0);
  });
  check('setup: DmCreateDatabase succeeds', cerr === 0, 'err=' + cerr);
  const db = palm.databases.find(d => d.name === name);
  const ref = call(palm, cpu, 0xA049, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, db.localId); cpu.w16(SP + 6, 3); });
  check('setup: DmOpenDatabase returns a ref', ref !== 0, 'ref=' + ref);
  let h, n = 0;
  do {
    cpu.w16(IP, 0xFFFF); // append
    h = call(palm, cpu, 0xA055, () => { cpu.w32(SP, ref); cpu.w32(SP + 4, IP); cpu.w32(SP + 8, 60000); });
    if (h) n++;
  } while (h !== 0);
  check('DmNewRecord fills the storage heap then returns NULL', n >= 100 && h === 0, 'records=' + n);
  check('one Fatal entry naming DmNewRecord',
    fatalEntries(palm).length === 1 && fatalEntries(palm)[0].detail.id === 'os.errorLog.heapFull' && fatalEntries(palm)[0].detail.params.detail.includes('DmNewRecord'),
    JSON.stringify(palm.errorLog));
}
// ---------- no failure, no entry ----------
{
  const { cpu, palm } = makeOs();
  const p = memPtrNew(palm, cpu, 4096);
  memPtrFree(palm, cpu, p);
  check('ordinary allocations log nothing', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
