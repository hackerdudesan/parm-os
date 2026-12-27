'use strict';
/*
 * §4-171 pins (ToDo 75): BigClock's selected tab rendered BLACK in
 * Parm but dark blue (51,0,153) with white text on the IIIc + OS 3.5
 * reference. Two general-path defects, both in the UI color path:
 *
 *  1. The UI color table held only 16 entries in a frame/fill
 *     alternating pattern, in the wrong enum order. The documented
 *     order (Palm OS SDK Reference, "UI Color List",
 *     UIColorTableEntries) is UIObjectFrame 0, UIObjectFill 1,
 *     UIObjectForeground 2, UIObjectSelectedFill 3,
 *     UIObjectSelectedForeground 4, UIMenuFrame 5, ..., 
 *     UIFieldText 11, ..., UIFormFrame 21, UIFormFill 22, ...,
 *     UIWarning 29 -- 30 entries. Parm's entry 3 was white, entry 4
 *     black, the menu/field groups were shifted, and every entry
 *     >= 16 fell back to black in UIColorGetTableEntryIndex/RGB:
 *     BigClock's WinSetBackColor(UIColorGetTableEntryIndex(
 *     UIFormFill)) painted a black block at the top right, and its
 *     WinSetTextColor(UIColorGetTableEntryIndex(UIFieldText)) got
 *     white instead of black.
 *  2. _drawControl painted a selected text button with the app's
 *     current fore/back colors (foreColor 255 = black at 8bpp)
 *     instead of UIObjectSelectedFill / UIObjectSelectedForeground,
 *     which the OS uses to draw controls. At 1bpp the UI colors
 *     collapse to the legacy boolean behaviour, pinned below.
 *
 * §4-227 pins (ToDo 156): after switching tabs, BigClock's
 * unselected tabs rendered PINK (palette index 1, 255,204,255).
 * The app leaves fore/text color at index 1 after drawing its
 * digits, and the tab-group redraw on penUp painted the unselected
 * push buttons with the application's current fore/back colors.
 * Controls are OS-drawn in the UI colors (UIObjectFrame /
 * UIObjectFill / UIObjectForeground, SDK Reference Document
 * 3003-002, "UI Color List"), so _drawControl now swaps in the UI
 * foreground/fill pair at depth > 1 and restores the app's state.
 *
 * Ground truth: the IIIc reference's selected tab is RGB (51,0,153)
 * fill with white text (user-verified 2026-12-06); the fill geometry
 * is unchanged by the fix (735 px in the tab's bounds region before
 * and after, only the palette value changes 255 -> the (51,0,153)
 * entry), the unselected tabs are pixel-identical, and the title-bar
 * "1" push button (also a text push button) follows the same path.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, palmPalette } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const pal8 = palmPalette(8);
const PURPLE = pal8.findIndex(c => c[0] === 51 && c[1] === 0 && c[2] === 153);

// ---------- 1. UI color table defaults + UIColor traps ----------
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  const scratch = 0x2F0000;
  function call(trap, setup) {
    cpu.a[7] = scratch;
    for (let i = 0; i < 64; i++) cpu.w8(scratch + i, 0);
    if (setup) setup();
    palm.traps[trap](palm);
    return cpu.d[0] & 0xFF;
  }
  const idxOf = (which) => call(0xA3A4, () => cpu.w8(scratch, which)); // UIColorGetTableEntryIndex
  const rgbOf = (which) => {
    const rgbP = scratch + 0x100;
    call(0xA3A5, () => { cpu.w8(scratch, which); cpu.w32(scratch + 2, rgbP); }); // UIColorGetTableEntryRGB
    return [cpu.r8(rgbP + 1), cpu.r8(rgbP + 2), cpu.r8(rgbP + 3)];
  };
  check('UI color table has all 30 documented entries', palm.uiColorTable.length === 30, 'len=' + palm.uiColorTable.length);
  check('UIObjectSelectedFill (3) RGB is (51,0,153)', JSON.stringify(rgbOf(3)) === '[51,0,153]', JSON.stringify(rgbOf(3)));
  check('UIObjectSelectedFill (3) index resolves to the (51,0,153) palette entry', idxOf(3) === PURPLE && PURPLE > 0, 'idx=' + idxOf(3) + ' purpleIdx=' + PURPLE);
  check('UIObjectSelectedForeground (4) is white', JSON.stringify(rgbOf(4)) === '[255,255,255]' && idxOf(4) === 0);
  check('UIObjectForeground (2) is black (Date Book time bar)', JSON.stringify(rgbOf(2)) === '[0,0,0]' && pal8[idxOf(2)].join() === '0,0,0');
  check('UIFormFill (22) is white, not the old black fallback', JSON.stringify(rgbOf(22)) === '[255,255,255]' && idxOf(22) === 0, 'idx=' + idxOf(22));
  check('UIFormFrame (21) is purple (ToDo 472, IIIc-measured)', JSON.stringify(rgbOf(21)) === '[51,0,153]' && idxOf(21) === PURPLE);
  check('UIFieldText (11) is black, not white', JSON.stringify(rgbOf(11)) === '[0,0,0]' && pal8[idxOf(11)].join() === '0,0,0', 'idx=' + idxOf(11));
  check('UIFieldBackground (10) is white', JSON.stringify(rgbOf(10)) === '[255,255,255]' && idxOf(10) === 0);
  check('UIMenuSelectedFill (8) shares the selected fill', JSON.stringify(rgbOf(8)) === '[51,0,153]' && idxOf(8) === PURPLE);
  check('last entry UIWarning (29) resolves (no black fallback crash)', pal8[idxOf(29)] !== undefined);
}

// ---------- 2. _drawControl: selected text push button ----------
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  const t = palm._screenTarget();
  const ctl = (value) => ({
    type: 1, style: 1, id: 1501, text: 'Time', value,
    bounds: { x: 10, y: 10, w: 40, h: 20 }, attr: 0xD100, state: 0,
  });
  palm._withScreen(() => palm._drawControl(ctl(1)));
  const fillV = palm._getVal(t, 25, 25); // interior, away from the label
  check('8bpp selected push button fills with UIObjectSelectedFill', fillV === PURPLE && pal8[fillV].join() === '51,0,153', 'val=' + fillV);
  let whitePx = 0, purplePx = 0;
  for (let y = 9; y < 31; y++) for (let x = 9; x < 51; x++) {
    const v = palm._getVal(t, x, y);
    if (v === 0) whitePx++; else if (v === PURPLE) purplePx++;
  }
  check('8bpp selected push button label is white on the purple fill', whitePx > 20 && purplePx > 600, `white=${whitePx} purple=${purplePx}`);
  palm._setScreenMode(8, true);
  palm._withScreen(() => palm._drawControl(ctl(0)));
  check('8bpp unselected push button stays white fill / black frame', palm._getVal(t, 25, 25) === 0 && pal8[palm._getVal(t, 9, 9)].join() === '0,0,0',
    'fill=' + palm._getVal(t, 25, 25) + ' frame=' + palm._getVal(t, 9, 9));
  // §4-227: an unselected push button drawn while the app has left
  // fore/text at palette index 1 (pink) still paints in the UI
  // colors (white fill, black frame/label), and the app's draw
  // state is restored afterwards.
  palm.foreColor = 1; palm.backColor = 0; palm.textColor = 1;
  palm.drawTarget = palm._screenTarget();
  palm._drawControl(ctl(0));
  let pinkPx = 0, blackPx = 0;
  for (let y = 9; y < 31; y++) for (let x = 9; x < 51; x++) {
    const v = palm._getVal(t, x, y);
    if (v === 1) pinkPx++; else if (v === 255) blackPx++;
  }
  check('8bpp unselected push button ignores app fore/text color (no pink)', pinkPx === 0 && blackPx > 50,
    `pink=${pinkPx} black=${blackPx}`);
  check('control draw restores the app fore/back/text colors',
    palm.foreColor === 1 && palm.backColor === 0 && palm.textColor === 1,
    `fore=${palm.foreColor} back=${palm.backColor} text=${palm.textColor}`);
  // 1bpp: the legacy boolean behaviour is bit-exact (dark fill, light text).
  palm._setScreenMode(1, false);
  palm._withScreen(() => palm._drawControl(ctl(1)));
  const t1 = palm._screenTarget();
  check('1bpp selected push button still fills black (bit set)', palm._getVal(t1, 25, 25) === 1 && palm._getVal(t1, 25, 15) === 1);
}

// ---------- 3. BigClock integration ----------
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  const DIR = __dirname + '/../bundleApp/';
  launchApp(cpu, palm, fs.readFileSync(DIR + '../testapp/real/BigClock.prc'),
    { systemBytes: new Uint8Array(fs.readFileSync(DIR + 'System.prc')) });
  let i = 0;
  while (i < 4000000 && !cpu.halted && !palm.appExited) { cpu.step(); i++; }
  const t = palm._screenTarget();
  const region = (x0, x1, y0, y1) => {
    const m = new Map();
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = palm._getVal(t, x, y); m.set(v, (m.get(v) || 0) + 1); }
    return m;
  };
  const time = region(0, 40, 140, 160), alarm = region(41, 80, 140, 160), title1 = region(78, 90, 1, 13), topRight = region(115, 160, 0, 12);
  check('BigClock selected Time tab is filled (51,0,153)', (time.get(PURPLE) || 0) >= 700, 'purple=' + (time.get(PURPLE) || 0));
  check('BigClock selected Time tab has white text and no black (255) fill', (time.get(0) || 0) >= 30 && !time.has(255),
    `white=${time.get(0) || 0} has255=${time.has(255)}`);
  check('BigClock unselected Alarm tab has no purple and stays white/black', !alarm.has(PURPLE) && (alarm.get(0) || 0) > 600,
    `purple=${alarm.get(PURPLE) || 0} white=${alarm.get(0) || 0}`);
  check('BigClock title "1" push button is filled (51,0,153)', (title1.get(PURPLE) || 0) >= 100, 'purple=' + (title1.get(PURPLE) || 0));
  // (The remaining idx-230 pixels there are the black digits of the
  // small clock text itself -- 65 px; the pre-fix block was 475 px
  // of 230 with only 65 white px in the region.)
  check('BigClock top-right UIFormFill erase is white (no black block)', (topRight.get(0) || 0) > 300 && (topRight.get(230) || 0) <= 100,
    `white=${topRight.get(0) || 0} idx230=${topRight.get(230) || 0}`);
  // §4-227: switch tabs (Alarm, then Timer). The group redraw on
  // penUp happens while the app has left fore/text at index 1;
  // the unselected tabs must stay black-on-white, never pink.
  const PEN = 0xFF0000;
  const setPen = (down, x, y) => { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const runSteps = (n) => { for (let k = 0; k < n && !cpu.halted && !palm.appExited; k++) cpu.step(); };
  const tap = (x, y) => { setPen(true, x, y); runSteps(400000); setPen(false, x, y); runSteps(800000); };
  tap(60, 150); tap(140, 150);
  const tabs = region(0, 160, 140, 160);
  check('BigClock unselected tabs are not pink after tab switches', !tabs.has(1),
    'pink=' + (tabs.get(1) || 0));
  check('BigClock tabs after switches: selected purple, unselected black ink',
    (tabs.get(PURPLE) || 0) >= 700 && (tabs.get(255) || 0) >= 200,
    `purple=${tabs.get(PURPLE) || 0} black=${tabs.get(255) || 0}`);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
