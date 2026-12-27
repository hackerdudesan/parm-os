'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc', 'testapp/STASOL_GRAY.PRC');
// Parm OS STASOL_GRAY regression test (2026-11-24, rewritten for the
// color round; §4-174 reworked the boot path again):
// The user-supplied game (testapp/STASOL_GRAY.PRC, "Star Soldier",
// creator HUSS) is the GRAYSCALE edition. In the 1bpp era it exited
// right after startup, which was first attributed to a capability
// check ("grayscale binary refuses a 1bpp device"). That diagnosis
// was WRONG. Tracing the startup showed the app reads the display
// capabilities, sets its preferences, and then dies inside its
// prefs loader: it reserves exactly 78 bytes for the system
// preferences and our PrefGetPreferences wrote an 86-byte struct,
// smashing the
// saved frame pointer and return address on its stack. With the
// struct size fixed the app boots to its game form (1001) with
// genuine 4-level gray rendering and sits in its event loop.
// The app's grayscale library (gray.c) never Sets a depth itself:
// it follows Palm's documented SetDefaultDepth pattern (Palm dev
// support KB "Seeing Gray", quoting the SystemMgr.h comment on
// sysFtrNumDisplayDepth: the feature holds the DEFAULT depth and
// is "used by ScrDisplayMode when setting the default display
// depth") -- FtrSet('psys', 7, 2) followed by WinScreenMode
// SetToDefaults -- and then blits into the framebuffer with
// hard-coded 2bpp packing (40 bytes/row). Until §4-174 Parm's
// SetToDefaults ignored the feature and always landed on the 8bpp
// color device default (SS4-31), so the whole rendering packed
// into the top ~38 rows, tiled 4x (ToDo 51). The trap now honours
// an FtrSet default depth, so the app reaches depth 2 through the
// real OS path and this test no longer simulates a grayscale
// device. This test pins:
//  1. PrefGetPreferences writes exactly 18 bytes (the V10 struct,
//     measured on the real OS 3.5 ROM in ToDo 497; guard bytes
//     behind the destination buffer survive).
//  2. The app does NOT exit: form 1001 is up at depth 2, the
//     screen uses all four gray levels, and EvtGetEvent keeps
//     being called (a live event loop, not a hang).
//  3. No CPU error, no unimplemented traps, empty errorLog.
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
let evtCount = 0;
const origEvt = palm.traps[0xA11D];
palm.traps[0xA11D] = (os) => { evtCount++; return origEvt(os); };
// No device simulation (§4-174): the machine boots at its real
// 8bpp color default, and the app's own FtrSet('psys',7,2) +
// WinScreenMode SetToDefaults sequence must land it on depth 2
// through the OS path alone. (The OS-level contract without an
// FtrSet default -- GetDefaults/SetToDefaults = 8bpp color -- is
// pinned by color-test.js and amida-flow-test.js.)
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(T + 'STASOL_GRAY.PRC')),
  { systemBytes, installedApps: installed });
const run = virtualRun(cpu, palm);
function unimplSeen() { return palm.trapLog.map(t => trapName(t.trap)); }
function scrDist() {
  const s = palm._screenTarget(); const dist = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) dist[palm._getVal(s, x, y)]++;
  return dist;
}

// ---------- the prefs struct size that unblocked the app ----------
{
  const scratch = 0x2F0000, buf = scratch + 0x100;
  for (let i = 0; i < 128; i++) cpu.w8(buf + i, 0xEE);
  cpu.a[7] = scratch;
  cpu.w32(scratch, buf);
  palm.traps[0xA22C](palm); // PrefGetPreferences(buf)
  let guardsOk = true;
  for (let i = 18; i < 128; i++) if (cpu.mem[buf + i] !== 0xEE) guardsOk = false;
  check('PrefGetPreferences writes exactly 18 bytes (V10 struct, ToDo 497)', guardsOk);
  check('PrefGetPreferences fills the struct (version byte written)', cpu.mem[buf + 1] !== 0xEE, 'version=' + cpu.mem[buf + 1]);
}

// ---------- the app boots to its grayscale game screen ----------
run(8000000);
check('app does not exit at startup', !palm.appExited);
check('game form (1001) is up', palm.activeForm && palm.activeForm.id === 1001,
  palm.activeForm ? 'form ' + palm.activeForm.id : 'no form');
check('screen is at depth 2 (FtrSet default depth + SetToDefaults)', palm.screenDepth === 2,
  'depth ' + palm.screenDepth);
// ToDo 160: the app blits through displayAddrV20 read from the draw
// window, which since SS4-214 is the form's own WindowType. That
// struct must carry the real framebuffer address (FB = 0xF00000 for
// this full-screen form), not zeros -- a zeroed struct sent the
// blit to address 0 and left the game screen blank.
check('form window displayAddrV20 points at the framebuffer',
  palm.activeForm && cpu.r32(palm.activeForm.ptr + 4) === 0xF00000,
  palm.activeForm ? '0x' + cpu.r32(palm.activeForm.ptr + 4).toString(16) : 'no form');
const dist = scrDist();
check('game screen renders with all four gray levels',
  dist[1] > 100 && dist[2] > 100 && dist[3] > 100,
  JSON.stringify(dist));
const evtsBefore = evtCount;
run(8000000);
check('event loop is alive (EvtGetEvent keeps firing)', evtCount > evtsBefore,
  evtsBefore + ' -> ' + evtCount);
check('app still has not exited', !palm.appExited);
check('no CPU error', !cpu.error, cpu.error || '');
check('no unimplemented traps', unimplSeen().length === 0, unimplSeen().join(','));
check('errorLog stayed empty', !palm.errorLog || palm.errorLog.length === 0,
  palm.errorLog && palm.errorLog.length ? JSON.stringify(palm.errorLog[0]) : '');

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
