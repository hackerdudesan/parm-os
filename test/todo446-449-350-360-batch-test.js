'use strict';
/* ToDo 446-449 + audit medium 350-360 (2026-12-20).
 * 446 command-bar pressed slot, 447 selector trigger and 449
 * graphical control selected state paint UIObjectSelectedFill/
 * Foreground (3/4) at depth > 1 (reference-measured purple
 * (51,0,153) for 447/449); 448 empty-text button inversion is
 * intentional artwork handling, pinned unchanged. 350 hit
 * testing is topmost-object z-order; 351 rectangle helpers;
 * 352 one Bresenham walk; 353 Win rectangle frames by
 * FrameType; 354 erase outset rules; 355 OS dialog shell;
 * 356 list row height from the list font; 357 truncation
 * never splits a double-byte character; 358 custom fonts in
 * object drawing; 359 one character-width rule; 360 one
 * date-constant/helper set. 1bpp keeps legacy black/white.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs(depth) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(depth, depth > 1);
  palm.drawTarget = palm._screenTarget();
  palm.uiColorTable[3] = [255, 0, 0];
  palm.uiColorTable[4] = [0, 255, 255];
  return { cpu, palm };
}
function countVal(palm, x, y, w, h, v) {
  const t = palm._screenTarget();
  let n = 0;
  for (let yy = y; yy < y + h; yy++)
    for (let xx = x; xx < x + w; xx++)
      if (palm._getVal(t, xx, yy) === v) n++;
  return n;
}

// 447 selector trigger selected; 449 graphical selected; 448 pin
{
  const { palm } = makeOs(8);
  const sel = { type: 1, style: 4, attr: 0, font: 0, text: '12:00',
    bounds: { x: 10, y: 10, w: 50, h: 12 }, state: 1 };
  palm._drawControl(sel);
  check('447 selector selected fill',
    countVal(palm, 10, 10, 50, 12, palm._uiIndex(3)) > 200);
  check('447 selector no black fill',
    countVal(palm, 12, 12, 46, 8, 255) === 0);
  const gfx = { type: 1, style: 1, attr: 0xE040, font: 0, text: '',
    bounds: { x: 10, y: 30, w: 20, h: 12 }, state: 1,
    bitmapId: 0, selectedBitmapId: 0 };
  palm._drawControl(gfx);
  check('449 graphical selected fill',
    countVal(palm, 10, 30, 20, 12, palm._uiIndex(3)) > 100);
  const empty = { type: 1, style: 0, attr: 0, font: 0, text: '',
    bounds: { x: 10, y: 50, w: 30, h: 12 }, state: 1 };
  palm._fillRect(10, 50, 30, 12, false);
  palm._drawControl(empty);
  check('448 empty button still inverts (no selected fill)',
    countVal(palm, 10, 50, 30, 12, palm._uiIndex(3)) === 0 &&
    countVal(palm, 10, 50, 30, 12, 255) > 100);
}
// 446 command bar pressed slot
{
  const { palm } = makeOs(8);
  palm.cmdBar = { buttons: [{ name: 'A', resultType: 1, result: 65 }],
    pressed: 0, saved: palm._saveScreenCopy() };
  palm._cmdBarDraw();
  check('446 cmdbar pressed selected fill',
    countVal(palm, 140, 145, 20, 15, palm._uiIndex(3)) > 100,
    countVal(palm, 140, 145, 20, 15, palm._uiIndex(3)));
}
// 350 z-order: topmost wins; hidden/unusable skipped
{
  const { palm } = makeOs(8);
  const btn = { type: 1, style: 0, attr: 0xE000, font: 0, text: 'B',
    bounds: { x: 10, y: 10, w: 40, h: 12 }, usable: true };
  const fld = { type: 0, attr: 0xE000, font: 0, text: '',
    bounds: { x: 10, y: 10, w: 40, h: 12 }, usable: true,
    editable: true };
  const form = { objects: [btn, fld], bounds: { x: 0, y: 0, w: 160, h: 160 } };
  check('350 topmost field wins', palm._hitObject(form, 20, 15) === fld);
  fld.hidden = true;
  check('350 hidden field skipped', palm._hitObject(form, 20, 15) === btn);
  fld.hidden = false; fld.attr = 0x6000;
  check('350 unusable field skipped', palm._hitObject(form, 20, 15) === btn);
  check('350 outside misses', palm._hitObject(form, 100, 100) === null);
}
// 351 rect helpers
{
  const { palm } = makeOs(8);
  check('351 ptInRect', palm._ptInRect(5, 5, { x: 0, y: 0, w: 10, h: 10 }) &&
    !palm._ptInRect(10, 5, { x: 0, y: 0, w: 10, h: 10 }));
  const i = palm._rectIntersect({ x: 0, y: 0, w: 10, h: 10 },
    { x: 5, y: 5, w: 10, h: 10 });
  check('351 intersect', i && i.x === 5 && i.y === 5 && i.w === 5 && i.h === 5);
  check('351 intersect empty null',
    palm._rectIntersect({ x: 0, y: 0, w: 5, h: 5 },
      { x: 9, y: 9, w: 5, h: 5 }) === null);
  const u = palm._rectUnion({ x: 0, y: 0, w: 5, h: 5 },
    { x: 9, y: 9, w: 5, h: 5 });
  check('351 union', u.x === 0 && u.y === 0 && u.w === 14 && u.h === 14);
  const o = palm._rectOutset({ x: 5, y: 5, w: 10, h: 10 }, 2);
  check('351 outset', o.x === 3 && o.y === 3 && o.w === 14 && o.h === 14);
}
// 352 line walk: endpoints + count
{
  const { palm } = makeOs(8);
  const pts = [];
  palm._lineWalk(0, 0, 10, 3, (x, y) => pts.push([x, y]));
  check('352 walk endpoints', pts[0][0] === 0 && pts[0][1] === 0 &&
    pts[pts.length - 1][0] === 10 && pts[pts.length - 1][1] === 3);
  check('352 walk count', pts.length === 11, pts.length);
}
// 353 frames
{
  const { palm } = makeOs(8);
  check('353 frame widths', palm._frameWidth(1) === 1 &&
    palm._frameWidth(0x0401) === 1 && palm._frameWidth(0x0205) === 1 &&
    palm._frameWidth(0x0302) === 2 && palm._frameWidth(0) === 0);
  const fr = palm._framesRect(0x0302, { x: 10, y: 10, w: 20, h: 20 });
  check('353 framesRect dialog', fr.x === 8 && fr.y === 8 &&
    fr.w === 24 && fr.h === 24, JSON.stringify(fr));
  const fr2 = palm._framesRect(1, { x: 10, y: 10, w: 20, h: 20 });
  check('353 framesRect simple', fr2.x === 9 && fr2.w === 22);
  palm._paintFrame(0x0205, { x: 40, y: 40, w: 20, h: 20 },
    (x, y) => palm._px(x, y, true));
  check('353 popup frame shadow',
    countVal(palm, 60, 40, 1, 20, 255) > 10);
}
// 354 erase outset
{
  const { palm } = makeOs(8);
  check('354 outset list', palm._objectEraseOutset({ type: 2 }) === 1);
  check('354 outset framed button',
    palm._objectEraseOutset({ type: 1, style: 0, attr: 0x0100 }) === 1);
  check('354 outset label', palm._objectEraseOutset({ type: 5 }) === 0);
}
// 355 dialog shell paints title band + frame
{
  const { palm } = makeOs(8);
  palm._osDlgShell({ x: 20, y: 20, w: 100, h: 60 },
    { title: 'Tips', titleAlign: 'center' }, () => {});
  check('355 shell title band', countVal(palm, 23, 23, 94, 12, palm._uiIndex(23)) > 500); // IIIc dialog frame purple (472)
  palm._osDlgShell({ x: 20, y: 90, w: 100, h: 50 },
    { style: 'form', title: 'Go To Date' }, () => {});
  check('355 form shell title band',
    countVal(palm, 20, 90, 100, 12, palm._uiIndex(21)) > 500); // IIIc form frame purple (472)
}
// 356 row height from font
{
  const { palm } = makeOs(8);
  check('356 stdFont rowH 11', palm._listRowH({ font: 0 }) === 11);
  check('356 largeFont rowH > 11', palm._listRowH({ font: 2 }) > 11,
    palm._listRowH({ font: 2 }));
}
// 357 truncation never splits SJIS
{
  const { palm } = makeOs(8);
  const s = '\x82\xa0\x82\xa2\x82\xa4\x82\xa6'; // あいうえ
  for (let w = 4; w < 60; w += 4) {
    const t = palm._truncToWidth(s, w, undefined, true);
    const body = t.endsWith('\x85') ? t.slice(0, -1) : t;
    if (body.length % 2 !== 0) {
      check('357 no split at w=' + w, false, body.length);
      break;
    }
    if (w === 56) check('357 no SJIS split at any width', true);
  }
  check('357 fits unchanged', palm._truncToWidth('abc', 100) === 'abc');
  check('357 ellipsis appended',
    palm._truncToWidth('abcdefghij', 20, undefined, true).endsWith('\x85'));
}
// 358 custom font resolution
{
  const { palm } = makeOs(8);
  const fake = { ascent: 9, descent: 2, leading: 0, firstChar: 0,
    lastChar: 255, widths: new Array(256).fill(7) };
  palm.customFonts.set(0x80, fake);
  check('358 custom font by id', palm._fontById(0x80) === fake);
  check('358 builtin fallback', palm._fontById(0) !== fake);
  check('358 list rowH custom', palm._listRowH({ font: 0x80 }) === 11);
}
// 359 character width rule
{
  const { palm } = makeOs(8);
  const f = palm._font();
  check('359 ascii width', palm._wcharW(0x57, f) === palm._charW(0x57, f));
  check('359 sjis lead = jp advance',
    palm._wcharW(0x82, f) > palm._charW(0x82, f) ||
    palm._wcharW(0x82a0, f) >= 8);
  check('359 wchar double-byte', palm._wcharW(0x82a0, f) >= 8);
}
// 360 date helpers via traps' shared functions (exposed on os
// through _daysInMonth/_weekdayOf consistency)
{
  const { palm } = makeOs(8);
  check('360 daysInMonth leap', palm._daysInMonth(2024, 2) === 29 &&
    palm._daysInMonth(2026, 2) === 28 && palm._daysInMonth(2026, 12) === 31);
  check('360 weekday 2026-12-20 Sunday',
    palm._weekdayOf(2026, 12, 20) === 0, palm._weekdayOf(2026, 12, 20));
}
console.log(fails ? 'NG ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
