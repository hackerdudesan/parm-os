'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc', 'testapp/PalmMJmono.prc');
// Parm OS PalmMJmono regression test (2026-11-24):
// The user-supplied mahjong game (testapp/PalmMJmono.prc) exposed two
// emulator gaps, each pinned below.
//  1. RctPtInRectangle (0xA1C8) read its arguments in the wrong order
//     (rect pointer first). The real stack layout is x, y, then the
//     rect pointer -- the app pushes the rect, then screenY, then
//     screenX -- verified from its call-site machine code. With the
//     order wrong, every menu hit test failed and the menu was dead.
//  2. A form resource with ZERO objects was rejected by the parser's
//     minimum-length gate (a header-only tFRM is exactly 68 bytes).
//     The game form (1800) is such a form -- the app draws the whole
//     board itself -- so FrmGotoForm(1800) dead-ended and the app
//     spun forever instead of starting the game.
// Also pinned: the app's menu reacts to penUp only after a press of
// >= 50 ticks (its own throttle loop over TimGetTicks), so menu taps
// in this test hold the pen for ~2.5M steps; a quick tap is ignored
// by the app itself, on hardware too.
// Flow covered: splash (1000) -> menu (1200) -> confirm (1300) ->
// game board (1800), tiles dealt, game progressing, no unimplemented
// traps, no errors.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const T = __dirname + '/../testapp/';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(T + '../bundleApp/Launcher.prc'));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + f)))];

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
// §4-36: virtual clock advancing with executed steps at the CPU's
// native tick rate (~10 ms per 16384 steps: 4 cycles/step, 100
// ticks/s), so the timed waits' tick bonuses track the cycle clock
// instead of swamping it (a faster clock made ctlRepeat fire
// dozens of times per tap). The EvtGetEvent rate limit (ON by
// default) and the timed waits read this clock through
// palm.nowFn, so both resolve in virtual time inside this
// suite's step budgets; on the real clock a budget is consumed
// by wait polls before a single 1/60 s interval elapses,
// starving the app of iterations (the long-press below never
// accumulated its ticks).
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(T + 'PalmMJmono.prc')),
  { systemBytes, installedApps: installed });
const PEN = 0xFF0000, FB = 0xF00000;
const run = virtualRun(cpu, palm, { base: 0 });
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, hold, after) { setPen(x, y, true); run(hold || 150000); setPen(x, y, false); run(after || 3000000); }
// Depth-aware screen model (SS4-31): fbPx counts ink pixels
// (value != 0) at whatever depth the screen is in -- the app now
// boots at the 8bpp color default and renders its monochrome art
// there; fb() snapshots the whole framebuffer at the current
// depth for the board-change comparison. (Was a 1bpp bit count
// over the first 3200 bytes.)
function fbPx() { const t = palm._screenTarget(); let px = 0; for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (palm._getVal(t, x, y) !== 0) px++; return px; }
function fb() { const t = palm._screenTarget(); return cpu.mem.slice(FB, FB + t.rowBytes * 160); }
function fbEq(a, b) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function unimplSeen() { return palm.trapLog.map(t => trapName(t.trap)); }

// ---------- boot: splash ----------
run(15000000);
check('boots to the splash (form 1000)', palm.activeForm && palm.activeForm.id === 1000);
check('splash artwork drawn', fbPx() > 3000, fbPx() + ' px');
check('no CPU error at boot', !cpu.error, cpu.error || '');
check('no unimplemented traps at boot', unimplSeen().length === 0, unimplSeen().join(','));

// ---------- splash -> menu ----------
tap(80, 80, 150000, 3000000);
check('tap advances to the menu (form 1200)', palm.activeForm && palm.activeForm.id === 1200);

// ---------- menu select needs a >=50-tick hold (app's own rule) ----------
tap(80, 62, 2500000, 3000000); // コンピュータ対戦
check('long-press selects computer match -> confirm (form 1300)',
  palm.activeForm && palm.activeForm.id === 1300,
  palm.activeForm ? 'form ' + palm.activeForm.id : 'no form');

// ---------- confirm -> game board (zero-object form 1800) ----------
tap(42, 147, 2500000, 4000000); // はい
check('confirm starts the game (form 1800)', palm.activeForm && palm.activeForm.id === 1800,
  palm.activeForm ? 'form ' + palm.activeForm.id : 'no form');
check('game board drawn (players / tiles)', fbPx() > 1000, fbPx() + ' px');
const boardFb = fb();
run(12000000);
check('board waits for the player (no self-play on the human turn)', fbEq(boardFb, fb()));
tap(34, 140, 2500000, 6000000); // discard a tile from the player's hand (long-press, same throttle)
check('discarding a tile advances the game (board changes)', !fbEq(boardFb, fb()));
check('no CPU error during play', !cpu.error, cpu.error || '');
check('no unimplemented traps in the whole session', unimplSeen().length === 0, unimplSeen().join(','));
check('errorLog stayed empty', !palm.errorLog || palm.errorLog.length === 0,
  palm.errorLog && palm.errorLog.length ? JSON.stringify(palm.errorLog[0]) : '');

// ---------- direct trap behavior: RctPtInRectangle argument order ----------
{
  const sp0 = cpu.a[7];
  const scratch = 0x2F0000, rect = scratch + 0x100;
  cpu.a[7] = scratch;
  cpu.w16(rect, 10); cpu.w16(rect + 2, 10); cpu.w16(rect + 4, 20); cpu.w16(rect + 6, 20); // x,y,w,h
  cpu.w16(scratch + 0, 15); cpu.w16(scratch + 2, 15); cpu.w32(scratch + 4, rect); // x, y, rP
  palm.traps[0xA1C8](palm);
  check('RctPtInRectangle(15,15) inside -> 1', cpu.d[0] === 1, 'd0=' + cpu.d[0]);
  cpu.w16(scratch + 0, 5); cpu.w16(scratch + 2, 15);
  palm.traps[0xA1C8](palm);
  check('RctPtInRectangle(5,15) outside -> 0', cpu.d[0] === 0, 'd0=' + cpu.d[0]);
  cpu.w16(scratch + 0, 29); cpu.w16(scratch + 2, 29);
  palm.traps[0xA1C8](palm);
  check('RctPtInRectangle(29,29) edge inside -> 1', cpu.d[0] === 1, 'd0=' + cpu.d[0]);
  cpu.a[7] = sp0;
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
