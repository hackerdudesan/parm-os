'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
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
const before = new Map(palm.callCounts);
const f0 = palm.activeForm;
const nb = f0.objects.find(o => o.type === 1 && o.text === 'New');
tap(nb.bounds.x + 17, nb.bounds.y + 6, 400000); run(1500000);
const diff = [];
for (const [k, v] of palm.callCounts) { const d = v - (before.get(k) || 0); if (d) diff.push(trapName(k) + '×' + d); }
console.log('traps during New transition:', diff.join(', '));
console.log('activeForm:', palm.activeForm && palm.activeForm.id);
const f = palm._formById(1800);
console.log('1800 drawn:', f && f.drawn, '| 1000 drawn:', palm._formById(1000) && palm._formById(1000).drawn);
