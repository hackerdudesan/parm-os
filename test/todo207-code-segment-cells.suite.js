'use strict';
/*
 * ToDo 207: Todo2 "DB integrity error" (ToDoDB.c:81/98) x406 plus
 * "Record not found" (ToDo.c:2632/2773) x37 in the internal-240
 * 1M-input monkey run (monkey-1m-v11).
 *
 * Root cause (general loader path, no app special case): code
 * segments were placed at APP_BASE + (id-1)*0x10000 with
 * APP_BASE = 0x100000, so segment 15 landed on DATA_BASE
 * (0x1E0000), segment 16 on the handle master-pointer cell arena
 * (0x1F0000), and segments 17+ inside the dynamic heap
 * (0x200000..0x300000). Launching any app with 16+ code segments
 * (Bookworm has 18, Chuzzle 22) overwrote every live handle cell
 * with code bytes: database records still pointed at their cells,
 * but the cells no longer pointed at the record chunks. The
 * records then read back as whatever chunk later reused the cell
 * (an app-name string such as "McFile"/"Pyramid", or a zero-filled
 * dummy after a snapshot round-trip), and Todo2's integrity scan
 * fired on every visit from then on.
 *
 * Fix: segments 2+ move to 0xC00000..0xF00000 (the free RAM
 * between the storage arena and the framebuffer), giving 48
 * segment slots that overlap nothing; code 1 keeps its historic
 * 0x100000 base (self-authored apps are assembled there). Segment
 * copies are capped at their 64 KiB slot so an oversized segment
 * cannot spill into the framebuffer either.
 *
 * Second mechanism, the one behind the v11 run itself (its app
 * set had no 16+-segment app; Bookworm/Chuzzle only arrived with
 * the 2026-12-12 rotation): SysGetOSVersionString ($A323)
 * returned one cached storage-arena buffer forever, but the
 * documented contract is a newly allocated string the caller
 * frees with MemPtrFree. ChangeName/MegaLauncher freed it, the
 * address was recycled for a ToDoDB record chunk, and the next
 * caller's MemPtrFree destroyed that record; its cell then
 * resolved to whatever resource copy reused the address
 * ("McFile", "DateBk5", "J-DOC", ...). Fix: allocate a fresh
 * dynamic-heap chunk per call.
 */
require('./fixture-guard').need(
  'bundleApp/ToDo.prc', 'bundleApp/System.prc',
  'testapp/Bookworm.prc', 'testapp/Chuzzle.prc');
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc, parseDbImage } = require('../prcloader.js');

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
const PEN = 0xFF0000;
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};

let cpu = new CPU68K();
let palm = new PalmOS(cpu);
let vrun = virtualRun(cpu, palm, { base: 0 });
function run(n) {
  vrun(n);
  if (palm._alarmPollFrame) palm._alarmPollFrame();
}
function runIdle(maxSteps, minSteps) {
  let done = 0, idle = 0;
  while (done < maxSteps && !cpu.error && !palm.appExited) {
    const chunk = Math.min(50000, maxSteps - done);
    run(chunk); done += chunk;
    if (cpu.suspended && done >= (minSteps || 0)) {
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
// Host app switch, mirroring the page / monkey driver: persistent
// resetAppSession when allowed, recreate + snapshot otherwise.
let current = null;
function startApp(bytes, label) {
  const opts = {
    installedPrCs: EMBEDDED.map(b => parseDbImage(b)),
    nextPrc: parsePrc(bytes), systemPrc: parsePrc(SYS),
  };
  let persistent = false;
  if (current && !cpu.error) {
    const can = palm.canResetAppSession(opts);
    if (can.ok) {
      const reset = palm.resetAppSession(opts);
      if (!reset.ok) throw new Error('reset: ' + reset.reasons);
      palm._setScreenMode(8, true);
      persistent = true;
    }
  }
  if (!persistent && current) {
    const seedDbs = palm.exportDataDbs();
    const errLog = palm.exportErrorLog();
    const resident = palm.exportResidentState();
    cpu = new CPU68K();
    palm = new PalmOS(cpu, resident);
    vrun = virtualRun(cpu, palm, { base: vrun.now() });
    palm._setScreenMode(8, true);
    palm.importDataDbs(seedDbs);
    if (errLog) palm.importErrorLog(errLog);
    palm.importResidentStateBeforeLaunch();
    launchApp(cpu, palm, bytes, {
      systemBytes: SYS, installedApps: EMBEDDED,
      embeddedApps: EMBEDDED,
    });
    palm.importResidentStateAfterLaunch();
  } else {
    launchApp(cpu, palm, bytes, {
      systemBytes: SYS, installedApps: EMBEDDED,
      embeddedApps: EMBEDDED,
    });
  }
  current = label;
  runIdle(2500000, 200000);
}
function todoDescs() {
  const db = palm.databases.find(d => d.name === 'ToDoDB');
  if (!db) return null;
  return db.records.map(r => {
    const b = r.cell ? palm.heap.blockForCell(r.cell) : null;
    if (!b) return null;
    const bytes = Buffer.from(cpu.mem.subarray(
      b.addr, b.addr + palm.heap.logicalSize(b)));
    const dEnd = bytes.indexOf(0, 3);
    return dEnd < 0 ? null : bytes.subarray(3, dEnd).toString('latin1');
  });
}
function errCount(substr) {
  return palm.errorLog.filter(e => (e.detail || '').includes(substr))
    .reduce((a, e) => a + (e.count || 1), 0);
}

// Seed three To Do records.
startApp(read('bundleApp/ToDo.prc'), 'Todo2');
for (const s of ['Alpha', 'Beta', 'Gamma']) {
  const o = palm.activeForm.objects.find(
    x => x.type === 1 && x.text === 'New');
  tap(o.bounds.x + 5, o.bounds.y + 5);
  for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(150000); }
  tap(80, 145);
  runIdle(900000, 60000);
}
ok(JSON.stringify(todoDescs()) ===
  JSON.stringify(['Alpha', 'Beta', 'Gamma']),
  'seeded records intact: ' + JSON.stringify(todoDescs()));

// SysGetOSVersionString cycle: caller frees the returned
// string; a later call must not hand back an address that now
// belongs to a database record (freeing it again would destroy
// the record -- the v11 mechanism).
{
  const verStr = () => {
    palm.traps[0xA323](palm);
    return cpu.a[0] >>> 0;
  };
  const p1 = verStr();
  ok(p1 !== 0 && palm.readStr(p1) === 'v. 3.5.0',
    'SysGetOSVersionString returns version string');
  palm.heap.free(p1); // caller's documented MemPtrFree
  // A storage chunk (as a database record would) reuses the
  // freed address; the next version-string call must not hand
  // that address out again.
  const recAddr = palm.heap.allocStorage(16,
    { ownerKind: 'storage', ownerDb: null, provenance: 'test-record' });
  palm.writeStr(recAddr, 'RECORDDATA');
  const p2 = verStr();
  ok(p2 !== 0 && p2 !== recAddr && palm.readStr(p2) === 'v. 3.5.0',
    'second SysGetOSVersionString returns fresh string');
  palm.heap.free(p2);
  ok(palm.readStr(recAddr) === 'RECORDDATA' &&
    !!palm.heap.external.get(recAddr),
    'record chunk at recycled address survives second free');
  palm.heap.free(recAddr);
  ok(JSON.stringify(todoDescs()) ===
    JSON.stringify(['Alpha', 'Beta', 'Gamma']),
    'records survive version-string alloc/free cycle: ' +
    JSON.stringify(todoDescs()));
}

// Direct placement check: segment 16 bytes must land in the
// segment area (0xC00000 + 14*0x10000), not on the cell arena.
{
  const bw = parsePrc(read('testapp/Bookworm.prc'));
  const seg16 = bw.data(bw.find('code', 16));
  startApp(read('testapp/Bookworm.prc'), 'Bookworm placement');
  const placed = Buffer.from(cpu.mem.subarray(
    0xC00000 + 14 * 0x10000, 0xC00000 + 14 * 0x10000 + seg16.length));
  ok(placed.equals(Buffer.from(seg16)),
    'Bookworm segment 16 placed in segment area, not cell arena');
}

// Bookworm: 18 code segments (segment 16 used to land on the
// handle-cell arena and destroy every record handle).
startApp(read('testapp/Bookworm.prc'), 'Bookworm');
ok(!cpu.error && !palm.appExited, 'Bookworm launched without CPU error' +
  (' exited=' + palm.appExited + ' form=' + (palm.activeForm && palm.activeForm.id) + (cpu.error ? ' err=' + cpu.error : '')));
ok(JSON.stringify(todoDescs()) ===
  JSON.stringify(['Alpha', 'Beta', 'Gamma']),
  'records survive Bookworm launch: ' + JSON.stringify(todoDescs()));

// Chuzzle: 22 code segments (segments 17+ used to land inside
// the dynamic heap).
startApp(read('testapp/Chuzzle.prc'), 'Chuzzle');
ok(!cpu.error && !palm.appExited, 'Chuzzle launched without CPU error' +
  (' exited=' + palm.appExited + ' form=' + (palm.activeForm && palm.activeForm.id) + (cpu.error ? ' err=' + cpu.error : '')));
ok(JSON.stringify(todoDescs()) ===
  JSON.stringify(['Alpha', 'Beta', 'Gamma']),
  'records survive Chuzzle launch: ' + JSON.stringify(todoDescs()));

// Back to Todo2: list loads, checkbox commit runs the integrity
// scan, and no DB integrity / Record not found errors fire.
startApp(read('bundleApp/ToDo.prc'), 'Todo2 again');
tap(7, 24); runIdle(900000, 60000); // completion checkbox
tap(7, 24); runIdle(900000, 60000);
ok(JSON.stringify(todoDescs()) ===
  JSON.stringify(['Alpha', 'Beta', 'Gamma']),
  'records intact back in Todo2: ' + JSON.stringify(todoDescs()));
ok(errCount('DB integrity error') === 0,
  'no DB integrity error (got ' + errCount('DB integrity error') + ')');
ok(errCount('Record not found') === 0,
  'no Record not found (got ' + errCount('Record not found') + ')');

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
