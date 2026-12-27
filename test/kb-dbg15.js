'use strict';
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
function scenario(text) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
  const PEN = 0xFF0000;
  function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
  function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
  run(3000000);
  tap(55, 153, 400000); run(3000000);
  tap(80, 23, 400000); run(1000000);
  const fld = palm._formById(10950).objects.find(o => o.type === 0);
  tap(40, 30, 300000);
  for (const ch of text) { palm.queueKey(ch === '\n' ? 0x0A : ch.charCodeAt(0)); run(120000); }
  tap(16, 153, 400000); run(1500000);
  tap(86, 153, 400000); run(1000000);
  tap(139, 147, 400000); run(1000000);
  const fld2 = palm._formById(10950).objects.find(o => o.type === 0);
  const back = palm._fldText(fld2);
  console.log(back === text ? 'OK  ' : 'BAD ', JSON.stringify(text), '->', JSON.stringify(back));
}
for (const t of ['Ab\nCdef', 'Help!\nYo!!', 'Meet\nNote', 'Hi\nLongerLine', 'Note\nText']) scenario(t);
