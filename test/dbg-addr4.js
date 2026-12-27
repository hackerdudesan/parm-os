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
tap(nb.bounds.x + 17, nb.bounds.y + 6, 400000); run(600000);
const seen = {};
for (let k = 0; k < 40; k++) {
  run(50000);
  const key = (palm.lastEventName || '?') + ' q=' + palm.eventQueue.length;
  seen[key] = (seen[key] || 0) + 1;
}
console.log('event samples:', JSON.stringify(seen, null, 1));
console.log('queue length now:', palm.eventQueue.length);
if (palm.eventQueue.length) {
  const b = palm.eventQueue[0];
  console.log('head event type:', (b[0] << 8) | b[1]);
}
