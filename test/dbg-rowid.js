'use strict';
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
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
let phase = 'boot';
for (const [id, nm, fmt] of [
  [0xA1DE, 'TblSetRowID', (os) => 'row ' + os.a16(4) + ' a16(6)=0x' + os.a16(6).toString(16) + ' a32(6)=0x' + (os.a32(6) >>> 0).toString(16) + ' stackbytes ' + Array.from({ length: 6 }, (_, i) => cpu.r8(cpu.a[7] + 4 + i).toString(16).padStart(2, '0')).join(' ')],
  [0xA1DD, 'TblGetRowID', (os) => 'row ' + os.a16(4)],
]) {
  const orig = palm.traps[id];
  palm.traps[id] = (os) => { const pre = fmt(os); orig(os); console.log(phase, nm, pre, '-> D0 0x' + (cpu.d[0] >>> 0).toString(16)); };
}
run(3000000);
phase = 'new';
tap(55, 153, 400000); run(1000000);
phase = 'rowtap';
tap(80, 23, 400000);
phase = 'note';
tap(40, 30, 300000);
typeStr('Hi'); run(500000);
phase = 'done';
tap(16, 153, 400000); run(1000000);
