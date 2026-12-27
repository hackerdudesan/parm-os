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
run(3000000);
tap(55, 153, 400000); run(1000000);
tap(80, 23, 400000);
tap(40, 30, 300000);
typeStr('Hello'); run(500000);
for (let i = 0; i < 2; i++) { palm.queueKey(8); run(120000); }
typeStr('p!'); run(500000);
let phase = 'note-done';
for (const [id, nm, fmt] of [
  [0xA1DD, 'TblGetRowID', (os) => 'row ' + os.a16(4)],
  [0xA1DE, 'TblSetRowID', (os) => 'row ' + os.a16(4) + ' id 0x' + os.a16(6).toString(16)],
  [0xA1F3, 'TblGetRowData', (os) => 'row ' + os.a16(4)],
  [0xA1E9, 'TblGetCurrentField', (os) => ''],
]) {
  const orig = palm.traps[id];
  if (!orig) continue;
  palm.traps[id] = (os) => { const pre = fmt(os); orig(os); console.log(phase, nm, pre, '-> D0 0x' + (cpu.d[0] >>> 0).toString(16), 'A0 0x' + (cpu.a[0] >>> 0).toString(16)); };
}
tap(16, 153, 400000); run(1000000);
phase = 'details';
tap(86, 153, 400000); run(1000000);
console.log('form:', palm.activeForm && palm.activeForm.id);
