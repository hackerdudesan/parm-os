'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const ring = [];
const orig = palm.dispatch.bind(palm);
palm.dispatch = (id) => { ring.push(trapName(0xA000 | id)); if (ring.length > 400) ring.shift(); orig(id); };
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/AddressBook.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
run(20000000);
const f0 = palm.activeForm;
const nb = f0.objects.find(o => o.type === 1 && o.text === 'New');
ring.length = 0;
tap(nb.bounds.x + 17, nb.bounds.y + 6, 400000); run(600000);
ring.length = 0;
run(300000);
// print one full iteration: from EvtGetEvent to EvtGetEvent
const idx = ring.lastIndexOf('EvtGetEvent');
console.log('traps in last inter-event window (' + (ring.length - idx) + '):');
console.log(ring.slice(idx).join(' '));
