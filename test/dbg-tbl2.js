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
// instrument TblSetRowHeight
const origSRH = palm.traps[0xA1DB];
const srhCalls = new Map();
palm.traps[0xA1DB] = (os) => { const k = 'row ' + os.a16(4) + ' -> h ' + os.a16(6); srhCalls.set(k, (srhCalls.get(k) || 0) + 1); origSRH(os); };
run(20000000);
if (app === 'ToDo') {
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  typeStr('Task one'); run(800000);
  console.log('TblSetRowHeight calls:', JSON.stringify([...srhCalls.entries()]));
  const o = palm.activeForm.objects.find(x => x.type === 3);
  console.log('drawProc:', JSON.stringify(o.table.drawProc), '| colUsable:', JSON.stringify(o.table.colUsable));
} else if (app === 'AddressBook') {
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
  const o = palm.activeForm.objects.find(x => x.type === 3);
  const it = o.table.items[0][0];
  console.log('label ptrVal: 0x' + it.ptrVal.toString(16), '-> string:', JSON.stringify(palm.readStr(it.ptrVal)));
  console.log('drawProc:', JSON.stringify(o.table.drawProc), '| colUsable:', JSON.stringify(o.table.colUsable), '| colWidths field:', JSON.stringify(o.table.colWidths || o.table.colW || null));
  console.log('itemBounds row0col0:', JSON.stringify(palm._tblItemBounds(o, 0, 0)), '| row0col1:', JSON.stringify(palm._tblItemBounds(o, 0, 1)));
} else if (app === 'MemoPad') {
  const o0 = palm.activeForm.objects.find(x => x.type === 3);
  console.log('boot drawProc:', JSON.stringify(o0.table.drawProc), '| colUsable:', JSON.stringify(o0.table.colUsable));
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  const ef = palm.activeForm;
  const fld = ef && ef.objects.find(x => x.type === 0);
  if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); typeStr('Test memo'); run(500000); }
  tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
  const o = palm.activeForm.objects.find(x => x.type === 3);
  console.log('after Done: same table object?', o === o0, '| drawProc:', JSON.stringify(o.table.drawProc), '| items row0:', JSON.stringify(o.table.items[0]));
}
