'use strict';
/*
 * §4-191: completion of the Date2 portion of the §4-190 PIM monkey
 * test (10000 random inputs). In §4-190 Date2 stopped after input
 * #160 because it issued a SysUIAppSwitch to itself with launch
 * command 2 (sysAppLaunchCmdGoTo) and then exited normally; the
 * §4-190 driver did not service palm.launchRequest.
 *
 * Input generation is identical to test/monkey-pim-10000.js:
 * mulberry32, seed 0xc11edd (0xC0FFEE + appIndex 1 * 7919), tap 60%
 * (30% of taps aimed at a form object) / key 25% / drag 10% /
 * long-press 5%, 120k CPU steps per input, 3M steps after launch,
 * nine bundled apps installed, virtual clock, 0-based input indices.
 *
 * Changed points (driver only; no Parm OS code is modified):
 * - palm.launchRequest is serviced: when Date2 exits with a launch
 *   request to itself, a fresh CPU/PalmOS pair is created and Date2
 *   is relaunched with the requested launch command. Since §4-196
 *   Parm's launchRequest itself carries a cmdPBP snapshot, and the
 *   driver passes that request to launchApp exactly as the host
 *   page does; launchApp materializes the block in the new heap and
 *   remaps a GoToParams dbID by database identity. The trap-call
 *   capture below remains only as diagnostic reporting.
 * - Databases and app preferences are retained across the restart
 *   through exportDataDbs()/importDataDbs() (JSON round-tripped,
 *   as the host page's localStorage persistence does), and the
 *   system-preferences bytes are carried over. Everything else
 *   (CPU, heap, features, forms, event queue) starts fresh, as in
 *   the host page's startApp(). The error log is aggregated by the
 *   driver across segments instead of being imported.
 * - After each relaunch the driver runs the same 3M boot steps as
 *   the initial launch before feeding the next input.
 * - A plain exit (exitCode 0, no launch request) also relaunches
 *   Date2 normally so the input stream can continue; it is recorded
 *   separately. A non-zero exit code, a CPU fault, a halt, or a
 *   launch request to a different app stops the run.
 *
 * Usage: node test/monkey-date2-10000-relaunch.js [--inputs N]
 *        [--out path.json]
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp, parsePrc } = require('../prcloader.js');
const { DATEBOOK_DB_ENTRY_LIMIT, checkDatebookDbLimit,
  monkeyRunCompleted } = require('./monkey-datebook-limit.js');

const PEN = 0xFF0000;
const REAL = path.join(__dirname, '../bundleApp');
const SYS = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));

// Bundled apps in build.js EMBEDDED_APPS order (index = app number),
// identical to test/monkey-pim-10000.js.
const BUNDLED = [
  ['Launcher', path.join(__dirname, '../bundleApp/Launcher.prc')],
  ['Date2', path.join(REAL, 'Datebook.prc')],
  ['Memo2', path.join(REAL, 'MemoPad.prc')],
  ['Todo2', path.join(REAL, 'ToDo.prc')],
  ['Address2', path.join(REAL, 'AddressBook.prc')],
  ['Snakey', path.join(REAL, 'Snakey.prc')],
  ['Prefs', path.join(__dirname, '../bundleApp/Preferences.prc')],
  ['AmidaDeGoColor', path.join(__dirname, '../bundleApp/AmidaDeGoColor.prc')],
  ['JDocReaderJ', path.join(__dirname, '../bundleApp/JDocReaderJ.prc')],
];
const APP_INDEX = 1; // Date2
const SEED = (0xC0FFEE + APP_INDEX * 7919) >>> 0;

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

const KNOWN_TRAP_NAMES = {
  0xA31B: 'ImcWriteQuotedPrintable',
  0xA31C: 'ImcWriteNoSemicolon', // CoreTraps.h trap 796
  0xA030: 'MemHandleDataStorage',
};

const KEY_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,!?-/';
const KEY_SPECIALS = [8, 10, 9, 0x0B, 0x0C, 0x1C, 0x1D, 0x1E, 0x1F]; // BS LF TAB PgUp PgDn arrows

const fourccNum = (s) =>
  (((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) |
    (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0);
const fourccStr = (n) => String.fromCharCode(
  (n >>> 24) & 0xFF, (n >>> 16) & 0xFF, (n >>> 8) & 0xFF, n & 0xFF);

function decodeGoTo(bytes) {
  if (!bytes || bytes.length < 18) return null;
  const u16 = (o) => (bytes[o] << 8) | bytes[o + 1];
  const u32 = (o) => (((bytes[o] << 24) | (bytes[o + 1] << 16) |
    (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0);
  // GoToParamsType (SDK Reference, Application Startup and Stop):
  // Int16 searchStrLen; UInt16 dbCardNo; LocalID dbID;
  // UInt16 recordNum; UInt16 matchPos; UInt16 matchFieldNum;
  // UInt32 matchCustom.
  return {
    searchStrLen: u16(0) >= 0x8000 ? u16(0) - 0x10000 : u16(0),
    dbCardNo: u16(2),
    dbID: u32(4),
    recordNum: u16(8),
    matchPos: u16(10),
    matchFieldNum: u16(12),
    matchCustom: u32(14),
  };
}

function main() {
  const args = process.argv.slice(2);
  let inputs = 10000;
  let out = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--inputs') inputs = parseInt(args[++i], 10);
    else if (args[i] === '--out') out = args[++i];
  }
  if (!out) {
    const hidden = path.join(process.env.HOME,
      'workspace/goals/neiro-os-3-5-palm-emulator/hidden_files');
    out = fs.existsSync(hidden)
      ? path.join(hidden, 'monkey-date2-10000-relaunch-results.json')
      : path.join(__dirname, 'monkey-date2-10000-relaunch-results.json');
  }
  const installed = BUNDLED.map(([, f]) => new Uint8Array(fs.readFileSync(f)));
  const dateBytes = installed[APP_INDEX];
  const dateCreator = fourccNum(parsePrc(dateBytes).creator);

  const rng = mulberry32(SEED);
  let vnow = 0;

  const result = {
    app: 'Date2', appIndex: APP_INDEX, seed: '0x' + SEED.toString(16),
    inputsPlanned: inputs, inputsCompleted: 0,
    cpuFault: null, halt: null, hang: null,
    exits: [], restarts: [], restartCount: 0, plainExitRestarts: 0,
    abnormalExits: [], stoppedReason: null,
    unimplementedTraps: {}, appErrors: {}, otherErrors: {},
    errDisplayCount: 0,
    suspendedEndInputs: 0, finalForm: null, databases: {},
    completed: false, completionReason: null,
    datebookDbEntryLimit: DATEBOOK_DB_ENTRY_LIMIT,
    datebookDbEntries: null, datebookDbLimitReached: false,
    datebookDbLimitReachedAtInput: null,
    inputStream: [],
  };
  // Aggregate counts carried across segments (fresh PalmOS per segment
  // resets trapLog/errorLog).
  const trapBase = new Map(); // trap word -> count from finished segments
  const errBase = new Map();  // kind|detail -> count from finished segments

  let seg = null; // { cpu, palm, evtReturns, lastLaunchCall }
  function collect(atInput) {
    const counts = new Map();
    for (const t of seg.palm.trapLog) counts.set(t.trap, (counts.get(t.trap) || 0) + 1);
    for (const [word, count] of counts) {
      const key = '$' + word.toString(16).toUpperCase();
      const rec = result.unimplementedTraps[key] ||
        (result.unimplementedTraps[key] = {
          trap: key, name: KNOWN_TRAP_NAMES[word] || trapName(word),
          count: 0, firstInput: atInput,
        });
      rec.count = (trapBase.get(word) || 0) + count;
    }
    for (const e of seg.palm.errorLog) {
      if (e.kind === 'trap') continue; // covered above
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
    for (const t of seg.palm.trapLog) {
      trapBase.set(t.trap, (trapBase.get(t.trap) || 0) + 1);
    }
    for (const e of seg.palm.errorLog) {
      if (e.kind === 'trap') continue;
      const key = e.kind + '|' + e.detail;
      errBase.set(key, (errBase.get(key) || 0) + e.count);
    }
  }

  function run(n) {
    const { cpu, palm } = seg;
    for (let i = 0; i < n && !cpu.error && !palm.appExited; i++) {
      try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
      if ((i & 8191) === 0) vnow += 5;
    }
  }
  function setPen(x, y, down) {
    seg.cpu.mem[PEN] = down ? 1 : 0;
    seg.cpu.w16(PEN + 2, x); seg.cpu.w16(PEN + 4, y);
  }

  // Start a fresh CPU/PalmOS segment and launch Date2. `carry` is
  // null for the initial launch; for a relaunch it holds the DB
  // snapshot, system prefs, launch cmd, and the captured cmdPBP.
  function startSegment(carry) {
    const cpu = new CPU68K();
    const palm = new PalmOS(cpu);
    palm.nowFn = () => vnow;
    seg = { cpu, palm, evtReturns: 0, lastLaunchCall: null };

    const origEvt = palm.traps[0xA11D];
    palm.traps[0xA11D] = (os) => { origEvt(os); if (!cpu.suspended) seg.evtReturns++; };

    // Capture launch-request calls for diagnostics before the trap
    // handler runs. Relaunch itself uses palm.launchRequest.
    const capture = (trap, cmd, cmdPBP, dbID, flags) => {
      let pbpBytes = null;
      if (cmdPBP) {
        let size = palm.heap.logicalSizeOf(cmdPBP);
        if (!size) size = cmd === 2 ? 18 : 64;
        size = Math.min(size, 4096);
        pbpBytes = Array.from(cpu.mem.subarray(cmdPBP, cmdPBP + size));
      }
      const targetDb = palm.databases.find(d => d.localId === (dbID >>> 0));
      seg.lastLaunchCall = {
        trap: '$' + trap.toString(16).toUpperCase(),
        trapName: trap === 0xA08E ? 'SysAppLaunch' : 'SysUIAppSwitch',
        cardNo: palm.a16(0), dbID: dbID >>> 0, cmd, cmdPBP,
        launchFlags: flags === undefined ? null : flags,
        callPc: cpu.pc >>> 0,
        targetName: targetDb ? targetDb.name : null,
        targetCreator: targetDb ? fourccStr(targetDb.creator) : null,
        pbpBytes,
        goTo: cmd === 2 ? decodeGoTo(pbpBytes) : null,
      };
      if (seg.lastLaunchCall.goTo) {
        const gdb = palm.databases.find(
          d => d.localId === seg.lastLaunchCall.goTo.dbID);
        seg.lastLaunchCall.goToDb = gdb
          ? { name: gdb.name, type: fourccStr(gdb.type), creator: fourccStr(gdb.creator) }
          : null;
      }
    };
    for (const trap of [0xA0A7, 0xA0AF]) {
      const orig = palm.traps[trap];
      palm.traps[trap] = (os) => {
        capture(trap, os.a16(6), os.a32(8), os.a32(2));
        orig(os);
      };
    }
    {
      const orig = palm.traps[0xA08E];
      palm.traps[0xA08E] = (os) => {
        capture(0xA08E, os.a16(8), os.a32(10), os.a32(2), os.a16(6));
        orig(os);
      };
    }

    if (carry) {
      palm.importDataDbs(carry.snapshot);
      if (carry.sysPrefs) palm.setSysPrefsBytes(carry.sysPrefs);
    }
    launchApp(cpu, palm, dateBytes,
      { systemBytes: SYS, installedApps: installed,
        launchRequest: carry ? carry.launchRequest : null });
    if (carry && palm.launchCmdPBP) {
      carry.cmdPBPAddr = palm.launchCmdPBP;
      if (carry.cmd === 2) carry.remappedGoToDbID = cpu.r32(palm.launchCmdPBP + 4);
    }
    run(3000000);
  }

  // Service an exit of the current segment. Returns true if a fresh
  // segment is running and inputs may continue.
  function handleExit(atInput) {
    const { cpu, palm } = seg;
    collect(atInput);
    const req = palm.launchRequest
      ? {
          creator: fourccStr(palm.launchRequest.creator),
          name: palm.launchRequest.name,
          dbID: palm.launchRequest.dbID,
          cmd: palm.launchRequest.cmd,
        }
      : null;
    const call = seg.lastLaunchCall;
    const exitRec = {
      atInput, exitCode: palm.exitCode, launchRequest: req,
      launchCall: call
        ? { ...call, pbpBytes: call.pbpBytes ? call.pbpBytes.slice(0, 64) : null }
        : null,
      formBeforeInput: seg.formBeforeInput !== undefined ? seg.formBeforeInput : null,
      formAtExit: palm.activeForm ? palm.activeForm.id : null,
    };
    result.exits.push(exitRec);
    if (palm.exitCode !== 0) {
      result.abnormalExits.push(exitRec);
      result.stoppedReason = 'abnormal exit code ' + palm.exitCode;
      return false;
    }
    if (req && palm.launchRequest.creator !== dateCreator) {
      result.stoppedReason = 'launch request to a different app: ' +
        req.creator + ' (' + req.name + ')';
      return false;
    }
    if (atInput >= inputs - 1) return false; // stream finished; no relaunch needed

    const carry = {
      snapshot: JSON.parse(JSON.stringify(palm.exportDataDbs())),
      sysPrefs: palm.sysPrefsBytes ? palm.sysPrefsBytes() : null,
      cmd: req ? req.cmd : 0,
      launchRequest: req ? palm.launchRequest : null,
      goToDb: req && call ? call.goToDb : null,
    };
    const dbBefore = {};
    for (const d of palm.databases) {
      if (d.records && d.records.length) dbBefore[d.name] = d.records.length;
    }
    finalizeSegmentCounts();
    startSegment(carry);
    result.restartCount++;
    if (!req) result.plainExitRestarts++;
    const restartRec = {
      afterInput: atInput,
      kind: req ? 'launchRequest' : 'plainExit',
      cmd: carry.cmd,
      goTo: call ? call.goTo : null,
      goToDb: carry.goToDb,
      remappedGoToDbID: carry.remappedGoToDbID !== undefined
        ? carry.remappedGoToDbID : null,
      databasesBefore: dbBefore,
      formAfterBoot: seg.palm.activeForm ? seg.palm.activeForm.id : null,
      exitedDuringBoot: !!seg.palm.appExited,
      cpuFaultDuringBoot: seg.cpu.error ? String(seg.cpu.error) : null,
    };
    result.restarts.push(restartRec);
    console.log('  restart #' + result.restartCount + ' after input #' + atInput +
      ' kind=' + restartRec.kind + ' cmd=' + carry.cmd +
      (restartRec.goTo ? ' goTo=' + JSON.stringify(restartRec.goTo) : '') +
      ' formAfterBoot=' + restartRec.formAfterBoot);
    collect(atInput);
    if (seg.cpu.error) {
      result.cpuFault = { atInput, message: String(seg.cpu.error), phase: 'relaunch boot' };
      result.stoppedReason = 'cpu fault during relaunch boot';
      return false;
    }
    if (seg.palm.appExited) {
      // Chained launch request during boot: service it the same way.
      if (result.restartCount > inputs + 100) {
        result.stoppedReason = 'restart loop';
        return false;
      }
      return handleExit(atInput);
    }
    return true;
  }

  const report = {
    section: '4-191',
    instruction: '基本PIMについてはモンキーテストを10000回実施して',
    startedAt: new Date().toISOString(),
    conditions: {
      inputsPerApp: inputs, stepsPerInput: 120000, bootSteps: 3000000,
      prng: 'mulberry32', seedFormula: '0xC0FFEE + appIndex*7919',
      mix: 'tap 60% (30% object-aimed) / key 25% / drag 10% / long-press 5%',
      appIndexBasis: 'build.js EMBEDDED_APPS order',
      initialData: 'fresh PalmOS, no imported databases, 9 bundled apps installed',
      inputIndexBase: 0,
      completionRule: 'DatebookDB total entries (live + deleted) reaching ' +
        DATEBOOK_DB_ENTRY_LIMIT + ' completes the run',
      changedFromSection4190: [
        'launchRequest serviced by the driver: fresh CPU/PalmOS, Date2 relaunched through launchApp with Parm launchRequest cmd/cmdPBP snapshot (GoToParams dbID remapped to the imported DB LocalID)',
        'databases/app prefs retained via exportDataDbs/importDataDbs (JSON round-trip); system prefs bytes carried; CPU/heap/features/forms/event queue fresh',
        '3M boot steps after each relaunch before the next input',
        'plain exitCode-0 exit without launchRequest also relaunches Date2 normally (recorded separately); non-zero exit / fault / halt / switch to another app stops the run',
      ],
    },
    results: [result],
  };
  const save = () => {
    report.elapsedSec = Math.round((Date.now() - t0) / 1000);
    fs.writeFileSync(out, JSON.stringify(report, null, 1));
  };
  const t0 = Date.now();

  console.log('Date2 (appIndex ' + APP_INDEX + ', seed 0x' +
    SEED.toString(16) + '): ' + inputs + ' inputs with relaunch handling...');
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
        if (seg.palm.alert && seg.palm.alert.buttons) {
          for (const b of seg.palm.alert.buttons) targets.push({ x: b.x, y: b.y, w: b.w, h: b.h });
        }
        if (seg.palm.activeForm && seg.palm.activeForm.objects) {
          for (const o of seg.palm.activeForm.objects) {
            if (o.bounds && o.bounds.w > 0 && o.bounds.h > 0) targets.push(o.bounds);
          }
        }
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
    result.inputStream.push(input);
    result.inputsCompleted = i + 1;
    collect(i);
    // DatebookDB total entries reaching 32,768 completes the run
    // (Date Book Int16 limit; user instruction 2026-12-15).
    checkDatebookDbLimit(result, seg.palm, i);
    if (seg.cpu.suspended) result.suspendedEndInputs++;
    if (!seg.cpu.suspended && seg.evtReturns === 0 &&
        !seg.palm.appExited && !seg.cpu.error) {
      noEvtStreak++;
      if (noEvtStreak >= 10 && !result.hang) {
        result.hang = { atInput: i, streakStart: i - 9 };
      }
    } else noEvtStreak = 0;
    if ((i + 1) % 100 === 0) {
      console.log('  Date2: ' + (i + 1) + '/' + inputs + ' inputs, form=' +
        (seg.palm.activeForm && seg.palm.activeForm.id) +
        ' restarts=' + result.restartCount +
        ' traps=' + Object.keys(result.unimplementedTraps).length +
        ' appErrs=' + Object.keys(result.appErrors).length);
      save();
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
      if (!running && i >= inputs - 1 && !result.stoppedReason) {
        // Exit on the final input: stream is complete.
      }
    }
  }

  collect(result.inputsCompleted ? result.inputsCompleted - 1 : 'boot');
  result.finalForm = seg.palm.activeForm ? seg.palm.activeForm.id : null;
  for (const d of seg.palm.databases) {
    result.databases[d.name] = {
      records: d.records ? d.records.length : null,
      deleted: d.records ? d.records.filter(r2 => r2.attr & 0x80).length : null,
    };
  }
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
  console.log('Date2: completed=' + result.inputsCompleted + '/' + inputs +
    ' completionReason=' + result.completionReason +
    ' datebookDbEntries=' + result.datebookDbEntries +
    ' clean=' + result.clean +
    ' restarts=' + result.restartCount +
    ' plainExitRestarts=' + result.plainExitRestarts +
    ' cpuFault=' + JSON.stringify(result.cpuFault) +
    ' halt=' + JSON.stringify(result.halt) +
    ' hang=' + JSON.stringify(result.hang) +
    ' abnormalExits=' + JSON.stringify(result.abnormalExits.map(e => ({
      atInput: e.atInput, exitCode: e.exitCode }))) +
    ' stoppedReason=' + JSON.stringify(result.stoppedReason) +
    ' traps=' + JSON.stringify(result.unimplementedTraps) +
    ' appErrors=' + JSON.stringify(result.appErrors) +
    ' otherErrors=' + JSON.stringify(result.otherErrors) +
    ' errDisplayCount=' + result.errDisplayCount +
    ' finalForm=' + result.finalForm +
    ' databases=' + JSON.stringify(result.databases));
  console.log('results written to ' + out + ' (' + report.elapsedSec + 's)');
}

if (require.main === module) main();
module.exports = { mulberry32, decodeGoTo };
