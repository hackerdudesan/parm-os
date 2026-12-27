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
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
const LO = 0x2002d2, HI = 0x200320;
let writes = 0;
const ow8 = cpu.w8.bind(cpu), ow16 = cpu.w16.bind(cpu), ow32 = cpu.w32.bind(cpu);
function note(a, size, kind, v) {
  if (a + size > LO && a < HI && writes < 20) {
    writes++;
    console.log('write', kind, 'at 0x' + a.toString(16), 'val 0x' + (v >>> 0).toString(16), 'pc code+0x' + ((cpu.pc - 0x100000) >>> 0).toString(16));
  }
}
cpu.w8 = (a, v) => { note(a, 1, 'w8', v); ow8(a, v); };
cpu.w16 = (a, v) => { note(a, 2, 'w16', v); ow16(a, v); };
cpu.w32 = (a, v) => { note(a, 4, 'w32', v); ow32(a, v); };
run(20000000);
console.log('boot done, writes into label slots:', writes);
const PEN = 0xFF0000;
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
writes = 0;
const nb = ctlByText(palm.activeForm, 'New');
if (nb) tap(nb.bounds.x + (nb.bounds.w >> 1), nb.bounds.y + (nb.bounds.h >> 1), 400000);
run(1500000);
console.log('after New, writes into label slots:', writes);
let s2 = '';
for (let a = 0x2002d2; a < 0x2002d2 + 64; a++) { const ch = cpu.mem[a]; s2 += (ch >= 32 && ch < 127) ? String.fromCharCode(ch) : '.'; }
console.log('slot area now:', JSON.stringify(s2));
