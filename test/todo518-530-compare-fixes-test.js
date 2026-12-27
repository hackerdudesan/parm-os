'use strict';
/* ToDos 518-530: 2026-12-23 comparison-test fixes.
 * 518 form object-count misread (Project Planner)
 * 519 bitmap-object purple leak (Tricorder/Lost/Jedi)
 * 520 rectangle frame outside the rect (ChemTable/dAbacus)
 * 521 cornerDiam (dAbacus)
 * 522 field justification (dAbacus)
 * 523 table empty area form fill (PocketDoan)
 * 524/528 WinScreenMode same-mode keeps screen (PocketDoan/CityTime)
 * 525 dimension-differing bitmap family members (Moon Phase)
 * 526 Moon Phase black background (see status record)
 * 527 FrmHelp bold body (SysInfo)
 * 529 hide/erase only shown objects (FotoTimer)
 * 530 per-window clip (Kye) */
const { CPU68K, FB_ADDR } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  return { cpu, palm };
}
const px = (cpu, x, y) => cpu.mem[FB_ADDR + y * 160 + x];

{ // 518: menu ID 1 at @60, 33 objects at @62
  const { palm } = makeOs();
  const n = 33, data = new Uint8Array(68 + 6 * n + 40 * n);
  const w16 = (o, v) => { data[o] = v >> 8; data[o + 1] = v & 0xFF; };
  const w32 = (o, v) => { w16(o, v >> 16); w16(o + 2, v & 0xFFFF); };
  w16(14, 160); w16(16, 160); w16(40, 23); w16(60, 1); w16(62, n);
  for (let i = 0; i < n; i++) {
    const e = 68 + 6 * i, o = 68 + 6 * n + 40 * i;
    data[e] = 8; w32(e + 2, o); // label objects
    w16(o, 100 + i); w16(o + 6, 0x8000);
  }
  const parsed = palm._parseFormReal(data);
  check('518 all 33 objects parsed', parsed && parsed.objects.length === 33,
    parsed && parsed.objects.length);
  check('518 menu ID still 1', parsed && parsed.menuID === 1);
}
{ // 519: bitmap object keeps app colors inside the form swap
  const { cpu, palm } = makeOs();
  palm.foreColor = 255; palm.backColor = 0; palm.textColor = 255;
  const form = { modal: false, bounds: { x: 0, y: 0, w: 160, h: 160 } };
  let seen = null;
  palm._drawBitmapResource = () => { seen = [palm.foreColor, palm.backColor]; };
  palm._withUIColors(21, 22, () =>
    palm._drawObject(form, { type: 4, attr: 0x8000, bitmapID: 1, bounds: { x: 0, y: 0, w: 0, h: 0 } }));
  check('519 bitmap object sees app fore/back', seen && seen[0] === 255 && seen[1] === 0, seen);
}
{ // 520: frame rings outside the rect
  const { palm } = makeOs();
  const pts = [];
  palm._paintFrame(1, { x: 10, y: 10, w: 4, h: 4 }, (x, y) => pts.push(x + ',' + y));
  check('520 ring is 1px outset', pts.includes('9,9') && pts.includes('14,14'));
  check('520 rect edge untouched', !pts.includes('10,10') && !pts.includes('13,13'));
}
{ // 521: cornerDiam cuts corners
  const { palm } = makeOs();
  const pts = new Set();
  palm._paintRoundedRect({ x: 0, y: 0, w: 12, h: 12 }, 6, (x, y) => pts.add(x + ',' + y));
  check('521 corner cut', !pts.has('0,0') && !pts.has('11,0') && !pts.has('0,11'));
  check('521 center painted', pts.has('6,6') && pts.has('0,6') && pts.has('6,0'));
  const full = new Set();
  palm._paintRoundedRect({ x: 0, y: 0, w: 4, h: 4 }, 0, (x, y) => full.add(x + ',' + y));
  check('521 diam 0 is full rect', full.size === 16);
}
{ // 522: right/center justification offsets
  const { palm } = makeOs();
  const f = palm._fontById(0);
  const base = { bounds: { x: 20, y: 18, w: 110, h: 20 }, attr: 0x9222 };
  const tw = palm._textWidth('0', f);
  check('522 right offset', palm._fldLineOffset(base, '0', f) === 109 - tw,
    palm._fldLineOffset(base, '0', f));
  check('522 center offset',
    palm._fldLineOffset({ ...base, attr: 0x9212 }, '0', f) === ((109 - tw) >> 1));
  check('522 left offset 0',
    palm._fldLineOffset({ ...base, attr: 0x9202 }, '0', f) === 0);
}
{ // 523: table empty area is app back color, not UIObjectFill/UIFormFill
  const { cpu, palm } = makeOs();
  // UIObjectFill gray, UIFormFill pink via table entries
  palm.uiColorTable[1] = [128, 128, 128];
  palm.uiColorTable[22] = [255, 0, 255];
  const o = { type: 3, attr: 0x8000, bounds: { x: 0, y: 17, w: 160, h: 112 },
    form: { modal: false }, numColumns: 1, numRows: 1 };
  palm._tblState = () => ({ topRow: 0, numColumns: 1,
    rows: [{ usable: true, height: 11 }], colWidth: [160], colSpacing: [0],
    colUsable: [true], items: [[{ style: 0 }]] });
  palm._tblSyncAll = () => {};
  palm._tblDrawRow = () => {};
  palm._tblDraw(o);
  const empty = px(cpu, 80, 100);
  check('523 empty area is app back color',
    empty === palm.backColor, empty + ' vs ' + palm.backColor);
  check('523 empty area is not form fill',
    empty !== palm._uiIndex(22));
  check('523 empty area is not object fill',
    empty !== palm._uiIndex(1));
}
{ // 524/528: same-mode WinScreenMode keeps the screen
  const { cpu, palm } = makeOs();
  cpu.mem.fill(0xAB, FB_ADDR, FB_ADDR + 160 * 160);
  const SP = 0x2F0000, dP = 0x2E0000, cP = 0x2E0010;
  cpu.w32(dP, 8); cpu.w8(cP, 1);
  cpu.a[7] = SP;
  cpu.w16(SP, 3); cpu.w32(SP + 2, 0); cpu.w32(SP + 6, 0);
  cpu.w32(SP + 10, dP); cpu.w32(SP + 14, cP);
  palm.traps[0xA33E](palm);
  check('524 same-mode Set keeps pixels', px(cpu, 80, 80) === 0xAB);
  cpu.w32(dP, 4); cpu.w8(cP, 0);
  palm.traps[0xA33E](palm);
  check('524 real mode change still blanks', palm.screenDepth === 4);
}
{ // 525: dimension-differing bitmap family members
  const { cpu, palm } = makeOs();
  const p = 0x2D0000;
  const member = (off, w, h, depth, next) => {
    const rb = Math.ceil(w * depth / 8) + (Math.ceil(w * depth / 8) & 1);
    cpu.w16(p + off, w); cpu.w16(p + off + 2, h);
    cpu.w16(p + off + 4, rb); cpu.w16(p + off + 6, 0);
    cpu.w8(p + off + 8, depth); cpu.w8(p + off + 9, 2);
    cpu.w16(p + off + 10, next);
    return 16 + rb * h;
  };
  const s0 = member(0, 70, 70, 1, 0);
  const off1 = (s0 + 3) & ~3;
  cpu.w16(p + 10, off1 / 4);
  const s1 = member(off1, 77, 77, 2, 0);
  const off2 = off1 + ((s1 + 3) & ~3);
  cpu.w16(p + off1 + 10, (off2 - off1) / 4);
  member(off2, 77, 77, 4, 0);
  const members = palm._bitmapFamily(p);
  check('525 all three members found', members.length === 3,
    members.map(m => m.depth).join(','));
  check('525 depths 1/2/4', members.map(m => m.depth).join(',') === '1,2,4');
}
{ // 526: power-on patternData is all zero (measured IIIc ROM);
  // the pattern TYPE defaults to blackPattern (ToDo 557 split)
  const { palm } = makeOs();
  check('526 default pattern all zero',
    [...palm.pattern].every(b => b === 0));
  check('526 default patternType black (557)', palm.patternType === 0);
}
{ // 527: FrmHelp wraps in bold
  const { palm } = makeOs();
  const text = 'The quick brown fox jumps over the lazy dog again and again';
  const bold = palm._wrapText(text, 140, palm._fontById(1));
  check('527 bold wrap produced lines', bold.length >= 2, bold.length);
}
{ // 529: hide/erase only shown objects
  const { palm } = makeOs();
  const form = { drawn: true, modal: false };
  check('529 usable+visible is shown',
    palm._objectShown(form, { attr: 0x8000, hidden: false }) === true);
  check('529 unusable is not shown',
    palm._objectShown(form, { attr: 0x4000, hidden: false }) === false);
  check('529 hidden is not shown',
    palm._objectShown(form, { attr: 0x8000, hidden: true }) === false);
  check('529 undrawn form is not shown',
    palm._objectShown({ drawn: false }, { attr: 0x8000 }) === false);
}
{ // 530: per-window clip
  const { palm } = makeOs();
  palm._switchDrawWindow(111);
  palm.clipRect = { x: 45, y: 72, w: 70, h: 15 };
  palm._switchDrawWindow(222);
  check('530 other window unclipped', palm.clipRect === null);
  palm._switchDrawWindow(111);
  check('530 clip restored per window',
    palm.clipRect && palm.clipRect.x === 45 && palm.clipRect.w === 70);
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
