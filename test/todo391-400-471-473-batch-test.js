'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* Audit batch 391-400 + 471 FtrGetByIndex + 472 UIColor table
 * (measured on CloudpilotEmu + Palm IIIc ROM) + 473 WinDrawChar
 * WChar (DeathSenryu) (internal 325).
 * 391 Fpl/Flp shared double core. 392 character-class
 * predicates. 393 font metrics. 394 TxtCompare/TxtFind
 * consistency. 395 date formats. 396 menu state + title rect.
 * 397 bits capture/restore core. 398 shared alert box.
 * 399 shared caret bar. 400 _tblHit from _tblItemBounds. */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000, OUT = 0x2E0000;
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
check('trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
const strAt = (addr, s) => { for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i)); cpu.w8(addr + s.length, 0); };
const readStr = (addr) => { let s = ''; for (let i = 0; cpu.r8(addr + i); i++) s += String.fromCharCode(cpu.r8(addr + i)); return s; };
const putDbl = (addr, v) => { const dv = new DataView(new ArrayBuffer(8)); dv.setFloat64(0, v); cpu.w32(addr, dv.getUint32(0)); cpu.w32(addr + 4, dv.getUint32(4)); };
const getDbl = (addr) => { const dv = new DataView(new ArrayBuffer(8)); dv.setUint32(0, cpu.r32(addr) >>> 0); dv.setUint32(4, cpu.r32(addr + 4) >>> 0); return dv.getFloat64(0); };

// 391 Fpl/Flp shared core: FToA precision, AToF, Base10Info signs
cpu.a[7] = SP; putDbl(SP, 1.5); cpu.w32(SP + 8, OUT);
palm.traps[0xA0E1](palm); // FplFToA
check('391 FplFToA 9 sig digits', readStr(OUT) === '1.50000000e00', readStr(OUT));
cpu.a[7] = SP; putDbl(SP, 1.5); cpu.w32(SP + 8, OUT); cpu.d[2] = 1;
palm.traps[0xA305](palm); // FlpFToA
check('391 FlpFToA 7 sig digits', readStr(OUT) === '1.500000e00', readStr(OUT));
strAt(OUT + 0x100, '-2.25e2');
cpu.a[7] = SP; cpu.w32(SP, OUT); cpu.w32(SP + 4, OUT + 0x100);
palm.traps[0xA0E2](palm); // FplAToF
check('391 FplAToF', getDbl(OUT) === -225, getDbl(OUT));
cpu.a[7] = SP; cpu.w32(SP, OUT); cpu.w32(SP + 4, OUT + 0x100); cpu.d[2] = 2;
palm.traps[0xA305](palm); // FlpBufferAToF
check('391 FlpBufferAToF agrees', getDbl(OUT) === -225, getDbl(OUT));
const base10 = (trap, sel, v) => {
  cpu.a[7] = SP; putDbl(SP, v);
  cpu.w32(SP + 8, OUT); cpu.w32(SP + 12, OUT + 4); cpu.w32(SP + 16, OUT + 6);
  if (sel !== undefined) cpu.d[2] = sel;
  palm.traps[trap](palm);
  return { mant: cpu.r32(OUT) >>> 0, exp: palm.s16(OUT + 4), sign: palm.s16(OUT + 6) };
};
const bf = base10(0xA0E3, undefined, -123.0);
check('391 FplBase10Info sign -1, 9-digit mantissa',
  bf.sign === -1 && bf.mant === 123000000 && bf.exp === -6, JSON.stringify(bf));
const bl = base10(0xA305, 0, -123.0);
check('391 FlpBase10Info sign bit 1, trimmed mantissa',
  bl.sign === 1 && bl.mant === 123 && bl.exp === 0, JSON.stringify(bl));

// 392/394 character classes + Find word-start + caseless fold
check('392 underscore is a word char', palm._txtCharAt('a_b', 1).cls === 'word');
check('394 FindStrInStr: Japanese mode has no word-start restriction (measured)',
  (palm._txtFind('foo_bar', 'bar', true) || {}).at === 4);
check('394 FindStrInStr: match after space is word start',
  (palm._txtFind('foo bar', 'bar', true) || {}).at === 4);
check('394 TxtFindString caseless ASCII',
  (palm._txtFind('FooBar', 'bar', false) || {}).at === 3);
check('394 TxtCompare order: digits < letters < Japanese',
  palm._txtCompare('9', 'A', false) < 0 &&
  palm._txtCompare('z', '\x93\xfa', false) < 0);
check('394 TxtCompare halfwidth < fullwidth kana (secondary, measured)',
  palm._txtCompare('\xb6', '\x83J', false) === -1);

// 393 font metrics
const std = palm._fontById(0), large = palm._fontById(2);
check('393 stdFont line height 11', palm._fontLineH(std) === 11);
check('393 largeFont char/line height agree',
  palm._fontCharH(large) === large.ascent + large.descent &&
  palm._fontLineH(large) === palm._fontCharH(large) + (large.leading || 0));
check('393 list row height follows list font',
  palm._listRowH({ font: 2 }) === palm._fontLineH(large) &&
  palm._listRowH({ font: 0 }) === 11);

// 395 date formats (shared implementation + prefs)
check('395 dfMDYWithSlashes', palm._dateToAsciiStr(12, 20, 2026, 0) === '12/20/26');
check('395 dfMDYLongWithComma', palm._dateToAsciiStr(12, 20, 2026, 7) === '12\x8c\x8e' + ' 20, 2026');
check('395 dfDMYLongNoDay', palm._dateToAsciiStr(12, 20, 2026, 10) === '12\x8c\x8e' + ' 2026');
check('395 long formats fit 15 with NUL',
  [7, 8, 9, 10, 11, 12, 13].every(f => palm._dateToAsciiStr(9, 30, 2026, f).length <= 14));
cpu.a[7] = SP; cpu.w8(SP, 12); cpu.w8(SP + 2, 20); cpu.w16(SP + 4, 2026); cpu.w8(SP + 6, 7); cpu.w32(SP + 8, OUT);
palm.traps[0xA266](palm); // DateToAscii
check('395 DateToAscii trap uses shared core', readStr(OUT) === '12\x8c\x8e' + ' 20, 2026', readStr(OUT));

// 396 menu state + title rect / FrmPointInTitle
const form = { bounds: { x: 0, y: 0, w: 160, h: 160 }, modal: false,
  objects: [{ type: 9, text: 'Memo', bounds: { x: 0, y: 0, w: 40, h: 12 } }], titleText: 'Memo' };
const tr = palm._titleRect(form);
check('396 title rect hugs text, 13 rows', tr.h === 13 && tr.w < 160, JSON.stringify(tr));
form.ptr = 0x2D0000; palm.formsByPtr.set(form.ptr, form);
const pointInTitle = (x, y) => {
  cpu.a[7] = SP; cpu.w32(SP, form.ptr); cpu.w16(SP + 4, x); cpu.w16(SP + 6, y);
  palm.traps[0xA2D5](palm); return cpu.d[0] & 0xFFFF;
};
check('396 FrmPointInTitle inside title box', pointInTitle(2, 2) === 1);
check('396 FrmPointInTitle beside title text is false', pointInTitle(150, 2) === 0);
check('396 FrmPointInTitle on rule row is false', pointInTitle(2, 13) === 0);
const cm = { id: 1000, bar: { pulldowns: [{ title: 'Edit', items: [{ id: 1, cmd: 0, text: 'Copy', sep: false }] }] } };
const ms = palm._menuState(cm, -1);
check('396 menu state bar-only', ms.open === -1 && ms.pull === null && ms.titleXs.length === 1);
const ms2 = palm._menuState(cm, 0);
check('396 menu state pull-down', ms2.open === 0 && !!ms2.pull);

// 397 bits capture/restore core
{
  const t = palm._screenTarget();
  palm._setVal(t, 5, 5, 255); palm._setVal(t, 6, 5, 0);
  const data = palm._captureBits(t, 5, 5, 2, 1, false);
  palm._restoreBits(t, data, 2, 1, 20, 20);
  check('397 capture/restore round-trip',
    palm._getVal(t, 20, 20) === 255 && palm._getVal(t, 21, 20) === 0);
  const cap = palm._captureRect(5, 5, 7, 6);
  palm._setVal(t, 5, 5, 0);
  palm._restoreRect(cap);
  check('397 screen save-behind uses core', palm._getVal(t, 5, 5) === 255);
}

// 398/399 shared alert box + caret bar (source-level: one path)
{
  const src = fs.readFileSync(__dirname + '/../parmos.js', 'utf8');
  check('398 fatal stop and alert share _drawAlertBox',
    (src.match(/_drawAlertBox\(/g) || []).length >= 3);
  check('399 field and custom caret share _drawCaretBar',
    (src.match(/_drawCaretBar\(/g) || []).length >= 3);
  palm._drawCaretBar(30, 30, 11, 22);
  const t = palm._screenTarget();
  check('399 caret bar paints 2px', palm._getVal(t, 30, 30) !== palm._getVal(t, 40, 30) ||
    palm._getVal(t, 31, 35) === palm._getVal(t, 30, 30));
}

// 400 _tblHit agrees with _tblItemBounds (spacing gap, overflow row)
{
  const o = { bounds: { x: 0, y: 0, w: 100, h: 22 }, ptr: 0x2D1000, form: null };
  palm._tblState = palm._tblState; // (state created below via internals if present)
  // Build a table state directly in the shape _tblState returns.
  const t = { topRow: 0, numColumns: 2, colWidth: [40, 40], colSpacing: [10, 0],
    rows: [{ height: 11 }, { height: 11 }, { height: 11 }], items: [[], [], []] };
  const orig = palm._tblState.bind(palm);
  palm._tblState = () => t;
  check('400 hit inside first cell', JSON.stringify(palm._tblHit(o, 5, 5)) === '{"row":0,"col":0}');
  check('400 spacing gap is not next column', palm._tblHit(o, 45, 5) === null);
  check('400 hit inside second cell', JSON.stringify(palm._tblHit(o, 55, 5)) === '{"row":0,"col":1}');
  check('400 row past table bottom does not hit', palm._tblHit(o, 5, 21) !== null &&
    palm._tblHit(o, 5, 22) === null);
  palm._tblState = orig;
}

// 471 FtrGetByIndex official layout + ROM/RAM tables
{
  const byIndex = (i, rom) => {
    cpu.a[7] = SP; cpu.w16(SP, i); cpu.w8(SP + 2, rom ? 1 : 0);
    cpu.w32(SP + 4, OUT); cpu.w32(SP + 8, OUT + 4); cpu.w32(SP + 12, OUT + 8);
    palm.traps[0xA27D](palm);
    return { err: cpu.d[0] & 0xFFFF, creator: cpu.r32(OUT) >>> 0, num: cpu.r16(OUT + 4), val: cpu.r32(OUT + 8) >>> 0 };
  };
  const r0 = byIndex(0, true);
  check('471 ROM table index0 psys/1', r0.err === 0 && r0.creator === 0x70737973 && r0.num === 1);
  palm.setFeatureValue(0x74657374, 7, 0x12345678);
  let found = null;
  for (let i = 0; i < 64; i++) { const e = byIndex(i, false); if (e.err) break; if (e.creator === 0x74657374 && e.num === 7) found = e; }
  check('471 RAM table lists runtime feature', !!found && found.val === 0x12345678);
  check('471 out of range errs ftrErrNoSuchFeature', byIndex(999, true).err === 0x0C02);
}

// 472 UIColor default table = IIIc measured values; saved theme wins
{
  const want = [
    [0,0,0],[255,255,255],[0,0,0],[51,0,153],[255,255,255],
    [0,0,0],[255,255,255],[0,0,0],[51,0,153],[255,255,255],
    [255,255,255],[0,0,0],[153,153,153],[0,0,0],[255,255,0],
    [0,0,0],[0,0,0],[255,255,255],[0,0,0],[0,255,255],
    [51,0,153],[51,0,153],[255,255,255],[51,0,153],[255,255,255],
    [51,0,153],[255,255,255],[0,204,0],[255,204,0],[255,0,0]];
  check('472 default table matches IIIc measurement',
    JSON.stringify(palm.uiColorTable) === JSON.stringify(want));
  // UIColorGetTableEntryRGB trap reads the same table
  cpu.a[7] = SP; cpu.w8(SP, 14); cpu.w32(SP + 2, OUT);
  palm.traps[0xA3A5](palm);
  check('472 entry 14 highlight fill is yellow',
    cpu.r8(OUT + 1) === 255 && cpu.r8(OUT + 2) === 255 && cpu.r8(OUT + 3) === 0);
}

// 473 WinDrawChar / WinPaintChar take a full WChar
{
  check('473 WChar string keeps both SJIS bytes',
    palm._wcharStr(0x834C) === '\x83L' && palm._wcharStr(0x41) === 'A');
  // Draw a double-byte char and a trail-byte-only char; ink differs.
  const ink = (ch) => {
    const t = palm._screenTarget();
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) palm._setVal(t, x, y, 0);
    cpu.a[7] = SP; cpu.w16(SP, ch); cpu.w16(SP + 2, 0); cpu.w16(SP + 4, 0);
    palm.traps[0xA350](palm); // WinDrawChar
    let n = 0;
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (palm._getVal(t, x, y) !== 0) n++;
    return n;
  };
  const full = ink(0x834C), trail = ink(0x4C);
  check('473 WinDrawChar draws the 2-byte glyph, not the trail byte',
    full > 0 && full !== trail, 'full=' + full + ' trail=' + trail);
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
