'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/ToDo.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o, s) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
run(20000000);
const origArgs = palm.call68kArgs.bind(palm);
let watch = false;
palm.call68kArgs = (addr, args) => {
  const r = origArgs(addr, args);
  if (watch && addr === 0x101fec) {
    // args: tableP, row, col, editable(byte), dataHP, dataOffP, dataSizeP, fldP
    const scr = args[4].v;
    console.log('loadProc row', args[1].v, 'col', args[2].v, 'editableArg', args[3].v,
      '-> dataH 0x' + cpu.r32(scr).toString(16), 'off', palm.s16(scr + 4), 'size', palm.s16(scr + 6), '| fldP 0x' + args[7].v.toString(16));
  }
  return r;
};
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
watch = true;
console.log('--- typing first char (starts the edit) ---');
palm.queueKey(84); run(200000); // 'T'
console.log('--- redraw loads (run more) ---');
run(1000000);
