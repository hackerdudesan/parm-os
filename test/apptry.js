'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { saveFbPng } = require('./dump-png.js');
const file = path.resolve(process.argv[2]), shot = process.argv[3];
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(file)), { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
run(20000000);
let px = 0; for (let i = 0; i < 3200; i++) { let b = cpu.r8(0xF00000 + i); while (b) { px += b & 1; b >>= 1; } }
console.log('activeForm:', palm.activeForm && palm.activeForm.id, '| fb px:', px, '| cpu.error:', cpu.error || 'none', '| exited:', palm.appExited);
const counts = {};
for (const t of palm.trapLog) counts[t.name] = (counts[t.name] || 0) + 1;
console.log('unimplemented traps:', JSON.stringify(counts));
if (shot) saveFbPng(cpu, shot, 2);
