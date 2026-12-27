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
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o, s) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
run(20000000);
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
tap(110, 23, 400000); run(500000);
typeStr('Yamada'); run(800000);
let watch = true;
for (const [id, nm, fmt] of [
  [0xA026, 'MemMove', (os) => 'dst 0x' + os.a32(0).toString(16) + ' src ' + JSON.stringify(palm.readStr(os.a32(4), 16)) + ' n ' + os.a32(8)],
  [0xA0C5, 'StrCopy', (os) => 'dst 0x' + os.a32(0).toString(16) + ' src ' + JSON.stringify(palm.readStr(os.a32(4), 16))],
  [0xA155, 'FldDirty', (os) => 'fld 0x' + os.a32(0).toString(16)],
  [0xA0C7, 'StrLen', (os) => JSON.stringify(palm.readStr(os.a32(0), 16))],
]) {
  const orig = palm.traps[id];
  if (!orig) { console.log(nm, 'NOT IMPLEMENTED'); continue; }
  palm.traps[id] = (os) => { const pre = fmt(os); orig(os); if (watch) console.log(nm, pre, id === 0xA155 || id === 0xA0C7 ? '-> ' + (cpu.d[0] | 0) : ''); };
}
tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
watch = false;
