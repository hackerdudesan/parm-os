'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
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
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
let inLoad = 0;
const seq = [];
const origArgs = palm.call68kArgs.bind(palm);
palm.call68kArgs = (addr, args) => { if (addr === 0x101fec) inLoad++; const r = origArgs(addr, args); if (addr === 0x101fec) inLoad--; return r; };
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => { if (inLoad > 0) { seq.push(trapName(0xA000 | id)); if (id === 0x84) seq.push("[file=" + palm.readStr(cpu.r32(cpu.a[7] + 4)) + " line=" + palm.s16(cpu.a[7] + 8) + " msg=" + palm.readStr(cpu.r32(cpu.a[7])) + "]"); } origDisp(id); };
palm.queueKey(84); run(300000);
console.log("traps inside ToDo load proc (edit start):", seq.join(" ")); console.log("lastError:", JSON.stringify(palm.lastError));
