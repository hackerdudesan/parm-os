'use strict';
/*
 * Canonical per-app PIM monkey driver (Address2/Date2/Todo2/Memo2).
 * Promoted 2026-12-15 (§4-337) from the internal-262/263
 * 1,000,000-input run driver so future runs reuse it instead of
 * copying a run-directory snapshot.
 * Same driver/seed/conditions as monkey-pim-100000-internal260/driver.js
 * (mulberry32, seed 0xC0FFEE + appIndex*7919, tap 60% (30% object-aimed)
 * / key 25% / drag 10% / long-press 5%, 120k steps/input, 3M boot
 * steps, virtual clock +5ms per 8192 steps, 0-based indices, relaunch
 * handling, empty-DB start, 11 bundled apps installed), with two
 * driver-only changes that do not alter the emulated trajectory:
 *
 * 1. Suspended-poll fast-forward in run(): profiling the 100k driver
 *    showed >99.9% of steps are cpu.suspended polls (idle EvtGetEvent
 *    timed waits and modal dialogs waiting on a static pen register).
 *    Within one run() segment the pen register and event queue cannot
 *    change from outside, and every suspendPoll branch is idempotent
 *    under a static pen/queue after its first poll -- the one
 *    exception, popList waitUp drag auto-scroll (top++/-- per poll),
 *    is excluded from skipping. So after one real poll, run() skips
 *    in bulk up to (but not past) the next time-based wake (timedWait
 *    deadline when it is the polled branch, command-bar expiry),
 *    preserving the exact step count and the exact virtual-clock
 *    values every poll would have seen; the wake poll itself always
 *    executes for real. Equivalence was validated against the
 *    original driver (identical input stream, errors, restarts,
 *    final form, databases and exportDataDbs snapshot) before the
 *    1M run; see the run report.
 * 2. The input stream is streamed to a sibling .ndjson file instead
 *    of being retained as 1M objects in the results JSON (memory /
 *    checkpoint cost); content is the same records, one JSON object
 *    per line, in order.
 *
 * Completion rule (user instruction 2026-12-15): when DatebookDB's
 * total entry count (live + deleted) reaches 32,768, that app's run
 * is complete and stops there (Date Book Int16 limit; see
 * test/monkey-datebook-limit.js). Checked after boot and after
 * every input; result.completed/completionReason record it, and
 * clean still requires no faults/errors.
 *
 * Usage: node test/monkey-pim.js --app Address2 [--inputs 1000000]
 *        --out results.json --dbdir DIR
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const EMU = path.join(__dirname, '..');
const { CPU68K } = require(path.join(EMU, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(EMU, 'parmos.js'));
const { launchApp, parsePrc, parseDbImage } = require(path.join(EMU, 'prcloader.js'));
const { DATEBOOK_DB_ENTRY_LIMIT, checkDatebookDbLimit,
  monkeyRunCompleted } = require('./monkey-datebook-limit.js');

const PEN = 0xFF0000;
const REAL = path.join(EMU, 'bundleApp');
const SYS = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const BUNDLED = [
  ['Launcher', path.join(EMU, 'bundleApp/Launcher.prc')],
  ['Date2', path.join(REAL, 'Datebook.prc')],
  ['Memo2', path.join(REAL, 'MemoPad.prc')],
  ['Todo2', path.join(REAL, 'ToDo.prc')],
  ['Address2', path.join(REAL, 'AddressBook.prc')],
  ['Snakey', path.join(REAL, 'Snakey.prc')],
  ['Prefs', path.join(EMU, 'bundleApp/Preferences.prc')],
  ['AmidaDeGoColor', path.join(EMU, 'bundleApp/AmidaDeGoColor.prc')],
  ['JDocReaderJ', path.join(EMU, 'bundleApp/JDocReaderJ.prc')],
  ['DALauncher', path.join(EMU, 'bundleApp/DALauncher.prc')],
  ['acWordCount', path.join(EMU, 'bundleApp/AcWordCount.prc')],
];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const KEY_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,!?-/';
const KEY_SPECIALS = [8, 10, 9, 0x0B, 0x0C, 0x1C, 0x1D, 0x1E, 0x1F];
const fourccNum = (s) => (((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) |
  (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0);
const fourccStr = (n) => String.fromCharCode(
  (n >>> 24) & 0xFF, (n >>> 16) & 0xFF, (n >>> 8) & 0xFF, n & 0xFF);

function main() {
  const args = process.argv.slice(2);
  let appName = null, inputs = 100000, out = null, dbdir = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--app') appName = args[++i];
    else if (args[i] === '--inputs') inputs = parseInt(args[++i], 10);
    else if (args[i] === '--out') out = args[++i];
    else if (args[i] === '--dbdir') dbdir = args[++i];
  }
  const appIndex = BUNDLED.findIndex(([n]) => n === appName);
  if (appIndex < 0 || !out || !dbdir) { console.error('bad args'); process.exit(2); }
  fs.mkdirSync(dbdir, { recursive: true });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const installed = BUNDLED.map(([, f]) => new Uint8Array(fs.readFileSync(f)));
  const appBytes = installed[appIndex];
  const appCreator = fourccNum(parsePrc(appBytes).creator);
  const seed = (0xC0FFEE + appIndex * 7919) >>> 0;
  const rng = mulberry32(seed);
  let vnow = 0;
  const t0 = Date.now();

  const result = {
    app: appName, appIndex, seed: '0x' + seed.toString(16),
    inputsPlanned: inputs, inputsCompleted: 0,
    cpuFault: null, halt: null, hang: null,
    exits: [], restartCount: 0, plainExitRestarts: 0,
    abnormalExits: [], stoppedReason: null,
    unimplementedTraps: {}, appErrors: {}, otherErrors: {},
    errDisplayCount: 0, suspendedEndInputs: 0,
    finalForm: null, databases: {}, pdbFiles: [],
    completed: false, completionReason: null,
    datebookDbEntryLimit: DATEBOOK_DB_ENTRY_LIMIT,
    datebookDbEntries: null, datebookDbLimitReached: false,
    datebookDbLimitReachedAtInput: null,
    inputStreamFile: null, skippedPolls: 0, executedSteps: 0,
  };
  const trapBase = new Map(), errBase = new Map();
  let seg = null, trapScanned = 0;

  function collect(atInput) {
    for (; trapScanned < seg.palm.trapLog.length; trapScanned++) {
      const word = seg.palm.trapLog[trapScanned].trap;
      const key = '$' + word.toString(16).toUpperCase();
      const rec = result.unimplementedTraps[key] ||
        (result.unimplementedTraps[key] = { trap: key, name: trapName(word), count: 0, firstInput: atInput });
      rec.count++;
    }
    for (const e of seg.palm.errorLog) {
      if (e.kind === 'trap') continue;
      const bucket = e.kind === 'app' ? result.appErrors : result.otherErrors;
      const key = e.kind + '|' + e.detail;
      const rec = bucket[key] ||
        (bucket[key] = { kind: e.kind, detail: e.detail, count: 0, firstInput: atInput });
      rec.count = (errBase.get(key) || 0) + e.count;
    }
    result.errDisplayCount = Object.values(result.appErrors)
      .filter(r => !r.detail.startsWith('SysFatalAlert:'))
      .reduce((s, r) => s + r.count, 0);
  }
  function finalizeSegmentCounts() {
    for (const e of seg.palm.errorLog) {
      if (e.kind === 'trap') continue;
      const key = e.kind + '|' + e.detail;
      errBase.set(key, (errBase.get(key) || 0) + e.count);
    }
  }
  // True when repeated suspendPoll calls in this segment are
  // idempotent under the static pen register / event queue, so the
  // polls between time-based wakes may be skipped in bulk. The one
  // non-idempotent poll is popList waitUp drag auto-scroll: with the
  // pen held down outside the row area it scrolls one row per poll.
  function pollSkipSafe() {
    const p = seg.palm;
    const pl = p.popList;
    if (pl && pl.result === null && pl.phase === 'waitUp' &&
        seg.cpu.mem[PEN] !== 0) {
      const x = p.s16(PEN + 2), y = p.s16(PEN + 4);
      const b = pl.box, rowH = pl.rowH || 11;
      const inRows = x >= b.x && x < b.x + b.w &&
        y >= b.y + 1 && y < b.y + 1 + pl.vis * rowH;
      if (!inRows) return false;
    }
    return true;
  }
  // Next virtual time at which a suspendPoll could change state on
  // its own (timedWait deadline, but only when suspendPoll actually
  // polls it -- an unresolved alert takes priority; command-bar
  // expiry, which suspendPoll checks first). Infinity if none.
  function nextPollWake() {
    const p = seg.palm;
    let wake = Infinity;
    const alertUp = p.alert && p.alert.result === null;
    if (!alertUp && p.timedWait && !p.timedWait.done)
      wake = Math.min(wake, p.timedWait.deadline);
    if (p.cmdBar) wake = Math.min(wake, p.cmdBar.expiresAt);
    return wake;
  }
  function run(n) {
    const { cpu, palm } = seg;
    let i = 0;
    while (i < n && !cpu.error && !palm.appExited) {
      if (cpu.suspended && pollSkipSafe()) {
        // One real poll first: it performs every state transition a
        // static pen/queue can cause (phase changes, key drain,
        // page-key take, pen sample queueing, wake on queued event
        // or pen change). If it wakes the CPU, fall through to
        // normal stepping.
        try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
        if ((i & 8191) === 0) vnow += 5;
        i++;
        if (!cpu.suspended || cpu.error || palm.appExited || i >= n) continue;
        if (!pollSkipSafe()) continue;
        // Skip k polls starting at iteration i. The poll at
        // iteration j sees vnow + 5*(# multiples of 8192 in [i, j-1])
        // (the increment for iteration j is applied after its poll).
        // Keep every skipped poll's vnow strictly below the next
        // wake time; the first poll at/after the wake executes for
        // real on the next loop turn.
        const wake = nextPollWake();
        let k = n - i;
        if (wake !== Infinity) {
          if (vnow >= wake) continue; // wake poll is next; run it
          // Polls may advance vnow up to wake-5 (vnow is a multiple
          // of 5; wake need not be): allowed increments m with
          // vnow + 5*m < wake, i.e. m <= floor((wake-1-vnow)/5).
          const m = Math.floor((wake - 1 - vnow) / 5);
          // Iteration index of the (m+1)-th increment at/after i:
          // increments land after iterations that are multiples of
          // 8192. The poll right after the (m+1)-th increment would
          // see vnow+5*(m+1) >= wake, so skipping may cover at most
          // through that increment's iteration.
          const firstInc = Math.ceil(i / 8192) * 8192;
          const lastSkip = firstInc + m * 8192; // iteration of (m+1)th increment
          k = Math.min(k, lastSkip - i + 1);
        }
        if (k > 0) {
          // Apply exactly the vnow increments the skipped iterations
          // would have applied (after iterations multiple of 8192).
          const incs = Math.floor((i + k - 1) / 8192) - Math.ceil(i / 8192) + 1;
          if (incs > 0) vnow += 5 * incs;
          result.skippedPolls += k;
          i += k;
        }
        continue;
      }
      result.executedSteps++;
      try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
      if ((i & 8191) === 0) vnow += 5;
      i++;
    }
  }
  function setPen(x, y, down) {
    seg.cpu.mem[PEN] = down ? 1 : 0;
    seg.cpu.w16(PEN + 2, x); seg.cpu.w16(PEN + 4, y);
  }
  function startSegment(carry) {
    const cpu = new CPU68K();
    const palm = new PalmOS(cpu);
    palm.nowFn = () => vnow;
    seg = { cpu, palm, evtReturns: 0, formBeforeInput: null };
    trapScanned = 0;
    const origEvt = palm.traps[0xA11D];
    palm.traps[0xA11D] = (os) => { origEvt(os); if (!cpu.suspended) seg.evtReturns++; };
    if (carry) {
      palm.importDataDbs(carry.snapshot);
      if (carry.sysPrefs) palm.setSysPrefsBytes(carry.sysPrefs);
    }
    launchApp(cpu, palm, appBytes,
      { systemBytes: SYS, installedApps: installed,
        launchRequest: carry ? carry.launchRequest : null });
    run(3000000);
  }
  function handleExit(atInput) {
    const { palm } = seg;
    collect(atInput);
    const req = palm.launchRequest ? {
      creator: fourccStr(palm.launchRequest.creator),
      name: palm.launchRequest.name,
      dbID: palm.launchRequest.dbID, cmd: palm.launchRequest.cmd,
    } : null;
    const exitRec = { atInput, exitCode: palm.exitCode, launchRequest: req,
      formBeforeInput: seg.formBeforeInput,
      formAtExit: palm.activeForm ? palm.activeForm.id : null };
    result.exits.push(exitRec);
    if (palm.exitCode !== 0) {
      result.abnormalExits.push(exitRec);
      result.stoppedReason = 'abnormal exit code ' + palm.exitCode;
      return false;
    }
    if (req && palm.launchRequest.creator !== appCreator) {
      result.stoppedReason = 'launch request to a different app: ' +
        req.creator + ' (' + req.name + ')';
      return false;
    }
    if (typeof atInput === 'number' && atInput >= inputs - 1) return false;
    const carry = {
      snapshot: JSON.parse(JSON.stringify(palm.exportDataDbs())),
      sysPrefs: palm.sysPrefsBytes ? palm.sysPrefsBytes() : null,
      cmd: req ? req.cmd : 0,
      launchRequest: req ? palm.launchRequest : null,
    };
    finalizeSegmentCounts();
    startSegment(carry);
    result.restartCount++;
    if (!req) result.plainExitRestarts++;
    collect(atInput);
    if (seg.cpu.error) {
      result.cpuFault = { atInput, message: String(seg.cpu.error), phase: 'relaunch boot' };
      result.stoppedReason = 'cpu fault during relaunch boot';
      return false;
    }
    if (seg.palm.appExited) {
      if (result.restartCount > inputs + 100) {
        result.stoppedReason = 'restart loop';
        return false;
      }
      return handleExit(atInput);
    }
    return true;
  }

  const report = {
    instruction: 'PIM monkey test (per-app driver test/monkey-pim.js)',
    startedAt: new Date().toISOString(),
    internal: JSON.parse(fs.readFileSync(path.join(EMU, 'version.json'), 'utf8')).internal,
    conditions: {
      inputsPerApp: inputs, stepsPerInput: 120000, bootSteps: 3000000,
      driverNote: 'suspended-poll fast-forward (exact step count and virtual-clock values preserved; popList waitUp auto-scroll excluded) + input stream streamed to .ndjson; equivalence vs monkey-pim-100000-internal260 driver validated before the run',
      prng: 'mulberry32', seedFormula: '0xC0FFEE + appIndex*7919',
      mix: 'tap 60% (30% object-aimed) / key 25% / drag 10% / long-press 5%',
      appIndexBasis: 'build.js EMBEDDED_APPS order',
      initialData: 'fresh PalmOS, no imported databases, 11 bundled apps installed',
      inputIndexBase: 0,
      completionRule: 'DatebookDB total entries (live + deleted) reaching ' +
        DATEBOOK_DB_ENTRY_LIMIT + ' completes that app run',
      relaunch: 'self launchRequest / plain exitCode-0 exit relaunches same app, DBs retained via exportDataDbs/importDataDbs JSON round-trip; abnormal exit/fault/halt/other-app switch stops',
    },
    results: [result],
  };
  const save = () => {
    flushInputs();
    report.elapsedSec = Math.round((Date.now() - t0) / 1000);
    fs.writeFileSync(out, JSON.stringify(report, null, 1));
  };

  const inputStreamPath = out.replace(/-results\.json$/, '-inputs.ndjson');
  result.inputStreamFile = inputStreamPath;
  const inputFd = fs.openSync(inputStreamPath, 'w');
  let inputBuf = '';
  const flushInputs = () => {
    if (inputBuf) { fs.writeSync(inputFd, inputBuf); inputBuf = ''; }
  };
  console.log(`${appName} (appIndex ${appIndex}, seed 0x${seed.toString(16)}): ${inputs} inputs...`);
  startSegment(null);
  collect('boot');
  checkDatebookDbLimit(result, seg.palm, 'boot');
  let running = !result.datebookDbLimitReached;
  if (seg.cpu.error) {
    result.cpuFault = { atInput: 'boot', message: String(seg.cpu.error) };
    running = false;
  } else if (running && seg.palm.appExited) {
    running = handleExit('boot');
    if (running && checkDatebookDbLimit(result, seg.palm, 'boot'))
      running = false;
  }

  let noEvtStreak = 0;
  for (let i = 0; running && i < inputs; i++) {
    seg.evtReturns = 0;
    seg.formBeforeInput = seg.palm.activeForm ? seg.palm.activeForm.id : null;
    const r = rng();
    let input;
    if (r < 0.60) {
      let x, y, aimed = false;
      if (rng() < 0.30) {
        const targets = [];
        if (seg.palm.alert && seg.palm.alert.buttons)
          for (const b of seg.palm.alert.buttons) targets.push({ x: b.x, y: b.y, w: b.w, h: b.h });
        if (seg.palm.activeForm && seg.palm.activeForm.objects)
          for (const o of seg.palm.activeForm.objects)
            if (o.bounds && o.bounds.w > 0 && o.bounds.h > 0) targets.push(o.bounds);
        if (targets.length) {
          const b = targets[Math.floor(rng() * targets.length)];
          x = Math.min(159, Math.max(0, b.x + Math.floor(rng() * b.w)));
          y = Math.min(159, Math.max(0, b.y + Math.floor(rng() * b.h)));
          aimed = true;
        }
      }
      if (!aimed) { x = Math.floor(rng() * 160); y = Math.floor(rng() * 160); }
      input = { i, type: 'tap', x, y, aimed };
      setPen(x, y, true); run(60000);
      setPen(x, y, false); run(60000);
    } else if (r < 0.85) {
      let chr;
      if (rng() < 0.85) chr = KEY_CHARS.charCodeAt(Math.floor(rng() * KEY_CHARS.length));
      else chr = KEY_SPECIALS[Math.floor(rng() * KEY_SPECIALS.length)];
      input = { i, type: 'key', chr };
      seg.palm.queueKey(chr);
      run(120000);
    } else if (r < 0.95) {
      const x1 = Math.floor(rng() * 160), y1 = Math.floor(rng() * 160);
      const x2 = Math.floor(rng() * 160), y2 = Math.floor(rng() * 160);
      input = { i, type: 'drag', x1, y1, x2, y2 };
      setPen(x1, y1, true); run(30000);
      for (let s = 1; s <= 3; s++) {
        setPen(Math.round(x1 + (x2 - x1) * s / 4), Math.round(y1 + (y2 - y1) * s / 4), true);
        run(15000);
      }
      setPen(x2, y2, false); run(45000);
    } else {
      const x = Math.floor(rng() * 160), y = Math.floor(rng() * 160);
      input = { i, type: 'longpress', x, y };
      setPen(x, y, true); run(90000);
      setPen(x, y, false); run(30000);
    }
    inputBuf += JSON.stringify(input) + '\n';
    if (inputBuf.length > 1048576) flushInputs();
    result.inputsCompleted = i + 1;
    collect(i);
    checkDatebookDbLimit(result, seg.palm, i);
    if (seg.cpu.suspended) result.suspendedEndInputs++;
    if (!seg.cpu.suspended && seg.evtReturns === 0 &&
        !seg.palm.appExited && !seg.cpu.error) {
      noEvtStreak++;
      if (noEvtStreak >= 10 && !result.hang)
        result.hang = { atInput: i, streakStart: i - 9 };
    } else noEvtStreak = 0;
    if ((i + 1) % 1000 === 0) {
      console.log(`  ${appName}: ${i + 1}/${inputs} form=` +
        (seg.palm.activeForm && seg.palm.activeForm.id) +
        ' restarts=' + result.restartCount +
        ' traps=' + Object.keys(result.unimplementedTraps).length +
        ' appErrKinds=' + Object.keys(result.appErrors).length +
        ' errDisplay=' + result.errDisplayCount +
        ' elapsed=' + Math.round((Date.now() - t0) / 1000) + 's');
      if ((i + 1) % 10000 === 0) save();
    }
    if (seg.cpu.error) {
      result.cpuFault = { atInput: i, message: String(seg.cpu.error) };
      result.stoppedReason = 'cpu fault';
      running = false;
    } else if (seg.cpu.halted && !seg.palm.appExited) {
      result.halt = { atInput: i };
      result.stoppedReason = 'halt';
      running = false;
    } else if (result.datebookDbLimitReached) {
      running = false; // complete; do not relaunch into the limit
    } else if (seg.palm.appExited) {
      noEvtStreak = 0;
      running = handleExit(i);
      if (running && checkDatebookDbLimit(result, seg.palm, i))
        running = false;
    }
  }

  collect(result.inputsCompleted ? result.inputsCompleted - 1 : 'boot');
  result.finalForm = seg.palm.activeForm ? seg.palm.activeForm.id : null;

  // Dump every data database as a .pdb image + snapshot JSON.
  const usedNames = new Set();
  for (const db of seg.palm.databases) {
    const recs = db.records || [];
    result.databases[db.name] = {
      type: fourccStr(db.type), creator: fourccStr(db.creator),
      resourceDb: !!db.resourceDb, prcBacked: !!db.prc,
      prefsDb: !!db._prefsDb, fileBacked: !!db.fileBacked,
      records: db.records ? recs.length : null,
      deleted: db.records ? recs.filter(r2 => r2.attr & 0x80).length : null,
      dirty: db.records ? recs.filter(r2 => r2.attr & 0x40).length : null,
    };
    if (db.prc || db._prefsDb || db.fileBacked) continue;
    if (fourccStr(db.creator) === 'psys') continue; // system DBs (e.g. System MIDI Sounds) are not PIM data
    const bytes = seg.palm._dbImageBytes(db);
    let fname = String(db.name).replace(/[^\w.-]+/g, '_') + '.pdb';
    if (usedNames.has(fname)) fname = appName + '-' + fname;
    usedNames.add(fname);
    const fpath = path.join(dbdir, fname);
    fs.writeFileSync(fpath, bytes);
    let verify = null;
    try {
      const parsed = parseDbImage(new Uint8Array(bytes));
      verify = {
        pdb: !!parsed.pdb,
        name: parsed.name, type: parsed.type, creator: parsed.creator,
        records: parsed.records ? parsed.records.length : null,
        resources: parsed.resources ? parsed.resources.length : null,
      };
    } catch (e) { verify = { error: String(e && e.message || e) }; }
    result.pdbFiles.push({
      dbName: db.name, file: fpath, bytes: bytes.length,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      records: db.records ? recs.length : null,
      deleted: db.records ? recs.filter(r2 => r2.attr & 0x80).length : null,
      verify,
    });
  }
  const snapPath = out.replace(/-results\.json$/, '-snapshot.json');
  fs.writeFileSync(snapPath, JSON.stringify(seg.palm.exportDataDbs()));
  result.snapshotFile = snapPath;

  result.clean = !result.cpuFault && !result.halt && !result.hang &&
    result.abnormalExits.length === 0 &&
    Object.keys(result.unimplementedTraps).length === 0 &&
    Object.keys(result.appErrors).length === 0 &&
    Object.keys(result.otherErrors).length === 0 &&
    monkeyRunCompleted(result, inputs);
  result.completed = monkeyRunCompleted(result, inputs);
  if (result.completed && !result.completionReason)
    result.completionReason = 'planned-inputs';
  save();
  fs.closeSync(inputFd);
  console.log(`${appName}: completed=${result.inputsCompleted}/${inputs}` +
    ' completionReason=' + result.completionReason +
    ' datebookDbEntries=' + result.datebookDbEntries +
    ` clean=${result.clean}` +
    ' restarts=' + result.restartCount + ' plainExitRestarts=' + result.plainExitRestarts +
    ' cpuFault=' + JSON.stringify(result.cpuFault) +
    ' halt=' + JSON.stringify(result.halt) +
    ' hang=' + JSON.stringify(result.hang) +
    ' abnormalExits=' + JSON.stringify(result.abnormalExits.map(e => ({ atInput: e.atInput, exitCode: e.exitCode }))) +
    ' stoppedReason=' + JSON.stringify(result.stoppedReason) +
    ' traps=' + JSON.stringify(result.unimplementedTraps) +
    ' appErrors=' + JSON.stringify(result.appErrors) +
    ' otherErrors=' + JSON.stringify(result.otherErrors) +
    ' errDisplayCount=' + result.errDisplayCount +
    ' finalForm=' + result.finalForm +
    ' databases=' + JSON.stringify(result.databases) +
    ' pdbFiles=' + JSON.stringify(result.pdbFiles));
  console.log('results written to ' + out + ' (' + report.elapsedSec + 's)');
}
if (require.main === module) main();
module.exports = { mulberry32, BUNDLED };
