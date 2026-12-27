'use strict';
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
run(3000000);
const f = palm._formById(1000);
const tbl = f.objects.find(o => o.type === 3);
const t = tbl.table;
console.log('table ptr 0x' + tbl.ptr.toString(16), 'sItems 0x' + t.sItems.toString(16), 'nc', t.numColumns, 'nr', t.rows.length);
for (let r = 0; r < 3; r++) {
  for (let c = 0; c < t.numColumns; c++) {
    const ia = t.sItems + (r * t.numColumns + c) * 8;
    const sStyle = cpu.r8(ia), sFont = cpu.r8(ia + 1), sInt = cpu.r16(ia + 2), sPtr = cpu.r32(ia + 4);
    const it = t.items[r][c];
    console.log('row', r, 'col', c, '| struct: style', sStyle, 'font', sFont, 'int 0x' + sInt.toString(16), 'ptr 0x' + sPtr.toString(16), '| JS: style', it.style, 'font', it.font, 'int 0x' + (it.intVal >>> 0).toString(16), 'ptr 0x' + (it.ptrVal >>> 0).toString(16));
  }
}
// also dump row attrs struct vs JS
for (let r = 0; r < 3; r++) {
  const ra = t.sRow + r * 12;
  console.log('rowattr', r, '| struct id', cpu.r16(ra), 'h', cpu.r16(ra + 2), 'data 0x' + cpu.r32(ra + 4).toString(16), 'flags 0x' + cpu.r16(ra + 8).toString(16), '| JS id', t.rows[r].id, 'h', t.rows[r].height, 'data 0x' + (t.rows[r].data >>> 0).toString(16));
}
console.log('--- raw struct dump (base 0x' + tbl.ptr.toString(16) + ') ---');
for (let a = tbl.ptr; a < tbl.ptr + 320; a += 16) {
  let line = '0x' + a.toString(16) + ': ';
  for (let i = 0; i < 16; i++) line += cpu.mem[a + i].toString(16).padStart(2, '0') + ' ';
  console.log(line);
}
console.log('sCol 0x' + t.sCol.toString(16), 'sRow 0x' + t.sRow.toString(16), 'sItems 0x' + t.sItems.toString(16));
console.log('struct ptr fields: colAttrs@22 0x' + cpu.r32(tbl.ptr + 22).toString(16), 'rowAttrs@26 0x' + cpu.r32(tbl.ptr + 26).toString(16), 'items@30 0x' + cpu.r32(tbl.ptr + 30).toString(16), 'numRows@14', cpu.r16(tbl.ptr + 14), 'numCols@12', cpu.r16(tbl.ptr + 12));
