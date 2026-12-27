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
const tbl = palm.activeForm.objects.find(x => x.type === 3);
const ef = tbl.table.editField;
const blk = palm.heap.blockForCell(ef.fieldHandle);
console.log('before Done: chunk at 0x' + (blk && blk.addr.toString(16)), 'size', blk && blk.size, '| bytes +0..20:', JSON.stringify(blk ? palm.readStr(blk.addr + 12) : null), '| field struct textLen@24:', cpu.r16(ef.ptr + 24), 'text@12: 0x' + cpu.r32(ef.ptr + 12).toString(16), 'handle@16: 0x' + cpu.r32(ef.ptr + 16).toString(16));
let watch = true;
const origGTH = palm.traps[0xA153];
palm.traps[0xA153] = (os) => { origGTH(os); if (watch) console.log('FldGetTextHandle -> 0x' + (cpu.a[0] >>> 0).toString(16)); };
const origLock = palm.traps[0xA021];
palm.traps[0xA021] = (os) => { origLock(os); if (watch) console.log('MemHandleLock(0x' + os.a32(0).toString(16) + ') -> 0x' + (cpu.a[0] >>> 0).toString(16)); };
tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
watch = false;
