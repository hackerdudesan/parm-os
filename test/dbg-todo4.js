'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/ToDo.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o, s) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
run(20000000);
let phase = 'new';
for (const [id, nm, fmt] of [
  [0xA1DE, 'TblSetRowID', (os) => 'row ' + os.a16(4) + ' id16 0x' + os.a16(6).toString(16) + ' stack+4..9: ' + Array.from({ length: 6 }, (_, i) => cpu.r8(cpu.a[7] + 4 + i).toString(16).padStart(2, '0')).join(' ')],
  [0xA1DD, 'TblGetRowID', (os) => 'row ' + os.a16(4)],
  [0xA055, 'DmNewRecord', (os) => 'indexP->' + cpu.r16(os.a32(4))],
  [0xA05B, 'DmQueryRecord', (os) => 'index ' + os.a16(4)],
  [0xA05C, 'DmGetRecord', (os) => 'index ' + os.a16(4)],
]) {
  const orig = palm.traps[id];
  if (!orig) { console.log(nm, 'NOT IMPLEMENTED'); continue; }
  palm.traps[id] = (os) => { const pre = fmt(os); orig(os); console.log(phase, nm, pre, "-> D0: 0x" + (cpu.d[0] >>> 0).toString(16), "A0: 0x" + (cpu.a[0] >>> 0).toString(16)); };
}
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
phase = 'type';
palm.queueKey(84); run(300000);
