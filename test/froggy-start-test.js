'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/Froggy.prc');
/*
 * ToDo 36: Froggy — pressing Start on the title screen switched to a
 * completely white game screen (user report 2026-11-29, v108; the app
 * kept running, no errors, no unimplemented traps).
 *
 * Two general-path OS defects, both measured headlessly with the real
 * Froggy.prc (appl/PFfr, 65,014 B):
 *
 * 1) EvtEventAvail / EvtSysEventAvail never sampled the pen.
 *    Pen edges materialize only in _penSample(), which ran only inside
 *    EvtGetEvent and the timed-wait poll. Froggy's own event-fetch
 *    routine polls EvtEventAvail + EvtSysEventAvail(ignorePenUps=false)
 *    first and calls EvtGetEvent only when one reports an event;
 *    otherwise it fabricates a nilEvent and paces on TimGetTicks.
 *    While the pen is down, EvtSysEventAvail's raw-pen-byte term makes
 *    the fetch call EvtGetEvent (penDown is sampled, ctlEnter fires);
 *    the moment the pen lifts, both avail traps return false forever,
 *    so the penUp is never sampled, ctlSelect never fires and Start is
 *    dead. On the user's phone the tap squeaked through by timing and
 *    the form did switch; headlessly the pen wedged down and nothing
 *    happened at all. Fix: both avail traps sample the pen on entry,
 *    exactly as EvtGetEvent does, and EvtSysEventAvail honors its
 *    ignorePenUps Boolean (high byte of the word slot) by not counting
 *    a queued penUp when it is set.
 *
 * 2) winEnterEvent / winExitEvent were never generated.
 *    Froggy's game loop (GameSlice) returns immediately until a flag
 *    in its globals is set, and its event loop sets that flag in
 *    exactly one place: when a winEnterEvent arrives whose
 *    enterWindow equals both FrmGetFormPtr(1300) and
 *    FrmGetFirstForm() — i.e. when its game form's window becomes the
 *    active window. Parm posted no winEnter/winExit at all (the
 *    §4-100 audit deferred them for lack of a failure case), so after
 *    FrmGotoForm(1300) the form was erased white and the game never
 *    drew a single frame, forever. Fix: FrmSetActiveForm and
 *    WinSetActiveWindow post winExitEvent (old window) and
 *    winEnterEvent (new window, enterWindow@8 / exitWindow@12 per
 *    Event.h) whenever the active window actually changes, via
 *    _queueWinSwitchEvents — the hardware behavior for every app.
 *
 * With either fix missing this test fails: without (1) the pen wedges
 * and the title form never leaves; without (2) form 1300 opens but
 * its screen stays at ink 0 and never animates.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const systemBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')));
const cpu = new CPU68K();
const palm = new PalmOS(cpu);

// Record every queued event so the winEnter delivery is observable.
const queued = [];
const origQueue = palm._queueEvent.bind(palm);
palm._queueEvent = (eType, o) => { queued.push({ eType, o }); return origQueue(eType, o); };

launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../testapp/Froggy.prc'))), { systemBytes });

const PEN = 0xFF0000;
const run = virtualRun(cpu, palm, { base: 0 });
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function ink() { const t = palm._screenTarget(); let c = 0; for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (palm._getVal(t, x, y) !== 0) c++; return c; }
function screenHash() { const t = palm._screenTarget(); let h = 0; for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) h = ((h * 31) + palm._getVal(t, x, y)) >>> 0; return h; }

// ---- boot to the title screen ----
let n = 0;
while (n < 8000000 && !cpu.halted && !palm.appExited && !cpu.error &&
       !(palm.activeForm && palm.activeForm.id === 1000 && (palm.callCounts.get(0xA11D) || 0) >= 1)) { cpu.step(); n++; }
run(2000000);
check('Froggy reaches its title form (1000)', !!palm.activeForm && palm.activeForm.id === 1000,
  'form=' + (palm.activeForm && palm.activeForm.id));
check('title screen is drawn', ink() > 500, 'ink=' + ink());
const titleWin = palm.activeForm ? palm.activeForm.ptr : 0;
check('a winEnterEvent was posted for the title window',
  queued.some(q => q.eType === 5 && q.o && q.o.enterWindow === titleWin),
  'winEnters=' + queued.filter(q => q.eType === 5).length);

// ---- tap Start (button 1010 at {118,143,36,12}) ----
setPen(136, 149, true); run(600000);
setPen(136, 149, false); run(1500000);
check('pen is not wedged down after the tap', palm.pen.down === false, 'pen.down=' + palm.pen.down);
check('Start switches to the game form (1300)', !!palm.activeForm && palm.activeForm.id === 1300,
  'form=' + (palm.activeForm && palm.activeForm.id));
const gameWin = palm._formById(1300) ? palm._formById(1300).ptr : 0;
// §4-148: under the hardware form lifecycle the title form is
// DELETED by the frmCloseEvent default processing before the
// game form is activated (its FormType block is even reused for
// the game form here), so the winEnter's exitWindow can no
// longer name the title window -- it is 0 (no window). The
// invariant Froggy's own event loop tests is enterWindow ===
// the game form's window, which is what is asserted here; the
// old assertion's exitWindow === titleWin clause encoded the
// pre-§4-148 cache-forever form lifecycle.
check('a winEnterEvent was posted for the game window',
  queued.some(q => q.eType === 5 && q.o && q.o.enterWindow === gameWin),
  'gameWin=0x' + gameWin.toString(16));

// ---- the game must actually draw and animate ----
run(4000000);
const ink1 = ink(), hash1 = screenHash();
run(4000000);
const ink2 = ink(), hash2 = screenHash();
check('game screen is drawn (not white)', ink1 > 20000, 'ink=' + ink1);
check('game screen keeps drawing', ink2 > 20000, 'ink=' + ink2);
check('game screen animates', hash1 !== hash2, 'hash ' + hash1.toString(16) + ' -> ' + hash2.toString(16));
check('no cpu error', !cpu.error, cpu.error || '');
check('no alert shown', palm.lastAlert === null || palm.lastAlert === undefined, 'lastAlert=' + palm.lastAlert);

console.log(fails === 0 ? 'FROGGY-START ALL PASS' : ('FROGGY-START FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
