'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { saveFbPng } = require('./dump-png.js');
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
tap(nb.bounds.x + 17, nb.bounds.y + 6, 400000);
function cnt(name) { for (const [k, v] of palm.callCounts) { } return 0; }
const KEY = 0xA046; // DmDatabaseInfo
let prev = palm.callCounts.get(KEY) || 0, prevEvt = palm.callCounts.get(0xA11D) || 0;
for (let w = 0; w < 8; w++) {
  run(2000000);
  const now = palm.callCounts.get(KEY) || 0, nowEvt = palm.callCounts.get(0xA11D) || 0;
  console.log('window', w, ': DmDatabaseInfo +' + (now - prev), '| EvtGetEvent +' + (nowEvt - prevEvt), '| form', palm.activeForm && palm.activeForm.id, 'drawn:', palm.activeForm && palm.activeForm.drawn);
  prev = now; prevEvt = nowEvt;
}
saveFbPng(cpu, __dirname + '/shots/addr-spin.png', 2);
