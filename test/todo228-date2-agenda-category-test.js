'use strict';
/*
 * ToDo 228: Date2 app errors in the 100,000-input PIM monkey test
 * (2026-12-13, 5,791 total; user instruction 「Dateのアプリエラーの
 * 調査もToDoに入れて、調査して。直ったら再度モンキーテストをして
 * 確認して」).
 *
 * The error explosion itself came from a live zero-date record
 * stranded inside DatebookDB's deleted tail (first at input
 * #82232): day-view scans reach it through DmQueryNextInCategory
 * (which skips deleted entries) and log "Record not on day" on
 * nearly every edit thereafter. Re-running the monkey test with
 * the ToDo 227/253 fixes in place no longer reached that state;
 * instead it stopped at input #24262 with an abnormal exit
 * (exitCode 255, callback illegal opcode on the stack), which
 * minimized to a plain user sequence:
 *
 *   Date2 agenda view -> category trigger -> choose a category
 *   other than "All" -> crash.
 *
 * Root cause: FormGadgetType is id@0 attr@2 rect@4 data@12
 * handler@16, and Datebook reads that struct directly through
 * FrmGetObjectPtr after a category change -- rect.y/rect.h at
 * +6/+10 and the handler pointer at +16, which it then calls
 * itself. Parm materialized every object with the generic layout
 * (id@0, bounds@2, textPtr@10) and never wrote the gadget's
 * data/handler fields, so +12.. held uninitialized heap and the
 * app jumped into stack garbage. Choosing "All" (no change)
 * skipped the redraw path and did not crash.
 *
 * Fix: _writeGadgetStruct mirrors the JS shadow into the real
 * FormGadgetType layout at form init, dynamic creation,
 * FrmSetGadgetHandler/FrmSetGadgetData, gadget invocation, and
 * bounds/position changes. FrmSetObjectBounds/FrmSetObjectPosition
 * and the form-window shift also use the per-type rect offset
 * (gadget rect@4, ScrollBarType bounds@0, others bounds@2).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const EMU = path.join(__dirname, '..');
const REAL = path.join(EMU, 'bundleApp');
const SYS = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const FILES = [
  'bundleApp/Launcher.prc', 'bundleApp/Datebook.prc',
  'bundleApp/MemoPad.prc', 'bundleApp/ToDo.prc',
  'bundleApp/AddressBook.prc', 'bundleApp/Snakey.prc',
  'bundleApp/Preferences.prc', 'bundleApp/AmidaDeGoColor.prc',
  'bundleApp/JDocReaderJ.prc', 'bundleApp/DALauncher.prc',
  'bundleApp/AcWordCount.prc',
];
const installed = FILES.map((f) =>
  new Uint8Array(fs.readFileSync(path.join(EMU, f))));
const PEN = 0xFF0000;

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const run = virtualRun(cpu, palm, { base: 0 });
launchApp(cpu, palm, installed[1],
  { systemBytes: SYS, installedApps: installed });
run(3000000);

const setPen = (x, y, down) => {
  cpu.mem[PEN] = down ? 1 : 0;
  cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
};
const tap = (x, y) => {
  setPen(x, y, true); run(400000);
  setPen(x, y, false); run(400000);
};
const type = (s) => {
  for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(200000); }
};
const fid = () => palm.activeForm && palm.activeForm.id;

// A few appointments today, then the agenda view (form 2200).
for (const [y, txt] of [[23, 'AAA'], [35, 'BBB'], [47, 'CCC'],
                        [60, 'DDD'], [72, 'EEE']]) {
  tap(80, y); run(500000); type(txt); run(300000);
  tap(80, 140); run(500000);
}
tap(35, 153); run(500000);
check('agenda view up (2200)', fid() === 2200, 'form=' + fid());

// The gadget struct copy must carry the real layout: the app
// reads rect@4 and calls handler@16 directly.
const gadget = palm.activeForm.objects.find((o) => o.id === 2202);
check('agenda gadget present with a handler',
  !!gadget && !!gadget.gadgetHandler,
  gadget && ('handler=0x' + (gadget.gadgetHandler >>> 0).toString(16)));
if (gadget) {
  check('gadget struct id@0/attr@2',
    cpu.r16(gadget.ptr) === 2202 &&
    cpu.r16(gadget.ptr + 2) === (gadget.attr || 0),
    'id=' + cpu.r16(gadget.ptr) +
    ' attr=0x' + cpu.r16(gadget.ptr + 2).toString(16));
  check('gadget struct rect@4 matches bounds',
    cpu.r16(gadget.ptr + 4) === gadget.bounds.x &&
    cpu.r16(gadget.ptr + 6) === gadget.bounds.y &&
    cpu.r16(gadget.ptr + 8) === gadget.bounds.w &&
    cpu.r16(gadget.ptr + 10) === gadget.bounds.h,
    'rect=' + [4, 6, 8, 10].map((o) => cpu.r16(gadget.ptr + o)).join(',') +
    ' bounds=' + JSON.stringify(gadget.bounds));
  check('gadget struct handler@16 matches the registered handler',
    cpu.r32(gadget.ptr + 16) === (gadget.gadgetHandler >>> 0),
    'struct=0x' + cpu.r32(gadget.ptr + 16).toString(16) +
    ' shadow=0x' + (gadget.gadgetHandler >>> 0).toString(16));
}

// Category trigger -> choose "Personal" (a real change): this
// used to jump into stack garbage and exit 255.
tap(145, 79); run(1000000);
check('category popup up', !!palm.popList,
  palm.popList && JSON.stringify(palm.popList.items));
if (palm.popList) {
  const b = palm.popList.box;
  tap(b.x + 10, b.y + b.h - 6); run(1000000);
}
check('category change: still in agenda, no exit',
  fid() === 2200 && !palm.appExited,
  'form=' + fid() + ' exited=' + palm.appExited +
  ' exitCode=' + palm.exitCode);
check('category change: no callback/app errors',
  palm.errorLog.length === 0,
  JSON.stringify(palm.errorLog.map((e) => [e.kind, e.detail, e.count])));

// And back to "All".
tap(145, 79); run(1000000);
if (palm.popList) {
  const b = palm.popList.box;
  tap(b.x + 10, b.y + 6); run(1000000);
}
check('category back to All: still in agenda, no errors',
  fid() === 2200 && !palm.appExited && palm.errorLog.length === 0,
  'form=' + fid() + ' exited=' + palm.appExited +
  ' errors=' + JSON.stringify(
    palm.errorLog.map((e) => [e.kind, e.detail, e.count])));

console.log(fails === 0 ? 'TODO228 ALL PASS' :
  'TODO228 FAILURES: ' + fails);
process.exit(fails === 0 ? 0 : 1);
