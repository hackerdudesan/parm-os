'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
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
function tapCtl(o, s) { if (!o) { console.log('  !! control not found'); return; } tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
run(20000000);
if (app === 'AddressBook') {
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
  const f = palm._formById(1800);
  console.log('form 1800:', f ? JSON.stringify({ bounds: f.bounds, drawn: f.drawn, nObj: f.objects.length }) : 'MISSING');
  if (f) for (const o of f.objects) console.log('  obj type', o.type, 'id', o.id, JSON.stringify(o.bounds), JSON.stringify((o.text || '').slice(0, 20)));
  console.log('activeForm:', palm.activeForm && palm.activeForm.id, 'FrmDrawForm calls:', palm.callCounts.get(0xA171) || 0);
} else if (app === 'MemoPad') {
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  const ef = palm.activeForm;
  const fld = ef && ef.objects.find(o => o.type === 0);
  if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); for (const ch of 'Test memo') { palm.queueKey(ch.charCodeAt(0)); run(120000); } run(500000); }
  tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
  for (const db of palm.databases) {
    if (!db.records.length) continue;
    console.log('db', JSON.stringify(db.name), 'records:', db.records.length);
    db.records.forEach((r, i) => {
      const blk = palm.heap.blockForCell(r.cell);
      let s = '';
      if (blk) for (let j = 0; j < Math.min(blk.size, 40); j++) { const c = cpu.r8(blk.addr + j); s += (c >= 32 && c < 127) ? String.fromCharCode(c) : '.'; }
      console.log('  rec', i, 'attr', r.attr.toString(16), 'size', blk && blk.size, JSON.stringify(s));
    });
  }
}
