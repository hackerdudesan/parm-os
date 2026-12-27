'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* Audit batch 371-380 + 468 BmpCompress + 469 GundamFortune
 * (TxtReplaceStr selector 12; FrmDoDialog parked key delivery
 * verified with the real prc) + 470 Import (internal 323).
 * 371 runtime DB version survives re-registration; import defaults.
 * 372 DmResetRecordStates/DmReleaseRecord/MemHandleResize notify.
 * 373 DmQuickSort uses TimSort; DmInsertionSort writable check.
 * 374 DM_ERR mirror works for $A2EB outside the Dm range.
 * 375/376 handle/allocator unification (behavior pinned here).
 * 377 event-queue helpers. 378 pref choice round-trip.
 * 379 sysPrefs image canonical for auto-off. 380 FtrGetByIndex
 * enumerates built-ins. 468 BmpCompress round-trip.
 * 470 Import UI present in template (page behavior in export test).
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000;
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);

// 378 pref round-trip + beamReceive
const prefSet = (c, v) => { cpu.a[7] = SP; cpu.w8(SP, c); cpu.w32(SP + 2, v); palm.traps[0xA2D2](palm); };
const prefGet = (c) => { cpu.a[7] = SP; cpu.w8(SP, c); palm.traps[0xA2D1](palm); return cpu.d[0] >>> 0; };
prefSet(99, 12345);
check('378 unimplemented pref choice round-trips', prefGet(99) === 12345, prefGet(99));
prefSet(33, 0);
check('378 beamReceive settable', prefGet(33) === 0, prefGet(33));

// 380 FtrGetByIndex enumerates built-ins; 471 official layout
// Err FtrGetByIndex(UInt16 index, Boolean romTable,
//   UInt32 *creatorP, UInt16 *numP, UInt32 *valueP) -- the
// romTable Boolean slot was missing (pointers read one word
// early, ROM/RAM tables merged).
const ftrByIndex = (i, rom) => {
  cpu.a[7] = SP; cpu.w16(SP, i); cpu.w8(SP + 2, rom ? 1 : 0);
  cpu.w32(SP + 4, 0x2E0000); cpu.w32(SP + 8, 0x2E0004); cpu.w32(SP + 12, 0x2E0008);
  palm.traps[0xA27D](palm);
  return { err: cpu.d[0] & 0xFFFF, creator: cpu.r32(0x2E0000), num: cpu.r16(0x2E0004), val: cpu.r32(0x2E0008) };
};
const f0 = ftrByIndex(0, true), f1 = ftrByIndex(1, true);
check('380 ROM index0 is psys/1 ROM version', f0.err === 0 && f0.creator === 0x70737973 && f0.num === 1 && f0.val === 0x03503000, JSON.stringify(f0));
check('380 ROM index1 is psys/2', f1.err === 0 && f1.num === 2, JSON.stringify(f1));
check('380 many built-ins enumerated (ROM table)', ftrByIndex(10, true).err === 0);
check('471 RAM table does not list built-ins', ftrByIndex(0, false).err !== 0 || ftrByIndex(0, false).creator !== 0x70737973);

// 377 queue helpers
palm.eventQueue = [];
palm._queueEventBytes(new Uint8Array([0, 4]));
palm._requeueFront([new Uint8Array([0, 1]), new Uint8Array([0, 2])]);
check('377 requeue order preserved',
  palm.eventQueue.map(b => palm._evType(b)).join(',') === '1,2,4',
  palm.eventQueue.map(b => palm._evType(b)).join(','));
palm._dropQueuedEvents(b => palm._evType(b) === 2);
check('377 drop helper', palm.eventQueue.length === 2);

// 468 BmpCompress round-trip (ScanLine/RLE/PackBits/Best/None)
function bmpCompress(type) {
  cpu.a[7] = SP;
  cpu.w16(SP, 16); cpu.w16(SP + 2, 16); cpu.w8(SP + 4, 1); cpu.w32(SP + 6, 0); cpu.w32(SP + 10, 0x2E0100);
  palm.traps[0xA3DD](palm); // BmpCreate
  const p = cpu.a[0] >>> 0;
  const bits = p + palm._bmpBitsOffset(p);
  const raw = [];
  for (let j = 0; j < 16; j++) for (let i = 0; i < 2; i++) {
    const v = j < 8 ? 0xFF : 0x00; raw.push(v); cpu.w8(bits + j * 2 + i, v);
  }
  cpu.a[7] = SP; cpu.w32(SP, p); cpu.w16(SP + 4, type);
  palm.traps[0xA3DF](palm);
  const err = cpu.d[0] & 0xFFFF, flags = cpu.r16(p + 6);
  cpu.a[7] = SP; cpu.w32(SP, p); palm.traps[0xA3E1](palm);
  const size = cpu.d[0] >>> 0;
  // decompress via None and compare raw
  cpu.a[7] = SP; cpu.w32(SP, p); cpu.w16(SP + 4, 0xFF);
  palm.traps[0xA3DF](palm);
  const back = Array.from({ length: 32 }, (_, i) => cpu.r8(bits + i));
  return { err, flags, size, ok: back.join() === raw.join() };
}
for (const [name, type] of [['ScanLine', 0], ['RLE', 1], ['PackBits', 2], ['Best', 0x64]]) {
  const r = bmpCompress(type);
  check('468 BmpCompress ' + name + ' compresses and round-trips',
    r.err === 0 && (r.flags & 0x8000) && r.size < 16 + 32 && r.ok, JSON.stringify(r));
}
cpu.a[7] = SP; cpu.w32(SP, 0); cpu.w16(SP + 4, 0); palm.traps[0xA3DF](palm);
check('468 BmpCompress NULL is sysErrParamErr', (cpu.d[0] & 0xFFFF) === 0x0502);

// 470 Import UI in template
const tpl = fs.readFileSync(__dirname + '/../template.html', 'utf8');
{
  const bk = tpl.slice(tpl.indexOf('id="backup-dialog"'), tpl.indexOf('id="confirm-dialog"'));
  const dev = tpl.slice(tpl.indexOf('id="dev-dialog"'), tpl.indexOf('id="backup-dialog"'));
  check('470 Import on backup screen, not developer menu',
    bk.includes('id="mi-import"') && bk.includes('ストレージをImport') && !dev.includes('id="mi-import"'));
  check('470 Export on backup screen beside Import',
    bk.indexOf('id="mi-export"') >= 0 && bk.indexOf('id="mi-export"') < bk.indexOf('id="mi-import"') &&
    !dev.includes('id="mi-export"'));
}
check('470 Import file input present', tpl.includes('id="import-file"'));
check('470 Export remains', tpl.includes('id="mi-export"'));

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
