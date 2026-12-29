'use strict';
/* ToDo 601: a .pdb image that does not fit the storage heap must
 * fail atomically (PocketLingoDLX dictionaries, 20.7 MiB against
 * the 8 MiB storage heap). Partial registration left the database
 * "present" with missing records and starved the app's own code 2
 * segment copy, crashing to a blank screen. Real hardware fails
 * the install, so the app shows its no-dictionary alert. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function pdb(name, recordSizes) {
  return {
    pdb: true, name, type: 'dic2', creator: 'HLCj', version: 1, flags: 0,
    appInfo: null, sortInfo: null,
    records: recordSizes.map((size, i) => ({
      size, data: new Uint8Array(size).fill(0x41 + (i % 20)),
      uniqueID: 1000 + i, attr: 0x40,
    })),
  };
}
const palm = new PalmOS(new CPU68K());
const freeBytes = () => palm.heap.storageBlocks
  .filter(b => !b.used).reduce((s, b) => s + b.size, 0);
const free0 = freeBytes();

// Oversized new database: 3 x 3 MiB records > 8 MiB storage heap.
const big = pdb('BigDict', [3 * 1024 * 1024, 3 * 1024 * 1024, 3 * 1024 * 1024]);
const ret = palm.installPdbDb(big);
check('oversized pdb install returns null', ret === null);
check('oversized pdb not registered',
  !palm.databases.some(d => d.name === 'BigDict'));
check('storage heap untouched after failed install', freeBytes() === free0,
  freeBytes() + ' vs ' + free0);
// ToDo 599-7: detail is a catalog template {id, params}.
check('install failure logged once',
  palm.errorLog.filter(e => e.detail && e.detail.id === 'os.errorLog.dbInstallNoSpace' &&
    e.detail.params && e.detail.params.name === 'BigDict').length === 1,
  JSON.stringify(palm.errorLog.map(e => e.detail)));

// Fitting database installs normally.
const small = pdb('SmallDict', [100, 200, 300]);
const db = palm.installPdbDb(small);
check('fitting pdb installs', !!db && db.records.length === 3 &&
  db.records.every(r => r.cell !== 0));

// Oversized overwrite keeps the old database intact.
const big2 = pdb('SmallDict', [3 * 1024 * 1024, 3 * 1024 * 1024, 3 * 1024 * 1024]);
const ret2 = palm.installPdbDb(big2);
const kept = palm.databases.find(d => d.name === 'SmallDict');
check('oversized overwrite returns null', ret2 === null);
check('old database kept on failed overwrite',
  !!kept && kept.records.length === 3 &&
  kept.records.every(r => r.cell !== 0));

// Same-size overwrite still works (old bytes credited).
const small2 = pdb('SmallDict', [400, 500]);
const db2 = palm.installPdbDb(small2);
check('fitting overwrite installs', !!db2 && db2.records.length === 2 &&
  db2.records.every(r => r.cell !== 0));

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
