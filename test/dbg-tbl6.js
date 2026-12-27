'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const app = process.argv[2];
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/' + app + '.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o, s) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
run(20000000);
if (app === 'AddressBook') {
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
  const o = palm.activeForm.objects.find(x => x.type === 3);
  for (let r = 0; r < 5; r++) {
    const row = o.table.items[r] || [];
    console.log('row', r, row.map(it => 'style' + it.style + ' ptr=0x' + (it.ptrVal >>> 0).toString(16) + ' ' + JSON.stringify(it.ptrVal ? palm.readStr(it.ptrVal).slice(0, 14) : '')).join(' | '));
  }
} else if (app === 'ToDo') {
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  typeStr('Task one'); run(800000);
  tap(80, 60, 400000); run(1000000);
  for (const db of palm.databases) {
    if (!db.records.length) continue;
    console.log('db', JSON.stringify(db.name), 'records:', db.records.length);
    db.records.forEach((r, i) => {
      const blk = palm.heap.blockForCell(r.cell);
      let s = '';
      if (blk) for (let j = 0; j < Math.min(blk.size, 48); j++) { const c = cpu.r8(blk.addr + j); s += (c >= 32 && c < 127) ? String.fromCharCode(c) : '.'; }
      console.log('  rec', i, 'size', blk && blk.size, JSON.stringify(s));
    });
  }
  const o = palm.activeForm.objects.find(x => x.type === 3);
  console.log('editField exists:', !!o.table.editField, '| editing:', o.table.editing, '| currentRow:', o.table.currentRow);
} else if (app === 'MemoPad') {
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  const ef = palm.activeForm;
  const fld = ef && ef.objects.find(x => x.type === 0);
  if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); typeStr('Test memo'); run(500000); }
  let drawCalls = 0, winDrawChars = 0;
  const origArgs = palm.call68kArgs.bind(palm);
  palm.call68kArgs = (addr, args) => { const o = palm._formById(1000) && palm._formById(1000).objects.find(x => x.type === 3); if (o && o.table.drawProc && o.table.drawProc[0] === addr) drawCalls++; return origArgs(addr, args); };
  const origWDC = palm.traps[0xA220];
  palm.traps[0xA220] = (os) => { winDrawChars++; origWDC(os); };
  tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
  console.log('custom draw proc invocations during Done:', drawCalls, '| WinDrawChars calls:', winDrawChars);
}
