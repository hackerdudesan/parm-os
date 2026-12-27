'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDo 499: DmDeleteCategory ($A2C7), detected unimplemented in
 * the ProjecTrak probe (2026-12-21 monkey rotation).
 * Documented prototype (Palm OS SDK 3.5, DataMgr.h):
 *   Err DmDeleteCategory(DmOpenRef dbR, UInt16 categoryNum)
 *     SYS_TRAP(sysTrapDmDeleteCategory)  // 0xA2C7, CoreTraps.h
 * Semantics (Palm OS Programmer's API Reference, Data and
 * Resource Manager): deletes the category -- its records move to
 * the Unfiled category (dmUnfiledCategory 0) and the category
 * name is cleared. An out-of-range category number returns
 * dmErrInvalidCategory (dmErrorClass | 18 = 0x0212, DataMgr.h).
 * Category 0 itself is the records' destination and is not
 * deleted (the Edit Categories dialog likewise never deletes
 * index 0); Parm returns dmErrInvalidCategory for it. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000;
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  const db = palm._createDb('CatDelDB', palm._fourcc('test'),
    palm._fourcc('DATA'), false);
  const info = new Uint8Array(276);
  const putLabel = (i, s) => {
    for (let j = 0; j < s.length; j++) info[2 + i * 16 + j] = s.charCodeAt(j);
  };
  putLabel(0, 'Unfiled'); putLabel(1, 'Work'); putLabel(2, 'Home');
  info[1] = 0x06; // renamedCategories bits for 1 and 2 (BE low byte)
  for (let i = 0; i < 16; i++) info[258 + i] = i;
  info[274] = 16;
  db.appInfoCell = palm._materializeChunk(info).cell;
  db.records = [
    { attr: 0x41, cell: 0 }, // secret + category 1
    { attr: 0x02, cell: 0 }, // category 2
    { attr: 0x81, cell: 0 }, // deleted, category 1
    { attr: 0x00, cell: 0 }, // Unfiled
  ];
  const ref = 0x1234;
  palm.openDbs.set(ref, db);
  return { cpu, palm, db, ref };
}
function call(cpu, palm, ref, category) {
  cpu.a[7] = SP;
  cpu.w32(SP, ref); cpu.w16(SP + 4, category);
  if (typeof palm.traps[0xA2C7] !== 'function') return null;
  palm.traps[0xA2C7](palm);
  return cpu.d[0] & 0xFFFF;
}

{
  const { palm } = makeOs();
  check('DmDeleteCategory trap handler exists',
    typeof palm.traps[0xA2C7] === 'function');
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);
}
{
  const { cpu, palm, db, ref } = makeOs();
  const err = call(cpu, palm, ref, 1);
  check('delete Work returns errNone', err === 0, err);
  check('records of deleted category move to Unfiled, other bits kept',
    db.records[0].attr === 0x40 && db.records[2].attr === 0x80,
    db.records.map(r => r.attr.toString(16)).join(','));
  check('other categories untouched',
    db.records[1].attr === 0x02 && db.records[3].attr === 0x00);
  const labels = palm._catLabels(db);
  check('category name cleared, others kept',
    labels[1] === '' && labels[0] === 'Unfiled' && labels[2] === 'Home',
    labels.slice(0, 3).join('/'));
  const blk = palm.heap.blockForCell(db.appInfoCell);
  check('renamed bit of deleted category cleared',
    (cpu.r16(blk.addr) & 0x02) === 0 && (cpu.r16(blk.addr) & 0x04) !== 0,
    cpu.r16(blk.addr).toString(16));
}
{
  const { cpu, palm, db, ref } = makeOs();
  check('category 16 returns dmErrInvalidCategory',
    call(cpu, palm, ref, 16) === 0x0212);
  check('category 0 (Unfiled) is not deleted',
    call(cpu, palm, ref, 0) === 0x0212 &&
    palm._catLabels(db)[0] === 'Unfiled');
  check('bad db ref returns an error, not errNone',
    call(cpu, palm, 0x9999, 1) !== 0 && call(cpu, palm, 0x9999, 1) !== null);
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
