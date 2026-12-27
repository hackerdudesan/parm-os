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
function dump(tag) {
  const db = palm.databases.find(d => d.name === 'DatebookDB');
  console.log(tag, 'records:', db ? db.records.length : 'no db', '| form:', palm.activeForm && palm.activeForm.id);
  if (db) db.records.forEach((r, i) => {
    const b = palm.heap.blockForCell(r.cell);
    let s = '';
    if (b) for (let j = 0; j < Math.min(b.size, 40); j++) { const c = cpu.r8(b.addr + j); s += (c >= 32 && c < 127) ? String.fromCharCode(c) : '.'; }
    console.log('   rec', i, 'attr 0x' + (r.attr || 0).toString(16), 'size', b && b.size, JSON.stringify(s));
  });
}
run(3000000);
tap(55, 153, 400000); run(3000000);
dump('after NEW');
tap(80, 23, 400000); run(1000000);
tap(40, 30, 300000);
typeStr('Bring docs'); run(500000);
dump('after typing note');
{
  const needle = 'Bring docs';
  const hits = [];
  for (let a = 0x1000; a < 0x400000 - 10; a++) {
    let ok = true;
    for (let i = 0; i < needle.length; i++) if (cpu.mem[a + i] !== needle.charCodeAt(i)) { ok = false; break; }
    if (ok) hits.push('0x' + a.toString(16));
  }
  console.log('"Bring docs" found at:', hits.join(', '));
  const nf = palm._formById(10950);
  const fld = nf && nf.objects.find(o => o.type === 0);
  if (fld) console.log('note field: handle 0x' + (fld.fieldHandle >>> 0).toString(16), 'ptr 0x' + (fld.fieldPtr >>> 0).toString(16), 'JS text:', JSON.stringify(fld.fieldText));
}
tap(16, 153, 400000); run(1500000);
dump('after note Done');
typeStr('Meet'); run(500000);
dump('after typing Meet');
tap(80, 45, 400000); run(1500000);
dump('after commit tap');
console.log('tonight-trap call counts:', JSON.stringify(Object.fromEntries([...palm.callCounts.entries()].filter(([k]) => [0xA06F, 0xA077, 0xA07C, 0xA023, 0xA280, 0xA057, 0xA2F5, 0xA17D, 0xA104, 0xA108, 0xA2FC].includes(k)).map(([k, v]) => ['0x' + k.toString(16), v]))));
