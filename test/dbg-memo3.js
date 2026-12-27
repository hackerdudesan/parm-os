'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/MemoPad.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o, s) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
run(20000000);
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
const ef = palm.activeForm;
const fld = ef && ef.objects.find(x => x.type === 0);
if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); typeStr('Test memo'); run(500000); }
// instrument: all callback targets + draw-ish traps during Done
const cbTargets = [];
const origArgs = palm.call68kArgs.bind(palm);
palm.call68kArgs = (addr, args) => { cbTargets.push(addr); return origArgs(addr, args); };
const counts = {};
for (const id of [0xA220, 0xA21F, 0xA351, 0xA143, 0xA1DC, 0xA1F3, 0xA05C, 0xA05B, 0xA021]) {
  const orig = palm.traps[id];
  if (orig) palm.traps[id] = (os) => { counts[trapName(id)] = (counts[trapName(id)] || 0) + 1; orig(os); };
}
tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
console.log('callback targets during Done:', [...new Set(cbTargets)].map(a => '0x' + a.toString(16)).join(', '));
console.log('trap counts during Done:', JSON.stringify(counts));
const tbl = palm._formById(1000) && palm._formById(1000).objects.find(x => x.type === 3);
if (tbl) console.log('list table drawProc:', tbl.table.drawProc.map(p => '0x' + p.toString(16)).join(','), '| row0:', JSON.stringify(tbl.table.rows[0]));
