'use strict';
/* ToDo 600: callback registration owner.
 * Palm code segments are resident in storage on hardware, but Parm
 * reuses one code area per app. A callback pointer is therefore
 * only meaningful in its registering code owner's area. Foreign
 * subcalls (DA/notify) must not retarget another form's table,
 * list, or gadget callbacks (FrmSetEventHandler already refused
 * this, ToDo 532), and SysNotifyRegister must remember the caller
 * as callback owner even when dbID names another database
 * (documented dbID is the calling application's database ID). */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const SYS = new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/MemoPad.prc'))), { systemBytes: SYS });
for (let i = 0; i < 3000000 && !cpu.error && !palm.appExited; i++) {
  cpu.step();
  if (cpu.suspended) break;
}
const form = palm.activeForm;
check('form booted', !!form && !!palm.appDb);
const foreign = { name: 'Foreign', type: 'appl', creator: 'Frrr', localId: 0x777000, prc: null };
function stackTrap(word, writes) {
  cpu.a[7] = 0x2F0000;
  for (const [off, size, value] of writes) {
    if (size === 2) cpu.w16(cpu.a[7] + off, value);
    else cpu.w32(cpu.a[7] + off, value);
  }
  palm.traps[word](palm);
}
// Table/list/gadget objects on the foreground form.
const table = { type: 3, ptr: 0x230000, form, bounds: { x: 0, y: 0, w: 100, h: 40 }, numColumns: 1, numRows: 1 };
form.objects.push(table);
palm.objByPtr.set(table.ptr, table);
const list = { type: 11, ptr: 0x230100, form, bounds: { x: 0, y: 0, w: 50, h: 20 }, items: [] };
form.objects.push(list);
palm.objByPtr.set(list.ptr, list);
const gadget = { type: 12, ptr: 0x230200, form, bounds: { x: 0, y: 0, w: 20, h: 20 } };
form.objects.push(gadget);

palm._codeOwnerDb = foreign;
stackTrap(0xA1D5, [[0,4,table.ptr],[4,2,0],[6,4,0x100100]]);
check('foreign TblSetCustomDrawProcedure refused', !table.table || !table.table.drawProc[0]);
stackTrap(0xA1D8, [[0,4,table.ptr],[4,2,0],[6,4,0x100100]]);
check('foreign TblSetLoadDataProcedure refused', !table.table || !table.table.loadProc[0]);
stackTrap(0xA1D9, [[0,4,table.ptr],[4,2,0],[6,4,0x100100]]);
check('foreign TblSetSaveDataProcedure refused', !table.table || !table.table.saveProc[0]);
stackTrap(0xA1B0, [[0,4,list.ptr],[4,4,0x100100]]);
check('foreign LstSetDrawFunction refused', !list.drawFn);
stackTrap(0xA3D8, [[0,4,form.ptr],[4,2,form.objects.indexOf(gadget)],[6,4,0x100100]]);
check('foreign FrmSetGadgetHandler refused', !gadget.gadgetHandler);

// Own registration still works.
palm._codeOwnerDb = palm.appDb;
stackTrap(0xA1D5, [[0,4,table.ptr],[4,2,0],[6,4,0x100100]]);
check('own TblSetCustomDrawProcedure accepted', table.table && table.table.drawProc[0] === 0x100100);
stackTrap(0xA1B0, [[0,4,list.ptr],[4,4,0x100100]]);
check('own LstSetDrawFunction accepted', list.drawFn === 0x100100);
stackTrap(0xA3D8, [[0,4,form.ptr],[4,2,form.objects.indexOf(gadget)],[6,4,0x100100]]);
check('own FrmSetGadgetHandler accepted', gadget.gadgetHandler === 0x100100);

// SysNotifyRegister: dbID names Foreign, callback is caller's code.
palm.databases.push(foreign);
palm.notifyRegs = [];
stackTrap(0xA353, [[0,2,0],[2,4,foreign.localId],[6,4,0x12345678],[10,4,0x100100],[14,2,0],[16,4,0]]);
const reg = palm.notifyRegs[0];
check('notify registration recorded', !!reg);
check('notify callback owner is caller', !!reg && reg.cbOwnerName === palm.appDb.name,
  reg && JSON.stringify({ cbOwnerName: reg.cbOwnerName, dbName: reg.dbName }));
const exported = palm.exportNotifyRegs();
check('notify callback owner exported', exported[0] && exported[0].cbOwnerName === palm.appDb.name);
console.log(fails ? fails + ' FAILURES' : 'ALL PASS');
process.exit(fails ? 1 : 0);
