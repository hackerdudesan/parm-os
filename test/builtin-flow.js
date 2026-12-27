'use strict';
// Interaction flows for the three built-in apps.
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { saveFbPng } = require('./dump-png.js');
const app = process.argv[2];
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/' + app + '.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o, s) { if (!o) { console.log('  !! control not found'); return; } tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
function state(tag) {
  const counts = {};
  for (const t of palm.trapLog) counts[t.name] = (counts[t.name] || 0) + 1;
  console.log(tag, '| form:', palm.activeForm && palm.activeForm.id, '| err:', cpu.error || 'none', '| traps:', JSON.stringify(counts));
  palm.trapLog.length = 0;
}
run(20000000);
state('boot');
const f0 = palm.activeForm;
if (app === 'MemoPad') {
  tapCtl(ctlByText(f0, 'New'), 400000); run(1000000);
  state('after New');
  const ef = palm.activeForm;
  const fld = ef && ef.objects.find(o => o.type === 0);
  if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); typeStr('Test memo'); run(500000); }
  state('after typing');
  saveFbPng(cpu, __dirname + '/shots/memo-edit.png', 2);
  tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
  state('after Done');
  saveFbPng(cpu, __dirname + '/shots/memo-list.png', 2);
} else if (app === 'ToDo') {
  tapCtl(ctlByText(f0, 'New'), 400000); run(1000000);
  state('after New');
  typeStr('Task one'); run(800000);
  state('after typing');
  tap(80, 60, 400000); run(1000000); // commit by tapping another row
  state('after commit tap');
  saveFbPng(cpu, __dirname + '/shots/todo-list.png', 2);
} else if (app === 'AddressBook') {
  tapCtl(ctlByText(f0, 'New'), 400000); run(1500000);
  state('after New');
  saveFbPng(cpu, __dirname + '/shots/addr-edit.png', 2);
  const ef = palm.activeForm;
  const fld = ef && ef.objects.find(o => o.type === 0);
  if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); typeStr('Yamada'); run(500000); }
  state('after typing name');
  tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
  state('after Done');
  saveFbPng(cpu, __dirname + '/shots/addr-list.png', 2);
}
console.log('final cpu.error:', cpu.error || 'none', '| exited:', palm.appExited);
