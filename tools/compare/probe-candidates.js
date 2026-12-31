'use strict';
/*
 * 300-input probe （予備確認） for uploaded-zip candidates
 * (2026-12-25). For each candidate from the ledger queue:
 * fresh Parm session, basic 4 PIM apps launch first (creating
 * the PIM databases), then the candidate launches with its
 * same-Creator linked data installed together; DAs launch via
 * DA Launcher (command-bar button -> DA list -> row), never
 * standalone. Then 300 seeded random inputs (taps / keys /
 * drags) run and errors, unimplemented traps, CPU faults,
 * halts, app exits and suspected hangs (inputs with no
 * EvtGetEvent return) are recorded per app.
 *
 * Verdicts: 'pass' (no error/fault/hang), 'fail' (something
 * recorded -- reference-emulator check + cause investigation
 * follow per the 2026-12-25 rule), 'exited' (app exited during
 * inputs with no error; notice text kept for classification).
 *
 *   node tools/compare/probe-candidates.js \
 *     [--ledger testapp/uploaded-candidates-20261225.json] \
 *     [--limit 24] [--offset 0] [--inputs 300] [--seed 0x1234] \
 *     [--da-limit 4] [--only file1,file2] [--shard i/n] \
 *     [--per-app-timeout-sec 60] --out <dir>
 *
 * --per-app-timeout-sec runs each candidate in a child process
 * so a candidate that never returns (dbScan, 2026-12-25: >7min
 * and growing memory) is recorded as verdict 'timeout' instead
 * of stalling the whole queue.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { CPU68K } = require(path.join(ROOT, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(ROOT, 'parmos.js'));
const { launchApp, parsePrc, parseDbImage } = require(path.join(ROOT, 'prcloader.js'));
const SYS = new Uint8Array(fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc')));
const PEN = 0xFF0000, BTN = 0xFF0006;
const PIM = [
  ['Address2', 'bundleApp/AddressBook.prc'],
  ['Date2', 'bundleApp/Datebook.prc'],
  ['Todo2', 'bundleApp/ToDo.prc'],
  ['Memo2', 'bundleApp/MemoPad.prc'],
];
const DALAUNCHER = 'bundleApp/DALauncher.prc';
const KEY_CHARS =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,!?-/';
const KEY_SPECIALS = [8, 10, 9, 0x0B, 0x0C, 0x1C, 0x1D, 0x1E, 0x1F];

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

function readBytes(rel) {
  return new Uint8Array(fs.readFileSync(path.join(ROOT, rel)));
}

// One fresh session per candidate. installed = PIM + candidate
// + linked data (+ DA Launcher for DAs).
function probeOne(entry, inputs, seed) {
  const isDa = entry.type === 'DAcc';
  const installedFiles = [
    ...PIM.map(([, f]) => f),
    ...(isDa ? [DALAUNCHER] : []),
    entry.path, ...entry.linkedData,
  ];
  const EMBEDDED = installedFiles.map(readBytes);
  const byFile = new Map(installedFiles.map((f, i) => [f, EMBEDDED[i]]));
  let cpu = null, palm = null, current = null;
  let vnow = 1766448000000;
  let evtReturns = 0;
  const drawnTexts = [];
  const errors = [];
  const rec = {
    file: entry.file, path: entry.path, dbName: entry.dbName,
    type: entry.type, creator: entry.creator, sourceZip: entry.sourceZip,
    linkedData: entry.linkedData, inputsRequested: inputs,
    verdict: null, launchError: null, daLaunch: null,
    inputsCompleted: 0, exitedAtInput: null, cpuError: null,
    halted: false, hangSuspectInputs: 0, errors: [],
    unimplemented: [], drawnTextTail: [],
  };
  function run(n) {
    for (let i = 0; i < n && cpu && !cpu.error && !cpu.halted &&
         !palm.appExited; i++) {
      if (cpu.suspended) { cpu.step(); vnow += 5; i += 8191; continue; }
      try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
      if ((i & 8191) === 0) vnow += 5;
    }
    if (palm && palm._alarmPollFrame) {
      try { palm._alarmPollFrame(); } catch (_) {}
    }
  }
  function runIdle(maxSteps, minSteps) {
    let done = 0, idle = 0;
    while (done < maxSteps && cpu && !cpu.error && !cpu.halted &&
           !palm.appExited) {
      const chunk = Math.min(50000, maxSteps - done);
      run(chunk); done += chunk;
      if (cpu.suspended && done >= (minSteps || 0)) {
        if (++idle >= 2) break;
      } else idle = 0;
    }
    return done;
  }
  function installHooks() {
    const orig = palm.traps[0xA11D];
    palm.traps[0xA11D] = (os) => { orig(os); if (!cpu.suspended) evtReturns++; };
    palm.onError = (e) => {
      if (e.kind !== 'trap')
        errors.push({ kind: e.kind, app: current,
          // Callback details are objects; String() made them
          // "[object Object]" and hid the fault kind/entry.
          detail: (typeof e.detail === 'object' && e.detail !== null
            ? JSON.stringify(e.detail) : String(e.detail || '')).slice(0, 300) });
    };
    for (const m of ['_drawText', '_drawTextColor']) {
      if (typeof palm[m] !== 'function' || palm[m]._probeHook) continue;
      const o = palm[m].bind(palm);
      const hook = (x, y, s, ...rest) => {
        if (s && String(s).trim()) {
          drawnTexts.push(String(s));
          if (drawnTexts.length > 200) drawnTexts.splice(0, drawnTexts.length - 200);
        }
        return o(x, y, s, ...rest);
      };
      hook._probeHook = true;
      palm[m] = hook;
    }
  }
  function startApp(file, label) {
    if (palm && cpu && !cpu.error && !palm.appExited && current) {
      cpu.mem[BTN] = 1; runIdle(400000, 30000); cpu.mem[BTN] = 0;
      if (!palm.appExited) runIdle(400000, 30000);
    }
    const bytes = byFile.get(file);
    let persistent = false;
    if (palm && cpu && !cpu.error) {
      try {
        const resetOpts = {
          installedPrCs: EMBEDDED.map(b => parseDbImage(b)),
          nextPrc: parsePrc(bytes), systemPrc: parsePrc(SYS),
        };
        if (palm.canResetAppSession(resetOpts).ok) {
          const reset = palm.resetAppSession(resetOpts);
          if (!reset.ok) throw new Error(reset.reasons.join(', '));
          palm._setScreenMode(8, true);
          persistent = true;
        }
      } catch (_) { persistent = false; }
    }
    if (persistent) {
      launchApp(cpu, palm, bytes,
        { systemBytes: SYS, installedApps: EMBEDDED, embeddedApps: EMBEDDED });
    } else {
      const seedDbs = palm ? palm.exportDataDbs() : null;
      const resident = palm ? palm.exportResidentState() : null;
      cpu = new CPU68K(); palm = new PalmOS(cpu, resident);
      palm.nowFn = () => vnow;
      palm._setScreenMode(8, true);
      installHooks();
      if (seedDbs) palm.importDataDbs(seedDbs);
      palm.importResidentStateBeforeLaunch();
      launchApp(cpu, palm, bytes,
        { systemBytes: SYS, installedApps: EMBEDDED, embeddedApps: EMBEDDED });
      palm.importResidentStateAfterLaunch();
    }
    current = label;
    runIdle(2500000, 200000);
  }
  function tap(x, y, budget) {
    cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
    runIdle(budget || 500000, 60000);
    cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
    runIdle(budget || 500000, 60000);
  }
  // Advance virtual time past timed UI (command-bar feedback
  // strip 0.5s, ToDo 223) and let the app run again.
  function waitVirtual(ms) {
    vnow += ms;
    if (cpu) cpu.suspended = false;
    runIdle(900000, 60000);
  }
  function modalUp() {
    // ToDo 622: every OS modal that consumes input itself, not
    // just alert/doDialog/menu/cmdBar. MathU, MobileWrite and
    // MEIRecogPad RakuHira were counted as hang suspects while
    // a FrmHelp dialog (helpDlg) was up and correctly consuming
    // taps; the same false positive applies to the selector
    // dialogs and popups below.
    return !!(palm && (palm.alert || palm.doDialog || palm.menuUI ||
      palm.helpDlg || palm.popList || palm.selDay || palm.selTime ||
      palm.selFont || palm.selSec || palm.selColor ||
      palm.phoneLookup || palm.catEdit ||
      (palm.cmdBar && palm.cmdBar.pendingAction)));
  }

  try {
    for (const [label, file] of PIM) startApp(file, label);
    errors.length = 0; // PIM setup noise is not the candidate's
    if (palm) palm.trapLog.length = 0;
    if (!isDa) {
      startApp(entry.path, entry.dbName || entry.file);
    } else {
      // DA via DA Launcher: enable it, move to Memo2, open the
      // command bar, tap the DA Launcher button, pick the row.
      startApp(DALAUNCHER, 'DALauncher');
      const running = palm.activeForm &&
        palm.activeForm.objects.find(o => o.id === 1201);
      if (running && running.bounds)
        tap(running.bounds.x + (running.bounds.w >> 1),
          running.bounds.y + (running.bounds.h >> 1), 700000);
      const daOn = (palm.notifyRegs || []).length > 0;
      startApp(PIM[3][1], 'Memo2');
      let listItems = null, row = -1, opened = false;
      if (daOn) {
        if (!palm.cmdBar || !palm.cmdBar.displayed) {
          palm.pressCommandButton(); runIdle(900000, 60000);
        }
        tap(150, 152, 900000);
        waitVirtual(700); // feedback strip expiry -> notify dispatch
        const lst = palm.activeForm &&
          palm.activeForm.objects.find(o => o.items);
        if (lst) {
          listItems = lst.items.slice();
          row = lst.items.indexOf(entry.dbName);
          if (row >= 0) {
            const listFormId = palm.activeForm.id;
            const textsBefore = drawnTexts.length;
            tap(lst.bounds.x + 27, lst.bounds.y + row * 11 + 5, 900000);
            waitVirtual(700);
            // DA forms/alerts vary by app: opened means the DA
            // list form is gone, a dialog/alert is up, or the DA
            // drew new text (some DAs open and close at once).
            opened = !!palm.doDialog || !!palm.alert ||
              !palm.activeForm || palm.activeForm.id !== listFormId ||
              drawnTexts.length > textsBefore;
          }
        }
      }
      rec.daLaunch = { daOn, listItems, row, opened,
        form: palm.activeForm ? palm.activeForm.id : null };
      current = entry.dbName || entry.file;
      if (!opened) rec.launchError = 'DAをDA Launcherから起動できず';
    }
  } catch (e) {
    rec.launchError = String(e && e.message || e);
  }
  rec.launchForm = palm && palm.activeForm ? palm.activeForm.id : null;
  rec.exitedAtLaunch = !!(palm && palm.appExited);

  const rng = mulberry32(seed);
  let noEvtStreak = 0;
  if (!rec.launchError && palm && !palm.appExited && cpu && !cpu.error) {
    for (let i = 1; i <= inputs; i++) {
      const before = evtReturns;
      const r = rng();
      try {
        if (palm.alert && palm.alert.buttons && palm.alert.buttons[0]) {
          // Dismiss a modal alert deterministically (its first
          // button); random taps otherwise spend the whole probe
          // under the alert and look like a hang.
          const b = palm.alert.buttons[0];
          rec.alertDismissals = (rec.alertDismissals || 0) + 1;
          tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 400000);
        } else if (r < 0.62) {
          tap(Math.floor(rng() * 160), Math.floor(rng() * 160), 400000);
        } else if (r < 0.82) {
          const chr = rng() < 0.8
            ? KEY_CHARS.charCodeAt(Math.floor(rng() * KEY_CHARS.length))
            : KEY_SPECIALS[Math.floor(rng() * KEY_SPECIALS.length)];
          palm.queueKey(chr); runIdle(400000, 60000);
        } else {
          const x = Math.floor(rng() * 160), y = Math.floor(rng() * 160);
          cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
          runIdle(200000, 30000);
          cpu.w16(PEN + 2, Math.max(0, Math.min(159, x + Math.floor(rng() * 61) - 30)));
          cpu.w16(PEN + 4, Math.max(0, Math.min(159, y + Math.floor(rng() * 61) - 30)));
          runIdle(200000, 30000);
          cpu.mem[PEN] = 0; runIdle(400000, 60000);
        }
      } catch (e) {
        if (!cpu.error) cpu.error = String(e && e.message || e);
      }
      rec.inputsCompleted = i;
      // A modal (alert/dialog/menu/feedback) legitimately parks
      // outside EvtGetEvent; only a non-modal no-return streak
      // is a hang suspect.
      // ToDo 635: SysTaskDelay/timed waits park outside
      // EvtGetEvent legitimately (pToolSetZapper 2s notices);
      // suspended/timedWait is not a hang suspect (monkey side
      // already excludes cpu.suspended).
      if (evtReturns === before && !palm.appExited && !cpu.error &&
          !modalUp() && !cpu.suspended &&
          !(palm.timedWait && !palm.timedWait.done)) {
        if (++noEvtStreak >= 20) rec.hangSuspectInputs++;
      } else noEvtStreak = 0;
      if (palm.appExited) { rec.exitedAtInput = i; break; }
      if (cpu.error || cpu.halted) break;
    }
  }
  rec.cpuError = cpu ? (cpu.error || null) : null;
  rec.halted = !!(cpu && cpu.halted);
  rec.errors = errors.slice(0, 20);
  rec.errorCount = errors.length;
  rec.unimplemented = palm
    ? [...new Set((palm.trapLog || []).map(t =>
        '$' + t.trap.toString(16).toUpperCase() + ' ' +
        (t.name || trapName(t.trap))))]
    : [];
  rec.drawnTextTail = drawnTexts.slice(-12);
  rec.finalForm = palm && palm.activeForm ? palm.activeForm.id : null;
  rec.modalAtEnd = modalUp();
  // Spec/notice classification from the app's own displayed
  // text: OS-version / device / library requirements are
  // specification, not Parm failures (reference check confirms).
  const text = drawnTexts.join(' ');
  const specText = /PalmOS (version )?[45]|OS ?[45](\.0)? or|System Version [45]|CLIE|only work on|required to run|greater is required|later is required/i
    .test(text);
  rec.specText = specText;
  const exited = rec.exitedAtLaunch || rec.exitedAtInput != null;
  // ToDo 635: allocation failure returned as NULL is documented
  // behaviour; apps that probe memory size (PilOth halving its
  // hash table, TK Memory Checker filling storage) handle it
  // and complete. Heap-full-only errors with all inputs done
  // and no halt/fault/hang are notice, not fail.
  const heapOnly = rec.errorCount > 0 && errors.every(e =>
    e.kind === 'fatal' && /heapFull/.test(e.detail));
  rec.heapFullOnly = heapOnly;
  if (rec.launchError || rec.cpuError || (rec.halted && !exited) ||
      (rec.errorCount > 0 && !heapOnly) || rec.unimplemented.length > 0 ||
      rec.hangSuspectInputs > 0)
    rec.verdict = 'fail';
  else if (heapOnly && !exited) rec.verdict = 'notice';
  else if (exited)
    rec.verdict = specText ? 'spec-exit' : 'exited';
  else if (rec.modalAtEnd) rec.verdict = 'notice';
  else rec.verdict = 'pass';
  return rec;
}

function parseArgs(argv) {
  const args = { limit: 24, offset: 0, inputs: 300, seed: 0x1234, daLimit: 4 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--ledger') args.ledger = argv[++i];
    else if (a === '--limit') args.limit = +argv[++i];
    else if (a === '--offset') args.offset = +argv[++i];
    else if (a === '--inputs') args.inputs = +argv[++i];
    else if (a === '--seed') args.seed = parseInt(argv[++i], 0) >>> 0;
    else if (a === '--da-limit') args.daLimit = +argv[++i];
    else if (a === '--only') args.only = argv[++i].split(',');
    else if (a === '--only-path') args.onlyPath = argv[++i];
    else if (a === '--per-app-timeout-sec') args.perAppTimeoutSec = +argv[++i];
    else if (a === '--shard') args.shard = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else throw new Error('unknown option: ' + a);
  }
  if (!args.out) throw new Error('usage: node probe-candidates.js --out <dir> [--limit n] [--offset n] [--da-limit n] [--only f,...] [--shard i/n]');
  return args;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const ledger = JSON.parse(fs.readFileSync(path.resolve(ROOT,
    args.ledger || 'testapp/uploaded-candidates-20261225.json'), 'utf8'));
  let targets;
  if (args.onlyPath) {
    const e = ledger.entries.find(x => x.path === args.onlyPath);
    if (!e) throw new Error('not in ledger: ' + args.onlyPath);
    targets = [e];
  } else if (args.only) {
    targets = args.only.map(f => {
      const e = ledger.entries.find(x => x.file === f && !x.duplicateOf);
      if (!e) throw new Error('not in ledger: ' + f);
      return e;
    });
  } else {
    const queue = ledger.entries
      .filter(e => e.probePriority != null)
      .sort((a, b) => a.probePriority - b.probePriority)
      .slice(args.offset, args.offset + args.limit);
    const das = ledger.entries
      .filter(e => e.status === 'da-untested')
      .sort((a, b) => a.file.localeCompare(b.file))
      .slice(0, args.daLimit);
    targets = [...queue, ...das];
  }
  if (args.shard) {
    const [i, n] = args.shard.split('/').map(Number);
    targets = targets.filter((_, k) => k % n === i);
  }
  fs.mkdirSync(args.out, { recursive: true });
  const suffix = args.shard ? '-shard' + args.shard.replace('/', 'of') : '';
  const outPath = path.join(args.out, 'probe-results' + suffix + '.json');
  const results = [];
  for (const [k, entry] of targets.entries()) {
    const t0 = Date.now();
    let rec;
    if (args.perAppTimeoutSec && !args.onlyPath) {
      const { spawnSync } = require('child_process');
      // Per-shard/per-entry child dir: parallel shards sharing one
      // .child/probe-results.json race and read each other's rec.
      const childOut = path.join(args.out,
        '.child' + suffix + '-' + k);
      fs.mkdirSync(childOut, { recursive: true });
      const r = spawnSync(process.execPath,
        [__filename, '--only-path', entry.path,
         ...(args.ledger ? ['--ledger', args.ledger] : []),
         '--inputs', String(args.inputs), '--seed', String(args.seed),
         '--out', childOut],
        { timeout: args.perAppTimeoutSec * 1000, encoding: 'utf8',
          maxBuffer: 16 * 1024 * 1024 });
      const childFile = path.join(childOut, 'probe-results.json');
      if (r.error && r.error.code === 'ETIMEDOUT') {
        rec = { file: entry.file, path: entry.path, dbName: entry.dbName,
          type: entry.type, creator: entry.creator,
          sourceZip: entry.sourceZip, linkedData: entry.linkedData,
          inputsRequested: args.inputs, verdict: 'timeout',
          launchError: '予備確認が' + args.perAppTimeoutSec +
            '秒で終わらず打ち切り（ハング疑い）',
          inputsCompleted: null, errors: [], unimplemented: [] };
      } else if (fs.existsSync(childFile)) {
        rec = JSON.parse(fs.readFileSync(childFile, 'utf8'))[0];
      } else {
        rec = { file: entry.file, path: entry.path, verdict: 'fail',
          launchError: 'probe child failed: ' +
            String((r.stderr || r.stdout || '').slice(-300)) };
      }
    } else {
      try { rec = probeOne(entry, args.inputs, args.seed); }
      catch (e) {
        rec = { file: entry.file, verdict: 'fail',
          launchError: 'probe harness: ' + String(e && e.message || e) };
      }
    }
    rec.sec = +((Date.now() - t0) / 1000).toFixed(1);
    results.push(rec);
    fs.writeFileSync(outPath, JSON.stringify(results, null, 1));
    console.log(`${k + 1}/${targets.length} ${entry.file}: ${rec.verdict}` +
      ` inputs=${rec.inputsCompleted}/${args.inputs}` +
      (rec.unimplemented && rec.unimplemented.length
        ? ' unimpl=' + rec.unimplemented.join(',') : '') +
      (rec.errorCount ? ' errors=' + rec.errorCount : '') +
      (rec.cpuError ? ' cpuErr=' + rec.cpuError : '') +
      (rec.launchError ? ' launchErr=' + rec.launchError : '') +
      (rec.exitedAtInput ? ' exited@' + rec.exitedAtInput : '') +
      ` ${rec.sec}s`);
  }
  const counts = {};
  for (const r of results) counts[r.verdict] = (counts[r.verdict] || 0) + 1;
  console.log('DONE', JSON.stringify(counts), outPath);
}

module.exports = { probeOne };
