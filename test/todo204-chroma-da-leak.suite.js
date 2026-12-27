'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 204: ChromaGames still reported Main.c:1295 33 times in
 * the internal-237 1M monkey test, after the ToDo 200
 * FrmCloseAllForms fix. Every shard's first occurrence had a
 * successful DA launch during the ChromaGames visit, and a
 * solo DA round trip reproduces it: DA Launcher ON ->
 * ChromaGames -> SimpleClock DA -> OK -> HOME reported
 * Main.c:1295 with the exit heap 528 bytes below the startup
 * baseline. The 528 bytes were DA Launcher's resident A5
 * globals (192) + SysAppInfo (60), SimpleClock's field text
 * handle (20, not freed by FrmDeleteForm), and Parm's
 * 256-byte callback scratch buffer first materialised during
 * the DA launch.
 *
 * Official semantics: SysAppExit(SysAppInfoPtr appInfoP,
 * MemPtr prevGlobalsP, MemPtr globalsP) -> Err (SystemMgr.h;
 * SDK Reference, System Manager) is called by the startup
 * code after PilotMain returns and releases the globals
 * chunk and SysAppInfo SysAppStartup built; a chunk survives
 * its allocating application quitting only when explicitly
 * set to owner 0 (Memory Manager, MemPtrSetOwner). Parm's
 * SysAppExit was a no-op, so resident subcalls leaked their
 * A5 world and leftover allocations into the foreground
 * app's heap. Host scratch buffers are OS structures that
 * exist from boot on hardware; they now live in the storage
 * arena like the display-window struct (§4-280) instead of
 * being lazily allocated in the dynamic heap after an app
 * recorded its leak-check baseline.
 *
 * Pinned here: both DAs round-trip inside ChromaGames, the
 * exit MemHeapFreeBytes equals the startup baseline exactly,
 * no Main.c:1295, no resident A5 world or host-scratch chunk
 * remains in the dynamic heap, trap count unchanged.
 */
require('./fixture-guard').need('testapp/ChromaGames.prc',
  'bundleApp/DALauncher.prc', 'bundleApp/AcWordCount.prc',
  'bundleApp/System.prc');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { CPU68K } = require(path.join(ROOT, 'cpu68k.js'));
const { PalmOS } = require(path.join(ROOT, 'parmos.js'));
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc, parseDbImage } =
  require(path.join(ROOT, 'prcloader.js'));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const read = f => new Uint8Array(fs.readFileSync(path.join(ROOT, f)));
const SYS = read('bundleApp/System.prc');
const EMBEDDED_FILES = [
  'bundleApp/Launcher.prc', 'bundleApp/Datebook.prc',
  'bundleApp/MemoPad.prc', 'bundleApp/ToDo.prc',
  'bundleApp/AddressBook.prc', 'bundleApp/Snakey.prc',
  'bundleApp/Preferences.prc', 'bundleApp/AmidaDeGoColor.prc',
  'bundleApp/JDocReaderJ.prc', 'bundleApp/DALauncher.prc',
  'bundleApp/AcWordCount.prc', 'testapp/ChromaGames.prc',
];
const EMBEDDED = EMBEDDED_FILES.map(read);
const byFile = f => EMBEDDED[EMBEDDED_FILES.indexOf(f)];
const PEN = 0xFF0000, BTN = 0xFF0006;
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
  if (!palm.cmdBar || !palm.cmdBar.displayed) {
    palm.pressCommandButton();
    runIdle(900000, 60000);
  }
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

// DA Launcher ON, then Memo2 (the monkey setup shape).
startApp(byFile('bundleApp/DALauncher.prc'));
const running = palm.activeForm.objects.find(o => o.id === 1201);
tap(running.bounds.x + (running.bounds.w >> 1),
  running.bounds.y + (running.bounds.h >> 1));
check('DA Launcher is ON', (palm.notifyRegs || []).length > 0,
  'regs=' + (palm.notifyRegs || []).length);
startApp(byFile('bundleApp/MemoPad.prc'));

// Record ChromaGames' MemHeapFreeBytes readings: the first
// during launch is its leak-check baseline, the one in
// AppStop after FrmCloseAllForms is compared against it.
const freeCalls = [];
const origFreeBytes = palm.traps[0xA00B];
palm.traps[0xA00B] = (os) => {
  const heapId = os.a16(0);
  origFreeBytes(os);
  if (heapId === 0 && os.a32(2)) freeCalls.push(cpu.r32(os.a32(2)));
};
startApp(byFile('testapp/ChromaGames.prc'));
check('ChromaGames reaches its first form',
  !!palm.activeForm && palm.activeForm.id === 2000,
  palm.activeForm && palm.activeForm.id);
const baseline = freeCalls[0];
check('startup baseline recorded', baseline > 0, baseline);

check('SimpleClock DA round trip inside ChromaGames',
  daRoundTrip('SimpleClock DA'));
check('acWord Count DA round trip inside ChromaGames',
  daRoundTrip('acWord Count'));
check('no app error before exit', palm.errorLog.length === 0,
  JSON.stringify(palm.errorLog.map(e => e.detail)));
const residentWorld = palm.heap.blocks.filter(b => b.used &&
  b.ownerKind === 'resident' &&
  (b.provenance === 'a5-globals' || b.provenance === 'sys-app-info'));
check('SysAppExit released the resident A5 world',
  residentWorld.length === 0,
  residentWorld.map(b => b.provenance + ':' + b.size).join(','));
const hostScratch = palm.heap.blocks.filter(b => b.used &&
  b.ownerKind === 'host-scratch');
check('no host-scratch chunk in the dynamic heap',
  hostScratch.length === 0,
  hostScratch.map(b => b.provenance + ':' + b.size).join(','));

freeCalls.length = 0;
cpu.mem[BTN] = 1; runIdle(700000, 60000);
cpu.mem[BTN] = 0; runIdle(700000, 60000);
check('app exits cleanly', palm.appExited && palm.exitCode === 0 &&
  !cpu.error, 'exited=' + palm.appExited + ' code=' + palm.exitCode);
check('exit heap free bytes equal the startup baseline',
  freeCalls.length > 0 && freeCalls[freeCalls.length - 1] === baseline,
  'baseline=' + baseline + ' exit=' + freeCalls[freeCalls.length - 1]);
check('no Main.c:1295 leak-check error',
  !palm.errorLog.some(e => /Main\.c:1295/.test(e.detail)),
  JSON.stringify(palm.errorLog.map(e => e.detail)));
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function')
    .length === EXPECTED_TRAP_COUNT);
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
