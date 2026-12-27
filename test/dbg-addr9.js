'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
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
run(20000000);
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
const target = 0x2002d2;
const blk = palm.heap.blocks.find(b => b.used && target >= b.addr && target < b.addr + b.size);
console.log('block containing 0x2002d2:', blk && ('addr 0x' + blk.addr.toString(16) + ' size ' + blk.size + ' cell 0x' + (blk.cell >>> 0).toString(16)));
const start = blk ? blk.addr : 0x2002c0;
let hex = '';
for (let a = start; a < start + 96; a += 16) {
  let line = '0x' + a.toString(16) + ': ';
  for (let i = 0; i < 16; i++) line += cpu.mem[a + i].toString(16).padStart(2, '0') + ' ';
  let txt = '';
  for (let i = 0; i < 16; i++) { const ch = cpu.mem[a + i]; txt += (ch >= 32 && ch < 127) ? String.fromCharCode(ch) : '.'; }
  console.log(line, txt);
}
for (const db of palm.databases) console.log('db', JSON.stringify(db.name), 'appInfoCell:', db.appInfoCell ? '0x' + db.appInfoCell.toString(16) : db.appInfoCell);
