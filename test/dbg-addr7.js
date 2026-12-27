'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const origDraw = palm._drawForm.bind(palm);
palm._drawForm = (f) => { console.log('  _drawForm called for form', f && f.id); origDraw(f); };
const origDisp = palm._frmDispatchEvent.bind(palm);
palm._frmDispatchEvent = (addr) => {
  const t = cpu.r16(addr);
  if (t === 24 || t === 23) {
    const fid = cpu.r16(addr + 8);
    const f = palm._formById(fid);
    console.log(' dispatch', t === 24 ? 'frmOpen' : 'frmLoad', 'formID', fid, '| handler:', !!(f && f.handler), '| drawn before:', f && f.drawn);
    origDisp(addr);
    console.log('   -> drawn after:', f && f.drawn, '| activeForm:', palm.activeForm && palm.activeForm.id);
    return;
  }
  origDisp(addr);
};
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/AddressBook.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
run(20000000);
console.log('--- boot done, tapping New ---');
const f0 = palm.activeForm;
const nb = f0.objects.find(o => o.type === 1 && o.text === 'New');
tap(nb.bounds.x + 17, nb.bounds.y + 6, 400000); run(1000000);
console.log('final: activeForm', palm.activeForm && palm.activeForm.id, 'drawn:', palm.activeForm && palm.activeForm.drawn);
