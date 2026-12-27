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
let phase = 'boot';
const origCalc = palm.traps[0xA152];
palm.traps[0xA152] = (os) => { const s = os.readStr(os.a32(0)), w = os.a16(4); origCalc(os); console.log(phase, 'FldCalcFieldHeight(' + JSON.stringify(s.slice(0, 20)) + ', w=' + w + ') ->', cpu.d[0] | 0); };
const origRH = palm.traps[0xA1DB];
if (origRH) palm.traps[0xA1DB] = (os) => { const r = os.a16(4), h = os.a16(6); origRH(os); console.log(phase, ' TblSetRowHeight(row ' + r + ', ' + h + ')'); };
run(20000000);
if (app === 'Datebook') {
  phase = 'new';
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(3000000);
  phase = 'rowtap';
  tap(80, 23, 400000); run(1000000);
  phase = 'note';
  tap(40, 30, 300000);
  typeStr('Bring docs'); run(500000);
  phase = 'done';
  tap(16, 153, 400000); run(1500000);
  phase = 'meet';
  typeStr('Meet'); run(500000);
  phase = 'commit';
  tap(80, 45, 400000); run(1500000);
} else {
  phase = 'new';
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
}
console.log('done, form:', palm.activeForm && palm.activeForm.id);
