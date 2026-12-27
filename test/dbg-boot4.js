'use strict';
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
const seq = [];
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => { seq.push(trapName(0xA000 | id)); origDisp(id); };
run(3000000);
// compress
const out = [];
for (const s of seq) { const last = out[out.length - 1]; if (last && last[0] === s) last[1]++; else out.push([s, 1]); }
console.log(out.map(([s, n]) => n > 1 ? s + 'x' + n : s).join(' '));
