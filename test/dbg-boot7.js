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
let dumped = false;
const origLock = palm.traps[0xA021];
palm.traps[0xA021] = (os) => {
  const h = os.a32(0);
  origLock(os);
  if (!dumped && h === 0x1f0018) {
    dumped = true;
    const addr = cpu.a[0] >>> 0;
    console.log('chunk for handle 0x1f0018 at 0x' + addr.toString(16) + ':');
    for (let a = addr; a < addr + 64; a += 16) {
      let line = '0x' + a.toString(16) + ': ';
      for (let i = 0; i < 16; i++) line += cpu.mem[a + i].toString(16).padStart(2, '0') + ' ';
      console.log(line);
    }
    for (const db of palm.databases) {
      const idx = db.records.findIndex(r => r.cell === h);
      if (idx >= 0) console.log('it is record', idx, 'of', JSON.stringify(db.name));
      if (db.appInfoCell === h) console.log('it is the AppInfo of', JSON.stringify(db.name));
    }
    const blk = palm.heap.blockForCell(h);
    console.log('block size:', blk && blk.size);
  }
};
run(3000000);
console.log('records:', palm.databases.find(d => d.name === 'DatebookDB').records.length);
