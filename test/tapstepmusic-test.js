'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc', 'testapp/TapStepMusic.prc');
// Parm OS TapStepMusic regression test (2026-11-24):
// The user-supplied step-sequencer (testapp/TapStepMusic.prc) lit up
// the phone error log with $A118 x34 and $A29D x2 on the old build.
// Those are CtlSetUsable (0xA118) and GsiEnable (0xA29D); both are
// implemented now (with CtlSetEnabled / CtlEnabled and the rest of
// the Gsi state family). Three more gaps surfaced while testing:
//  1. The title screen stayed blank: its 160x160 background is a
//     2bpp compressed bitmap whose color-table flag hid a 4-byte
//     toolchain prefix (see amida-flow-test); _decodeBitmap now
//     skips it correctly and threshold-converts 2bpp art for
//     pointer-drawn bitmaps, so the title renders.
//  2. Playback called WinInvertLine (0xA216) for its playhead --
//     the missing sibling of WinDrawLine / WinDrawGrayLine /
//     WinEraseLine -- plus WinSetColors (0xA304). Both implemented.
//  3. Playback's sequencing math runs on the compiler's runtime
//     float traps: FlpEmDispatch (0xA306, selector in D2) was
//     unimplemented, so every _d_add / _d_mul / _d_itod returned 0.
//     Implemented for the full sysFloatEm_* selector range.
// Flow covered: title (form 1000) -> tap the mascot (bottom-right)
// -> main sequencer UI (the transition plays an intro sequence and
// takes ~40M steps) -> tap the play panel -> playback animates,
// with zero unimplemented traps and zero errors throughout.
// Color round (2026-11-24): the app asks WinScreenMode for depth 2
// at startup and now actually gets it (it used to be refused and the
// app fell back to threshold-converted mono). The framebuffer
// helpers below are depth-aware; every assertion is unchanged.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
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
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(T + 'TapStepMusic.prc')),
  { systemBytes, installedApps: installed });
const PEN = 0xFF0000, FB = 0xF00000;
const run = virtualRun(cpu, palm);
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, hold, after) { setPen(x, y, true); run(hold || 150000); setPen(x, y, false); run(after || 3000000); }
function fbSize() { return (palm.drawTarget.rowBytes || 20) * 160; }
function fbPx() { // non-white pixels at the current screen depth
  const depth = palm.screenDepth || 1, n = fbSize();
  if (depth === 1) { let px = 0; for (let i = 0; i < n; i++) { let b = cpu.mem[FB + i]; while (b) { px += b & 1; b >>= 1; } } return px; }
  let px = 0; const per = 8 / depth, mask = (1 << depth) - 1;
  for (let i = 0; i < n; i++) { const b = cpu.mem[FB + i]; for (let k = 0; k < per; k++) if ((b >> (8 - depth * (k + 1))) & mask) px++; }
  return px;
}
function fb() { return cpu.mem.slice(FB, FB + fbSize()); }
function fbEq(a, b) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function unimplSeen() { return palm.trapLog.map(t => trapName(t.trap)); }

// ---------- boot: title screen ----------
run(15000000);
check('boots to form 1000', palm.activeForm && palm.activeForm.id === 1000);
check('title screen renders (2bpp background threshold-converted)', fbPx() > 15000, fbPx() + ' px');
check('no CPU error at boot', !cpu.error, cpu.error || '');
check('no unimplemented traps at boot (CtlSetUsable/GsiEnable covered)',
  unimplSeen().length === 0, unimplSeen().join(','));

// ---------- title -> main sequencer UI ----------
const titleFb = fb();
tap(150, 150, 300000, 40000000); // the mascot, bottom-right ("Tap me to CONTINUE")
check('mascot tap reaches the main UI (screen changed)', !fbEq(titleFb, fb()));
check('main UI drawn', fbPx() > 15000, fbPx() + ' px');

// ---------- playback ----------
const mainFb = fb();
tap(127, 133, 300000, 25000000); // play panel
check('playback animates (screen changes)', !fbEq(mainFb, fb()));
check('no CPU error during playback', !cpu.error, cpu.error || '');
check('no unimplemented traps in the whole session', unimplSeen().length === 0, unimplSeen().join(','));
check('errorLog stayed empty', !palm.errorLog || palm.errorLog.length === 0,
  palm.errorLog && palm.errorLog.length ? JSON.stringify(palm.errorLog[0]) : '');

// ---------- direct trap behavior ----------
{
  const sp0 = cpu.a[7], d2_0 = cpu.d[2];
  const scratch = 0x2F0000, resP = scratch + 0x100;
  const dv = new DataView(new ArrayBuffer(8));
  const putD = (off, v) => { dv.setFloat64(0, v); cpu.w32(scratch + off, dv.getUint32(0)); cpu.w32(scratch + off + 4, dv.getUint32(4)); };
  const getD = (p) => { dv.setUint32(0, cpu.r32(p) >>> 0); dv.setUint32(4, cpu.r32(p + 4) >>> 0); return dv.getFloat64(0); };
  cpu.a[7] = scratch;
  // _d_add (sel 51): hidden result pointer, then two doubles by value
  cpu.w32(scratch + 0, resP); putD(4, 1.5); putD(12, 2.25); cpu.d[2] = 51;
  palm.traps[0xA306](palm);
  check('FlpEmDispatch _d_add(1.5, 2.25) = 3.75', getD(resP) === 3.75, 'got ' + getD(resP));
  // _d_itod (sel 8): hidden result pointer, then an Int32
  cpu.w32(scratch + 0, resP); cpu.w32(scratch + 4, -11); cpu.d[2] = 8;
  palm.traps[0xA306](palm);
  check('FlpEmDispatch _d_itod(-11) = -11.0', getD(resP) === -11, 'got ' + getD(resP));
  // _d_dtoi (sel 22): double by value, Int32 back in D0
  putD(0, 3.7); cpu.d[2] = 22;
  palm.traps[0xA306](palm);
  check('FlpEmDispatch _d_dtoi(3.7) = 3', cpu.d[0] === 3, 'd0=' + cpu.d[0]);
  // _d_flt (sel 39): two doubles by value, Boolean in D0
  putD(0, 2.0); putD(8, 3.0); cpu.d[2] = 39;
  palm.traps[0xA306](palm);
  check('FlpEmDispatch _d_flt(2, 3) = true', cpu.d[0] === 1, 'd0=' + cpu.d[0]);
  // _f_add (sel 46): two floats by value, float bits back in D0
  const fv = new DataView(new ArrayBuffer(4));
  fv.setFloat32(0, 1.5); cpu.w32(scratch + 0, fv.getUint32(0));
  fv.setFloat32(0, 2.25); cpu.w32(scratch + 4, fv.getUint32(0));
  cpu.d[2] = 46;
  palm.traps[0xA306](palm);
  fv.setUint32(0, cpu.d[0] >>> 0);
  check('FlpEmDispatch _f_add(1.5, 2.25) = 3.75', fv.getFloat32(0) === 3.75, 'got ' + fv.getFloat32(0));
  cpu.a[7] = sp0; cpu.d[2] = d2_0;
}
check('WinInvertLine trap implemented', typeof palm.traps[0xA216] === 'function');
check('WinSetColors trap implemented', typeof palm.traps[0xA304] === 'function');
check('CtlSetUsable trap implemented', typeof palm.traps[0xA118] === 'function');
check('GsiEnable trap implemented', typeof palm.traps[0xA29D] === 'function');

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
