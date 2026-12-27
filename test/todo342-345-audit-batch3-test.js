'use strict';
/* Audit batch 3 (2026-12-20): ToDo 342, 343, 344, 345.
 *
 * 342: StrChr/StrStr WChar support. Official prototypes (SDK 3.5
 *   StringMgr.h): Char *StrChr(const Char *str, WChar chr);
 *   Char *StrStr(const Char *str, const Char *token). A WChar
 *   above 0xFF is one double-byte character; a single byte must
 *   not match a trail byte; StrStr matches at character
 *   boundaries only.
 * 343: one popup-list box implementation for the trigger popup,
 *   the LstPopupList/CategorySelect trap modal and the table
 *   popup cell: same menu colors, custom-draw rows, truncation,
 *   row hit, page scroll and scroll-arrow zones.
 * 344: one OS-UI draw-state swap behind _withUIColors and
 *   _withScreen; nesting keeps the enclosing color pair and the
 *   outermost saved app colors.
 * 345: the FrmDoDialog poller routes list/table/scroll-bar/
 *   gadget/slider/repeater/popup strokes through the shared
 *   FrmHandleEvent object routing and delivers the queued
 *   notifications to the dialog handler.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs(langType) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  if (langType !== undefined) {
    const img = palm.sysPrefsBytes();
    img[10] = langType; // 0 = English, 6 = Japanese
    palm.setSysPrefsBytes(img);
  }
  return { cpu, palm };
}
// Call a trap word directly: stack args as 16-bit words.
function callTrap(cpu, palm, word, words) {
  const scratch = palm.heap.alloc(128);
  cpu.w16(scratch, word); cpu.w16(scratch + 2, 0x60FE); // trap; bra *
  words.forEach((w, i) => cpu.w16(scratch + 16 + i * 2, w & 0xFFFF));
  cpu.a[7] = scratch + 16; cpu.pc = scratch; cpu.d[0] = 0x5A5A;
  for (let i = 0; i < 100000 && !cpu.error; i++) {
    const before = cpu.pc;
    cpu.step();
    if (cpu.pc === scratch + 2) break;
    if (cpu.pc === before) break;
  }
  return cpu.d[0] >>> 0;
}
const w32 = (v) => [(v >>> 16) & 0xFFFF, v & 0xFFFF];

// ---- 342: StrChr/StrStr in Japanese mode ----
{
  const { cpu, palm } = makeOs(6);
  check('342: Japanese mode', palm._langEntry().sjis === true);
  // "a" + U+3042 (82 A0) + "b" + U+3044 (82 A2)
  const s = palm.heap.alloc(64);
  const bytes = [0x61, 0x82, 0xA0, 0x62, 0x82, 0xA2, 0];
  bytes.forEach((b, i) => cpu.w8(s + i, b));
  let r = callTrap(cpu, palm, 0xA0CC, [...w32(s), 0x82A2]); // StrChr WChar
  check('342: StrChr finds double-byte WChar', r === s + 4, 'r-s=' + (r - s));
  r = callTrap(cpu, palm, 0xA0CC, [...w32(s), 0x00A0]); // trail byte value
  check('342: StrChr single byte does not match trail byte', r === 0, 'r=' + r);
  r = callTrap(cpu, palm, 0xA0CC, [...w32(s), 0x0062]); // 'b'
  check('342: StrChr finds single byte after Japanese char', r === s + 3, 'r-s=' + (r - s));
  r = callTrap(cpu, palm, 0xA0CC, [...w32(s), 0x0000]);
  check('342: StrChr NUL returns terminator', r === s + 6, 'r-s=' + (r - s));
  const sub = palm.heap.alloc(64);
  [0xA0, 0x62, 0].forEach((b, i) => cpu.w8(sub + i, b)); // trail+'b'
  r = callTrap(cpu, palm, 0xA0CD, [...w32(s), ...w32(sub)]);
  check('342: StrStr does not match starting at trail byte', r === 0, 'r=' + r);
  [0x82, 0xA2, 0].forEach((b, i) => cpu.w8(sub + i, b));
  r = callTrap(cpu, palm, 0xA0CD, [...w32(s), ...w32(sub)]);
  check('342: StrStr finds Japanese token at boundary', r === s + 4, 'r-s=' + (r - s));
}
// ---- 342: English mode unchanged ----
{
  const { cpu, palm } = makeOs(0);
  const s = palm.heap.alloc(64);
  palm.writeStr(s, 'hello');
  let r = callTrap(cpu, palm, 0xA0CC, [...w32(s), 0x006C]);
  check('342: English StrChr', r === s + 2, 'r-s=' + (r - s));
  const sub = palm.heap.alloc(64);
  palm.writeStr(sub, 'll');
  r = callTrap(cpu, palm, 0xA0CD, [...w32(s), ...w32(sub)]);
  check('342: English StrStr', r === s + 2, 'r-s=' + (r - s));
}

// ---- 343: shared popup box helpers ----
{
  const { palm } = makeOs(0);
  const listObj = { items: ['a', 'b', 'c', 'd', 'e'], font: 0, bounds: { x: 0, y: 0, w: 60, h: 33 } };
  const p = { listObj, items: listObj.items, box: { x: 10, y: 10, w: 60, h: 35 }, vis: 3, top: 0, hi: 0, rowH: 11 };
  check('343: rowAt strict band', palm._popupRowAt(p, 20, 12, false) === 0 &&
    palm._popupRowAt(p, 20, 10, false) === -1);
  check('343: rowAt clamp border', palm._popupRowAt(p, 20, 10, true) === 0 &&
    palm._popupRowAt(p, 20, 44, true) === 2);
  check('343: arrow down zone', palm._popupArrowAt(p, 65, 40) === 1);
  check('343: arrow up unavailable at top', palm._popupArrowAt(p, 65, 12) === 0);
  palm._popupArrowScroll(p, 1);
  check('343: arrow scroll moves window+highlight', p.top === 1 && p.hi === 1);
  check('343: page scroll', palm._popupPageScroll(p, 1) === true && p.top === 2 && p.hi === 2);
  check('343: page scroll at end is no-op', palm._popupPageScroll(p, 1) === false);
  // Drawing both popup kinds goes through _drawPopupBox: the trap
  // modal state and the trigger state paint identical pixels.
  const paint = (state) => {
    palm.cpu.mem.fill(0, 0xF00000, 0xF00000 + 160 * 160);
    palm._drawPopupBox(state);
    let h = 0;
    const t = palm._screenTarget();
    for (let y = 0; y < 60; y++) for (let x = 0; x < 90; x++) h = (h * 31 + palm._getVal(t, x, y)) >>> 0;
    return h;
  };
  const a = paint({ listObj, items: listObj.items, box: { x: 10, y: 10, w: 60, h: 35 }, vis: 3, top: 0, hi: 1, rowH: 11 });
  const b = paint({ listObj, box: { x: 10, y: 10, w: 60, h: 35 }, vis: 3, top: 0, hi: 1, rowH: 11 });
  check('343: both popup states paint identically', a === b && a !== 0, a + '/' + b);
}

// ---- 344: one UI draw-state swap ----
{
  const { palm } = makeOs(0);
  palm.screenDepth = 8;
  palm.foreColor = 111; palm.backColor = 222; palm.textColor = 33;
  palm.clipRect = { x: 1, y: 2, w: 3, h: 4 }; palm.drawMode = 2;
  const appTarget = palm.drawTarget;
  let inner = null, nested = null;
  palm._withUIColors(23, 24, () => {
    inner = { fore: palm.foreColor, back: palm.backColor };
    palm._withScreen(() => {
      nested = { fore: palm.foreColor, back: palm.backColor, clip: palm.clipRect, mode: palm.drawMode, target: palm.drawTarget };
    });
    check('344: state restored after nested _withScreen',
      palm.foreColor === inner.fore && palm.clipRect !== null && palm.drawMode === 2);
  });
  check('344: dialog pair applied', inner.fore === palm._uiIndex(23) && inner.back === palm._uiIndex(24));
  check('344: nested _withScreen keeps enclosing pair',
    nested.fore === palm._uiIndex(23) && nested.back === palm._uiIndex(24));
  check('344: nested _withScreen retargets screen, no clip, paint mode',
    nested.clip === null && nested.mode === 0 && nested.target.base === 0xF00000);
  check('344: app state restored', palm.foreColor === 111 && palm.backColor === 222 &&
    palm.textColor === 33 && palm.drawMode === 2 && palm.drawTarget === appTarget &&
    palm._uiColorSwap === null);
  // Outermost _withScreen uses the form pair.
  palm._withScreen(() => {
    check('344: outermost _withScreen form pair',
      palm.foreColor === palm._uiIndex(21) && palm.backColor === palm._uiIndex(22));
  });
  // Nested _withUIColors keeps the outermost pair.
  palm._withUIColors(23, 24, () => palm._withUIColors(5, 6, () => {
    check('344: nested _withUIColors keeps outermost pair',
      palm.foreColor === palm._uiIndex(23));
  }));
}

// ---- 345: FrmDoDialog poller object routing ----
{
  const { cpu, palm } = makeOs(0);
  const PEN = 0xFF0000;
  const list = {
    type: 2, id: 1001, ptr: 0x30000, attr: 0x8000, hidden: false,
    bounds: { x: 10, y: 10, w: 80, h: 33 }, items: ['one', 'two', 'three'],
    selection: -1, topItem: 0, font: 0,
  };
  const button = {
    type: 1, id: 1002, ptr: 0x30100, attr: 0xC000, hidden: false, style: 0,
    bounds: { x: 10, y: 130, w: 40, h: 12 }, text: 'OK', state: 0,
  };
  const form = {
    id: 9000, ptr: 0x30200, objects: [list, button], handler: 0,
    bounds: { x: 0, y: 0, w: 160, h: 160 }, modal: true, drawn: true,
  };
  list.form = form; button.form = form;
  const dd = {
    form, formPtr: form.ptr, result: null, pendingObj: null, pendingEvent: null,
    pressedObj: null, pressedField: null, returnToForm: false,
    phase: 'waitDown', ended: false,
  };
  palm.doDialog = dd; palm.doDialogStack = [dd]; palm.activeForm = form;
  const pen = (down, x, y) => {
    cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
    palm._pollDoDialog();
  };
  pen(true, 30, 27); // second list row
  pen(false, 30, 27);
  check('345: list tap in dialog selects', list.selection === 1, 'sel=' + list.selection);
  const types = palm.eventQueue.map((b) => (b[0] << 8) | b[1]);
  check('345: lstSelect queued for dialog handler', types.includes(12), types.join(','));
  // The poller drain hands queued object events to the trap.
  cpu.suspended = true;
  palm._pollDoDialog();
  check('345: queued object event taken for handler delivery',
    !!dd.pendingEvent && cpu.suspended === false);
  // Plain button still ends the dialog through pendingObj.
  dd.pendingEvent = null; palm.eventQueue.length = 0;
  pen(true, 30, 136);
  pen(false, 30, 136);
  check('345: button tap still pendingObj', dd.pendingObj === button);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
