'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/AddressBook.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
const LO = 0x2001b8, HI = 0x200438;
for (const [id, nm] of [[0xA026, "MemMove"], [0xA0C5, "StrCopy"], [0xA0C6, "StrCat"], [0xA027, "MemSet"]]) {
  const orig = palm.traps[id];
  if (!orig) { console.log(nm, 'not implemented'); continue; }
  palm.traps[id] = (os) => {
    const dst = os.a32(0);
    if (dst >= LO && dst < HI) console.log(nm, 'dst 0x' + dst.toString(16), 'src:', JSON.stringify(palm.readStr(os.a32(4)).slice(0, 20)), 'n/arg2:', os.a16(8));
    orig(os);
  };
}
run(20000000);
console.log('boot done');
let s = '';
for (let a = 0x2001b8 + 282; a < 0x2001b8 + 282 + 64; a++) { const ch = cpu.mem[a]; s += (ch >= 32 && ch < 127) ? String.fromCharCode(ch) : '.'; }
console.log('label slot area:', JSON.stringify(s));
