'use strict';
/* ToDo 476: ClockHack settings form.
 *
 * Launching ClockHack shows the settings form (tFRM 1000) and
 * installs nothing by itself; the checkbox (id 1001, style 2) is
 * both the install/remove switch and the state display, Done
 * (id 1002) exits. Installed state is detected by the 'CLKH'
 * magic at currentTrapAddress-4 (patch header: +0 original
 * address, +4 lastSec, +8 magic, entry +12); removal restores
 * the original address read from the resident header at
 * current-12. Pinned here: uninstalled launch (form up, checkbox
 * off, no patch), checkbox on installs, the clock draws in the
 * next app after switching, returning shows the checkbox on,
 * checkbox off removes it (zero clock draws in the next app),
 * and turning it on again re-installs and draws again.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, beginAppSession, parsePrc, parseDbImage } =
  require('../prcloader.js');
const { buildClockHackPrc, CLOCKHACK_UI } = require('../testapp/make-prc.js');
const { virtualRun } = require('./vclock.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const D = path.join(__dirname, '..', 'bundleApp') + '/';
const hack = buildClockHackPrc();
const memo = new Uint8Array(fs.readFileSync(D + 'MemoPad.prc'));
const sys = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const cpu = new CPU68K(), palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, hack, {
  systemBytes: sys, installedApps: [hack, memo], embeddedApps: [memo],
});
const run = virtualRun(cpu, palm);
const PEN = 0xFF0000;
const tap = (b) => {
  const x = b.x + (b.w >> 1), y = b.y + (b.h >> 1);
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(400000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(1000000);
};
const checkboxValue = () => {
  const f = palm.activeForm;
  const o = f && f.objects.find(o => o.id === CLOCKHACK_UI.checkbox.id);
  return o ? (o.value !== undefined ? o.value : (o.attr & 0x1000 ? 1 : 0)) : -1;
};
const installed = () => palm._trapOverrides.has(0xA11D);
// Count WinDrawChars("HH:MM:SS", 8, 0, 0) calls from the patch
// (top-left ink alone would also match MemoPad's title bar).
let clockDraws = 0;
const origWDC = palm.traps[0xA220];
palm.traps[0xA220] = (os) => {
  const p = os.a32(0), len = os.a16(4);
  let s = '';
  for (let k = 0; k < len; k++) s += String.fromCharCode(cpu.r8(p + k));
  if (len === 8 && os.a16(6) === 0 && os.a16(8) === 0 &&
      /^\d\d:\d\d:\d\d$/.test(s)) clockDraws++;
  return origWDC(os);
};
function switchTo(prc, embedded) {
  // A real switch delivers appStopEvent first (HOME edge): the
  // outgoing app exits and any live EvtGetEvent trap chain
  // unwinds, so the persistent reset is not blocked by it.
  if (!palm.appExited && !cpu.error) {
    cpu.mem[0xFF0006] = 1; run(400000);
    cpu.mem[0xFF0006] = 0;
    if (!palm.appExited) run(1000000);
  }
  const reset = palm.resetAppSession({
    installedPrCs: [hack, memo].map(b => parseDbImage(new Uint8Array(b))),
    nextPrc: parsePrc(new Uint8Array(prc)),
    systemPrc: parsePrc(new Uint8Array(sys)),
  });
  check('476: app switch reset ok', reset.ok === true,
    JSON.stringify(reset.reasons));
  beginAppSession(cpu, palm, parsePrc(new Uint8Array(prc)), {
    systemBytes: sys, installedApps: [hack, memo], embeddedApps: embedded,
  });
  run(1000000);
}

// Uninstalled launch: settings form up, checkbox off, no patch.
run(1000000);
check('476: launch shows the settings form, app still running',
  palm.activeForm && palm.activeForm.id === CLOCKHACK_UI.formId &&
  !palm.appExited && !cpu.error, cpu.error || '');
check('476: launch alone does not install, checkbox off',
  !installed() && checkboxValue() === 0,
  'installed=' + installed() + ' checkbox=' + checkboxValue());

// ToDo 477: About button shows the Hack Test notice, OK closes it,
// install state untouched.
tap(CLOCKHACK_UI.about);
check('477: About alert up with Hack Test notice',
  !!palm.alert && palm.alert.title === 'ClockHack' &&
  palm.alert.lines.join(' ').includes('Hack Test'),
  palm.alert ? palm.alert.title + '/' + palm.alert.lines.join(' ') : 'no alert');
if (palm.alert) tap(palm.alert.buttons[0]);
check('477: OK closes About, back on settings, still uninstalled',
  !palm.alert && palm.activeForm && palm.activeForm.id === CLOCKHACK_UI.formId &&
  !installed() && checkboxValue() === 0 && !cpu.error, cpu.error || '');

// Checkbox on installs; Done exits with the patch resident.
tap(CLOCKHACK_UI.checkbox);
check('476: checkbox on installs the patch',
  installed() && checkboxValue() === 1 && !cpu.error, cpu.error || '');
const entry = palm._trapOverrides.get(0xA11D);
check("476: 'CLKH' magic at entry-4",
  cpu.r32(entry - 4) === 0x434C4B48,
  'magic=' + cpu.r32(entry - 4).toString(16));
tap(CLOCKHACK_UI.done);
check('476: Done exits, patch stays resident',
  palm.appExited && installed() && !cpu.error, cpu.error || '');

// Switch to MemoPad: the clock draws there.
clockDraws = 0;
switchTo(memo, [memo]);
check('476: patch resident across the switch', installed());
run(3000000);
check('476: clock draws in the next app', clockDraws > 0,
  'clockDraws=' + clockDraws);

// Back to ClockHack: the checkbox shows the installed state.
switchTo(hack, [hack, memo]);
check('476: returning shows checkbox on, still installed',
  checkboxValue() === 1 && installed() && !cpu.error, cpu.error || '');

// Checkbox off removes it; Done, then zero draws in MemoPad.
tap(CLOCKHACK_UI.checkbox);
check('476: checkbox off removes the patch',
  !installed() && checkboxValue() === 0 && !cpu.error, cpu.error || '');
tap(CLOCKHACK_UI.done);
clockDraws = 0;
switchTo(memo, [memo]);
run(3000000);
check('476: no clock draws after removal', clockDraws === 0 && !installed(),
  'clockDraws=' + clockDraws);

// On again: re-installs and draws again in the next app.
switchTo(hack, [hack, memo]);
check('476: returning after removal shows checkbox off',
  checkboxValue() === 0 && !installed(), 'checkbox=' + checkboxValue());
tap(CLOCKHACK_UI.checkbox);
check('476: checkbox on again re-installs',
  installed() && checkboxValue() === 1 && !cpu.error, cpu.error || '');
tap(CLOCKHACK_UI.done);
clockDraws = 0;
switchTo(memo, [memo]);
run(3000000);
check('476: clock draws again after re-install', clockDraws > 0,
  'clockDraws=' + clockDraws);
palm.traps[0xA220] = origWDC;

console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
