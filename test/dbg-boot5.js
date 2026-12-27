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
let n = 0;
const orig = palm.traps[0xA1DD];
palm.traps[0xA1DD] = (os) => {
  const d0in = cpu.d[0] >>> 0;
  orig(os);
  if (n < 14) console.log('TblGetRowID row', os.a16(4), 'D0-in 0x' + d0in.toString(16), '-> D0-out 0x' + (cpu.d[0] >>> 0).toString(16));
  n++;
};
run(3000000);
console.log('records:', palm.databases.find(d => d.name === 'DatebookDB').records.length);
