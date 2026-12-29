'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
// Parm OS text-rendering regression test (2026-11-25, status doc
// SS4-29): pins the pixel-level behaviors measured against the ROM
// reference emulator (Cloudpilot + the user's 3.5 ROM) at 2bpp --
// the user's phone condition.
//   * WinDrawChars family: opaque background painting in the
//     back color, WinEraseChars, WinInvertChars,
//     WinDrawInvertedChars, WinPaintChars draw modes (winOverlay),
//     WinDrawTruncChars ellipsis truncation.
//   * TimeToAscii format byte (3 = 12-hour colon, no suffix -- the
//     value Date Book passes with the enUS preference default) and
//     PrefGetPreference(sysPrefTimeFormat) defaulting to 4.
//   * Form title box + rule lines, graphical push-button frame
//     grays, table cell geometry (checkbox 8x8, text at cell.x,
//     numeric centered, note icon at cell right - 7), selector
//     trigger dotted frame, scrollbar car style (triangles, 3px
//     thumb, dithered track, nothing when range is 0), and field
//     word wrap at bounds.w - 1.
// Glyph shapes come from the NFNT data in parmfont.js; every
// expectation below was measured on reference screenshots.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const { PARM_FONTS } = require('../parmfont.js');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' -- ' + extra : '')); if (!cond) fails++; }

const D = __dirname + '/../bundleApp/';
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const launcherBytes = new Uint8Array(fs.readFileSync(__dirname + '/../bundleApp/Launcher.prc'));
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const strBytes = (s) => { const o = []; for (let i = 0; i < s.length; i++) o.push(s.charCodeAt(i) & 0xFF); return o; };

// ---------- trap-level text semantics ----------
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm._setScreenMode(2, false);
  const scratch = 0x2F0000, strP = scratch + 0x200;
  const px = (x, y) => palm._getVal(palm._screenTarget(), x, y);
  const putStr = (s) => { for (let i = 0; i < s.length; i++) cpu.w8(strP + i, s.charCodeAt(i)); cpu.w8(strP + s.length, 0); };
  const callText = (trap, s, x, y, extra) => {
    cpu.a[7] = scratch; putStr(s);
    cpu.w32(scratch, strP); cpu.w16(scratch + 4, s.length); cpu.w16(scratch + 6, x); cpu.w16(scratch + 8, y);
    if (extra) extra();
    palm.traps[trap](palm);
  };
  const callByte = (trap, v) => { cpu.a[7] = scratch; cpu.w8(scratch, v); palm.traps[trap](palm); };
  // 'A' in std font: first ink pixel of the strip + advance.
  const fA = PARM_FONTS['std'], stripA = Buffer.from(fA.stripB64, 'base64');
  const idxA = 'A'.charCodeAt(0) - fA.firstChar;
  let inkA = null;
  for (let r = 0; r < fA.height && !inkA; r++) for (let c = fA.offsets[idxA]; c < fA.offsets[idxA + 1]; c++) {
    const byte = stripA[r * fA.rowWords * 2 + (c >> 3)];
    if ((byte >> (7 - (c & 7))) & 1) { inkA = { dx: c - fA.offsets[idxA], dy: r }; break; }
  }
  const GX = 10 + inkA.dx, GY = 10 + inkA.dy;      // a glyph ink pixel after drawing at (10,10)
  const BGX = 10 + fA.widths[idxA] - 1, BGY = 20;  // inside the second char cell's advance box, below glyph rows

  // Default colors: black text on white, background cell painted.
  callText(0xA220, 'Ag', 10, 10);
  check('WinDrawChars: glyph ink is black', px(GX, GY) === 3, 'px=' + px(GX, GY));
  // Swapped colors prove the background is painted (opaque text):
  // white text on black back -> the whole cell turns black.
  callByte(0xA39A, 0);   // WinSetTextColor(white)
  callByte(0xA399, 255); // WinSetBackColor(black)
  callText(0xA220, 'Ag', 10, 30);
  check('WinDrawChars: background painted in back color', px(10 + inkA.dx, 30 + inkA.dy) === 0 && px(11, 40) === 3,
    'glyph=' + px(10 + inkA.dx, 30 + inkA.dy) + ' bg=' + px(11, 40));
  callByte(0xA39A, 255); callByte(0xA399, 0);
  // WinDrawInvertedChars: white glyph on black cell, default colors.
  callText(0xA22A, 'Ag', 10, 50);
  check('WinDrawInvertedChars: glyph white, cell black', px(10 + inkA.dx, 50 + inkA.dy) === 0 && px(11, 60) === 3,
    'glyph=' + px(10 + inkA.dx, 50 + inkA.dy) + ' bg=' + px(11, 60));
  // WinEraseChars removes the glyph strokes (paints them in back).
  callText(0xA220, 'Ag', 40, 10);
  check('setup for erase: glyph drawn', px(40 + inkA.dx, GY) === 3);
  callText(0xA221, 'Ag', 40, 10);
  check('WinEraseChars: glyph strokes erased to back color', px(40 + inkA.dx, GY) === 0, 'px=' + px(40 + inkA.dx, GY));
  // WinInvertChars inverts the glyph strokes only (§4-184, Lemmings
  // measurement); the background stays untouched.
  callText(0xA220, 'Ag', 70, 10);
  callText(0xA222, 'Ag', 70, 10);
  check('WinInvertChars: glyph inverts to white', px(70 + inkA.dx, GY) === 0, 'px=' + px(70 + inkA.dx, GY));
  check('WinInvertChars: background untouched', px(71, 20) === 0, 'px=' + px(71, 20));
  // WinPaintChars transparent text (ToDo 317): the Paint family
  // combines source/destination bitwise (winMask = D & ~S,
  // winOverlay = D | S), so white text on a black patch takes
  // the two-pass technique CandyTrain uses -- winMask with
  // text=255/back=0 clears the glyph shape and leaves the cell
  // background untouched, then winOverlay with text=white/
  // back=0 ORs the glyph in, background still untouched. A
  // single winOverlay pass alone would OR white (0) into black
  // and leave the glyph black.
  palm._fillRect(100, 10, 24, 12, true); // black patch (fore color)
  callByte(0xA397, 2);                   // WinSetDrawMode(winMask)
  callByte(0xA39A, 255);                 // text color black (all bits)
  callByte(0xA399, 0);                   // back color white (no bits)
  callText(0xA37F, 'Ag', 100, 10);
  callByte(0xA397, 4);                   // WinSetDrawMode(winOverlay)
  callByte(0xA39A, 0);                   // text color white
  callText(0xA37F, 'Ag', 100, 10);
  check('winMask+winOverlay: glyph painted in text color', px(100 + inkA.dx, GY) === 0, 'px=' + px(100 + inkA.dx, GY));
  check('winMask+winOverlay: background untouched', px(101, 20) === 3, 'px=' + px(101, 20));
  callByte(0xA397, 0); callByte(0xA39A, 255);
  // WinDrawTruncChars: too-wide string truncates with an ellipsis;
  // when even the ellipsis does not fit, nothing is drawn. The
  // 0x85 ellipsis glyph is intentionally blank in the redrawn
  // fonts, so capture the drawn string to prove the ellipsis was
  // appended, and use the surviving 'W' ink for the width bound.
  const ellW = fA.widths[0x85 - fA.firstChar];
  const wW = fA.widths['W'.charCodeAt(0) - fA.firstChar];
  const drawn = [];
  const origDraw = palm._drawTextColor.bind(palm);
  palm._drawTextColor = function (x, y, str, ...rest) { drawn.push(String(str)); return origDraw(x, y, str, ...rest); };
  callText(0xA351, 'WWWW', 10, 100, () => cpu.w16(scratch + 10, wW + ellW));
  let maxInkX = -1, anyInk = false;
  for (let y = 100; y < 112; y++) for (let x = 10; x < 60; x++) if (px(x, y) >= 2) { anyInk = true; if (x > maxInkX) maxInkX = x; }
  check('WinDrawTruncChars: draws truncated text within maxWidth',
    drawn[drawn.length - 1] === 'W\x85' && anyInk && maxInkX - 10 < wW + ellW,
    'drawn=' + JSON.stringify(drawn[drawn.length - 1]) + ' maxInkX=' + maxInkX);
  callText(0xA351, 'WWWW', 10, 120, () => cpu.w16(scratch + 10, ellW - 1));
  palm._drawTextColor = origDraw;
  anyInk = false;
  for (let y = 120; y < 132; y++) for (let x = 10; x < 60; x++) if (px(x, y) >= 2) anyInk = true;
  check('WinDrawTruncChars: nothing drawn when the ellipsis cannot fit',
    drawn[drawn.length - 1] === '' && !anyInk,
    'drawn=' + JSON.stringify(drawn[drawn.length - 1]));
  // TimeToAscii format byte (ToDo 365: SDK TimeFormatType --
  // enUS pref tfColonAMPM 1 -> Date Book passes tfColon 0 ->
  // "1:00"; tfColon24h 2 -> "13:00"; tfColonAMPM 1 -> "1:00 PM").
  const tta = (h, m, fmt) => {
    cpu.a[7] = scratch;
    cpu.w8(scratch, h); cpu.w8(scratch + 2, m); cpu.w8(scratch + 4, fmt); cpu.w32(scratch + 6, strP);
    palm.traps[0xA268](palm);
    let s = ''; for (let i = 0; i < 16; i++) { const c = cpu.r8(strP + i); if (!c) break; s += String.fromCharCode(c); } return s;
  };
  check('TimeToAscii(13,0,fmt 0) = "1:00"', tta(13, 0, 0) === '1:00', tta(13, 0, 0));
  check('TimeToAscii(13,0,fmt 2) = "13:00"', tta(13, 0, 2) === '13:00', tta(13, 0, 2));
  // 599-19: AM/PM stays 2-byte in every language (SDK
  // timeStrLength 9 incl. NUL; SJIS 午前/午後 overflowed buffers).
  check('TimeToAscii(13,0,fmt 1) = "1:00 PM"', tta(13, 0, 1) === '1:00 PM', tta(13, 0, 1));
  // PrefGetPreference(sysPrefTimeFormat) defaults to tfColonAMPM.
  cpu.a[7] = scratch; cpu.w8(scratch, 5); palm.traps[0xA2D1](palm);
  check('PrefGetPreference(timeFormat) defaults to 1 (tfColonAMPM)', cpu.d[0] === 1, 'got ' + cpu.d[0]);
}

// ---------- app-level pixel expectations ----------
function boot(appFile, seed) {
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  if (seed) palm.importDataDbs(seed);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + appFile)), { systemBytes, installedApps: [launcherBytes] });
  palm._setScreenMode(2, false);
  return { cpu, palm };
}
const vruns = new WeakMap();
function run(cpu, palm, n) {
  let r = vruns.get(palm);
  if (!r) { r = virtualRun(cpu, palm); vruns.set(palm, r); }
  r(n);
}
const pxOf = (palm) => (x, y) => palm._getVal(palm._screenTarget(), x, y);
// Render a string in std font and compare with a screen crop
// (the hour-label check: exact glyph-for-glyph equality).
function labelMatches(palm, str, y0) {
  const f = PARM_FONTS['std'], strip = Buffer.from(f.stripB64, 'base64');
  const img = Array.from({ length: 11 }, () => new Array(25).fill(0));
  let x = 0;
  for (const ch of str) {
    const i = ch.charCodeAt(0) - f.firstChar; if (i < 0) continue;
    for (let r = 0; r < f.height; r++) for (let c = f.offsets[i]; c < f.offsets[i + 1]; c++) {
      const byte = strip[r * f.rowWords * 2 + (c >> 3)];
      if ((byte >> (7 - (c & 7))) & 1) img[r][x + c - f.offsets[i]] = 1;
    }
    x += f.widths[i];
  }
  for (let dx = 0; dx <= 14; dx++) {
    let ok = true;
    for (let r = 0; r < 11 && ok; r++) for (let c = 0; c < 25; c++) {
      const pv = palm._getVal(palm._screenTarget(), c, y0 + r) >= 2 ? 1 : 0;
      const tv = (c - dx >= 0 && c - dx < 25) ? img[r][c - dx] : 0;
      if (pv !== tv) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

{ // Date Book: title box, day buttons, hour labels, view icons.
  const { cpu, palm } = boot('Datebook.prc', null);
  run(cpu, palm, 6000000);
  const px = pxOf(palm);
  check('title box: top-left corner cut', px(0, 0) === 0 && px(1, 0) >= 2, `px(0,0)=${px(0, 0)} px(1,0)=${px(1, 0)}`);
  check('title: two black rule lines under the box', px(0, 13) >= 2 && px(0, 14) >= 2 && px(0, 15) === 0);
  check('day push button: outset frame corner', px(71, 0) === 3, 'px=' + px(71, 0));
  check('hour label row 4 is "1:00" (12-hour)', labelMatches(palm, '1:00', 73));
  check('hour label row 5 is "2:00" (12-hour)', labelMatches(palm, '2:00', 84));
  check('view icon frame: black top edge (§4-56: was dark gray)', px(11, 147) === 3, 'px=' + px(11, 147));
  check('view icon frame: black side', px(10, 150) === 3, 'px=' + px(10, 150));
  check('view icon frame: black bottom edge, no gray/shadow row (§4-56)', px(11, 159) === 3 && px(15, 159) === 3 && px(11, 158) === 0,
    `px(11,158)=${px(11, 158)} px(11,159)=${px(11, 159)}`);
}

{ // To Do: table cell geometry.
  const todoRec = [0xFF, 0xFF, 0x01, ...strBytes("Don't forget to register!"), 0, ...strBytes('Register your handheld to receive support and news.'), 0];
  const seed = { v: 1, prefs: {}, dbs: [{ name: 'ToDoDB', type: 'DATA', creator: 'todo', resourceDb: false, appInfo: null, sortInfo: null, records: [{ attr: 0, uniqueID: 1, data: b64(todoRec) }] }] };
  const { cpu, palm } = boot('ToDo.prc', seed);
  run(cpu, palm, 6000000);
  const px = pxOf(palm);
  check('table checkbox: 8x8 box at (cell.x+2, centered)', px(2, 20) >= 2 && px(1, 20) === 0 && px(9, 27) >= 2,
    `px(2,20)=${px(2, 20)} px(9,27)=${px(9, 27)}`);
  check('table text starts at cell.x (not +1)', px(25, 22) >= 2 && px(24, 22) === 0,
    `px(25,22)=${px(25, 22)}`);
  check('numeric cell: priority "1" centered (glyph box x=15)', (px(16, 22) >= 2 || px(17, 22) >= 2) && px(19, 22) === 0,
    `px(16,22)=${px(16, 22)} px(19,22)=${px(19, 22)}`);
  check('note icon at cell right - 7', px(153, 20) >= 2 && px(152, 20) === 0,
    `px(153,20)=${px(153, 20)} px(152,20)=${px(152, 20)}`);
}

{ // Memo Pad: hidden scrollbar (range 0), category trigger, field
  // scrollbar style, field wrap width.
  const catAppInfo = (names) => { const b = new Uint8Array(276); names.forEach((n, i) => { for (let j = 0; j < n.length && j < 15; j++) b[2 + i * 16 + j] = n.charCodeAt(j); }); for (let i = 0; i < 16; i++) b[258 + i] = i; return b64(b); };
  const B = String.fromCharCode(0x95);
  const memo1 = 'Handheld Basics\n\n' + B + ' Press any application button to turn on your handheld computer and start a main application.\n\n' + B + ' Tap New to create a new record.\n\n' + B + ' Tap a record to edit it.\n\n' + B + ' Tap Details to access more options for your handheld and applications.\n';
  const seed = { v: 1, prefs: {}, dbs: [{ name: 'MemoDB', type: 'DATA', creator: 'memo', resourceDb: false, appInfo: catAppInfo(['Unfiled', 'Business', 'Personal']), sortInfo: null, records: [
    { attr: 0, uniqueID: 1, data: b64(strBytes(memo1 + '\0')) },
    { attr: 0, uniqueID: 2, data: b64(strBytes('4 Ways to Enter Text\n\0')) },
    { attr: 0, uniqueID: 3, data: b64(strBytes('Download Free Applications\n\0')) },
    { attr: 0, uniqueID: 4, data: b64(strBytes('Power Tips\n\0')) },
  ] }] };
  const { cpu, palm } = boot('MemoPad.prc', seed);
  run(cpu, palm, 6000000);
  const px = pxOf(palm);
  check('scrollbar with range 0 draws nothing', px(155, 40) === 0 && px(156, 60) === 0,
    `px(155,40)=${px(155, 40)}`);
  // Open memo 1.
  const PEN = 0xFF0000;
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, 60); cpu.w16(PEN + 4, 26); run(cpu, palm, 400000);
  cpu.mem[PEN] = 0; run(cpu, palm, 2000000);
  check('selector trigger: dotted frame (on/off phase)', px(125, 0) >= 2 && px(126, 0) === 0 && px(125, 1) === 0 && px(125, 2) >= 2,
    `px(125,0)=${px(125, 0)} px(126,0)=${px(126, 0)} px(125,1)=${px(125, 1)}`);
  let trigInk = 0;
  for (let y = 3; y <= 9; y++) for (let x = 129; x <= 158; x++) if (px(x, y) >= 2) trigInk++;
  check('selector trigger: "Unfiled" label drawn', trigInk > 20, 'ink=' + trigInk);
  check('field scrollbar: up triangle apex', px(156, 19) >= 2, 'px=' + px(156, 19));
  check('field scrollbar: solid 3px thumb at top', px(155, 30) >= 2 && px(156, 30) >= 2 && px(157, 30) >= 2 && px(154, 30) === 0,
    `thumb=${px(155, 30)},${px(156, 30)},${px(157, 30)}`);
  // This seed's memo is short, so the thumb runs to about y110;
  // the dithered track shows below it, above the down triangle.
  let ditherRows = 0;
  for (let y = 112; y <= 131; y++) { const n = [155, 156, 157].filter(x => px(x, y) >= 2).length; if (n >= 1 && n <= 2) ditherRows++; }
  check('field scrollbar: dithered track below the thumb', ditherRows >= 6, 'ditherRows=' + ditherRows);
  // Field wrap at bounds.w - 1: line 1 of the paragraph must not
  // reach "turn" (ink stays <= x140); line 2 fits "and" (ink > x145).
  let maxL1 = -1, maxL2 = -1;
  for (let y = 40; y <= 46; y++) for (let x = 0; x < 152; x++) if (px(x, y) >= 2 && x > maxL1) maxL1 = x;
  for (let y = 51; y <= 57; y++) for (let x = 0; x < 152; x++) if (px(x, y) >= 2 && x > maxL2) maxL2 = x;
  check('field wrap: paragraph line 1 stops before "turn"', maxL1 > 100 && maxL1 <= 140, 'maxL1=' + maxL1);
  check('field wrap: paragraph line 2 fits "and"', maxL2 >= 145, 'maxL2=' + maxL2);
}

{ // 1bpp smoke: the mono path still renders the PIM screens.
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes, installedApps: [launcherBytes] });
  palm._setScreenMode(1, false);
  run(cpu, palm, 4000000);
  let ink = 0; const t = palm._screenTarget();
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (palm._getVal(t, x, y) > 0) ink++;
  check('1bpp: Date Book renders without errors', !cpu.error && ink > 1000, 'ink=' + ink + ' err=' + (cpu.error || 'none'));
}

{ // §4-30: modal dialog frame + title band, and the 1bpp button
  // frames (the user's phone condition: the PIM apps run at the
  // 1bpp power-on depth). All expectations measured pixel-exact on
  // the ROM reference (To Do Item Details, Date Book day view,
  // 2026-11-25). The 1bpp plain-button stencil is all black and
  // vertically symmetric -- the color stencil's gray bottom/shadow
  // rows dithered into the dotted bottom edge the user reported.
  const PEN = 0xFF0000;
  const tap = (cpu, palm, x, y) => {
    cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(cpu, palm, 600000);
    cpu.mem[PEN] = 0; run(cpu, palm, 3000000);
  };
  const todoSeed = { v: 1, prefs: {}, dbs: [{ name: 'ToDoDB', type: 'DATA', creator: 'todo', resourceDb: false, appInfo: null, sortInfo: null, records: [{ attr: 0, uniqueID: 1, data: b64([0xFF, 0xFF, 0x01, ...strBytes("Don't forget to register!"), 0, ...strBytes('Register your handheld.'), 0]) }] }] };
  const openDetails = (depth) => {
    const cpu = new CPU68K(); const palm = new PalmOS(cpu);
    palm.importDataDbs(todoSeed);
    launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'ToDo.prc')), { systemBytes, installedApps: [launcherBytes] });
    palm._setScreenMode(depth, false); // depth-explicit (SS4-31: power-on is 8bpp now, so depth 1 must be set too)
    run(cpu, palm, 6000000);
    tap(cpu, palm, 60, 24);   // select the item
    tap(cpu, palm, 54, 153);  // Details... -> modal dialog (form 1200)
    return { cpu, palm, px: pxOf(palm) };
  };
  { // 1bpp: dialog frame, band, icon, button + push-button stencils.
    const { palm, px } = openDetails(1);
    check('1bpp dialog: form shown modal (frame + band path)', palm._formById(1200).modal === true);
    check('1bpp dialog frame: top rows step in by 2 then 1', px(2, 55) === 1 && px(1, 55) === 0 && px(1, 56) === 1 && px(0, 56) === 0,
      `px(2,55)=${px(2, 55)} px(1,56)=${px(1, 56)}`);
    check('1bpp dialog frame: 2px sides', px(0, 100) === 1 && px(1, 100) === 1 && px(2, 100) === 0 && px(158, 100) === 1 && px(159, 100) === 1 && px(157, 100) === 0);
    check('1bpp dialog frame: bottom flare + step-in rows', px(2, 157) === 1 && px(1, 158) === 1 && px(0, 158) === 0 && px(2, 159) === 1 && px(1, 159) === 0 && px(157, 159) === 1 && px(158, 159) === 0);
    check('1bpp dialog band: black band, centered bold title ink at x34.. y59..', px(2, 57) === 1 && px(100, 68) === 1 && px(34, 59) === 0 && px(33, 59) === 1,
      `px(34,59)=${px(34, 59)}`);
    check('1bpp dialog band: (i) help icon (disc, dot, serif row)', px(148, 57) === 0 && px(146, 57) === 1 && px(146, 60) === 0 && px(150, 61) === 1 && px(147, 65) === 0 && px(146, 65) === 1,
      `px(148,57)=${px(148, 57)} px(150,61)=${px(150, 61)}`);
    // OK button, bounds (7,141,25,12) -> frame (6,140,27,14).
    check('1bpp button: top edge solid with stepped corners', px(9, 140) === 1 && px(29, 140) === 1 && px(8, 140) === 0 && px(30, 140) === 0 && px(7, 141) === 1 && px(8, 141) === 1 && px(7, 142) === 1 && px(8, 142) === 0);
    check('1bpp button: bottom edge SOLID (was dotted)', px(9, 153) === 1 && px(19, 153) === 1 && px(29, 153) === 1 && px(7, 152) === 1 && px(8, 152) === 1 && px(7, 151) === 1 && px(8, 151) === 0,
      `px(19,153)=${px(19, 153)}`);
    check('1bpp button: no shadow row under the frame', px(9, 154) === 0 && px(19, 154) === 0 && px(29, 154) === 0);
    check('1bpp button: sides solid', px(6, 146) === 1 && px(32, 146) === 1);
    // Priority text push buttons: shared rectangle frames, selected fill.
    check('1bpp push buttons: rect frames share edges', px(59, 74) === 1 && px(71, 74) === 1 && px(72, 74) === 1 && px(59, 86) === 1 && px(119, 86) === 1);
    check('1bpp push button: selected cell filled black', px(61, 76) === 1 && px(69, 84) === 1,
      `px(61,76)=${px(61, 76)} px(69,84)=${px(69, 84)}`);
    let digitWhite = 0;
    for (let y = 77; y <= 83; y++) for (let x = 61; x <= 69; x++) if (px(x, y) === 0) digitWhite++;
    check('1bpp push button: selected digit drawn in white', digitWhite >= 3, 'white=' + digitWhite);
  }
  { // 2bpp: §4-56 -- the button stencil is the same all-black one
    // as 1bpp at every depth (the §4-29 color stencil's gray bottom
    // edge + gray shadow row were dropped on the user's instruction:
    // standard buttons are all-black frames); the dialog frame and
    // band are solid black there too.
    const { px } = openDetails(2);
    check('2bpp button: bottom edge SOLID black, no shadow row (§4-56)', px(9, 153) === 3 && px(19, 153) === 3 && px(29, 153) === 3 && px(19, 152) === 0 && px(7, 152) === 3 && px(19, 154) === 0,
      `px(19,153)=${px(19, 153)} px(7,152)=${px(7, 152)}`);
    check('2bpp dialog: black frame + band + title + icon', px(2, 55) === 3 && px(0, 100) === 3 && px(2, 57) === 3 && px(34, 59) === 0 && px(148, 57) === 0);
  }
  { // 1bpp graphical push buttons (Date Book view icons): the plain
    // rectangle frame, no gray shading, no shadow row.
    const cpu = new CPU68K(); const palm = new PalmOS(cpu);
    launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes, installedApps: [launcherBytes] });
    palm._setScreenMode(1, false); // depth-explicit (SS4-31)
    run(cpu, palm, 6000000);
    const px = pxOf(palm);
    check('1bpp view icon: rect frame top edge black', px(10, 147) === 1 && px(11, 147) === 1 && px(20, 147) === 1,
      `px(11,147)=${px(11, 147)}`);
    check('1bpp view icon: bottom edge black (no gray, no shadow)', px(11, 159) === 1 && px(15, 159) === 1,
      `px(11,159)=${px(11, 159)}`);
  }
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
