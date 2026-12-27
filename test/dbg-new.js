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
let watch = true;
const seq = [];
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => {
  const w = 0xA000 | id;
  if (watch && w >= 0xA03B && w <= 0xA07F) seq.push(trapName(w) + '(' + palm.a16(4) + ')');
  origDisp(id);
};
{
  const orig = palm.traps[0xA052];
  palm.traps[0xA052] = (os) => {
    const atP = os.a32(4);
    console.log('DmAttachRecord: atP 0x' + atP.toString(16), '*atP =', cpu.r16(atP), 'newH 0x' + os.a32(8).toString(16), 'oldHP 0x' + os.a32(12).toString(16), 'records before:', palm.databases.find(d => d.name === 'DatebookDB').records.length);
    orig(os);
    console.log('  -> records after:', palm.databases.find(d => d.name === 'DatebookDB').records.length, 'err D0:', cpu.d[0] & 0xFFFF);
  };
  const origSeek = palm.traps[0xA073];
  let seekN = 0;
  palm.traps[0xA073] = (os) => { origSeek(os); seekN++; if (seekN <= 3 || (cpu.d[0] & 0xFFFF) !== 0) { if (seekN < 800000) console.log('DmSeek #', seekN, '-> err 0x' + (cpu.d[0] & 0xFFFF).toString(16), 'idx now', cpu.r16(os.a32(4))); } };
}
tap(55, 153, 400000); run(3000000);
watch = false;
// compress consecutive duplicates with counts
const out = [];
for (const s of seq) { const last = out[out.length - 1]; if (last && last[0] === s) last[1]++; else out.push([s, 1]); }
console.log(out.map(([s, n]) => n > 1 ? s + 'x' + n : s).join(' '));
console.log('records:', palm.databases.find(d => d.name === 'DatebookDB').records.length);
