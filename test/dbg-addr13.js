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
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
run(20000000);
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
// tap the first text cell (Last name row) then type
tap(110, 23, 400000); run(500000);
typeStr('Yamada'); run(800000);
const tbl = palm.activeForm.objects.find(x => x.type === 3);
const ef = tbl && tbl.table.editField;
console.log("editField text:", ef && JSON.stringify(ef.fieldText), "| fieldHandle 0x" + (ef && (ef.fieldHandle >>> 0).toString(16)), "| fieldPtr 0x" + (ef && (ef.fieldPtr >>> 0).toString(16)), "| editing:", tbl && tbl.table.editing, "| currentRow:", tbl && tbl.table.currentRow, "| currentCol:", tbl && tbl.table.currentColumn);
tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
console.log('activeForm:', palm.activeForm && palm.activeForm.id);
for (const db of palm.databases) {
  if (!db.records.length) continue;
  console.log('db', JSON.stringify(db.name), 'records:', db.records.length);
  db.records.forEach((r, i) => {
    const blk = palm.heap.blockForCell(r.cell);
    let s = '';
    if (blk) for (let j = 0; j < Math.min(blk.size, 64); j++) { const c = cpu.r8(blk.addr + j); s += (c >= 32 && c < 127) ? String.fromCharCode(c) : '.'; }
    console.log('  rec', i, 'attr 0x' + (r.attr || 0).toString(16), 'size', blk && blk.size, JSON.stringify(s));
  });
}
