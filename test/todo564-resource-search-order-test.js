'use strict';
/* ToDo 564: resource search must walk the open-database chain
 * once, per database (runtime resources, then that database's PRC
 * resources), most recently opened first -- the documented
 * DmGetResource order. The old two-pass search (every database's
 * runtime resources, then every database's PRC resources) let a
 * later database's runtime tSTR 1000 (SimpleClock DA, 82 bytes)
 * shadow AutoMobil's own PRC tSTR 1000 (13 bytes); SysCopyString-
 * Resource overflowed a 30-byte stack buffer and the return
 * address became ASCII ("by H"), faulting as illegal op 0x4555. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const palm = new PalmOS(new CPU68K());
const enc = (s) => new Uint8Array([...s].map(c => c.charCodeAt(0)).concat([0]));
const dec = (b) => b ? String.fromCharCode(...b).replace(/\0.*$/, '') : null;
function runtimeRes(db, type, id, text) {
  const hb = palm._materializeChunk(enc(text), palm._storageTags(db, 'test'));
  db.runtimeRes = db.runtimeRes || [];
  db.runtimeRes.push({ type, id, cell: hb.cell });
  return hb.cell;
}
function prcDb(name, resources) {
  const list = Object.entries(resources).map(([key, text]) => {
    const [type, id] = key.split('/');
    return { type, id: Number(id), text };
  });
  return {
    name, creator: palm._fourcc('test'), resourceDb: true, openCount: 1,
    records: [], runtimeRes: [], resCache: new Map(),
    prc: {
      resources: list,
      find: (type, id) => list.find(r => r.type === type && r.id === id) || null,
      data: (r) => enc(r.text),
    },
  };
}
const back = prcDb('BackDA', {});
const front = prcDb('FrontApp', { 'tSTR/1000': 'Datum' });
runtimeRes(back, 'tSTR', 1000, 'Simple Clock long runtime string');
palm.databases.push(back, front);
palm.openDbs.set(0x1001, back);   // opened earlier
palm.openDbs.set(0x1002, front);  // most recently opened: searched first
palm.appDb = front;

check('resBytes: front PRC wins over back runtime',
  dec(palm.resBytes('tSTR', 1000)) === 'Datum',
  dec(palm.resBytes('tSTR', 1000)));
const cell = palm._getResource(palm._fourcc('tSTR'), 1000);
const blk = cell ? palm.heap.blockForCell(cell) : null;
check('DmGetResource: front PRC wins over back runtime',
  !!blk && dec(palm.cpu.mem.slice(blk.addr, blk.addr + palm.heap.logicalSize(blk))) === 'Datum');

// Same database: runtime resource still shadows its own PRC one.
runtimeRes(front, 'tSTR', 1000, 'RuntimeWins');
check('same-db runtime shadows PRC',
  dec(palm.resBytes('tSTR', 1000)) === 'RuntimeWins',
  dec(palm.resBytes('tSTR', 1000)));

// A resource only in the back database is still found.
runtimeRes(back, 'tFRM', 9950, 'DAForm');
check('back-only runtime resource found',
  dec(palm.resBytes('tFRM', 9950)) === 'DAForm');

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
