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
tap(55, 153, 400000); run(1000000);
tap(80, 23, 400000);
tap(40, 30, 300000);
typeStr('Hello'); run(500000);
for (let i = 0; i < 2; i++) { palm.queueKey(8); run(120000); }
typeStr('p!'); run(500000);
tap(16, 153, 400000); run(1000000);
tap(86, 153, 400000); run(1000000);
console.log('form:', palm.activeForm && palm.activeForm.id);
let watch = true, stopped = false;
const ring = [];
for (const [id, nm, fmt] of [
  [0xA17B, 'FrmGetObjectIndex', (os) => 'objID ' + os.a16(4)],
  [0xA111, 'CtlGetValue', (os) => 'ctl 0x' + os.a32(0).toString(16)],
]) {
  const orig = palm.traps[id];
  if (!orig) { console.log(nm, 'NOT IMPLEMENTED'); continue; }
  palm.traps[id] = (os) => { const pre = fmt(os); orig(os); if (watch && !stopped) ring.push(nm + '(' + pre + ')->' + (cpu.d[0] | 0)); };
}
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => {
  if (watch && !stopped) {
    const nm = trapName(0xA000 | id);
    ring.push(nm + (id === 0x5B ? '(idx ' + palm.a16(4) + ')' : ''));
    if (ring.length > 40) ring.shift();
    if (id === 0x5B && palm.a16(4) === 0xFFFF) { stopped = true; console.log('context before DmQueryRecord(0xFFFF):'); console.log(ring.join(' ')); }
  }
  origDisp(id);
};
tap(139, 147, 400000); run(1500000);
if (!stopped) console.log('DmQueryRecord(0xFFFF) never happened; last traps:', ring.join(' '));
console.log('final form:', palm.activeForm && palm.activeForm.id);
