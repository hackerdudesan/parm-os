'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/AddressBook.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
run(20000000);
const f0 = palm.activeForm;
const nb = f0.objects.find(o => o.type === 1 && o.text === 'New');
tap(nb.bounds.x + 17, nb.bounds.y + 6, 400000); run(1500000);
console.log('now sampling PCs during the spin...');
const hist = new Map();
for (let k = 0; k < 3000; k++) {
  run(2000);
  const pc = cpu.pc >>> 0;
  hist.set(pc, (hist.get(pc) || 0) + 1);
}
const top = [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14);
for (const [pc, n] of top) console.log(' pc 0x' + pc.toString(16), '(code1 off 0x' + (pc - 0x100000).toString(16) + ')', n);
console.log('distinct PCs sampled:', hist.size);
