require('./fixture-guard').need('testapp/Rally1000.prc');
'use strict';
/*
 * ToDo 263: the UI color table is reloaded on an app switch
 * (Rally 1000 -> Launcher green screen, user report 2026-12-18).
 *
 * Rally 1000 does not touch the display palette at all. On
 * startup it calls UIColorSetTableEntry(UIFormFill=22, green
 * [0,153,0]) -- its "Background Color" feature -- and never
 * restores it. Parm kept uiColorTable as resident state across
 * app switches, so the Launcher inherited the green form fill
 * (green background, green title text on the black band).
 *
 * On hardware the system reloads the color table when it
 * switches applications (from the Saved Preferences UI color
 * table pref when present, otherwise the hardcoded system
 * table), so an app's UIColorSetTableEntry changes only affect
 * its own session. The display palette proper (WinPalette) was
 * already session-scoped in Parm; this pins both.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, palmPalette } = require('../parmos.js');
const { launchApp, parsePrc, parseDbImage } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const APP = fs.readFileSync(path.join(ROOT, 'testapp/Rally1000.prc'));
const LAUNCHER = fs.readFileSync(path.join(ROOT, 'bundleApp/Launcher.prc'));
const PEN = 0xFF0000, BTN = 0xFF0006;
const SCR = 0x60000;
function call(palm, trap, setup) {
  const cpu = palm.cpu;
  const savedA7 = cpu.a[7];
  cpu.a[7] = SCR;
  for (let i = 0; i < 32; i++) cpu.w8(SCR + i, 0);
  if (setup) setup(cpu);
  palm.traps[trap](palm);
  const ret = cpu.d[0] >>> 0;
  cpu.a[7] = savedA7; // the app is parked in its event loop
  return ret;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const run = virtualRun(cpu, palm, { base: 0 });
launchApp(cpu, palm, APP, {
  systemBytes: SYS, installedApps: [APP, LAUNCHER],
  embeddedApps: [LAUNCHER],
});
run(5000000);
const b = palm.alert && palm.alert.buttons[0];
check('Rally startup alert is up', !!b);
if (b) {
  const cx = b.x + (b.w >> 1), cy = b.y + (b.h >> 1);
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, cx); cpu.w16(PEN + 4, cy);
  run(500000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, cx); cpu.w16(PEN + 4, cy);
  run(500000); run(3000000);
}
check('Rally sets UIFormFill green for its own session',
  palm.uiColorTable[22].join(',') === '0,153,0',
  palm.uiColorTable[22].join(','));
check('Rally never touches the display palette',
  palm._sysPalette()[0].join(',') === palmPalette(8)[0].join(',') &&
  !palm.callCounts.get(0xA39D) && !palm.callCounts.get(0xA374));

// Also dirty the display palette itself (WinPalette entry 0 ->
// green): it must likewise not survive the switch.
cpu.w8(SCR + 64, 0); cpu.w8(SCR + 65, 0);
cpu.w8(SCR + 66, 153); cpu.w8(SCR + 67, 0);
call(palm, 0xA39D, (c) => { // WinPalette(winPaletteSet, 0, 1, tableP)
  c.w16(SCR, 1 << 8); c.w16(SCR + 2, 0);
  c.w16(SCR + 4, 1); c.w32(SCR + 6, SCR + 64);
});
check('WinPalette entry 0 is green in-session',
  palm._sysPalette()[0].join(',') === '0,153,0',
  palm._sysPalette()[0].join(','));

// HOME: Rally exits without restoring either table.
cpu.mem[BTN] = 1; run(500000);
cpu.mem[BTN] = 0; run(5000000);
check('Rally exits on HOME', palm.appExited && !cpu.error,
  'exited=' + palm.appExited + ' err=' + cpu.error);

// Switch to the Launcher the way template.html does.
const resetOpts = {
  installedPrCs: [APP, LAUNCHER].map(x => parseDbImage(x)),
  nextPrc: parsePrc(LAUNCHER), systemPrc: parsePrc(SYS),
};
check('session reset is allowed', palm.canResetAppSession(resetOpts).ok);
const reset = palm.resetAppSession(resetOpts);
check('session reset succeeds', reset.ok, reset.reasons.join(','));
palm._setScreenMode(8, true);
launchApp(cpu, palm, LAUNCHER, {
  systemBytes: SYS, installedApps: [APP, LAUNCHER],
  embeddedApps: [LAUNCHER],
});
run(5000000);
check('UIFormFill is back to white in the Launcher session',
  palm.uiColorTable[22].join(',') === '255,255,255',
  palm.uiColorTable[22].join(','));
check('display palette entry 0 is back to the default',
  palm._sysPalette()[0].join(',') === palmPalette(8)[0].join(','),
  palm._sysPalette()[0].join(','));
const t = palm._screenTarget();
// The title text is drawn in the form-fill color on the black
// title band: green (index 212, nearest to [0,153,0]) before the
// fix, white (index 0) after it. (The form background itself is
// not erased by a non-modal form draw, so it stays the cleared
// framebuffer either way in this headless switch.)
let titleGreen = 0, titleWhite = 0;
for (let y = 0; y < 15; y++)
  for (let x = 0; x < 80; x++) {
    const v = palm._getVal(t, x, y);
    if (v === 212) titleGreen++;
    if (v === 0) titleWhite++;
  }
check('Launcher title text is white, not Rally green',
  titleWhite > 50 && titleGreen === 0,
  'white ' + titleWhite + ' green ' + titleGreen);

// The recreate path must not resurrect the table either: an old
// resident bundle carrying uiColorTable is ignored on import.
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
palm2.importSystemResidentState({
  uiColorTable: palm.uiColorTable.map(() => [0, 153, 0]),
});
check('resident import ignores a carried UI color table',
  palm2.uiColorTable[22].join(',') === '255,255,255',
  palm2.uiColorTable[22].join(','));
check('resident export no longer carries the UI color table',
  !('uiColorTable' in palm.exportSystemResidentState()));

// A saved-pref color table (creator 'syst', ID 17+depth) is the
// reload source when present: that is how color-theme utilities
// make their colors stick across switches.
const theme = new Uint8Array(30 * 4);
for (let i = 0; i < 30; i++) {
  theme[i * 4] = i;
  theme[i * 4 + 1] = 255; theme[i * 4 + 2] = 255; theme[i * 4 + 3] = 255;
}
theme[22 * 4 + 1] = 12; theme[22 * 4 + 2] = 34; theme[22 * 4 + 3] = 56;
palm.appPrefs.set((0x73797374) + '/25/s', { version: 1, bytes: theme });
palm.uiColorTable[22] = [0, 153, 0]; // outgoing app's change
palm.beginAppSession(null);
check('saved-pref UI color table reloads on switch',
  palm.uiColorTable[22].join(',') === '12,34,56',
  palm.uiColorTable[22].join(','));
palm.appPrefs.set((0x73797374) + '/25/s',
  { version: 1, bytes: new Uint8Array(10) }); // wrong size: ignored
palm.beginAppSession(null);
check('wrong-sized saved-pref table is ignored (defaults)',
  palm.uiColorTable[22].join(',') === '255,255,255',
  palm.uiColorTable[22].join(','));

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
