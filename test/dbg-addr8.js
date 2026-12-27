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
// scan memory for a string, return addresses
function scanStr(s) {
  const out = [];
  const bytes = Array.from(s).map(ch => ch.charCodeAt(0));
  outer: for (let a = 0x1000; a < 0x400000 - bytes.length; a++) {
    for (let i = 0; i < bytes.length; i++) if (cpu.mem[a + i] !== bytes[i]) continue outer;
    out.push(a);
    if (out.length > 6) break;
  }
  return out;
}
const origPtr = palm.traps[0xA1EE];
palm.traps[0xA1EE] = (os) => {
  const row = os.a16(4), col = os.a16(6), p = os.a32(8);
  const ret = cpu.r32(cpu.a[7]);
  console.log('TblSetItemPtr row', row, 'col', col, 'ptr 0x' + p.toString(16), 'from code+0x' + (ret - 0x100000).toString(16), 'bytes:', JSON.stringify(palm.readStr(p).slice(0, 16)));
  origPtr(os);
};
run(20000000);
console.log('after boot: "Last name" at', scanStr('Last name').map(a => '0x' + a.toString(16)).join(','));
console.log('after boot: "Unfiled" at', scanStr('Unfiled').map(a => '0x' + a.toString(16)).join(','));
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
