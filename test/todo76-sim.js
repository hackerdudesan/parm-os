'use strict';
/*
 * ToDo 76 investigation, part 1 (NOT a pin test -- deliberately not
 * named *-test.js so the regression runner skips it).
 *
 * Direct PalmOS-level simulation of registering the Edge specimen's
 * two stored "apps" (a PNG screenshot mis-registered as a database
 * file, and BigClock) into a fresh PalmOS instance, in the same order
 * launchApp does it, measuring the dynamic heap before/after each
 * step and then exercising the exact calls the Launcher's icon chain
 * and an app launch depend on.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { parseDbImage, parsePrc } = require(path.join(BASE, 'prcloader.js'));

const EXPORT = require('./local-specimen').needLocal(
  'poisoned-storage specimen Export',
  require('./local-specimen').specimenExport(), 'PARMOS_SPECIMEN_EXPORT');
const expFile = JSON.parse(fs.readFileSync(EXPORT, 'utf8'));
const appsObj = JSON.parse(expFile.localStorage['parmos.apps.v1']);
const dbsSnap = JSON.parse(expFile.localStorage['parmos.dbs.v1']);
const pngBytes = new Uint8Array(Buffer.from(appsObj.apps[0].b64, 'base64'));
const bigBytes = new Uint8Array(Buffer.from(appsObj.apps[1].b64, 'base64'));

function heapStats(palm) {
  const heap = palm.heap;
  let free = 0, used = 0, freeBlocks = 0, largest = 0;
  for (const b of heap.blocks) {
    if (!b.used) { free += b.size; freeBlocks++; if (b.size > largest) largest = b.size; }
    else used += b.size;
  }
  return { free, used, freeBlocks, largest, totalBlocks: heap.blocks.length };
}
function show(label, palm) {
  const s = heapStats(palm);
  console.log(label + ': heap free=' + s.free + ' used=' + s.used +
    ' freeBlocks=' + s.freeBlocks + ' largestFree=' + s.largest + ' blocks=' + s.totalBlocks);
}

function scenario(name, registerPng) {
  console.log('=== ' + name);
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.importDataDbs(JSON.parse(JSON.stringify(dbsSnap))); // page seeds dbs first (startApp)
  show('after importDataDbs(specimen)', palm);
  if (registerPng) {
    const t0 = Date.now();
    const db = palm.registerInstalledDb(parseDbImage(pngBytes), false);
    console.log('PNG registered as db: name=' + JSON.stringify(db.name) +
      ' resourceDb=' + db.resourceDb + ' records materialized=' + db.records.length +
      ' (parse claimed 12544) in ' + (Date.now() - t0) + ' ms');
    show('after PNG registration', palm);
  }
  const bcDb = palm.registerInstalledDb(parseDbImage(bigBytes), false);
  console.log('BigClock db: records=' + bcDb.records.length + ' resources=' + (bcDb.prc ? bcDb.prc.resources.length : 'no prc') + ' localId=0x' + bcDb.localId.toString(16));
  show('after BigClock registration', palm);
  // The Launcher's first icon-chain step: DmOpenDatabase -> _openDb (heap.alloc(16))
  const ref = palm._openDb(bcDb);
  console.log('DmOpenDatabase(BigClock) -> ref = ' + ref + (ref ? ' (ok)' : '  <-- 0: LAUNCHER DRAWS GENERIC GLYPH'));
  // DmGetResourceIndex materializes the icon via _newHandleBlock: same
  // thing _getResource does for a type/id lookup.
  const h = palm._getResource(palm._fourcc('tAIB'), 1000);
  console.log('_getResource(tAIB,1000) [newest-first global] -> handle cell = ' + h);
  const alloc16 = palm.heap.alloc(16);
  console.log('heap.alloc(16) -> ' + alloc16);
  console.log('databases now: ' + palm.databases.map(d => JSON.stringify(d.name) + '/rec' + d.records.length).join('  '));
  console.log('errorLog: ' + JSON.stringify(palm.errorLog));
  console.log('');
}

scenario('A: specimen order (PNG first, then BigClock)', true);
scenario('B: control (BigClock only, no PNG)', false);
console.log('done');
