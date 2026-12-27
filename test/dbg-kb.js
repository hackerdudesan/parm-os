'use strict';
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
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
tap(55, 153, 400000);            // NEW
run(1000000);
tap(80, 23, 400000);             // row tap -> note editor
tap(40, 30, 300000);             // focus field
typeStr('Hello'); run(500000);
for (let i = 0; i < 2; i++) { palm.queueKey(8); run(120000); }
typeStr('p!'); run(500000);
tap(16, 153, 400000);            // Done
run(1000000);
console.log('after Done: form', palm.activeForm && palm.activeForm.id);
let watch = false;
const seq = [];
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => { if (watch) seq.push(trapName(0xA000 | id)); origDisp(id); };
tap(86, 153, 400000);            // Details
run(1000000);
console.log('after Details: form', palm.activeForm && palm.activeForm.id);
for (const [id, nm] of [[0xA05C, 'DmGetRecord'], [0xA05B, 'DmQueryRecord'], [0xA050, 'DmRecordInfo'], [0xA073, 'DmSeekRecordInCategory'], [0xA072, 'DmPositionInCategory'], [0xA070, 'DmQueryNextInCategory'], [0xA1DD, 'TblGetRowID']]) {
  const orig = palm.traps[id];
  if (!orig) continue;
  palm.traps[id] = (os) => { const a = [os.a32(0), os.a16(4), os.a16(6)]; const ret = cpu.r32(cpu.a[7]); orig(os); if (watch) console.log(nm, 'args', a.map(x => '0x' + (x >>> 0).toString(16)).join(','), '-> D0 0x' + (cpu.d[0] >>> 0).toString(16), 'A0 0x' + (cpu.a[0] >>> 0).toString(16), 'from code+0x' + ((ret - 0x100000) >>> 0).toString(16)); };
}
{
  const f1000 = palm._formById(1000);
  const tbl0 = f1000 && f1000.objects.find(o => o.type === 3);
  console.log('day table JS currentRow:', tbl0 && tbl0.table.currentRow, '| struct @16:', tbl0 && cpu.r16(tbl0.ptr + 16), '| struct currentField@34: 0x' + (tbl0 ? cpu.r32(tbl0.ptr + 34).toString(16) : '?'));
}
watch = true;
tap(139, 147, 400000);           // Note
run(1500000);
watch = false;
console.log('after Note tap: form', palm.activeForm && palm.activeForm.id);
console.log('traps during Note tap:', seq.filter(x => /Frm|Ctl|Evt|Tbl|Fld/.test(x)).slice(0, 40).join(' '));
console.log('lastError:', JSON.stringify(palm.lastError), '| trapLog:', JSON.stringify(palm.trapLog.slice(-3)));
