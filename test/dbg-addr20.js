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
function hexdump(addr, n) {
  let out = '';
  for (let a = addr; a < addr + n; a += 16) {
    let line = '0x' + a.toString(16) + ': ';
    for (let i = 0; i < 16 && a + i < addr + n; i++) line += cpu.mem[a + i].toString(16).padStart(2, '0') + ' ';
    let txt = '';
    for (let i = 0; i < 16 && a + i < addr + n; i++) { const ch = cpu.mem[a + i]; txt += (ch >= 32 && ch < 127) ? String.fromCharCode(ch) : '.'; }
    out += line + ' ' + txt + '\n';
  }
  return out;
}
run(20000000);
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
tap(110, 23, 400000); run(500000);
typeStr('Yamada'); run(800000);
const origAttach = palm.traps[0xA052];
palm.traps[0xA052] = (os) => {
  const newH = os.a32(8);
  origAttach(os);
  const nb = palm.heap.blockForCell(newH);
  console.log('NEW chunk (0x' + (nb && nb.addr.toString(16)) + ', size ' + (nb && nb.size) + '):');
  console.log(hexdump(nb.addr, Math.min(nb.size, 48)));
  for (const db of palm.databases) if (db.name === 'AddressDB') db.records.forEach((r, i) => {
    const b = palm.heap.blockForCell(r.cell);
    if (b) { console.log('record', i, 'chunk 0x' + b.addr.toString(16), 'size', b.size); console.log(hexdump(b.addr, Math.min(b.size, 48))); }
  });
};
tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
