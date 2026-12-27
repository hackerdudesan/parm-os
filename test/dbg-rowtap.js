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
run(3000000);
tap(55, 153, 400000); run(3000000); // NEW
let watch = true;
const seq = [];
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => { if (watch) seq.push(trapName(0xA000 | id)); origDisp(id); };
tap(80, 23, 400000); run(1000000);
watch = false;
console.log('form:', palm.activeForm && palm.activeForm.id);
console.log(seq.filter(s => /^(Fld|Dm|Tbl|MemHandle|MemPtr|Ctl|FrmGoto|FrmPopup|FrmReturn|FrmInit|FrmDraw|FrmSet|FrmGetObject)/.test(s)).join(" "));
