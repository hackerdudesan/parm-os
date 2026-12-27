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
const log = [];
function wrapTrap(word, fmt) {
  const orig = palm.traps[word];
  if (!orig) { log.push('NOIMPL ' + trapName(word)); return; }
  palm.traps[word] = (os) => { const m = fmt && fmt(os); orig(os); if (m) log.push(m + ' -> d0=0x' + (cpu.d[0] >>> 0).toString(16)); };
}
if (app === 'ToDo') {
  wrapTrap(0xA1EB, (os) => 'GetRowHeight row=' + os.a16(4));
  wrapTrap(0xA1DB, (os) => 'SetRowHeight row=' + os.a16(4) + ' h=' + os.a16(6));
  run(20000000);
  log.length = 0;
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  console.log(log.slice(0, 10).join('\n'));
} else if (app === 'AddressBook') {
  wrapTrap(0xA0C1, (os) => {
    const base = os.a32(0);
    return 'SysFormPointerArrayToStrings packed=0x' + base.toString(16) + ' size=' + palm.heap.sizeOf(base) + ' first=' + JSON.stringify(palm.readStr(base).slice(0, 12));
  });
  wrapTrap(0xA1D9, (os) => 'TblSetItemPtr row=' + os.a16(4) + ' col=' + os.a16(6) + ' ptr=0x' + (os.a32(8) >>> 0).toString(16) + ' str=' + JSON.stringify(os.a32(8) ? palm.readStr(os.a32(8)).slice(0, 16) : ''));
  run(20000000);
  console.log('--- boot SysFPATS calls:'); console.log(log.join('\n')); log.length = 0;
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1500000);
  console.log('--- New transition TblSetItemPtr (col 0 labels):');
  console.log(log.filter(l => l.includes('col=0')).slice(0, 8).join('\n'));
} else if (app === 'MemoPad') {
  run(20000000);
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  const ef = palm.activeForm;
  const fld = ef && ef.objects.find(x => x.type === 0);
  if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); typeStr('Test memo'); run(500000); }
  // wrap everything Tbl/Dm/WinDrawChars for the Done transition
  for (let w = 0xA1C8; w <= 0xA1F5; w++) wrapTrap(w, (os) => trapName(w) + ' a4=' + os.a16(4) + ' a6=' + os.a16(6));
  wrapTrap(0xA226, (os) => 'WinDrawChars ' + JSON.stringify(palm.readStr(os.a32(0), os.a16(4)).slice(0, 20)) + ' at ' + os.a16(6) + ',' + os.a16(8));
  wrapTrap(0xA05B, (os) => 'DmQueryRecord idx=' + os.a16(4));
  wrapTrap(0xA05C, (os) => 'DmGetRecord idx=' + os.a16(4));
  tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
  console.log(log.slice(0, 40).join('\n'));
}
