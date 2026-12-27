'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/ToDo.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
const orig = palm.traps[0xA1DB];
let done = false;
palm.traps[0xA1DB] = (os) => {
  if (!done && os.a16(6) > 20) {
    done = true;
    console.log('SetRowHeight h=' + os.a16(6) + ' — A6 frame chain (return addrs as code1 offsets):');
    let a6 = cpu.a[6];
    for (let i = 0; i < 8 && a6 > 0x10000 && a6 < 0xF00000; i++) {
      const ret = cpu.r32(a6 + 4);
      const argH = cpu.r16(a6 + 14); // 4th arg slot of the caller frame (for the 0x25e8 helper: args at 8,12,14,16)
      console.log('  frame a6=0x' + a6.toString(16), 'ret=code1+0x' + (ret - 0x100000).toString(16), 'args: a8=0x' + cpu.r32(a6 + 8).toString(16), 'w12=' + cpu.r16(a6 + 12), 'w14=' + cpu.r16(a6 + 14), 'w16=' + cpu.r16(a6 + 16));
      const prev = cpu.r32(a6);
      if (prev === a6) break;
      a6 = prev;
    }
  }
  orig(os);
};
run(20000000);
const nb = ctlByText(palm.activeForm, 'New');
tap(nb.bounds.x + (nb.bounds.w >> 1), nb.bounds.y + (nb.bounds.h >> 1), 400000); run(1000000);
console.log('done:', done);
