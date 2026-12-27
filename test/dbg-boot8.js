'use strict';
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
let loadAddr = 0, inLoad = 0, dumped = 0;
const origArgs = palm.call68kArgs.bind(palm);
palm.call68kArgs = (addr, args) => {
  if (!loadAddr) {
    const f = palm._formById(1000);
    const tbl = f && f.objects.find(o => o.type === 3);
    if (tbl && tbl.table.loadProc[2]) loadAddr = tbl.table.loadProc[2];
  }
  const isLoad = loadAddr && addr === loadAddr;
  if (isLoad) inLoad++;
  const r = origArgs(addr, args);
  if (isLoad) inLoad--;
  return r;
};
const origLock = palm.traps[0xA021];
palm.traps[0xA021] = (os) => {
  origLock(os);
  if (inLoad > 0 && dumped < 2) {
    dumped++;
    const addr = cpu.a[0] >>> 0;
    console.log('proc lock -> 0x' + addr.toString(16), 'first 36 bytes:', Array.from({ length: 36 }, (_, i) => cpu.r8(addr + i).toString(16).padStart(2, '0')).join(' '));
  }
};
run(3000000);
console.log('records:', palm.databases.find(d => d.name === 'DatebookDB').records.length);
