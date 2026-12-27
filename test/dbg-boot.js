'use strict';
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
for (const id of [0xA055, 0xA056, 0xA057, 0xA052, 0xA053]) {
  const orig = palm.traps[id];
  if (!orig) continue;
  palm.traps[id] = (os) => { const pre = [os.a16(4), os.a32(4) >>> 0]; orig(os); console.log(trapName(id), 'arg', pre[0], '-> D0 0x' + (cpu.d[0] & 0xFFFF).toString(16)); };
}
run(3000000);
const db = palm.databases.find(d => d.name === 'DatebookDB');
console.log('after boot: DatebookDB records:', db ? db.records.length : 'none');
