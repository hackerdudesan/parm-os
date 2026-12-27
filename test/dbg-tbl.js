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
function tapCtl(o, s) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
function dumpTbl(tag, form) {
  const o = form && form.objects.find(x => x.type === 3);
  if (!o) { console.log(tag, ': no table in form', form && form.id); return; }
  const t = o.table;
  console.log(tag, '| table id', o.id, 'bounds', JSON.stringify(o.bounds));
  console.log('  loadProc:', t.loadProc ? '0x' + t.loadProc.toString(16) : null, '| saveProc:', t.saveProc ? '0x' + t.saveProc.toString(16) : null, '| customDraw:', t.customDrawProc ? '0x' + t.customDrawProc.toString(16) : null);
  console.log('  rows:', t.rows.map(r => (r.usable ? 'U' : '-') + (r.height || 11)).join(' '));
  console.log('  colWidths:', JSON.stringify(t.colWidths), '| items row0:', JSON.stringify(t.items && t.items[0]));
  for (let r = 0; r < Math.min(3, t.rows.length); r++) {
    if (!t.rows[r].usable) continue;
    for (let c = 0; c < (t.items[r] || []).length; c++) {
      const it = t.items[r][c];
      if (it && (it.style === 6 || it.style === 7)) {
        let v = null; try { v = palm._tblLoadText(o, r, c, false); } catch (e) { v = 'ERR ' + e.message; }
        console.log('  loadText row', r, 'col', c, 'style', it.style, '->', JSON.stringify(v));
      }
    }
  }
}
run(20000000);
if (app === 'MemoPad') {
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  const ef = palm.activeForm;
  const fld = ef && ef.objects.find(o => o.type === 0);
  if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); typeStr('Test memo'); run(500000); }
  tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
  dumpTbl('Memo list', palm.activeForm);
} else if (app === 'ToDo') {
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  typeStr('Task one'); run(800000);
  tap(80, 60, 400000); run(1000000);
  dumpTbl('ToDo list', palm.activeForm);
} else if (app === 'AddressBook') {
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
  dumpTbl('Addr edit', palm.activeForm);
}
