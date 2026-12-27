'use strict';
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const app = process.argv[2];
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/' + app + '.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))) });
const PEN = 0xFF0000;
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o, s) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
function wrapTrap(word, fn) { const orig = palm.traps[word]; if (orig) palm.traps[word] = (os) => { fn(os); orig(os); }; }
run(20000000);
if (app === 'ToDo') {
  const log = [];
  wrapTrap(0xA1DB, (os) => log.push('SetRowHeight row=' + os.a16(4) + ' h=' + os.a16(6) + ' pc=0x' + (cpu.pc - 0x100000).toString(16)));
  wrapTrap(0xA1EB, (os) => log.push('GetRowHeight row=' + os.a16(4)));
  wrapTrap(0xA152, (os) => log.push('FldCalcFieldHeight text=' + JSON.stringify(os.readStr(os.a32(0)).slice(0, 20)) + ' maxW=' + os.a16(4)));
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  console.log('during New:', log.slice(0, 20).join(' | '));
  log.length = 0;
  typeStr('Task one'); run(800000);
  console.log('during typing:', log.slice(0, 20).join(' | '));
} else if (app === 'AddressBook') {
  wrapTrap(0xA0C1, (os) => {
    const base = os.a32(0);
    console.log('SysFormPointerArrayToStrings arg0=0x' + base.toString(16), 'blockSize=', palm.heap.sizeOf(base));
    setTimeout(() => {}, 0);
    const origRet = os.retPtr.bind(os);
    os.retPtr = (v) => { console.log('  -> returned array at 0x' + (v >>> 0).toString(16)); os.retPtr = origRet; origRet(v); };
  });
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
  const o = palm.activeForm.objects.find(x => x.type === 3);
  const ptr = o.table.items[0][0].ptrVal;
  let hex = '';
  for (let i = -16; i < 48; i++) hex += cpu.r8(ptr + i).toString(16).padStart(2, '0') + ' ';
  console.log('mem around label ptr 0x' + ptr.toString(16) + ':', hex);
  console.log('as string at ptr:', JSON.stringify(palm.readStr(ptr)));
  // is ptr one of the dwords in a nearby array? scan back for a block start
  const blk = palm.heap._find(ptr);
  console.log('heap block containing ptr:', blk ? ('addr 0x' + blk.addr.toString(16) + ' size ' + blk.size) : 'none (interior?)');
} else if (app === 'MemoPad') {
  const counts = new Map();
  for (const w of [0xA1DE, 0xA226, 0xA171, 0xA1D5]) {
    const orig = palm.traps[w];
    if (orig) palm.traps[w] = (os) => { counts.set(w, (counts.get(w) || 0) + 1); orig(os); };
  }
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  const ef = palm.activeForm;
  const fld = ef && ef.objects.find(x => x.type === 0);
  if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); typeStr('Test memo'); run(500000); }
  counts.clear();
  tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
  console.log('during Done transition:', [...counts.entries()].map(([w, n]) => trapName(w) + '×' + n).join(', '));
  const o = palm.activeForm.objects.find(x => x.type === 3);
  console.log('row ids:', o.table.rows.map(r => r.id).join(','), '| currentRow:', o.table.currentRow);
}
