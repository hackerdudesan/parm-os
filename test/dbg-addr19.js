'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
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
tap(110, 23, 400000); run(500000);
typeStr('Yamada'); run(800000);
let armed = false, done = false;
const seq = [];
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => {
  const nm = trapName(0xA000 | id);
  if (nm === 'TblReleaseFocus') armed = true;
  if (armed && !done) { seq.push(nm); if (nm === 'DmAttachRecord') done = true; }
  origDisp(id);
};
const origArgs = palm.call68kArgs.bind(palm);
palm.call68kArgs = (addr, args) => { if (armed && !done) seq.push('CB:0x' + addr.toString(16)); return origArgs(addr, args); };
tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
console.log(seq.join(" "));
