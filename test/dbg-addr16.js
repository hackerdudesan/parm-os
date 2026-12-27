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
run(20000000);
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
const tbl = palm.activeForm.objects.find(x => x.type === 3);
const loadAddr = tbl.table.loadProc[1];
console.log('load proc for col 1: 0x' + loadAddr.toString(16), '| save proc: 0x' + tbl.table.saveProc[1].toString(16));
let inLoad = 0;
const seq = [];
const origArgs = palm.call68kArgs.bind(palm);
palm.call68kArgs = (addr, args) => {
  const isLoad = addr === loadAddr; if (isLoad) seq.push("[load row " + args[1].v + " col " + args[2].v + " ed " + args[3].v + "]");
  if (isLoad) { inLoad++; }
  const r = origArgs(addr, args);
  if (isLoad) { inLoad--; const scr = args[4].v; seq.push('=> dataH 0x' + cpu.r32(scr).toString(16) + ' off ' + palm.s16(scr + 4) + ' size ' + palm.s16(scr + 6) + ' editable ' + args[3].v); }
  return r;
};
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => { if (inLoad > 0) seq.push(trapName(0xA000 | id)); origDisp(id); };
tap(110, 23, 400000); run(500000); console.log("--- typing Y ---"); palm.queueKey(89); run(300000);
console.log('inside Address load proc:', seq.join(' '));
console.log('lastError:', JSON.stringify(palm.lastError));
const tbl2 = palm.activeForm.objects.find(x => x.type === 3);
const ef2 = tbl2.table.editField;
console.log('edit field struct: text@12 0x' + cpu.r32(ef2.ptr + 12).toString(16), 'handle@16 0x' + cpu.r32(ef2.ptr + 16).toString(16), 'textLen@24', cpu.r16(ef2.ptr + 24), 'blockSize@26', cpu.r16(ef2.ptr + 26), 'maxChars@28', cpu.r16(ef2.ptr + 28), 'attr@10 0x' + cpu.r16(ef2.ptr + 10).toString(16));
console.log('JS state: fieldHandle 0x' + (ef2.fieldHandle >>> 0).toString(16), 'fieldPtr 0x' + (ef2.fieldPtr >>> 0).toString(16));
