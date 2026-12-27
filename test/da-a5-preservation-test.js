'use strict';
/*
 * Plan-C monkey finding (seed 0xda17c0de): opening the DA list
 * over a foreground app left the foreground A5 at 0. The DA
 * Launcher notification subcall parks on its modal list; resume
 * loaded the parked registers before _withCodeOwner, so the
 * parked A5 was treated as the foreground A5 to restore and the
 * entry seeding zeroed the resumed code's A5. Every later
 * foreground handler then read globals/jump tables from address
 * 0 (Date2 illegal opcodes and Wrong record, Todo2 app-info
 * errors, Address2 abnormal exit, J-DOC divide by zero).
 *
 * Pinned here: DA Launcher ON -> persistent switch to Date2 ->
 * command bar -> DA list -> SimpleClock DA -> close -> the
 * foreground A5 is unchanged and Date2 keeps working with no
 * error-log entries. Same for J-DOC Reader opening a document
 * after a DA round trip.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc, parseDbImage } =
  require('../prcloader.js');

const ROOT = path.join(__dirname, '..');
const read = f => new Uint8Array(fs.readFileSync(path.join(ROOT, f)));
const SYS = read('bundleApp/System.prc');
const EMBEDDED_FILES = [
  'bundleApp/Launcher.prc', 'bundleApp/Datebook.prc',
  'bundleApp/MemoPad.prc', 'bundleApp/ToDo.prc',
  'bundleApp/AddressBook.prc', 'bundleApp/Snakey.prc',
  'bundleApp/Preferences.prc', 'bundleApp/AmidaDeGoColor.prc',
  'bundleApp/JDocReaderJ.prc', 'bundleApp/DALauncher.prc',
  'bundleApp/AcWordCount.prc',
];
const EMBEDDED = EMBEDDED_FILES.map(read);
const byFile = f => EMBEDDED[EMBEDDED_FILES.indexOf(f)];
const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const vrun = virtualRun(cpu, palm, { base: 0 });
function run(n) {
  vrun(n);
  if (palm._alarmPollFrame) palm._alarmPollFrame();
}
function runIdle(maxSteps, minSteps) {
  let done = 0, idle = 0;
  while (done < maxSteps && !cpu.error && !palm.appExited) {
    const chunk = Math.min(50000, maxSteps - done);
    run(chunk); done += chunk;
    // A selected command-bar command is held for ~0.5 s of
    // feedback before it executes (ToDo 223); the app is not
    // idle while that action is pending, so keep running until
    // it has been dispatched.
    if (cpu.suspended && done >= (minSteps || 0) &&
        !(palm.cmdBar && palm.cmdBar.pendingAction)) {
      if (++idle >= 2) break;
    } else idle = 0;
  }
}
function tap(x, y) {
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  runIdle(900000, 60000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  runIdle(900000, 60000);
}
function startApp(bytes) {
  const opts = {
    installedPrCs: EMBEDDED.map(b => parseDbImage(b)),
    nextPrc: parsePrc(bytes), systemPrc: parsePrc(SYS),
  };
  if (palm.appDb) {
    const can = palm.canResetAppSession(opts);
    if (!can.ok) throw new Error('reset blocked: ' + can.reasons);
    const reset = palm.resetAppSession(opts);
    if (!reset.ok) throw new Error('reset failed: ' + reset.reasons);
    palm._setScreenMode(8, true);
  }
  launchApp(cpu, palm, bytes, {
    systemBytes: SYS, installedApps: EMBEDDED,
    embeddedApps: EMBEDDED,
  });
  runIdle(2500000, 200000);
}
function daRoundTrip(name) {
  palm.pressCommandButton();
  runIdle(900000, 60000);
  tap(150, 152); // DA Launcher button, rightmost slot
  const list = palm.activeForm;
  const lst = list && list.objects.find(o => o.items);
  if (!list || list.id !== 9900 || !lst) return false;
  const row = lst.items.indexOf(name);
  if (row < 0) return false;
  tap(lst.bounds.x + 27, lst.bounds.y + row * 11 + 5);
  const opened = !!palm.doDialog ||
    (palm.activeForm && (palm.activeForm.id === 9950 ||
      palm.activeForm.id === 9000));
  if (!opened) return false;
  const ok = palm.activeForm.objects.find(o => o.text === 'OK');
  if (ok) tap(ok.bounds.x + (ok.bounds.w >> 1),
    ok.bounds.y + (ok.bounds.h >> 1));
  return !palm.doDialog &&
    !(palm.activeForm && (palm.activeForm.id === 9950 ||
      palm.activeForm.id === 9000));
}

// DA Launcher ON.
startApp(byFile('bundleApp/DALauncher.prc'));
const running = palm.activeForm.objects.find(o => o.id === 1201);
tap(running.bounds.x + (running.bounds.w >> 1),
  running.bounds.y + (running.bounds.h >> 1));
check('DA Launcher is ON', (palm.notifyRegs || []).length > 0,
  'regs=' + (palm.notifyRegs || []).length);

// Date2: A5 survives a SimpleClock DA round trip.
startApp(byFile('bundleApp/Datebook.prc'));
const dateA5 = cpu.a[5];
check('Date2 has a globals A5', dateA5 !== 0,
  'a5=0x' + (dateA5 >>> 0).toString(16));
check('SimpleClock DA opens and closes over Date2',
  daRoundTrip('SimpleClock DA'));
check('Date2 A5 unchanged after DA round trip', cpu.a[5] === dateA5,
  'before=0x' + (dateA5 >>> 0).toString(16) +
  ' after=0x' + (cpu.a[5] >>> 0).toString(16));
tap(42, 41); // the monkey input that faulted with A5=0
palm.queueKey(120); run(200000); // 'x', input 290
check('Date2 keeps working after DA round trip',
  !cpu.error && !palm.appExited && palm.errorLog.length === 0,
  JSON.stringify(palm.errorLog));

// J-DOC Reader: document opens after a DA round trip.
startApp(byFile('bundleApp/JDocReaderJ.prc'));
if (palm.alert) { // first-launch welcome alert OK (ToDo 573 layout)
  const okBtn = palm.alert.buttons[0];
  tap(okBtn.x + (okBtn.w >> 1), okBtn.y + 6);
}
const jdocA5 = cpu.a[5];
check('SimpleClock DA opens and closes over J-DOC Reader',
  daRoundTrip('SimpleClock DA'));
check('J-DOC A5 unchanged after DA round trip', cpu.a[5] === jdocA5,
  'before=0x' + (jdocA5 >>> 0).toString(16) +
  ' after=0x' + (cpu.a[5] >>> 0).toString(16));
tap(77, 26); // document row; divided by zero with A5=0
check('J-DOC document opens after DA round trip',
  !cpu.error && !palm.appExited && palm.errorLog.length === 0 &&
  !!palm.activeForm && palm.activeForm.id === 1200,
  'form=' + (palm.activeForm && palm.activeForm.id) + ' ' +
  JSON.stringify(palm.errorLog));

// ToDo 177: repeated DA launches must not orphan each superseded
// resident A5 world (globals + SysAppInfo) in the dynamic heap.
startApp(byFile('bundleApp/Datebook.prc'));
const residentWorldChunks = () => palm.heap.blocks.filter(b =>
  b.used && b.ownerKind === 'resident' &&
  (b.provenance === 'a5-globals' || b.provenance === 'sys-app-info'));
let roundTripsOk = true;
for (let i = 0; i < 20; i++)
  roundTripsOk = daRoundTrip(i % 2 ? 'acWord Count' : 'SimpleClock DA') &&
    roundTripsOk;
const worldChunks = residentWorldChunks();
check('20 DA round trips open and close', roundTripsOk);
check('resident A5 worlds stay bounded across DA launches',
  worldChunks.length <= 12,
  'chunks=' + worldChunks.length + ' bytes=' +
  worldChunks.reduce((n, b) => n + b.size, 0));

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
