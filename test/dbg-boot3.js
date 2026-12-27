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
for (const id of [0xA041, 0xA046, 0xA047, 0xA075, 0xA052]) {
  const orig = palm.traps[id];
  if (!orig) continue;
  palm.traps[id] = (os) => {
    orig(os);
    let extra = '';
    if (id === 0xA046 || id === 0xA047) {
      const nameP = os.a32(8);
      extra = ' name=' + JSON.stringify(nameP ? palm.readStr(nameP) : null) + ' appInfoIDP->0x' + (os.a32(34) ? (cpu.r32(os.a32(34)) >>> 0).toString(16) : 'null');
    }
    console.log(trapName(id), '-> D0 0x' + (cpu.d[0] & 0xFFFF).toString(16), extra);
  };
}
run(3000000);
console.log('records:', palm.databases.find(d => d.name === 'DatebookDB').records.length);
