'use strict';
/*
 * §4-190: monkey test for the four bundled PIM apps
 * (Address2 / Date2 / Todo2 / Memo2), 10000 random inputs each.
 * Derived from the ToDo 121 (§4-185) 1000-input driver.
 *
 * Conditions follow the §4-178 monkey test: mulberry32 PRNG,
 * seed = 0xC0FFEE + appIndex*7919, tap 60% (30% of taps aimed at a
 * form object) / key 25% / drag 10% / long-press 5%, 120k CPU steps
 * per input, 3M steps after launch. App indices follow the
 * EMBEDDED_APPS order in build.js (Launcher 0, Datebook 1,
 * Memo Pad 2, To Do List 3, Address Book 4, ...), the bundled-app
 * numbering the §4-178 run used. The §4-178 driver itself was lost
 * with /tmp, so this is a reconstruction: the exact key set and
 * drag segmentation are this driver's, and every executed input is
 * recorded in the results JSON so a finding can be replayed.
 *
 * Environment: fresh PalmOS (no imported databases -- each app
 * creates its own), the nine bundled apps registered as installed,
 * System.prc resources, virtual clock for the wait machinery
 * (5 ms per 8192 steps). Input indices are 0-based.
 *
 * Collected per app: CPU faults, halts, hangs (not suspended and no
 * EvtGetEvent return for 10 consecutive inputs, as in §4-178),
 * unimplemented traps (number/name/count/first input), app-reported
 * errors (ErrDisplay, errorLog kind 'app'), other error-log kinds,
 * exit code / launch request, and whether all inputs completed.
 *
 * Usage: node test/monkey-pim-10000.js [--inputs N] [--apps a,b]
 *        [--out path.json]
 * Default output: the goal's hidden_files directory (permanent),
 * falling back to this directory.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { DATEBOOK_DB_ENTRY_LIMIT, checkDatebookDbLimit,
  monkeyRunCompleted } = require('./monkey-datebook-limit.js');

const PEN = 0xFF0000;
const REAL = path.join(__dirname, '../bundleApp');
const SYS = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));

// Bundled apps in build.js EMBEDDED_APPS order (index = app number).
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
const PIM = ['Address2', 'Date2', 'Todo2', 'Memo2'];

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

// Trap names verified against CoreTraps.h that parmos.js's trapName
// table does not carry yet (naming only; the trap stays unimplemented).
const KNOWN_TRAP_NAMES = {
  0xA31B: 'ImcWriteQuotedPrintable',
  0xA31C: 'ImcWriteNoSemicolon', // CoreTraps.h trap 796
};

const KEY_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,!?-/';
const KEY_SPECIALS = [8, 10, 9, 0x0B, 0x0C, 0x1C, 0x1D, 0x1E, 0x1F]; // BS LF TAB PgUp PgDn arrows

function runApp(name, appIndex, prcBytes, installed, inputs, hooks) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  let vnow = 0;
  palm.nowFn = () => vnow;
  const seed = (0xC0FFEE + appIndex * 7919) >>> 0;
  const rng = mulberry32(seed);

  let evtReturns = 0;
  const origEvt = palm.traps[0xA11D];
  palm.traps[0xA11D] = (os) => { origEvt(os); if (!cpu.suspended) evtReturns++; };

  const run = (n) => {
    for (let i = 0; i < n && !cpu.error && !palm.appExited; i++) {
      try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
      if ((i & 8191) === 0) vnow += 5;
    }
  };
  const setPen = (x, y, down) => {
    cpu.mem[PEN] = down ? 1 : 0;
    cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  };

  const result = {
    app: name, appIndex, seed: '0x' + seed.toString(16),
    inputsPlanned: inputs, inputsCompleted: 0,
    cpuFault: null, halt: null, hang: null, exited: null,
    unimplementedTraps: {}, appErrors: {}, otherErrors: {},
    suspendedEndInputs: 0, finalForm: null, databases: {},
    completed: false, completionReason: null,
    datebookDbEntryLimit: DATEBOOK_DB_ENTRY_LIMIT,
    datebookDbEntries: null, datebookDbLimitReached: false,
    datebookDbLimitReachedAtInput: null,
    inputStream: [],
  };
  const trapSeen = new Map(); // trap word -> count already recorded
  const errSeen = new Map();  // kind|detail -> count already recorded
  function collect(atInput) {
    for (const t of palm.trapLog) {
      const prev = trapSeen.get(t.trap) || 0;
      // trapLog is append-only; count occurrences beyond prev by scan
      trapSeen.set(t.trap, prev); // placeholder, real count below
    }
    const counts = new Map();
    for (const t of palm.trapLog) counts.set(t.trap, (counts.get(t.trap) || 0) + 1);
    for (const [word, count] of counts) {
      const key = '$' + word.toString(16).toUpperCase();
      const rec = result.unimplementedTraps[key] ||
        (result.unimplementedTraps[key] = { trap: key, name: KNOWN_TRAP_NAMES[word] || trapName(word), count: 0, firstInput: atInput });
      rec.count = count;
    }
    for (const e of palm.errorLog) {
      if (e.kind === 'trap') continue; // covered above
      const bucket = e.kind === 'app' ? result.appErrors : result.otherErrors;
      const key = e.kind + '|' + e.detail;
      const rec = bucket[key] ||
        (bucket[key] = { kind: e.kind, detail: e.detail, count: 0, firstInput: atInput });
      rec.count = e.count;
    }
  }

  launchApp(cpu, palm, prcBytes, { systemBytes: SYS, installedApps: installed });
  run(3000000);
  collect('boot');
  checkDatebookDbLimit(result, palm, 'boot');
  if (cpu.error) result.cpuFault = { atInput: 'boot', message: String(cpu.error) };
  if (palm.appExited) {
    result.exited = { atInput: 'boot', exitCode: palm.exitCode, launchRequest: palm.launchRequest };
  }

  let noEvtStreak = 0;
  for (let i = 0; i < inputs && !cpu.error && !palm.appExited &&
       !result.datebookDbLimitReached; i++) {
    evtReturns = 0;
    const r = rng();
    let input;
    if (r < 0.60) {
      // tap; 30% aimed at a form object (or alert button)
      let x, y, aimed = false;
      if (rng() < 0.30) {
        const targets = [];
        if (palm.alert && palm.alert.buttons) {
          for (const b of palm.alert.buttons) targets.push({ x: b.x, y: b.y, w: b.w, h: b.h });
        }
        if (palm.activeForm && palm.activeForm.objects) {
          for (const o of palm.activeForm.objects) {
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
      palm.queueKey(chr);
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
    if (hooks && hooks.afterInput) hooks.afterInput(i, palm, cpu, input);
    // DatebookDB total entries reaching 32,768 completes this
    // app's run (Date Book Int16 limit; user instruction
    // 2026-12-15), instead of mass-producing app errors.
    checkDatebookDbLimit(result, palm, i);
    if (cpu.suspended) result.suspendedEndInputs++;
    if (!cpu.suspended && evtReturns === 0 && !palm.appExited && !cpu.error) {
      noEvtStreak++;
      if (noEvtStreak >= 10 && !result.hang) {
        result.hang = { atInput: i, streakStart: i - 9 };
      }
    } else noEvtStreak = 0;
    if ((i + 1) % 100 === 0) {
      console.log(`  ${name}: ${i + 1}/${inputs} inputs, form=` +
        (palm.activeForm && palm.activeForm.id) +
        ' traps=' + Object.keys(result.unimplementedTraps).length +
        ' appErrs=' + Object.keys(result.appErrors).length);
    }
  }
  collect(result.inputsCompleted ? result.inputsCompleted - 1 : 'boot');
  if (cpu.error && !result.cpuFault) {
    result.cpuFault = { atInput: result.inputsCompleted - 1, message: String(cpu.error) };
  }
  if (cpu.halted && !palm.appExited && !cpu.error) {
    result.halt = { atInput: result.inputsCompleted - 1 };
  }
  if (palm.appExited && !result.exited) {
    result.exited = {
      atInput: result.inputsCompleted - 1,
      exitCode: palm.exitCode,
      launchRequest: palm.launchRequest,
    };
  }
  result.finalForm = palm.activeForm ? palm.activeForm.id : null;
  for (const d of palm.databases) {
    result.databases[d.name] = {
      records: d.records ? d.records.length : null,
      deleted: d.records ? d.records.filter(r2 => r2.attr & 0x80).length : null,
    };
  }
  result.clean = !result.cpuFault && !result.halt && !result.hang &&
    Object.keys(result.unimplementedTraps).length === 0 &&
    Object.keys(result.appErrors).length === 0 &&
    Object.keys(result.otherErrors).length === 0 &&
    monkeyRunCompleted(result, inputs);
  result.completed = monkeyRunCompleted(result, inputs);
  if (result.completed && !result.completionReason)
    result.completionReason = 'planned-inputs';
  return result;
}

function main() {
  const args = process.argv.slice(2);
  let inputs = 10000;
  let apps = PIM;
  let out = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--inputs') inputs = parseInt(args[++i], 10);
    else if (args[i] === '--apps') apps = args[++i].split(',');
    else if (args[i] === '--out') out = args[++i];
  }
  if (!out) {
    const hidden = path.join(process.env.HOME,
      'workspace/goals/neiro-os-3-5-palm-emulator/hidden_files');
    out = fs.existsSync(hidden)
      ? path.join(hidden, 'monkey-pim-10000-results.json')
      : path.join(__dirname, 'monkey-pim-10000-results.json');
  }
  const installed = BUNDLED.map(([, f]) => new Uint8Array(fs.readFileSync(f)));
  const report = {
    section: '4-190', instruction: '基本PIMについてはモンキーテストを10000回実施して',
    startedAt: new Date().toISOString(),
    conditions: {
      inputsPerApp: inputs, stepsPerInput: 120000, bootSteps: 3000000,
      prng: 'mulberry32', seedFormula: '0xC0FFEE + appIndex*7919',
      mix: 'tap 60% (30% object-aimed) / key 25% / drag 10% / long-press 5%',
      appIndexBasis: 'build.js EMBEDDED_APPS order',
      initialData: 'fresh PalmOS, no imported databases, 9 bundled apps installed',
      inputIndexBase: 0,
      completionRule: 'DatebookDB total entries (live + deleted) reaching ' +
        DATEBOOK_DB_ENTRY_LIMIT + ' completes that app run',
    },
    results: [],
  };
  const t0 = Date.now();
  for (const name of apps) {
    const appIndex = BUNDLED.findIndex(([n]) => n === name);
    if (appIndex < 0) { console.error('unknown app ' + name); process.exit(2); }
    console.log(`${name} (appIndex ${appIndex}): ${inputs} inputs...`);
    const res = runApp(name, appIndex, installed[appIndex], installed, inputs);
    report.results.push(res);
    report.elapsedSec = Math.round((Date.now() - t0) / 1000);
    fs.writeFileSync(out, JSON.stringify(report, null, 1));
    console.log(`${name}: completed=${res.inputsCompleted}/${inputs}` +
      ' completionReason=' + res.completionReason +
      ' datebookDbEntries=' + res.datebookDbEntries +
      ` clean=${res.clean}` +
      ' cpuFault=' + JSON.stringify(res.cpuFault) +
      ' halt=' + JSON.stringify(res.halt) +
      ' hang=' + JSON.stringify(res.hang) +
      ' exited=' + JSON.stringify(res.exited) +
      ' traps=' + JSON.stringify(res.unimplementedTraps) +
      ' appErrors=' + JSON.stringify(res.appErrors) +
      ' otherErrors=' + JSON.stringify(res.otherErrors));
  }
  console.log('results written to ' + out + ' (' + report.elapsedSec + 's)');
}

if (require.main === module) main();
module.exports = { runApp, BUNDLED, PIM, mulberry32 };
