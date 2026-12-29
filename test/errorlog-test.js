'use strict';
/*
 * PARM OS - unified error log tests (PalmOS.logError and friends).
 *
 * The OS layer funnels every error it notices into palm.errorLog:
 * unimplemented traps, CPU faults (top-level and isolated inside
 * callbacks), and app-reported ErrDisplayFileLineMsg calls. Entries
 * are deduped with a repeat count, capped, and can be exported /
 * imported as JSON so the host page can persist them in localStorage.
 *
 *   1. Unimplemented trap: dispatched repeatedly -> trapLog keeps
 *      every hit, errorLog folds them into one entry with a count;
 *      onError fires per hit.
 *   2. App attribution: after launching Memo Pad (clean boot, empty
 *      log), a trap hit is recorded under creator 'memo'.
 *   3. Callback fault: a CHK inside call68k is isolated into
 *      lastCbError AND logged as kind 'callback'; the caller's
 *      cpu.error is restored.
 *   4. Top-level CPU fault: checkCpuError logs a halted cpu.error
 *      once, does not re-log it while it persists, and logs a later
 *      distinct fault as a new entry.
 *   5. ErrDisplayFileLineMsg is recorded as kind 'app'.
 *   6. Export/import round-trip preserves entries and counts, and
 *      dedupe keeps working on the imported log.
 *   7. The log is capped at 100 entries (oldest dropped).
 *   8. clearErrorLog empties the log; logging never throws, even
 *      with a throwing onError host callback or a null detail.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const REAL = path.join(__dirname, '../bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
function firstUnimplemented(palm) {
  for (let w = 0xA000; w <= 0xA3E4; w++) if (!palm.traps[w]) return w;
  return -1;
}

// ---------- 1. unimplemented trap: dedupe + count + onError ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const word = firstUnimplemented(palm);
  check('found an unimplemented trap word', word > 0, '$' + word.toString(16));
  let fired = 0;
  palm.onError = () => { fired++; };
  for (let i = 0; i < 5; i++) palm.dispatch(word & 0xFFF);
  check('trapLog keeps every hit', palm.trapLog.length === 5);
  check('errorLog folds repeats into one entry', palm.errorLog.length === 1, JSON.stringify(palm.errorLog));
  const e = palm.errorLog[0];
  check('entry kind is trap', e.kind === 'trap');
  check('entry count is 5', e.count === 5);
  check('entry records the trap word', e.trap === word);
  check('entry detail names the trap', e.detail.includes('$' + word.toString(16).toUpperCase()), e.detail);
  check('onError fired per hit', fired === 5);
  check('entry has timestamps', typeof e.t === 'number' && e.t > 0 && e.last >= e.t);
}

// ---------- 2. app attribution via a real launch ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, 'MemoPad.prc'))), { systemBytes });
  virtualRun(cpu, palm)(20000000);
  check('Memo Pad boots to its list form', !!palm.activeForm && palm.activeForm.id === 1000);
  check('clean boot leaves the error log empty', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
  const word = firstUnimplemented(palm);
  palm.dispatch(word & 0xFFF);
  check('trap under a running app is attributed to it',
    palm.errorLog.length === 1 && palm.errorLog[0].creator === 'memo' && palm.errorLog[0].app === 'MemoPad', // §4-87: replacement app's PRC name
    JSON.stringify(palm.errorLog[0]));
}

// ---------- 3. callback fault isolation + logging ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  cpu.w16(0x300000, 0x4180); // CHK: faults with 'CHK not supported'
  palm.call68k(0x300000, 0);
  check('callback fault isolated into lastCbError', !!palm.lastCbError && palm.lastCbError.includes('CHK'), String(palm.lastCbError));
  check('caller cpu.error restored after callback fault', cpu.error === null);
  const e = palm.errorLog.find(x => x.kind === 'callback');
  // 599-19: core-gap faults log a catalog template detail
  // { id, params } (rendered by the host in the display
  // language), not a plain string.
  check('callback fault logged', !!e && e.coreGap === true &&
    e.detail.id === 'os.errorLog.cpuCoreGap' &&
    e.detail.params.detail.includes('CHK'),
    JSON.stringify(palm.errorLog));
}

// ---------- 4. top-level CPU fault via checkCpuError ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  cpu.w16(0x300000, 0x4180);
  cpu.pc = 0x300000;
  cpu.step();
  check('CPU faulted and halted', !!cpu.error && cpu.halted, String(cpu.error));
  palm.checkCpuError();
  check('top-level fault logged once', palm.errorLog.filter(x => x.kind === 'cpu').length === 1);
  palm.checkCpuError(); palm.checkCpuError();
  check('same fault is not re-logged while it persists',
    palm.errorLog.filter(x => x.kind === 'cpu').length === 1 && palm.errorLog[0].count === 1);
  // a later, distinct fault (different PC in the message) is a new entry
  cpu.error = null; cpu.halted = false;
  palm.checkCpuError(); // clears the reported marker
  cpu.w16(0x300100, 0x4180);
  cpu.pc = 0x300100;
  cpu.step();
  palm.checkCpuError();
  check('a later distinct fault is a new entry', palm.errorLog.filter(x => x.kind === 'cpu').length === 2,
    JSON.stringify(palm.errorLog.map(x => x.detail)));
}

// ---------- 5. ErrDisplayFileLineMsg -> kind 'app' ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const putStr = (addr, s) => { for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i)); cpu.w8(addr + s.length, 0); };
  putStr(0x5000, 'foo.c');
  putStr(0x5100, 'boom');
  cpu.a[7] = 0x4000;
  cpu.w32(0x4000, 0x5000); // file
  cpu.w16(0x4004, 42);     // line
  cpu.w32(0x4006, 0x5100); // msg
  palm.dispatch(0x084);    // ErrDisplayFileLineMsg
  check('lastError recorded as before', !!palm.lastError && palm.lastError.file === 'foo.c' && palm.lastError.line === 42);
  const e = palm.errorLog.find(x => x.kind === 'app');
  check('app-reported error logged', !!e && e.detail.includes('foo.c:42') && e.detail.includes('boom'),
    JSON.stringify(palm.errorLog));
}

// ---------- 6. export / import round-trip ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.logError('os', 'test one');
  palm.logError('os', 'test one');
  palm.logError('cpu', 'fake fault @PC=0x1234');
  const snap = JSON.parse(JSON.stringify(palm.exportErrorLog())); // what localStorage does
  check('export shape is {v:1, entries}', snap.v === 1 && Array.isArray(snap.entries) && snap.entries.length === 2);
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  palm2.importErrorLog(snap);
  check('import restores entries and counts',
    palm2.errorLog.length === 2 && palm2.errorLog[0].detail === 'test one' && palm2.errorLog[0].count === 2,
    JSON.stringify(palm2.errorLog));
  palm2.logError('os', 'test one');
  check('dedupe keeps working after import', palm2.errorLog.length === 2 && palm2.errorLog[0].count === 3);
  palm2.importErrorLog(null);
  palm2.importErrorLog({ v: 99, entries: [] });
  palm2.importErrorLog({ v: 1, entries: 'nope' });
  check('malformed snapshots are ignored', palm2.errorLog.length === 2);
}

// ---------- 7. cap at 100 entries ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  for (let i = 0; i < 105; i++) palm.logError('os', 'err ' + i);
  check('log capped at 100 entries', palm.errorLog.length === 100, 'len=' + palm.errorLog.length);
  check('oldest entries dropped', palm.errorLog[0].detail === 'err 5', palm.errorLog[0].detail);
  palm.logError('os', 'err 104');
  check('a surviving entry still dedupes after trimming',
    palm.errorLog.length === 100 && palm.errorLog[palm.errorLog.length - 1].count === 2);
}

// ---------- 8. clear + defensive logging ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.logError('os', 'to be cleared');
  palm.clearErrorLog();
  check('clearErrorLog empties the log', palm.errorLog.length === 0);
  palm.onError = () => { throw new Error('host bug'); };
  let threw = false;
  try { palm.logError('os', null); palm.logError('trap', undefined); } catch (e) { threw = true; }
  check('logging never throws (throwing onError, null detail)', !threw && palm.errorLog.length === 2,
    JSON.stringify(palm.errorLog));
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
