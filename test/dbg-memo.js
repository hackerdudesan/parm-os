'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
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
const origDrawForm = palm._drawForm.bind(palm);
palm._drawForm = (f) => { console.log('_drawForm', f.id); origDrawForm(f); };
const origItem = palm._tblDrawItem.bind(palm);
palm._tblDrawItem = (o, r, c) => { const t = o.table; const it = t.items[r] && t.items[r][c]; console.log(' _tblDrawItem form', o.form && o.form.id, 'row', r, 'col', c, 'style', it && it.style, 'drawProc:', !!(t.drawProc && t.drawProc[c]), 'usable:', t.rows[r] && t.rows[r].usable); origItem(o, r, c); };
tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
console.log('activeForm:', palm.activeForm && palm.activeForm.id);
