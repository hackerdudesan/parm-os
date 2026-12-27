'use strict';
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
for (const id of [0xA191, 0xA19A]) {
  const orig = palm.traps[id];
  if (orig) palm.traps[id] = (os) => { console.log(trapName(id), 'title arg:', JSON.stringify(os.readStr(os.a32(4)))); orig(os); };
}
run(3000000);
console.log('boot title:', JSON.stringify(palm._formById(1000).titleText));
tap(120, 153, 400000);
tap(19, 100, 400000); // Nov 15
run(1500000);
console.log('after Nov 15 title:', JSON.stringify(palm._formById(1000).titleText));
const f = palm._formById(1000);
const tobj = f.objects.find(o => o.type === 9);
console.log('title object text:', JSON.stringify(tobj && tobj.text));
