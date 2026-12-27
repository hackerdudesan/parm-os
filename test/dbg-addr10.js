'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/AddressBook.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
// watch writes into the label-slot range of the (future) appInfo block
let watchLo = 0, watchHi = 0, writes = 0;
const ow8 = cpu.w8.bind(cpu), ow16 = cpu.w16.bind(cpu), ow32 = cpu.w32.bind(cpu);
function note(addr, size, kind) {
  if (watchLo && addr + size > watchLo && addr < watchHi && writes < 12) {
    writes++;
    console.log('write', kind, 'at 0x' + addr.toString(16), 'pc code+0x' + ((cpu.pc - 0x100000) >>> 0).toString(16));
  }
}
cpu.w8 = (a, v) => { note(a, 1, 'w8'); ow8(a, v); };
cpu.w16 = (a, v) => { note(a, 2, 'w16'); ow16(a, v); };
cpu.w32 = (a, v) => { note(a, 4, 'w32'); ow32(a, v); };
// log resource fetches of tAIS and CategoryInitialize calls
for (const id of [0xA03E, 0xA040]) { // DmGetResource / DmGet1Resource (verify below anyway)
  const orig = palm.traps[id];
  if (orig) palm.traps[id] = (os) => { orig(os); };
}
const origCatInit = palm.traps[0xA2FC];
palm.traps[0xA2FC] = (os) => { console.log('CategoryInitialize called, dbP=0x' + os.a32(0).toString(16), 'strID', os.a16(4)); origCatInit(os); };
const origSFP = palm.traps[0xA0C1];
palm.traps[0xA0C1] = (os) => { origSFP(os); console.log('SysFormPointerArrayToStrings packed=0x' + os.a32(0).toString(16), '-> array 0x' + (cpu.a[0] >>> 0).toString(16)); };
run(20000000);
// now we know AddressDB appInfo block addr; enable the watch retroactively is impossible,
// so instead report the block and re-run is not possible in-process. Print block addr:
for (const db of palm.databases) if (db.appInfoCell) {
  const b = palm.heap.blockForCell(db.appInfoCell);
  console.log('appInfo block:', b && ('0x' + b.addr.toString(16) + ' size ' + b.size));
}
