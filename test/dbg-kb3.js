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
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
run(3000000);
tap(55, 153, 400000); run(1000000);
tap(80, 23, 400000);
tap(40, 30, 300000);
typeStr('Hello'); run(500000);
for (let i = 0; i < 2; i++) { palm.queueKey(8); run(120000); }
typeStr('p!'); run(500000);
tap(16, 153, 400000); run(1000000);
let watch = true;
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => {
  const w = 0xA000 | id;
  if (watch && w >= 0xA03B && w <= 0xA07F) {
    const nm = trapName(w);
    const before = [palm.a16(4), palm.a16(6)];
    origDisp(id);
    console.log(nm, 'a16(4)=0x' + before[0].toString(16), 'a16(6)=0x' + before[1].toString(16), '-> D0 0x' + (cpu.d[0] >>> 0).toString(16), 'A0 0x' + (cpu.a[0] >>> 0).toString(16));
    return;
  }
  origDisp(id);
};
console.log('--- Details tap ---');
tap(86, 153, 400000); run(1000000);
console.log('--- form:', palm.activeForm && palm.activeForm.id);
watch = false;
