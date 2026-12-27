'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { saveFbPng } = require('./dump-png.js');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/MemoPad.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o, s) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
run(20000000);
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
const ef = palm.activeForm;
const fld = ef && ef.objects.find(x => x.type === 0);
if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); typeStr('Test memo'); run(500000); }
let phase = 'done';
const origItem = palm._tblDrawItem.bind(palm);
palm._tblDrawItem = (o, r, c) => { const t = o.table; const it = t.items[r] && t.items[r][c]; console.log(' _tblDrawItem form', o.form && o.form.id, 'row', r, 'style', it && it.style, 'drawProc:', t.drawProc[c] ? '0x' + t.drawProc[c].toString(16) : 0); origItem(o, r, c); };
const origArgs = palm.call68kArgs.bind(palm);
palm.call68kArgs = (addr, args) => { console.log('  call68kArgs -> 0x' + addr.toString(16)); return origArgs(addr, args); };
let wdc = 0;
const origWDC = palm.traps[0xA220];
palm.traps[0xA220] = (os) => { wdc++; origWDC(os); };
tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
console.log('WinDrawChars during Done:', wdc, '| activeForm:', palm.activeForm && palm.activeForm.id);
saveFbPng(cpu, path.join(__dirname, 'shots/memo-list2.png'), 2);

// manual probe: invoke the draw proc directly with the same arguments
const tbl2 = palm._formById(1000).objects.find(x => x.type === 3);
const scr = palm._cbScratchAddr();
const b = palm._tblItemBounds(tbl2, 0, 0);
console.log('manual probe bounds:', JSON.stringify(b));
cpu.w16(scr, b.x); cpu.w16(scr + 2, b.y); cpu.w16(scr + 4, b.w); cpu.w16(scr + 6, b.h);
wdc = 0;
const r = palm.call68kArgs(0x10252a, [
  { v: tbl2.ptr, s: 4 }, { v: 0, s: 2 }, { v: 0, s: 2 }, { v: scr, s: 4 },
]);
console.log('manual call68kArgs returned', r, '| WinDrawChars:', wdc, '| lastCbError:', palm.lastCbError && String(palm.lastCbError).slice(0, 120), '| cpu.error:', cpu.error);
saveFbPng(cpu, path.join(__dirname, 'shots/memo-probe.png'), 2);
