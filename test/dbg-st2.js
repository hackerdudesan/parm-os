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
tap(55, 153, 400000); run(3000000);          // NEW
tap(80, 23, 400000); run(1000000);           // row tap -> note editor
tap(40, 30, 300000);
typeStr('Bring docs'); run(500000);
tap(16, 153, 400000); run(1500000);          // Done
console.log('after note Done: form', palm.activeForm && palm.activeForm.id);
typeStr('Meet'); run(500000);               // description edit
tap(86, 153, 400000); run(1000000);          // Details directly (commits via app)
console.log('after Details tap: form', palm.activeForm && palm.activeForm.id);
tap(99, 62, 400000); run(500000);            // time selector
console.log('selTime open:', !!palm.selTime, palm.selTime && (palm.selTime.start.h + ':' + palm.selTime.start.m + '-' + palm.selTime.end.h + ':' + palm.selTime.end.m), 'untimed:', palm.selTime && palm.selTime.untimed);
tap(110, 103, 300000);                        // 9a
tap(140, 91, 300000);                         // :30
tap(37, 69, 300000);                          // End selector
tap(110, 103, 300000);                        // 10a
tap(25, 146, 300000); run(500000);            // OK
console.log('after SelectTime OK: form', palm.activeForm && palm.activeForm.id, 'selTime:', !!palm.selTime);
const db = palm.databases.find(d => d.name === 'DatebookDB');
let found = false;
for (const rec of db.records) {
  const b = palm.heap.blockForCell(rec.cell);
  if (b && cpu.r16(b.addr) === 0x091E && cpu.r16(b.addr + 2) === 0x0A00) found = true;
}
console.log('packed 9:30-10:00 saved:', found);
db.records.forEach((r, i) => {
  const b = palm.heap.blockForCell(r.cell);
  let s = '';
  if (b) for (let j = 0; j < Math.min(b.size, 32); j++) { const c = cpu.r8(b.addr + j); s += (c >= 32 && c < 127) ? String.fromCharCode(c) : '.'; }
  console.log('rec', i, 'size', b && b.size, 'w0 0x' + (b ? cpu.r16(b.addr).toString(16) : '?'), 'w1 0x' + (b ? cpu.r16(b.addr + 2).toString(16) : '?'), JSON.stringify(s));
});
console.log('selTime after taps check — rerun dialog:');
tap(99, 62, 400000); run(500000);
console.log('reopened selTime:', !!palm.selTime, palm.selTime && (palm.selTime.start.h + ':' + palm.selTime.start.m + '-' + palm.selTime.end.h + ':' + palm.selTime.end.m), 'untimed:', palm.selTime && palm.selTime.untimed);
