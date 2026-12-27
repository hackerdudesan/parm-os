'use strict';
/*
 * Parm OS compare harness: generic exploration mode.
 *
 * Where run-compare.js replays a hand-written per-app scenario, this
 * tool generates the operation sequence itself from a seeded PRNG and
 * plays the IDENTICAL sequence into both emulators (reference:
 * CloudpilotEmu, OS 3.5 ROM, Palm Vx; and Parm OS's headless harness).
 * After every generated action it waits for both screens to stabilize
 * and records a frame comparison, so an app can be exercised — data
 * typed, menus opened, screens traversed — with no app-specific
 * scenario at all.
 *
 * Tap generation is TARGET-FIRST: at each step the generator asks
 * the Parm driver what the active form actually shows (buttons,
 * push buttons, checkboxes, popup/selector triggers, list rows,
 * table rows, fields — plus the buttons of a modal alert, the
 * rows of an open popup list, and the controls of a modal dialog:
 * FrmDoDialog / FrmPopupForm forms and the OS built-in dialogs
 * SelectDay / SelectTime / FontSelect / SecSelectViewStatus /
 * FrmHelp, whose tappable areas the driver reconstructs from the
 * HLE's internal dialog state) and aims most taps at a real
 * target's center (with a small jitter). Only when no target
 * exists (games and other canvas apps) — or on the remaining
 * share of steps — does it fall back to the original blind
 * repertoire (grid/random taps, menus, hard buttons, typing).
 * A field tap raises the odds the next action types text, and
 * while a popup list or a modal dialog is open its rows/controls
 * outrank everything, so category selection flows happen
 * naturally and dialogs get worked instead of freezing the run
 * behind them. Inside a dialog/alert, targets that dismiss it
 * (OK / Cancel / Done / ... buttons, a SelectDay day cell, the
 * dialog form's default button) are weighted 10x over rows and
 * cells when one is picked, and if the same dialog is still up
 * after 5 consecutive steps the next action is forced onto a
 * randomly chosen dismiss target (dwell escape, marked
 * [滞留脱出] in the step record) — a many-target dialog like
 * SelectTime no longer swallows the whole run.
 *
 * On top of the probabilities, button-class targets, form lists
 * and popup lists carry a COVERAGE guarantee: every such target
 * discovered during the run is pressed at least once. Targets are
 * identified by a run-wide key (source + form/dialog id + object
 * id, falling back to kind + label + bounds; a list or popup is
 * one unit — any one row covers it), and whenever the current
 * screen shows a not-yet-covered target the generator picks one
 * of those before anything else (dismiss buttons last among
 * them, so a dialog is fully worked before it is left). Coverage
 * outranks the dwell escape too: the dwell counter only advances
 * while a dialog has no uncovered targets left. Fields and
 * tables are not coverage targets and stay probabilistic. The
 * report ends with a coverage summary (discovered / covered /
 * rate) and names every target the step budget left unpressed.
 * Each recorded target carries a source label
 * (form / dialog / alert / popup / selDay / selTime / ...) so the
 * report shows where an aimed tap came from. The reference side
 * receives the identical coordinates, so the comparison stays
 * fair.
 *
 * Report IDs: every step in the report carries an ID (S01, S02,
 * ... in snapshot order; S01 is the launch snapshot) and every
 * coverage target an ID (T01, T02, ... in discovery order). The
 * IDs are shown in the step list, the step sections and the
 * coverage tables, double as HTML anchors (#S07 jumps to that
 * step), and are stored in result.json, so a place in the report
 * can be cited as "<app> S07" / "<app> T03".
 *
 * Because generation now depends on the Parm-side UI state observed
 * at each step (not only on the seed), scenario.json — the verbatim
 * record of the executed steps, in the exact format run-compare.js
 * accepts — is the source of truth for reproduction: a sequence
 * that produced an interesting difference can be replayed verbatim
 * with
 *   node tools/compare/run-compare.js <app.prc> --scenario <out>/scenario.json
 *
 * Usage:
 *   node tools/compare/explore-compare.js <app.prc>
 *       [--seed N] [--steps N] [--time-limit <seconds>]
 *       [--device PalmVx] [--rom <path>] [--parm-depth 1|2|4|8]
 *       [--out <dir>]
 *
 * Output: tools/compare/out/<app>-explore-<YYYYMMDD-HHmmss>/
 *         report.html, scenario.json, result.json, per-step PNGs.
 *
 * Termination: the requested step count, the time limit, the app
 * exiting / a Parm CPU error / the reference emulator suspending
 * (Fatal), or an app-switch hard button (Date Book / Address / To Do /
 * Memo) being generated — pressing one leaves the app under test on
 * both sides, so the run is recorded up to that step and stopped.
 */

const fs = require('fs');
const path = require('path');
const { ParmDriver } = require('./parm-driver.js');
const { RefDriver } = require('./ref-driver.js');
const { grayPng, diffPng } = require('./png.js');

const ROOT = path.join(__dirname, '..', '..');
const DEFAULT_ROM = path.join(ROOT, 'testapp', 'real', 'platform35_3x_enUS.rom');

const STEP_WAIT_MS = 8000;    // waitStable timeout after each action
const BIG_DIFF_PCT = 5;       // steps at/above this diff are highlighted

// ---------------------------------------------------------------- PRNG
// mulberry32: small, fast, fully deterministic across runs/platforms.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ri = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1)); // inclusive
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

// ------------------------------------------------------- action factory
// An action is a label plus the primitive scenario steps that perform
// it (the same step objects run-compare.js understands). Targeted
// actions are built from the Parm driver's form snapshot (see
// genAction); the blind repertoire below depends only on the PRNG
// stream and the step index. Either way both sides receive the
// identical steps, and every executed step lands in scenario.json.
const TYPE_ALPHABET = 'etaoinsrhldu0123456789 ';
const APP_BUTTONS = ['cal', 'phone', 'todo', 'notes'];
const TARGET_PROB = 0.75;   // share of form steps that aim at a real UI target
const POPUP_PROB = 0.9;     // while a popup/alert is up, its rows/buttons win
const FIELD_TYPE_PROB = 0.6; // right after a field tap, typing becomes likely
const CLOSE_WEIGHT = 10;    // in a dialog/alert, dismiss targets outweigh rows/cells 10:1
const DWELL_LIMIT = 5;      // consecutive steps inside one dialog before a forced exit

// ------------------------------------------------------------- coverage
// Targets the run guarantees to press at least once: button-class
// controls (including popup triggers — pressing one also opens its
// popup), the buttons of the built-in dialogs and of modal alerts,
// form lists (any one visible row covers the list) and popup lists
// (any one row covers the popup). Fields and tables are excluded
// and remain probabilistic, as before.
const COVERAGE_KINDS = new Set([
  'button', 'pushButton', 'checkbox', 'selectorTrigger', 'repeatButton',
  'popupTrigger', 'dialogButton', 'alertButton',
  'list', 'listRow', 'popupRow',
]);

// Run-wide identity of a coverage target. Form- and dialog-form
// targets are scoped by the form's id, so the same button on two
// forms counts twice but the same form revisited after a dialog
// closes keeps its covered state; built-in dialogs, alerts and
// popups are identified by their source alone (their layout — and
// for built-ins their object set — is fixed). Object identity is
// the resource object id when there is one; the built-in dialogs'
// buttons carry id -1, so they fall back to kind + label + bounds
// (stable, because their layout is fixed). A list / popup is a
// single coverage unit keyed by its list object, without the row:
// pressing any one row covers it.
function coverageKey(t, ui) {
  if (!t || !COVERAGE_KINDS.has(t.kind)) return null;
  const src = t.source || 'form';
  const formScoped = src === 'form' || src === 'dialog';
  const scope = formScoped
    ? `${src}:${ui && ui.formId !== null && ui.formId !== undefined ? ui.formId : '?'}`
    : src;
  let obj;
  if (t.kind === 'listRow' || t.kind === 'list') {
    obj = t.id >= 0 ? `list#${t.id}` : `list@${t.bounds.x},${t.bounds.w}`;
  } else if (t.kind === 'popupRow') {
    obj = t.id >= 0 ? `popup#${t.id}` : `popup@${t.bounds.x},${t.bounds.w}`;
  } else if (t.id >= 0) {
    obj = `obj#${t.id}`;
  } else {
    const b = t.bounds;
    obj = `obj:${t.kind}|${t.label || ''}|${b.x},${b.y},${b.w},${b.h}`;
  }
  return `${scope}|${obj}`;
}

function makeTypeAction(rng) {
  const len = ri(rng, 2, 6);
  let text = '';
  for (let i = 0; i < len; i++) text += TYPE_ALPHABET[Math.floor(rng() * TYPE_ALPHABET.length)];
  return {
    kind: 'type', label: `type "${text}"`,
    steps: [...text].map(c => ({ key: c })),
  };
}

// A tap aimed at one observed UI target: the target's center plus a
// small jitter kept inside its bounds, so the tap lands like a
// finger rather than a laser — but always on the control.
function targetAction(rng, t) {
  const b = t.bounds;
  const jRange = (len) => Math.max(0, Math.min(4, Math.floor(len / 2) - 1));
  const jx = jRange(b.w) ? ri(rng, -jRange(b.w), jRange(b.w)) : 0;
  const jy = jRange(b.h) ? ri(rng, -jRange(b.h), jRange(b.h)) : 0;
  const x = Math.max(b.x, Math.min(b.x + b.w - 1, t.x + jx));
  const y = Math.max(b.y, Math.min(b.y + b.h - 1, t.y + jy));
  const what = t.label ? `${t.kind} "${t.label}"` : t.kind;
  const extra = t.item !== undefined ? ` 項目${t.item}` : (t.row !== undefined ? ` 行${t.row}` : '');
  return {
    kind: 'target', targetKind: t.kind, target: t,
    label: `tap ${what}${extra} (${x}, ${y}) [ターゲット]`,
    steps: [{ tap: [x, y] }],
  };
}

// Targets that dismiss the modal thing they belong to: buttons
// labeled OK / Cancel / Done / ... (dialogButton from the built-in
// dialogs; button / pushButton in a FrmDoDialog form), every alert
// button (any choice dismisses an alert), a SelectDay day cell
// (tapping a day returns it), and a target the driver flagged
// `close` (a dialog form's default button, whose label may be
// custom). Popup rows are deliberately NOT classified here:
// picking any row closes a popup, so popup selection stays uniform.
const CLOSE_LABELS = new Set([
  'ok', 'cancel', 'done', 'close', 'yes', 'no', 'quit', 'exit',
  'today', 'this week', 'this month',
]);
function isCloseTarget(t) {
  if (!t) return false;
  if (t.close) return true;
  if (t.kind === 'alertButton' || t.kind === 'dialogDay') return true;
  const label = (t.label || '').trim().toLowerCase().replace(/[\s.…]+$/, '');
  return CLOSE_LABELS.has(label);
}

// Weighted pick for dialog/alert targets: dismiss targets count
// CLOSE_WEIGHT times as much as rows, cells and other controls,
// so OK/Cancel surface within a few steps even in a dialog with
// dozens of targets (SelectTime offers 30+).
function pickWeightedModal(rng, targets) {
  let total = 0;
  for (const t of targets) total += isCloseTarget(t) ? CLOSE_WEIGHT : 1;
  let r = rng() * total;
  for (const t of targets) {
    r -= isCloseTarget(t) ? CLOSE_WEIGHT : 1;
    if (r < 0) return t;
  }
  return targets[targets.length - 1];
}

// Target-first generation. `ui` is the Parm driver's formTargets()
// snapshot taken after the previous step settled; `prev` is the
// previous action (for the field -> typing flow); `escape` tells
// the generator that the same modal dialog has been up for more
// than DWELL_LIMIT consecutive steps and must be exited now;
// `uncovered` lists the coverage targets visible in `ui` that the
// run has not pressed yet.
function genAction(rng, stepIndex, ui, prev, escape, uncovered) {
  // Coverage first: while the current screen shows a coverage
  // target the run has never pressed, press one of those before
  // anything else — this is what turns "buttons and lists get
  // pressed with high probability" into "at least once, always".
  // Among the uncovered, dismiss targets go last: pressing OK in
  // a dialog before its other buttons are covered would close it
  // and strand the rest, so they are picked only when nothing
  // else uncovered remains (in an alert every button dismisses,
  // so alerts still leave through this branch immediately).
  if (uncovered && uncovered.length) {
    const nonClose = uncovered.filter(t => !isCloseTarget(t));
    const a = targetAction(rng, pick(rng, nonClose.length ? nonClose : uncovered));
    a.coveragePick = true;
    return a;
  }
  if (ui && ui.targets.length) {
    // An open popup list, modal alert or modal dialog captures the
    // pen: its rows/buttons are what the user would tap next. In
    // particular this makes "tap category trigger -> pick a row" a
    // natural two-step flow, and a modal dialog (FrmDoDialog form,
    // SelectTime, ...) gets its own controls tapped instead of the
    // covered form's — the run no longer freezes behind a dialog.
    if (ui.mode === 'popup' || ui.mode === 'alert' || ui.mode === 'dialog') {
      // Dwell escape: this dialog has been up too long — stop
      // working its rows and leave through one of its dismiss
      // buttons, chosen at random. (Popups are exempt: any row
      // pick closes them, so they cannot dwell.) If the dialog
      // has no dismiss target at all, fall through to the normal
      // generation below, as before.
      if (escape && ui.mode !== 'popup') {
        const closers = ui.targets.filter(isCloseTarget);
        if (closers.length) {
          const a = targetAction(rng, pick(rng, closers));
          a.escape = true;
          a.label += ' [滞留脱出]';
          return a;
        }
      }
      if (rng() < POPUP_PROB) {
        // Popup rows all dismiss the popup: uniform pick, as
        // before. Dialog/alert targets are weighted toward their
        // dismiss buttons so the run keeps flowing out of dialogs
        // instead of camping inside them.
        return targetAction(rng, ui.mode === 'popup'
          ? pick(rng, ui.targets)
          : pickWeightedModal(rng, ui.targets));
      }
    }
  }
  // Just tapped into a field: typing now actually enters data
  // instead of spraying key events at a form with no focus. This
  // outranks another targeted tap — a user who tapped a field
  // usually types next.
  if (prev && prev.targetKind === 'field' && rng() < FIELD_TYPE_PROB) {
    return makeTypeAction(rng);
  }
  if (ui && ui.targets.length && ui.mode === 'form' && rng() < TARGET_PROB) {
    return targetAction(rng, pick(rng, ui.targets));
  }
  return genRandomAction(rng, stepIndex);
}

function genRandomAction(rng, stepIndex) {
  const roll = rng();
  if (roll < 0.45) {
    // Tap. Half the taps land on a coarse grid (buttons, list rows and
    // bottom button bars live on regular geometry), half are uniform.
    if (rng() < 0.5) {
      const gx = [8, 24, 40, 56, 72, 88, 104, 120, 136, 152];
      const gy = [16, 27, 38, 49, 60, 71, 82, 93, 104, 115, 126, 137, 148];
      const x = pick(rng, gx), y = pick(rng, gy);
      return { kind: 'tap', label: `tap (${x}, ${y}) [格子点]`, steps: [{ tap: [x, y] }] };
    }
    const x = ri(rng, 0, 159), y = ri(rng, 0, 159);
    return { kind: 'tap', label: `tap (${x}, ${y})`, steps: [{ tap: [x, y] }] };
  }
  if (roll < 0.65) {
    // Menu: tap the title area (opens the menu bar / pull-downs in
    // classic apps), let it settle, then tap where a menu item would
    // be (menus drop from the top, left-aligned under their title).
    const tx = ri(rng, 2, 69), ix = ri(rng, 4, 75), iy = ri(rng, 18, 117);
    return {
      kind: 'menu',
      label: `menu: タイトル (${tx}, 6) → 項目らしき位置 (${ix}, ${iy})`,
      steps: [{ tap: [tx, 6] }, { waitStable: { timeoutMs: STEP_WAIT_MS } }, { tap: [ix, iy] }],
    };
  }
  if (roll < 0.80) {
    const name = rng() < 0.5 ? 'up' : 'down';
    return { kind: 'button', label: `button ${name}`, steps: [{ button: name, holdMs: 150 }] };
  }
  if (roll < 0.95) {
    return makeTypeAction(rng);
  }
  // App-switch hard buttons: rare, and only once the run has some
  // exploration under its belt. Pressing one leaves the app under test
  // (the reference switches to the built-in PIM app), so the run ends
  // after this step — the step itself is still recorded and compared.
  if (stepIndex >= 4) {
    const name = pick(rng, APP_BUTTONS);
    return {
      kind: 'appbutton', terminatesRun: true,
      label: `button ${name} (アプリ切り替えボタン — この回はここで終了)`,
      steps: [{ button: name, holdMs: 150 }],
    };
  }
  const x = ri(rng, 0, 159), y = ri(rng, 0, 159);
  return { kind: 'tap', label: `tap (${x}, ${y})`, steps: [{ tap: [x, y] }] };
}

// ------------------------------------------------------------------ CLI
function parseArgs(argv) {
  const args = { device: 'PalmVx', rom: DEFAULT_ROM, steps: 24, timeLimitSec: 600 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--seed') args.seed = parseInt(argv[++i], 10);
    else if (a === '--steps') args.steps = parseInt(argv[++i], 10);
    else if (a === '--time-limit') args.timeLimitSec = parseInt(argv[++i], 10);
    else if (a === '--device') args.device = argv[++i];
    else if (a === '--rom') args.rom = argv[++i];
    else if (a === '--parm-depth') args.parmDepth = parseInt(argv[++i], 10);
    else if (a === '--out') args.out = argv[++i];
    else if (a.startsWith('--')) throw new Error('unknown option: ' + a);
    else if (!args.prc) args.prc = a;
    else throw new Error('unexpected argument: ' + a);
  }
  if (!args.prc) throw new Error('usage: node explore-compare.js <app.prc> [--seed N] [--steps N] [--time-limit sec] [--device PalmVx] [--rom path] [--parm-depth N] [--out dir]');
  if (args.parmDepth !== undefined && ![1, 2, 4, 8].includes(args.parmDepth)) {
    throw new Error('--parm-depth must be one of 1, 2, 4, 8');
  }
  if (!(args.steps >= 1)) throw new Error('--steps must be >= 1');
  if (args.seed === undefined || Number.isNaN(args.seed)) {
    args.seed = (Date.now() % 2147483647) >>> 0; // printed, so the run stays reproducible
  }
  return args;
}

function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Report IDs (see the header comment): steps S01... by snapshot
// index (index 0 = launch = S01), coverage targets T01... by
// discovery order. run-compare.js uses C01... for checkpoints.
const stepId = (index) => 'S' + String(index + 1).padStart(2, '0');
const targetIdOf = (seq) => 'T' + String(seq).padStart(2, '0');

// ----------------------------------------------------------------- main
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const tStart = Date.now();
  const deadline = tStart + args.timeLimitSec * 1000;
  const prcPath = path.resolve(args.prc);
  const prcBytes = fs.readFileSync(prcPath);
  const appName = path.basename(prcPath).replace(/\.prc$/i, '').replace(/[^A-Za-z0-9_.-]+/g, '_');
  const romBytes = fs.readFileSync(path.resolve(args.rom));

  const outDir = args.out ? path.resolve(args.out)
    : path.join(__dirname, 'out', `${appName}-explore-${stamp(new Date())}`);
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`[explore] app: ${prcPath} (${prcBytes.length} bytes)`);
  console.log(`[explore] rom: ${path.resolve(args.rom)}  device: ${args.device}`);
  console.log(`[explore] seed: ${args.seed}  steps: ${args.steps}  time limit: ${args.timeLimitSec}s`);
  console.log(`[explore] out: ${outDir}`);

  // ---- reference side: boot + first-boot Setup breakthrough ----
  const ref = new RefDriver();
  const tBoot = Date.now();
  await ref.boot(romBytes, args.device);
  await ref.breakthroughSetup();
  const refBootMs = Date.now() - tBoot;
  console.log(`[explore] reference booted and past Setup in ${(refBootMs / 1000).toFixed(1)}s`);
  fs.writeFileSync(path.join(outDir, 'ref-post-setup.png'), grayPng(ref.grabFrame().gray, 160, 160));

  // ---- Parm side ----
  const parm = new ParmDriver(new Uint8Array(prcBytes), { depth: args.parmDepth });
  console.log(`[explore] Parm power-on depth: ${args.parmDepth || 'default (8bpp color)'}`);

  // Primitive step executor, mirroring run-compare.js's dispatcher so
  // the emitted scenario.json replays identically there.
  let lastWait = null;
  async function execStep(step) {
    if (step.waitStable !== undefined) {
      const timeoutMs = (step.waitStable && step.waitStable.timeoutMs) || 10000;
      const p = await parm.waitStable(timeoutMs);
      const r = await ref.waitStable(timeoutMs);
      lastWait = { parm: p, ref: r };
    } else if (Array.isArray(step.tap)) {
      await parm.tap(step.tap[0], step.tap[1]);
      await ref.tap(step.tap[0], step.tap[1]);
    } else if (typeof step.button === 'string') {
      const holdMs = step.holdMs || 150;
      await parm.button(step.button, holdMs);
      await ref.button(step.button, holdMs);
    } else if (step.key !== undefined) {
      const code = typeof step.key === 'string' ? step.key.charCodeAt(0) : step.key;
      await parm.key(code);
      await ref.key(code);
    } else if (typeof step.waitMs === 'number') {
      await parm.waitMs(step.waitMs);
      await ref.waitMs(step.waitMs);
    }
  }

  // The scenario stream actually executed (launch + per-action steps +
  // waitStable + checkpoint). Written to scenario.json verbatim.
  const scenarioSteps = [{ launch: true }, { waitStable: { timeoutMs: 10000 } }];
  const records = [];

  function snapshot(index, label, action) {
    const pf = parm.grabFrame();
    const rf = ref.grabFrame();
    let diff = 0;
    for (let i = 0; i < pf.gray.length; i++) if (pf.gray[i] !== rf.gray[i]) diff++;
    const ps = parm.status();
    const rs = ref.status();
    const base = `step-${String(index).padStart(2, '0')}`;
    fs.writeFileSync(path.join(outDir, base + '-parm.png'), grayPng(pf.gray, 160, 160));
    fs.writeFileSync(path.join(outDir, base + '-ref.png'), grayPng(rf.gray, 160, 160));
    fs.writeFileSync(path.join(outDir, base + '-diff.png'), diffPng(pf.gray, rf.gray, 160, 160));
    const rec = {
      id: stepId(index),
      index, label, kind: action ? action.kind : 'launch',
      target: action && action.target ? action.target : null,
      targetId: null, // coverage-target ID (T..) when the tap hit one
      escape: !!(action && action.escape),
      coveragePick: !!(action && action.coveragePick),
      files: { parm: base + '-parm.png', ref: base + '-ref.png', diff: base + '-diff.png' },
      hashParm: pf.hash, hashRef: rf.hash, hashMatch: pf.hash === rf.hash,
      diffPixels: diff, diffPct: +(diff / (160 * 160) * 100).toFixed(2),
      inkParm: pf.ink, inkRef: rf.ink,
      depthParm: ps.depth, depthRef: rs.depth,
      parm: ps, ref: rs,
      waitStable: lastWait,
      dynamicSuspect: !!(lastWait && (!lastWait.parm.stable || !lastWait.ref.stable)),
    };
    records.push(rec);
    console.log(`[explore] step ${index} ${label}: hash ${rec.hashMatch ? 'MATCH' : 'differ'}, ` +
      `diff ${diff} px (${rec.diffPct}%), ink parm ${pf.ink} / ref ${rf.ink}` +
      (rec.dynamicSuspect ? '  (screen did not stabilize)' : ''));
    lastWait = null;
    return rec;
  }

  function terminationReason(rec, action) {
    if (rec.parm.cpuError) return `Parm CPU error: ${rec.parm.cpuError}`;
    if (rec.parm.halted) return 'Parm CPU halted';
    if (rec.ref.suspended) return '参照側が suspend (Fatal の疑い)';
    if (rec.ref.powerOff) return '参照側が powerOff';
    if (rec.parm.appExited) return 'Parm 側でアプリが終了した';
    if (action && action.terminatesRun) {
      return `アプリ切り替えボタン (${action.steps[0].button}) を押したため、この回をここで終了`;
    }
    return null;
  }

  // ---- launch both sides, record step 0 ----
  const tExplore = Date.now();
  parm.launch();
  await ref.launch(prcBytes);
  await execStep({ waitStable: { timeoutMs: 10000 } });
  scenarioSteps.push({ checkpoint: 'launch' });
  let reason = terminationReason(snapshot(0, 'launch', null), null);

  // ---- exploration loop ----
  const rng = mulberry32(args.seed);
  let stepIndex = 0;
  let prevAction = null;
  let dwellKey = null, dwellCount = 0;
  // Coverage registry: every coverage target ever seen, by key,
  // with whether the run has pressed it yet. Registration happens
  // from each step's pre-action snapshot, so a target counts as
  // discovered the first step it is on screen; pressing is marked
  // from the executed action, whichever branch generated it.
  const coverageReg = new Map();
  let targetSeq = 0; // coverage-target IDs T01, T02, ... in discovery order
  const registerCoverage = (ui, atStep) => {
    for (const t of ui.targets || []) {
      const k = coverageKey(t, ui);
      if (k && !coverageReg.has(k)) {
        coverageReg.set(k, {
          id: targetIdOf(++targetSeq),
          key: k, kind: t.kind, label: t.label || '', source: t.source || 'form',
          covered: false, firstSeenStep: atStep, coveredStep: null,
        });
      }
    }
  };
  while (!reason && stepIndex < args.steps) {
    if (Date.now() > deadline) { reason = `時間上限 (${args.timeLimitSec}s) に到達`; break; }
    stepIndex++;
    // Target snapshot of what Parm currently shows (best-effort:
    // any failure just means blind generation for this step).
    let ui = { mode: 'none', targets: [] };
    try { ui = parm.formTargets(); } catch (e) { /* fall back to blind */ }
    registerCoverage(ui, stepIndex);
    const uncovered = ui.targets.filter(t => {
      const k = coverageKey(t, ui);
      return k && !coverageReg.get(k).covered;
    });
    // Dwell tracking: how many consecutive steps have started with
    // the same modal dialog/alert on screen (identified by mode +
    // target source + the active form id). Past DWELL_LIMIT the
    // generator is told to force an exit through a dismiss button
    // (see genAction). Leaving the dialog resets the count. While
    // the dialog still has uncovered coverage targets the counter
    // does not advance at all — coverage outranks the escape, so a
    // dialog is fully worked first and only starts counting toward
    // a forced exit once nothing in it is left unpressed.
    let escape = false;
    const dwellId = (ui.mode === 'dialog' || ui.mode === 'alert') && ui.targets.length
      ? `${ui.mode}:${ui.targets[0].source || ''}:${parm.status().form}` : null;
    if (dwellId && !uncovered.length) {
      dwellCount = dwellId === dwellKey ? dwellCount + 1 : 1;
      dwellKey = dwellId;
      escape = dwellCount > DWELL_LIMIT;
    } else { dwellKey = null; dwellCount = 0; }
    const action = genAction(rng, stepIndex, ui, prevAction, escape, uncovered);
    for (const s of action.steps) { await execStep(s); scenarioSteps.push(s); }
    await execStep({ waitStable: { timeoutMs: STEP_WAIT_MS } });
    scenarioSteps.push({ waitStable: { timeoutMs: STEP_WAIT_MS } });
    const cpName = `step-${String(stepIndex).padStart(2, '0')}`;
    scenarioSteps.push({ checkpoint: cpName });
    const rec = snapshot(stepIndex, action.label, action);
    if (action.target) {
      const k = coverageKey(action.target, ui);
      const e = k && coverageReg.get(k);
      if (e) {
        rec.targetId = e.id;
        if (!e.covered) { e.covered = true; e.coveredStep = stepIndex; }
      }
    }
    prevAction = action;
    reason = terminationReason(rec, action);
    if (reason) console.log(`[explore] terminating: ${reason}`);
  }
  const exploreMs = Date.now() - tExplore;
  if (!reason) reason = `指定ステップ数 (${args.steps}) に到達`;

  const notes = [...parm.notes, ...ref.notes];
  if (records.some(c => c.depthParm !== c.depthRef)) {
    notes.push('画面深度が両側で一致していないステップがあります。アプリは深度を問い合わせて描画経路を変えるため、' +
      '差分の一部は深度差に由来する可能性があります。--parm-depth で Parm 側の電源投入時深度をそろえられます。');
  }
  notes.push(`この探索の操作列はシード ${args.seed} と各ステップで Parm 側から観測したフォーム情報` +
    '（ボタン・リスト行・フィールド等の実在ターゲットへの狙いタップを含む）から生成されました。' +
    '再現の正本は実行した操作列そのものの scenario.json で、run-compare.js の --scenario でそのまま再生できます。');
  const targeted = records.filter(r => r.target);
  if (targeted.length) {
    const byKind = {};
    for (const r of targeted) byKind[r.target.kind] = (byKind[r.target.kind] || 0) + 1;
    const bySource = {};
    for (const r of targeted) { const s = r.target.source || 'form'; bySource[s] = (bySource[s] || 0) + 1; }
    notes.push(`ターゲットを狙ったタップ: ${targeted.length} ステップ（内訳: ` +
      Object.entries(byKind).map(([k, v]) => `${k} ×${v}`).join(', ') +
      `／出所: ` + Object.entries(bySource).map(([k, v]) => `${k} ×${v}`).join(', ') +
      '）。ターゲットは Parm のフォーム情報から得ており、参照側へは同一座標を送っています。');
  }
  const escapes = records.filter(r => r.escape);
  if (escapes.length) {
    notes.push(`滞留脱出が発生したステップ: ${escapes.map(r => r.id).join(', ')}` +
      '（同じダイアログに留まり続けたため、閉じるボタンを強制選択しました）。');
  }
  const coverageEntries = [...coverageReg.values()];
  const coverageCovered = coverageEntries.filter(e => e.covered);
  const coverageUncovered = coverageEntries.filter(e => !e.covered);
  const coverage = {
    discovered: coverageEntries.length,
    covered: coverageCovered.length,
    pct: coverageEntries.length
      ? +(coverageCovered.length / coverageEntries.length * 100).toFixed(1) : null,
    targets: coverageEntries.map(e => ({
      id: e.id, kind: e.kind, label: e.label, source: e.source, key: e.key,
      covered: e.covered, firstSeenStep: e.firstSeenStep, coveredStep: e.coveredStep,
    })),
    uncovered: coverageUncovered.map(e => ({
      id: e.id, kind: e.kind, label: e.label, source: e.source, key: e.key, firstSeenStep: e.firstSeenStep,
    })),
  };
  if (coverageEntries.length) {
    notes.push(`カバレッジ（ボタン類・リスト・ポップアップリストは最低1回押す保証の対象）: ` +
      `発見 ${coverage.discovered} 対象中 ${coverage.covered} をカバー（${coverage.pct}%）。` +
      (coverageUncovered.length
        ? `未カバーのまま終わった対象 ${coverageUncovered.length} 件: ` +
          coverageUncovered.map(e => `${e.id} ${e.kind}${e.label ? ` "${e.label}"` : ''}（出所 ${e.source}）`).join('、') +
          '。詳細はレポートのカバレッジ節にあります。'
        : '発見した対象はすべて押されました。'));
  }

  const totalMs = Date.now() - tStart;
  const result = {
    mode: 'explore',
    app: prcPath, appBytes: prcBytes.length,
    rom: path.resolve(args.rom), device: args.device,
    parmDepthOption: args.parmDepth || null,
    seed: args.seed, stepsRequested: args.steps, stepsExecuted: stepIndex,
    timeLimitSec: args.timeLimitSec,
    terminationReason: reason,
    startedAt: new Date(tStart).toISOString(),
    durationsMs: { refBootAndSetup: refBootMs, explore: exploreMs, total: totalMs },
    scenario: { steps: scenarioSteps },
    setupLog: ref.setupLog,
    steps: records, notes, coverage,
  };
  fs.writeFileSync(path.join(outDir, 'scenario.json'), JSON.stringify(result.scenario, null, 2));
  fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(outDir, 'report.html'), renderReport(result, outDir));

  const worst = records.reduce((a, b) => (b.diffPct > (a ? a.diffPct : -1) ? b : a), null);
  console.log(`[explore] done in ${(totalMs / 1000).toFixed(1)}s total; ${records.length} snapshots; ` +
    `worst diff: step ${worst.index} (${worst.label}) ${worst.diffPct}%`);
  console.log(`[explore] report: ${path.join(outDir, 'report.html')}`);
  console.log(`[explore] scenario: ${path.join(outDir, 'scenario.json')}`);
}

function renderReport(result, outDir) {
  const imgTag = (file, label, w) => {
    const b64 = fs.readFileSync(path.join(outDir, file)).toString('base64');
    return `<figure><img src="data:image/png;base64,${b64}" width="${w}" height="${w}" alt="${esc(label)}"><figcaption>${esc(label)}</figcaption></figure>`;
  };
  const worst = result.steps.reduce((a, b) => (b.diffPct > (a ? a.diffPct : -1) ? b : a), null);

  const summaryRows = result.steps.map(s => {
    const cls = s.diffPct >= BIG_DIFF_PCT ? ' class="big"' : '';
    const flags = [
      s.hashMatch ? '一致' : '',
      s.coveragePick ? 'カバレッジ' : '',
      s.escape ? '滞留脱出' : '',
      s.dynamicSuspect ? '動的画面の疑い' : '',
      s.parm.cpuError ? 'Parm CPU error' : '',
      s.parm.appExited ? 'Parm アプリ終了' : '',
      s.ref.suspended ? '参照 suspend' : '',
    ].filter(Boolean).join(' / ');
    return `<tr${cls}><td><a href="#${s.id}">${s.id}</a></td><td>${esc(s.label)}</td>` +
      `<td>${s.diffPixels} px (${s.diffPct}%)</td><td>${s.inkParm} / ${s.inkRef}</td><td>${esc(flags)}</td></tr>`;
  }).join('\n');

  const sections = result.steps.map(s => {
    const rows = [
      ['ID', s.id + (s.targetId ? `（このステップで押したカバレッジ対象: ${s.targetId}）` : '')],
      ['画面ハッシュ (Parm / 参照)', `${s.hashParm} / ${s.hashRef} — ${s.hashMatch ? '一致' : '不一致'}`],
      ['差分ピクセル', `${s.diffPixels} px (${s.diffPct}%)`],
      ['ink 量 (Parm / 参照)', `${s.inkParm} / ${s.inkRef}`],
      ['画面深度 (Parm / 参照)', `${s.depthParm}bpp / ${s.depthRef}bpp${s.depthParm !== s.depthRef ? ' ⚠ 不一致' : ''}`],
      ['Parm: 到達フォーム', s.parm.form === null ? '(なし)' : String(s.parm.form)],
      ['Parm: エラーログ', `${s.parm.errorCount} 件${s.parm.errorKinds.length ? ' (' + s.parm.errorKinds.join(', ') + ')' : ''}`],
      ['Parm: 状態', [s.parm.cpuError ? 'CPU error: ' + s.parm.cpuError : '', s.parm.halted ? 'halted' : '', s.parm.appExited ? 'app exited' : ''].filter(Boolean).join(' ') || '実行中'],
      ['参照: 状態', `suspended=${s.ref.suspended}, powerOff=${s.ref.powerOff}`],
    ];
    if (s.target) {
      const t = s.target;
      rows.push(['操作対象 (Parm のフォーム情報)',
        `${t.kind}${t.label ? ` "${t.label}"` : ''} (id ${t.id}` +
        (t.source ? `, 出所 ${t.source}` : '') +
        (t.item !== undefined ? `, 項目 ${t.item}` : '') +
        (t.row !== undefined ? `, 行 ${t.row}${t.col !== undefined ? ' 列 ' + t.col : ''}` : '') +
        `, bounds ${t.bounds.x},${t.bounds.y} ${t.bounds.w}×${t.bounds.h})` +
        (s.targetId ? ` — カバレッジ対象 ${s.targetId}` : '')]);
    }
    if (s.coveragePick) {
      rows.push(['カバレッジ', `このステップは、まだ押されていない保証対象（ボタン類・リスト・ポップアップリスト）を優先して選びました${s.targetId ? `（対象 ${s.targetId}）` : ''}。`]);
    }
    if (s.escape) {
      rows.push(['滞留脱出', '同じダイアログに留まり続けたため、閉じるボタン（OK / Cancel 等）を強制的に選びました。']);
    }
    if (s.waitStable) {
      rows.push(['直前の waitStable', `Parm: ${s.waitStable.parm.stable ? '安定' : 'タイムアウト'}, 参照: ${s.waitStable.ref.stable ? '安定' : 'タイムアウト'}`]);
    }
    if (s.dynamicSuspect) {
      rows.push(['注記', '画面が安定しなかったため、アニメーション等の動的画面の可能性があります。ピクセル単位の一致は期待できません。']);
    }
    const hl = s.diffPct >= BIG_DIFF_PCT ? ' class="bigsec"' : '';
    return `<section${hl} id="${s.id}">
      <h2>ステップ ${s.id}: ${esc(s.label)}</h2>
      <div class="shots">${imgTag(s.files.parm, 'Parm OS', 160)}${imgTag(s.files.ref, '参照 (CloudpilotEmu)', 160)}${imgTag(s.files.diff, '差分 (赤 = 不一致)', 160)}</div>
      <table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>
    </section>`;
  }).join('\n');

  const notesHtml = result.notes.length
    ? `<h2>注記</h2><ul>${result.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '';

  const cov = result.coverage;
  const stepLink = (idx) => idx === null || idx === undefined ? '' : `<a href="#${stepId(idx)}">${stepId(idx)}</a>`;
  const coverageHtml = cov && cov.discovered ? `
<h2>カバレッジ（ボタン類・リスト・ポップアップリストは最低1回押す保証）</h2>
<table>
  <tr><th>発見した対象</th><td>${cov.discovered}</td></tr>
  <tr><th>カバー済み</th><td>${cov.covered}（${cov.pct}%）</td></tr>
  <tr><th>未カバー</th><td>${cov.uncovered.length} 件</td></tr>
</table>
${cov.targets && cov.targets.some(t => t.covered) ? `<p>カバー済みの対象（ID は発見順）:</p>
<table>
  <tr><th>ID</th><th>種類</th><th>ラベル</th><th>出所</th><th>初出ステップ</th><th>押したステップ</th></tr>
${cov.targets.filter(t => t.covered).map(t => `<tr><td>${t.id}</td><td>${esc(t.kind)}</td><td>${esc(t.label)}</td><td>${esc(t.source)}</td><td>${stepLink(t.firstSeenStep)}</td><td>${stepLink(t.coveredStep)}</td></tr>`).join('\n')}
</table>` : ''}
${cov.uncovered.length ? `<p>ステップ上限などのため、最後まで押せなかった対象:</p>
<table>
  <tr><th>ID</th><th>種類</th><th>ラベル</th><th>出所</th><th>最初に発見したステップ</th><th>識別キー</th></tr>
${cov.uncovered.map(u => `<tr><td>${u.id}</td><td>${esc(u.kind)}</td><td>${esc(u.label)}</td><td>${esc(u.source)}</td><td>${stepLink(u.firstSeenStep)}</td><td>${esc(u.key)}</td></tr>`).join('\n')}
</table>` : '<p>発見した対象はすべて押されました。</p>'}` : '';

  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="color-scheme" content="light only">
<title>探索比較レポート: ${esc(path.basename(result.app))} (seed ${result.seed})</title>
<style>
  :root { color-scheme: only light; }
  body { font-family: sans-serif; margin: 2em; background: #ffffff; color: #222222; }
  a { color: #0645ad; }
  a:visited { color: #0645ad; }
  .shots { display: flex; gap: 1em; flex-wrap: wrap; }
  figure { margin: 0; text-align: center; }
  figure img { image-rendering: pixelated; border: 1px solid #888; background: #ffffff; }
  table { border-collapse: collapse; margin: 1em 0; background: #ffffff; }
  th, td { border: 1px solid #bbb; padding: 0.25em 0.75em; text-align: left; font-size: 90%; color: #222222; }
  td { background: #ffffff; }
  th { background: #f0f0f0; white-space: nowrap; }
  pre { background: #f7f7f7; color: #222222; padding: 1em; overflow-x: auto; font-size: 85%; }
  section { border-top: 2px solid #ccc; padding-top: 0.5em; margin-top: 1.5em; }
  tr.big td { background: #ffe3e3; color: #222222; font-weight: bold; }
  section.bigsec { border: 2px solid #d33; padding: 0.5em; }
</style></head><body>
<h1>Parm OS × 公式エミュレータ 探索比較レポート</h1>
<table>
  <tr><th>アプリ</th><td>${esc(result.app)} (${result.appBytes} bytes)</td></tr>
  <tr><th>レポート識別</th><td>${esc(path.basename(result.app))} ／ シード ${result.seed} ／ ${esc(result.startedAt)} — 箇所の指定は「アプリ名＋ID」で（ステップは S01…, カバレッジ対象は T01…。#S07 のように URL の # 以下に付けると該当箇所へ移動します）</td></tr>
  <tr><th>ROM</th><td>${esc(result.rom)}</td></tr>
  <tr><th>参照機種</th><td>${esc(result.device)}</td></tr>
  <tr><th>Parm 電源投入時深度</th><td>${result.parmDepthOption ? result.parmDepthOption + 'bpp (--parm-depth)' : 'デフォルト (8bpp カラー)'}</td></tr>
  <tr><th>シード</th><td>${result.seed}（操作生成はシードと Parm 側のフォーム観測に依存。再現の正本は実行した操作列の scenario.json）</td></tr>
  <tr><th>ステップ</th><td>実行 ${result.stepsExecuted} / 指定 ${result.stepsRequested}（+ 起動スナップショット）</td></tr>
  <tr><th>終了理由</th><td>${esc(result.terminationReason)}</td></tr>
  <tr><th>最大の差分</th><td>${worst ? `ステップ ${worst.id}（${esc(worst.label)}）: ${worst.diffPixels} px (${worst.diffPct}%)` : '(なし)'}</td></tr>
  <tr><th>カバレッジ</th><td>${result.coverage && result.coverage.discovered ? `発見 ${result.coverage.discovered} 対象中 ${result.coverage.covered} をカバー（${result.coverage.pct}%）、未カバー ${result.coverage.uncovered.length} 件` : '(保証対象は発見されませんでした)'}</td></tr>
  <tr><th>実行日時</th><td>${esc(result.startedAt)}</td></tr>
  <tr><th>所要時間</th><td>合計 ${(result.durationsMs.total / 1000).toFixed(1)}s (参照の起動+Setup ${(result.durationsMs.refBootAndSetup / 1000).toFixed(1)}s, 探索 ${(result.durationsMs.explore / 1000).toFixed(1)}s)</td></tr>
</table>
${notesHtml}
${coverageHtml}
<h2>ステップ一覧（差分 ${BIG_DIFF_PCT}% 以上は赤く強調。ID をクリックすると詳細へ移動）</h2>
<table>
  <tr><th>ID</th><th>操作</th><th>差分</th><th>ink (Parm / 参照)</th><th>備考</th></tr>
${summaryRows}
</table>
${sections}
</body></html>`;
}

main().then(
  () => process.exit(0),
  (e) => { console.error('[explore] FAILED:', e && e.stack || e); process.exit(1); });
