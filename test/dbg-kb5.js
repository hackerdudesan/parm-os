'use strict';
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, parsePrc } = require('../prcloader.js');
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
let watch = true, caught = false;
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => {
  if (watch && !caught && (0xA000 | id) === 0xA05B && palm.a16(4) === 0xFFFF) {
    caught = true;
    const ret = cpu.r32(cpu.a[7] + 6);
    console.log('DmQueryRecord(0xFFFF) caller return addr: 0x' + ret.toString(16));
    const prc = parsePrc(new Uint8Array(fs.readFileSync(D + 'Datebook.prc')));
    for (const seg of [1, 2]) {
      const code = prc.data(prc.find('code', seg));
      const base = 0x100000 + (seg - 1) * 0x10000;
      const off = ret - base;
      if (off > 0x40 && off < code.length) {
        console.log('code', seg, 'around caller (off 0x' + (off - 0x30).toString(16) + '):');
        for (let b = off - 0x30; b < off + 8; b += 16) {
          let line = '0x' + b.toString(16) + ': ';
          for (let i = 0; i < 16; i++) line += code[b + i].toString(16).padStart(2, '0') + ' ';
          console.log(line);
        }
      }
    }
    console.log('regs: D0-D7', cpu.d.map(x => '0x' + (x >>> 0).toString(16)).join(' '));
    console.log('regs: A0-A7', cpu.a.map(x => '0x' + (x >>> 0).toString(16)).join(' '));
  }
  origDisp(id);
};
tap(86, 153, 400000); run(1000000);
console.log('caught:', caught, '| form:', palm.activeForm && palm.activeForm.id);
