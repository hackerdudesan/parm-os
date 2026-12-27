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
// find the day table's load proc after forms exist: poll during run
let loadAddr = 0, depth = 0, invocations = 0;
const seq = [];
const origArgs = palm.call68kArgs.bind(palm);
palm.call68kArgs = (addr, args) => {
  if (!loadAddr) {
    const f = palm._formById(1000);
    const tbl = f && f.objects.find(o => o.type === 3);
    if (tbl && tbl.table.loadProc[2]) loadAddr = tbl.table.loadProc[2];
  }
  const isLoad = loadAddr && addr === loadAddr;
  if (isLoad && invocations < 4) { depth++; seq.push('LOAD(row ' + args[1].v + ', col ' + args[2].v + ', ed ' + args[3].v + ') ['); }
  const r = origArgs(addr, args);
  if (isLoad && invocations < 4) { depth--; seq.push(']'); invocations++; }
  return r;
};
const origLock = palm.traps[0xA021];
palm.traps[0xA021] = (os) => { const h = os.a32(0); origLock(os); if (depth > 0) seq.push('[lock 0x' + h.toString(16) + ' -> 0x' + (cpu.a[0] >>> 0).toString(16) + ']'); };
const origRowID = palm.traps[0xA1DD];
palm.traps[0xA1DD] = (os) => { origRowID(os); if (depth > 0) seq.push('[rowID -> 0x' + (cpu.d[0] >>> 0).toString(16) + ']'); };
const origDisp = palm.dispatch.bind(palm);
palm.dispatch = (id) => { if (depth > 0) seq.push(trapName(0xA000 | id)); origDisp(id); };
run(3000000);
console.log(seq.join(' '));
console.log('records:', palm.databases.find(d => d.name === 'DatebookDB').records.length);
