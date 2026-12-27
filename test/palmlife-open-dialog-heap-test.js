'use strict';
/*
 * 1M monkey test heap-exhaustion investigation (shard 3,
 * seed 0xda17d003): PalmLife exhausted the 1 MiB dynamic heap
 * after ~979 inputs in one visit, leaking ~86 KB and one MemoDB
 * open per Open File dialog cycle.
 *
 * Cause (Parm side): FrmSetActiveForm queued a frmOpenEvent on
 * every activation. On hardware the frmOpenEvent is posted by
 * FrmGotoForm / FrmPopupForm alongside the frmLoadEvent
 * (Palm OS Programming, Modeless Forms), and FrmSetActiveForm
 * (void FrmSetActiveForm(FormType *formP)) only makes the form
 * active. PalmLife's Open File dialog is activated manually
 * (FrmInitForm + FrmSetActiveForm) and dispatches frmOpen to
 * itself, so Parm's queued copy initialized it a second time
 * (MemoDB opened twice); on Cancel the dialog returns with
 * FrmSetActiveForm(mainForm), and Parm's queued frmOpen
 * re-ran the main form's frmOpen handler, which re-allocated
 * its three 21,384-byte boards and re-opened the dialog,
 * leaking the previous set every cycle.
 *
 * This test seeds a MemoDB, launches PalmLife, and checks the
 * dialog initializes once (one MemoDB open, one set of boards),
 * then taps Cancel: the dialog must not reopen and the heap
 * must not drop by a board set.
 */
const fs = require('fs');
const path = require('path');
require('./fixture-guard').need('testapp/PalmLife.prc', 'bundleApp/System.prc');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SYS = new Uint8Array(fs.readFileSync(
  path.join(__dirname, '../bundleApp/System.prc')));
const prc = new Uint8Array(fs.readFileSync(
  path.join(__dirname, '../testapp/PalmLife.prc')));
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let vnow = 0;
palm.nowFn = () => vnow;
// MemoDB with records, as accumulated in the monkey test: the
// Open File dialog opens it (DATA/memo) to list pattern files.
const db = palm._createDb('MemoDB', palm._fourcc('memo'),
  palm._fourcc('DATA'), false);
for (let i = 0; i < 28; i++) {
  const text = 'Memo ' + i + ' abcdefghij klmnopqrst\nsecond line ' + i + '\0';
  const hb = palm._newHandleBlock(text.length, true, palm._storageTags(db));
  for (let j = 0; j < text.length; j++) cpu.w8(hb.addr + j, text.charCodeAt(j));
  db.records.push({ cell: hb.cell, uniqueID: 1000 + i, attr: 0 });
}
function run(n) {
  for (let i = 0; i < n && !cpu.error && !palm.appExited; i++) {
    if (cpu.suspended) { cpu.step(); vnow += 5; i += 8191; continue; }
    try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
    if ((i & 8191) === 0) vnow += 5;
  }
}
function runIdle(max, min) {
  let done = 0, idle = 0;
  while (done < max && !cpu.error && !palm.appExited) {
    const c = Math.min(50000, max - done);
    run(c); done += c;
    if (cpu.suspended && done >= (min || 0)) { if (++idle >= 2) break; }
    else idle = 0;
  }
}
function setPen(x, y, down) {
  cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
}
function tap(x, y) {
  setPen(x, y, true); runIdle(450000, 60000);
  setPen(x, y, false); runIdle(450000, 60000);
}
const heapFree = () =>
  palm.heap.blocks.filter(b => !b.used).reduce((a, b) => a + b.size, 0);
const boards = () =>
  palm.heap.blocks.filter(b => b.used && b.req === 21384).length;

launchApp(cpu, palm, prc, { systemBytes: SYS, installedApps: [] });
runIdle(3000000, 0);
check('PalmLife opens the Open File dialog (form 1045)',
  palm.activeForm && palm.activeForm.id === 1045,
  'form=' + (palm.activeForm && palm.activeForm.id));
check('dialog initialized once: MemoDB opened exactly once',
  db.openCount === 1, 'openCount=' + db.openCount);
check('main form initialized once: three 21384-byte boards',
  boards() === 3, 'boards=' + boards());
const freeBefore = heapFree();
tap(88, 149); // Cancel button
check('Cancel does not reopen the dialog',
  !(palm.activeForm && palm.activeForm.id === 1045 && !palm.appExited),
  'form=' + (palm.activeForm && palm.activeForm.id) +
  ' exited=' + !!palm.appExited);
check('Cancel does not leak a board set (~86 KB)',
  heapFree() >= freeBefore - 4096,
  'free ' + freeBefore + ' -> ' + heapFree());
check('MemoDB open count does not grow on Cancel',
  db.openCount <= 1, 'openCount=' + db.openCount);
check('no CPU fault', !cpu.error, cpu.error || '');
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
