'use strict';
/* Batch (2026-12-20): ToDo 438, 436, 340, 341.
 *
 * 438: Date2's day-bar left arrow kept a maroon background after
 *   the pen lifted. The repeater is tracked by rectangle
 *   inversion, but Date2 redraws the day bar on ctlRepeat while
 *   held, painting the purple UIObjectSelectedFill over the
 *   inversion; the penUp invert-back then XOR-ed the purple to
 *   (102,51,102). A redraw during inversion tracking now cancels
 *   the invert-back and forces an unselected redraw on release.
 *   The frameless selected fill and the graphical bitmap
 *   inversion likewise track what they painted so leaving the
 *   selected state erases/restores it.
 * 436: ClockHack, a simple Hack app: EvtGetEvent is patched from
 *   a 'HACK' resource body (resident across app switches) and
 *   draws "HH:MM:SS" at the top-left once a second.
 * 340: Text Manager SJIS support + one character-attribute
 *   table. Documented prototypes (SDK TextMgr.h): TxtByteAttr,
 *   TxtCharAttr/TxtCharXAttr, TxtCharSize, TxtGetPreviousChar,
 *   TxtGetNextChar, TxtGetChar, TxtSetNextChar, TxtCharBounds,
 *   TxtCharEncoding, TxtStrEncoding, TxtMaxEncoding,
 *   TxtCharIsValid, TxtCharWidth. GetCharAttr (CharAttr.h
 *   `const UInt16 *GetCharAttr(void)`) reads the same table.
 * 341: one case-folding rule (foldCaseByte/foldCaseString) for
 *   StrToLower, StrCaselessCompare, StrNCaselessCompare,
 *   TxtTransliterate and caseless collation; JS toLowerCase on
 *   a byte string corrupted trail bytes and expanded 0xDF.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, palmPalette } = require('../parmos.js');
const { launchApp, beginAppSession, parsePrc, parseDbImage } = require('../prcloader.js');
const { buildClockHackPrc, CLOCKHACK_UI } = require('../testapp/make-prc.js');
const { virtualRun } = require('./vclock.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs(langType) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (langType !== undefined) {
    const img = palm.sysPrefsBytes();
    img[10] = langType;
    palm.setSysPrefsBytes(img);
  }
  return { cpu, palm };
}
const SP = 0x3000;
function strAddr(palm, cpu, bytes) {
  const addr = palm.heap.alloc(bytes.length + 1);
  bytes.forEach((b, i) => cpu.w8(addr + i, b));
  cpu.w8(addr + bytes.length, 0);
  return addr;
}
const ascii = (s) => [...s].map(ch => ch.charCodeAt(0));
function intl(palm, cpu, sel, setup) {
  cpu.a[7] = SP; cpu.d[2] = sel; cpu.d[0] = 0x5A5A5A5A;
  setup();
  palm.traps[0xA2AB](palm);
  return cpu.d[0] >>> 0;
}

// ---- 340: attribute table unification ----
{
  const en = makeOs(0), jp = makeOs(6);
  const attr = (os, ch) => intl(os.palm, os.cpu, 2, () => os.cpu.w16(SP, ch));
  const table = (os) => {
    os.palm.traps[0xA295](os.palm);
    return os.cpu.d[0] >>> 0;
  };
  check('340: ASCII letter has _UP|_XD without _XA', attr(en, 0x41) === 0x0003 && attr(en, 0x47) === 0x0002, attr(en, 0x41).toString(16));
  check('340: VT/FF are _CN|_SP', attr(en, 0x0B) === 0x0044 && attr(en, 0x0C) === 0x0044);
  check('340: JP high byte is _XA', attr(jp, 0x93) === 0x0200 && attr(jp, 0xB6) === 0x0200);
  check('340: JP double-byte WChar is _XA, fullwidth space is _SP',
    attr(jp, 0x93FA) === 0x0200 && attr(jp, 0x8140) === 0x0004);
  check('340: EN extended letter case, sharp s lowercase-side',
    attr(en, 0xC9) === 0x0202 && attr(en, 0xE9) === 0x0210 && attr(en, 0xDF) === 0x0210);
  for (const os of [en, jp]) {
    const t = table(os);
    let same = true;
    for (let ch = 0; ch < 256; ch++)
      if (os.cpu.r16(t + ch * 2) !== attr(os, ch)) same = false;
    check('340: GetCharAttr table == TxtCharAttr for all 256 bytes', same);
  }
  const byteAttr = (os, b) => intl(os.palm, os.cpu, 1, () => os.cpu.w16(SP, b << 8));
  check('340: TxtByteAttr EN all single', byteAttr(en, 0x93) === 0x01);
  check('340: TxtByteAttr JP lead/trail/single flags',
    byteAttr(jp, 0x93) === 0xC0 && byteAttr(jp, 0x41) === 0x41 &&
    byteAttr(jp, 0xB6) === 0x41 && byteAttr(jp, 0x20) === 0x01,
    [0x93, 0x41, 0xB6, 0x20].map(b => byteAttr(jp, b).toString(16)).join(','));
}

// ---- 340: character walking in Japanese mode ----
{
  const { cpu, palm } = makeOs(6);
  // a 日 本 b  (bytes: 61 93FA 967B 62)
  const bytes = [0x61, 0x93, 0xFA, 0x96, 0x7B, 0x62];
  const s = strAddr(palm, cpu, bytes);
  const cell = palm.heap.alloc(16);
  const next = (off, out) => {
    cpu.w16(cell, 0xEEEE);
    const r = intl(palm, cpu, 6, () => {
      cpu.w32(SP, s); cpu.w32(SP + 4, off); cpu.w32(SP + 8, out === null ? 0 : cell);
    });
    return { r, ch: cpu.r16(cell) };
  };
  let r = next(1);
  check('340: TxtGetNextChar double-byte size 2 WChar', r.r === 2 && r.ch === 0x93FA, JSON.stringify(r));
  r = next(6);
  check('340: TxtGetNextChar at NUL size 0', r.r === 0 && r.ch === 0);
  r = next(1, null);
  check('340: TxtGetNextChar NULL outChar (size macro)', r.r === 2);
  const prev = (off) => {
    cpu.w16(cell, 0xEEEE);
    const n = intl(palm, cpu, 5, () => {
      cpu.w32(SP, s); cpu.w32(SP + 4, off); cpu.w32(SP + 8, cell);
    });
    return { r: n, ch: cpu.r16(cell) };
  };
  r = prev(5);
  check('340: TxtGetPreviousChar whole double-byte char', r.r === 2 && r.ch === 0x967B, JSON.stringify(r));
  r = prev(0);
  check('340: TxtGetPreviousChar at 0 size 0', r.r === 0);
  const get = (off) => intl(palm, cpu, 7, () => { cpu.w32(SP, s); cpu.w32(SP + 4, off); });
  check('340: TxtGetChar WChar / ASCII / NUL',
    get(3) === 0x967B && get(0) === 0x61 && get(6) === 0);
  const bounds = (off) => {
    const ch = intl(palm, cpu, 9, () => {
      cpu.w32(SP, s); cpu.w32(SP + 4, off);
      cpu.w32(SP + 8, cell); cpu.w32(SP + 12, cell + 4);
    });
    return { ch, a: cpu.r32(cell), b: cpu.r32(cell + 4) };
  };
  let b = bounds(2); // inside 日
  check('340: TxtCharBounds inside double-byte char bounds it whole',
    b.ch === 0x93FA && b.a === 1 && b.b === 3, JSON.stringify(b));
  b = bounds(6);
  check('340: TxtCharBounds at NUL is empty', b.ch === 0 && b.a === 6 && b.b === 6);
  const set = (off, ch) => intl(palm, cpu, 8, () => {
    cpu.w32(SP, s); cpu.w32(SP + 4, off); cpu.w16(SP + 8, ch);
  });
  check('340: TxtSetNextChar writes both bytes, size 2',
    set(1, 0x8CEA) === 2 && cpu.r8(s + 1) === 0x8C && cpu.r8(s + 2) === 0xEA);
  check('340: TxtCharSize', intl(palm, cpu, 4, () => cpu.w16(SP, 0x93FA)) === 2 &&
    intl(palm, cpu, 4, () => cpu.w16(SP, 0x41)) === 1);
  const valid = (ch) => intl(palm, cpu, 19, () => cpu.w16(SP, ch));
  check('340: TxtCharIsValid JP', valid(0x93FA) === 1 && valid(0xB6) === 1 &&
    valid(0x93) === 0 && valid(0x41) === 1 && valid(0x01) === 0);
  const width = (ch) => intl(palm, cpu, 22, () => cpu.w16(SP, ch));
  check('340: TxtCharWidth JP full/half', width(0x93FA) === 8 && width(0xB6) === 4,
    width(0x93FA) + '/' + width(0xB6));
  const strEnc = (bs) => {
    const a = strAddr(palm, cpu, bs);
    return intl(palm, cpu, 15, () => cpu.w32(SP, a));
  };
  check('340: TxtStrEncoding ascii/Japanese', strEnc(ascii('abc')) === 1 &&
    strEnc([0x93, 0xFA]) === 8 && strEnc([0xB6]) === 8);
  const maxEnc = (a, bb) => intl(palm, cpu, 17, () => { cpu.w16(SP, a); cpu.w16(SP + 2, bb); });
  check('340: TxtMaxEncoding', maxEnc(1, 8) === 8 && maxEnc(3, 1) === 3 && maxEnc(0, 8) === 0);
}
{
  const { cpu, palm } = makeOs(0);
  const a = strAddr(palm, cpu, [0x61, 0xE9, 0x62]);
  check('340: TxtStrEncoding Palm Latin extended is 3',
    intl(palm, cpu, 15, () => cpu.w32(SP, a)) === 3);
  check('340: TxtCharWidth EN uses font advance',
    intl(palm, cpu, 22, () => cpu.w16(SP, 0x57)) > 0);
}

// ---- 341: case folding ----
{
  const jp = makeOs(6);
  const { cpu, palm } = jp;
  const dst = palm.heap.alloc(32);
  const toLower = (bs) => {
    const src = strAddr(palm, cpu, bs);
    cpu.a[7] = SP; cpu.w32(SP, dst); cpu.w32(SP + 4, src);
    palm.traps[0xA0CF](palm);
    return [...bs].map((_, i) => cpu.r8(dst + i));
  };
  // "AB" + 日 (93 FA: trail 0xFA) + "C" + ｶ
  let out = toLower([0x41, 0x42, 0x93, 0xFA, 0x43, 0xB6]);
  check('341: StrToLower folds ASCII, keeps Japanese bytes whole',
    JSON.stringify(out) === JSON.stringify([0x61, 0x62, 0x93, 0xFA, 0x63, 0xB6]),
    JSON.stringify(out));
  const caseless = (a, b) => {
    const pa = strAddr(palm, cpu, a), pb = strAddr(palm, cpu, b);
    cpu.a[7] = SP; cpu.w32(SP, pa); cpu.w32(SP + 4, pb);
    palm.traps[0xA0CA](palm);
    return cpu.d[0] | 0;
  };
  check('341: StrCaselessCompare Japanese + case',
    caseless([0x41, 0x93, 0xFA], [0x61, 0x93, 0xFA]) === 0 &&
    caseless([0x41], [0x62]) === -1);
  const nCaseless = (a, b, n) => {
    const pa = strAddr(palm, cpu, a), pb = strAddr(palm, cpu, b);
    cpu.a[7] = SP; cpu.w32(SP, pa); cpu.w32(SP + 4, pb); cpu.w32(SP + 8, n);
    palm.traps[0xA2EE](palm);
    return cpu.d[0] | 0;
  };
  check('341: StrNCaselessCompare folds without trail damage',
    nCaseless([0x41, 0x82, 0x60], [0x61, 0x82, 0x60], 3) === 0);
  const en = makeOs(0);
  const dst2 = en.palm.heap.alloc(32);
  const src2 = strAddr(en.palm, en.cpu, [0xC9, 0xDF, 0x41]); // É ß A
  en.cpu.a[7] = SP; en.cpu.w32(SP, dst2); en.cpu.w32(SP + 4, src2);
  en.palm.traps[0xA0CF](en.palm);
  check('341: StrToLower Palm Latin, 0xDF not expanded to SS',
    en.cpu.r8(dst2) === 0xE9 && en.cpu.r8(dst2 + 1) === 0xDF &&
    en.cpu.r8(dst2 + 2) === 0x61 && en.cpu.r8(dst2 + 3) === 0);
}

// ---- 438: Date2 arrow colour after tap ----
{
  const D = path.join(__dirname, '..', 'bundleApp') + '/';
  const cpu = new CPU68K(), palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  const datebook = new Uint8Array(fs.readFileSync(D + 'Datebook.prc'));
  launchApp(cpu, palm, datebook, {
    systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')),
    installedApps: [datebook],
  });
  const run = virtualRun(cpu, palm);
  run(3000000);
  const pal = palmPalette(8);
  const maroon = pal.findIndex(c => c[0] === 102 && c[1] === 51 && c[2] === 102);
  const countIn = (v) => {
    const t = palm._screenTarget();
    let n = 0;
    for (let y = 0; y < 14; y++) for (let x = 55; x < 85; x++)
      if (palm._getVal(t, x, y) === v) n++;
    return n;
  };
  const PEN = 0xFF0000;
  const setPen = (x, y, down) => {
    cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  };
  setPen(65, 6, true); run(400000);
  setPen(65, 6, false); run(600000);
  check('438: no maroon residue after tapping the day-bar arrow',
    countIn(maroon) === 0, 'maroon px=' + countIn(maroon));
  // Graphical control: selected inversion must not leave the
  // transparent area inverted after redraw unselected.
  const os2 = makeOs(0);
  os2.palm._setScreenMode(8, true);
  const ctl = {
    type: 1, style: 5, id: 1002, text: '', bounds: { x: 20, y: 20, w: 12, h: 12 },
    attr: 0xC840, state: 1, bitmapID: 1000, selBitmapID: 0,
  };
  // No bitmap resource in this bare OS: _decodeBitmapResource
  // returns null and the branch is inert; the Date2 check above
  // is the integration pin.
  os2.palm._withScreen(() => os2.palm._drawControl(ctl));
  check('438: graphical branch without bitmap is inert', !ctl._gfxInvRect);
}

// ---- 436: ClockHack ----
{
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
  run(1000000);
  // ToDo 476: launch alone installs nothing; the settings form's
  // checkbox is the switch, Done exits.
  check('436/476: launch alone does not install the patch',
    !palm._trapOverrides.has(0xA11D) && !cpu.error, cpu.error || '');
  const PEN = 0xFF0000;
  const tap = (b) => {
    const x = b.x + (b.w >> 1), y = b.y + (b.h >> 1);
    cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(400000);
    cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(1000000);
  };
  tap(CLOCKHACK_UI.checkbox);
  tap(CLOCKHACK_UI.done);
  check('436: ClockHack installs the EvtGetEvent patch',
    palm._trapOverrides.has(0xA11D) && !cpu.error, cpu.error || '');
  const entry = palm._trapOverrides.get(0xA11D);
  const reset = palm.resetAppSession({
    installedPrCs: [hack, memo].map(b => parseDbImage(new Uint8Array(b))),
    nextPrc: parsePrc(new Uint8Array(memo)),
    systemPrc: parsePrc(new Uint8Array(sys)),
  });
  check('436: patch stays resident across the app switch',
    reset.ok === true && palm._trapOverrides.has(0xA11D),
    JSON.stringify(reset.reasons));
  // Count WinDrawChars("HH:MM:SS", 8, 0, 0) calls from the patch:
  // top-left ink alone would also match MemoPad's title bar, so it
  // cannot prove the clock drew (the $A064/$A020 trap-number bug
  // passed that way).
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
  beginAppSession(cpu, palm, parsePrc(new Uint8Array(memo)), {
    systemBytes: sys, installedApps: [hack, memo], embeddedApps: [memo],
  });
  run(3000000);
  palm.traps[0xA220] = origWDC;
  check('436: WinDrawChars HH:MM:SS at (0,0) from the patch',
    clockDraws > 0, 'clockDraws=' + clockDraws);
  const lastSec = cpu.r32(entry - 8); // header: +0 orig, +4 lastSec, +8 magic, entry +12 (ToDo 476)
  check('436: clock drew (lastSec recorded) in the next app',
    lastSec !== 0xFFFFFFFF && !cpu.error, 'lastSec=' + lastSec + ' err=' + (cpu.error || ''));
  const t = palm._screenTarget();
  const pal = palmPalette(t.depth || 8);
  let ink = 0;
  for (let y = 0; y < 12; y++) for (let x = 0; x < 42; x++) {
    const rgb = pal[palm._getVal(t, x, y)] || [255, 255, 255];
    if (rgb[0] + rgb[1] + rgb[2] < 200) ink++;
  }
  check('436: HH:MM:SS ink at the top-left', ink > 20, 'ink=' + ink);
}

console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
