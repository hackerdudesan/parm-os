'use strict';
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
run(3000000);
tap(55, 153, 400000); run(3000000);
tap(80, 23, 400000); run(1000000);
tap(40, 30, 300000);
typeStr('Bring docs'); run(500000);
tap(16, 153, 400000); run(1500000);
typeStr('Meet'); run(500000);
console.log('before commit tap: form', palm.activeForm && palm.activeForm.id);
let watch = true;
const seq = [];
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => { if (watch) seq.push(trapName(0xA000 | id)); origDisp(id); };
tap(80, 45, 400000); run(1500000);
watch = false;
console.log('after commit tap: form', palm.activeForm && palm.activeForm.id);
console.log(seq.filter(s => /^(Tbl|Frm|Fld|Dm|Ctl)/.test(s)).slice(0, 50).join(' '));
