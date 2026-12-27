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
tap(110, 23, 400000); run(500000);
typeStr('Yamada'); run(800000);
let watch = true;
const origWrite = palm.traps[0xA076];
palm.traps[0xA076] = (os) => {
  if (watch) {
    const recP = os.a32(0), off = os.a32(4), src = os.a32(8), len = os.a32(12);
    console.log('DmWrite recP 0x' + recP.toString(16), 'off', off, 'len', len, 'src:', JSON.stringify(palm.readStr(src, Math.min(len, 24))));
  }
  origWrite(os);
};
const origAttach = palm.traps[0xA052];
palm.traps[0xA052] = (os) => { if (watch) console.log('DmAttachRecord atP*:', cpu.r16(os.a32(4)), 'newH 0x' + os.a32(8).toString(16)); origAttach(os); };
const origDel = palm.traps[0xA057];
palm.traps[0xA057] = (os) => { if (watch) console.log('DmDeleteRecord index', os.a16(4)); origDel(os); };
tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
watch = false;
