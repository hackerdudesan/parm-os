'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/zanac-trc.prc');
/*
 * §4-115 (ToDo 48): zanac-trc must show its title screen at launch.
 *
 * User report (2026-11-30 batch comparison): on the real OS 3.5 the
 * title (TOP SCORE / ZANAC / GAME START...) is up immediately after
 * launch; on Parm the screen stayed white (ink 0) until a rocker
 * press. Measured root cause (dev VM, 2026-12-01): the game
 * composites the title into an offscreen window at startup and
 * flips it to the display from its application-level event
 * handling once the launch sequence completes; its form handler
 * then calls FrmDrawForm on frmOpen as usual. Parm left the form
 * undrawn until that dispatch, so FrmDrawForm -- an
 * erase-and-redraw on an undrawn form -- wiped the flipped title
 * (non-background pixels 21,483 -> 0) and, the flip being one-shot,
 * the screen stayed white. On the real OS the form is already in
 * the drawn state by then (FrmDrawForm is a no-op on a drawn form,
 * §4-47), which is only possible if activation itself paints the
 * form. Fix: FrmSetActiveForm now draws the newly active form
 * (parmos.js, trap $A174).
 *
 * This suite pins the behaviour on the app: with NO
 * input at all, the title must be on screen after launch, at both
 * the default colour depth and at 1bpp, and a rocker press must
 * still move the menu selection (the one-shot flip state machine
 * keeps working).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// Non-background pixel count of the display, via the same palette
// luminance rule the compare harness uses (lum < 128 = ink).
function screenInk(palm) {
  const t = palm._screenTarget();
  const pal = palm.screenPaletteRGB();
  const mem = palm.cpu.mem, depth = t.depth || 1;
  const ppb = 8 / depth, mask = (1 << depth) - 1;
  let ink = 0;
  for (let y = 0; y < 160; y++) {
    for (let x = 0; x < 160; x++) {
      const byte = mem[t.base + y * t.rowBytes + ((x / ppb) | 0)];
      const v = depth === 8 ? byte : (byte >> (8 - depth - (x % ppb) * depth)) & mask;
      const c = pal[v] || [255, 255, 255];
      const lum = Math.round(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]);
      if (lum < 128) ink++;
    }
  }
  return ink;
}
function screenHash(palm) {
  const t = palm._screenTarget();
  let h = 0;
  for (let i = 0; i < t.rowBytes * 160; i += 7) h = ((h * 31) + palm.cpu.mem[t.base + i]) >>> 0;
  return h;
}

function boot(depth) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (depth) palm._setScreenMode(depth, depth === 8);
  let vnow = 0;
  palm.nowFn = () => vnow;
  const run = (n) => {
    let i = 0;
    while (i < n && !cpu.halted && !palm.appExited && !cpu.error) {
      try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
      i++;
      if ((i & 8191) === 0) vnow += 5;
    }
  };
  launchApp(cpu, palm, fs.readFileSync(path.join(__dirname, '../testapp/zanac-trc.prc')), {
    systemBytes: fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')),
  });
  run(5000000);
  return { cpu, palm, run };
}

// --- default depth (8bpp colour, the phone default) ---
{
  const { cpu, palm, run } = boot(0);
  const ink = screenInk(palm);
  check('title screen is up at launch with no input (8bpp)', ink > 10000, 'ink=' + ink);
  check('form 1000 is active', !!palm.activeForm && palm.activeForm.id === 1000,
    'form=' + (palm.activeForm && palm.activeForm.id));
  check('no errors at launch', !cpu.error && palm.errorLog.length === 0 && palm.trapLog.length === 0,
    (cpu.error || '') + JSON.stringify(palm.errorLog) + JSON.stringify(palm.trapLog));
  const h0 = screenHash(palm);
  palm.setKeyState(0x0C, true); // rocker down: selection must move
  run(400000);
  palm.setKeyState(0x0C, false);
  run(400000);
  check('rocker down still moves the title selection', screenHash(palm) !== h0 && screenInk(palm) > 10000,
    'ink=' + screenInk(palm));
}

// --- 1bpp (the batch-comparison depth) ---
{
  const { palm } = boot(1);
  const ink = screenInk(palm);
  check('title screen is up at launch with no input (1bpp)', ink > 10000, 'ink=' + ink);
}

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
