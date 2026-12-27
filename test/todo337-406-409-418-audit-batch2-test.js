'use strict';
/* Audit batch 2 (2026-12-20): ToDo 337, 406, 407, 408, 409, 418.
 *
 * 337: TblHandleEvent ($A1CC) handles penMove/penUp/keyDown, not
 *   penDown only. Documented prototype (SDK Table.h):
 *     Boolean TblHandleEvent(TableType *tableP, EventType *eventP)
 *   Table pen tracking lives in the shared _tblHandleEvent, used
 *   by FrmHandleEvent routing and the trap alike.
 * 406: TxtWordBounds documented prototype (SDK TextMgr.h):
 *     Boolean TxtWordBounds(const Char *inText, UInt32 inLength,
 *       UInt32 inOffset, UInt32 *outStart, UInt32 *outEnd)
 *   Parm read (strP, offset, *startP, *endP) and wrote through the
 *   inOffset value as an address.
 * 407: TxtEncodingName documented prototype (SDK TextMgr.h):
 *     const Char *TxtEncodingName(CharEncodingType inEncoding)
 *   Standard names from PalmLocale.h (Shift_JIS, Windows-31J,
 *   UTF-8, ISO-8859-1, Windows-1252, ISO-10646-UCS-2); unknown
 *   encodings return a pointer to "". TxtNameToEncoding inverts.
 * 408: TxtTransliterate documented prototype (SDK TextMgr.h):
 *     Err TxtTransliterate(const Char *inSrcText, UInt16 inSrcLength,
 *       Char *outDstText, UInt16 *ioDstLength, TranslitOpType inOp)
 *   translitOpUpperCase 0 / translitOpLowerCase 1 /
 *   translitOpPreprocess 0x8000; unknown op is
 *   txtErrUknownTranslitOp (txtErrorClass 0x1800 | 1), a short
 *   destination is txtErrTranslitOverrun (0x1802).
 * 409: TxtGetTruncationOffset / TxtGetWordWrapOffset documented
 *   prototypes (SDK TextMgr.h):
 *     UInt32 TxtGetTruncationOffset(const Char *inText, UInt32 inOffset)
 *     UInt32 TxtGetWordWrapOffset(const Char *iTextP, UInt32 iOffset)
 *   Both second arguments are BYTE offsets, font-independent.
 *   Parm read the high word as an Int16 pixel width.
 * 418: CtlHandleEvent is $A115 (CoreTraps.h sysTrapCtlHandleEvent;
 *   CtlSetValue is $A112). The slot held a second CtlSetValue.
 *   Documented prototype (SDK Control.h):
 *     Boolean CtlHandleEvent(ControlType *controlP, EventType *eventP)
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
  if (langType !== undefined) {
    const img = palm.sysPrefsBytes();
    img[10] = langType; // 0 = English, 6 = Japanese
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

// ---- 406: TxtWordBounds ----
{
  const { cpu, palm } = makeOs(0);
  const s = strAddr(palm, cpu, ascii('hello, world'));
  const cell = palm.heap.alloc(16);
  const wb = (len, off) => {
    cpu.w32(cell, 0xEEEEEEEE); cpu.w32(cell + 4, 0xEEEEEEEE);
    const r = intl(palm, cpu, 13, () => {
      cpu.w32(SP, s); cpu.w32(SP + 4, len); cpu.w32(SP + 8, off);
      cpu.w32(SP + 12, cell); cpu.w32(SP + 16, cell + 4);
    });
    return { r, a: cpu.r32(cell), b: cpu.r32(cell + 4) };
  };
  let w = wb(12, 2);
  check('406: word at 2 is hello 0..5, true', w.r === 1 && w.a === 0 && w.b === 5, JSON.stringify(w));
  w = wb(12, 5); // comma: delimiter
  check('406: comma is a delimiter 5..6, false', w.r === 0 && w.a === 5 && w.b === 6, JSON.stringify(w));
  w = wb(12, 8);
  check('406: word at 8 is world 7..12, true', w.r === 1 && w.a === 7 && w.b === 12, JSON.stringify(w));
  w = wb(5, 2); // inLength caps the text
  check('406: inLength caps bounds', w.r === 1 && w.a === 0 && w.b === 5, JSON.stringify(w));
  w = wb(12, 12); // at end
  check('406: offset at end is empty, false', w.r === 0 && w.a === 12 && w.b === 12, JSON.stringify(w));
  // Low memory at the inOffset value must not be written (the old
  // argument misread wrote the start offset through it).
  cpu.w32(2, 0x11223344);
  wb(12, 2);
  check('406: no write through inOffset value', cpu.r32(2) === 0x11223344);
}
{
  const { cpu, palm } = makeOs(6);
  // 日本語 test: bytes 0..6 double-byte word, space, test
  const bytes = [0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA, 0x20, ...ascii('test')];
  const s = strAddr(palm, cpu, bytes);
  const cell = palm.heap.alloc(16);
  const wb = (off) => {
    const r = intl(palm, cpu, 13, () => {
      cpu.w32(SP, s); cpu.w32(SP + 4, bytes.length); cpu.w32(SP + 8, off);
      cpu.w32(SP + 12, cell); cpu.w32(SP + 16, cell + 4);
    });
    return { r, a: cpu.r32(cell), b: cpu.r32(cell + 4) };
  };
  let w = wb(3); // inside 本: snaps to the character, whole JP run
  check('406 JP: double-byte run 0..6, true', w.r === 1 && w.a === 0 && w.b === 6, JSON.stringify(w));
  w = wb(8);
  check('406 JP: latin word 7..11, true', w.r === 1 && w.a === 7 && w.b === 11, JSON.stringify(w));
}

// ---- 407: TxtEncodingName / TxtNameToEncoding ----
{
  const { cpu, palm } = makeOs(6);
  const nameOf = (enc) => {
    const p = intl(palm, cpu, 16, () => { cpu.w16(SP, enc << 8); });
    return p ? palm.readStr(p) : null;
  };
  check('407: 4 -> Shift_JIS', nameOf(4) === 'Shift_JIS', nameOf(4));
  check('407: 8 -> Windows-31J', nameOf(8) === 'Windows-31J', nameOf(8));
  check('407: 6 -> UTF-8', nameOf(6) === 'UTF-8', nameOf(6));
  check('407: 2 -> ISO-8859-1', nameOf(2) === 'ISO-8859-1', nameOf(2));
  check('407: 7 -> Windows-1252', nameOf(7) === 'Windows-1252', nameOf(7));
  check('407: 9 -> ISO-10646-UCS-2', nameOf(9) === 'ISO-10646-UCS-2', nameOf(9));
  check('407: unknown -> ""', nameOf(200) === '', JSON.stringify(nameOf(200)));
  const encOf = (name) => {
    const s = strAddr(palm, cpu, ascii(name));
    return intl(palm, cpu, 31, () => cpu.w32(SP, s));
  };
  check('407: Shift_JIS -> 4', encOf('Shift_JIS') === 4, encOf('Shift_JIS'));
  check('407: Windows-31J -> 8', encOf('Windows-31J') === 8);
  check('407: cp932 alias -> 8', encOf('cp932') === 8);
  check('407: UTF-8 -> 6', encOf('UTF-8') === 6);
  check('407: unknown name -> 0', encOf('no-such-encoding') === 0);
}

// ---- 408: TxtTransliterate ----
{
  const { cpu, palm } = makeOs(6);
  const src = strAddr(palm, cpu, ascii('aBc'));
  const dst = palm.heap.alloc(16);
  const io = palm.heap.alloc(4);
  const tr = (cap, op, len) => {
    cpu.w16(io, cap);
    for (let i = 0; i < 8; i++) cpu.w8(dst + i, 0xEE);
    const err = intl(palm, cpu, 18, () => {
      cpu.w32(SP, src); cpu.w16(SP + 4, len === undefined ? 3 : len);
      cpu.w32(SP + 6, dst); cpu.w32(SP + 10, io); cpu.w16(SP + 14, op);
    }) & 0xFFFF;
    return { err, outLen: cpu.r16(io), out: String.fromCharCode(cpu.r8(dst), cpu.r8(dst+1), cpu.r8(dst+2)) };
  };
  let r = tr(16, 0);
  check('408: upper case', r.err === 0 && r.out === 'ABC' && r.outLen === 3, JSON.stringify(r));
  r = tr(16, 1);
  check('408: lower case', r.err === 0 && r.out === 'abc' && r.outLen === 3, JSON.stringify(r));
  r = tr(2, 0); // capacity short
  check('408: short dst is txtErrTranslitOverrun 0x1802, length reported',
    r.err === 0x1802 && r.outLen === 3, JSON.stringify(r));
  r = tr(0, 0x8000); // preprocess: size only, no write
  check('408: preprocess reports size, writes nothing',
    r.err === 0 && r.outLen === 3 && cpu.r8(dst) === 0xEE, JSON.stringify(r));
  r = tr(16, 7); // unknown op
  check('408: unknown op is txtErrUknownTranslitOp 0x1801', r.err === 0x1801, JSON.stringify(r));
  // Double-byte characters pass through whole (trail byte 0x61 is
  // in lower-case letter range and must not fold).
  const jp = strAddr(palm, cpu, [0x82, 0x61, 0x41]); // あ(trail 0xA0?) use 82 61 pair + 'A'
  cpu.w16(io, 16);
  const err = intl(palm, cpu, 18, () => {
    cpu.w32(SP, jp); cpu.w16(SP + 4, 3);
    cpu.w32(SP + 6, dst); cpu.w32(SP + 10, io); cpu.w16(SP + 14, 1);
  }) & 0xFFFF;
  check('408 JP: trail byte not folded, A folds',
    err === 0 && cpu.r8(dst) === 0x82 && cpu.r8(dst + 1) === 0x61 && cpu.r8(dst + 2) === 0x61,
    [cpu.r8(dst), cpu.r8(dst + 1), cpu.r8(dst + 2)].join(','));
}

// ---- 409: TxtGetTruncationOffset / TxtGetWordWrapOffset (bytes) ----
{
  const { cpu, palm } = makeOs(6);
  const NIHONGO = [0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]; // 日本語 6 bytes
  const s = strAddr(palm, cpu, NIHONGO);
  const trunc = (off) => intl(palm, cpu, 23, () => { cpu.w32(SP, s); cpu.w32(SP + 4, off); });
  check('409: truncation budget 5 backs off to 4', trunc(5) === 4, trunc(5));
  check('409: truncation budget 6 is 6', trunc(6) === 6, trunc(6));
  check('409: truncation budget 100 is string length 6', trunc(100) === 6, trunc(100));
  check('409: truncation budget 1 is 0', trunc(1) === 0, trunc(1));
  const wrap = (bytes, off) => {
    const a = strAddr(palm, cpu, bytes);
    return intl(palm, cpu, 30, () => { cpu.w32(SP, a); cpu.w32(SP + 4, off); });
  };
  check('409: wrap offset in JP run breaks between chars',
    wrap(NIHONGO, 5) === 4, wrap(NIHONGO, 5));
  check('409: wrap offset past end is length', wrap(NIHONGO, 100) === 6);
  const en = ascii('hello world foo');
  check('409: wrap at/before 8 breaks after space (6)',
    wrap(en, 8) === 6, wrap(en, 8));
  check('409: wrap trailing spaces added (hello␣␣ -> 7)',
    wrap(ascii('hello  world'), 6) === 7, wrap(ascii('hello  world'), 6));
  check('409: wrap long word breaks at offset',
    wrap(ascii('abcdefghij'), 4) === 4, wrap(ascii('abcdefghij'), 4));
  check('409: wrap trailing linefeed added',
    wrap(ascii('hello \nworld'), 6) === 7, wrap(ascii('hello \nworld'), 6));
}

// ---- 337 + 418: TblHandleEvent / CtlHandleEvent traps ----
{
  const { cpu, palm } = makeOs(0);
  const ctlPtr = palm.heap.alloc(64);
  const tblPtr = palm.heap.alloc(64);
  const form = { id: 1000, objects: [], handler: 0, drawn: true, focusIndex: -1 };
  const ctl = {
    type: 1, id: 1001, ptr: ctlPtr, form, text: 'OK', style: 0, value: 0,
    attr: 0xC000, bounds: { x: 10, y: 10, w: 40, h: 12 },
  };
  const tbl = {
    type: 3, id: 1002, ptr: tblPtr, form, attr: 0x8000,
    bounds: { x: 0, y: 30, w: 160, h: 44 }, numRows: 2, numColumns: 1,
  };
  form.objects = [ctl, tbl];
  palm.forms.set(1000, form);
  palm.activeForm = form;
  if (!palm.objByPtr) palm.objByPtr = new Map();
  palm.objByPtr.set(tblPtr, tbl);
  const t = palm._tblState(tbl);
  t.rows.forEach(r => { r.usable = true; r.selectable = true; });
  const evAddr = palm.heap.alloc(24);
  const sendEv = (trap, objPtr, eType, x, y) => {
    cpu.w16(evAddr, eType); cpu.w8(evAddr + 2, eType === 1 || eType === 3 ? 1 : 0);
    cpu.w16(evAddr + 4, x); cpu.w16(evAddr + 6, y);
    cpu.a[7] = SP; cpu.w32(SP, objPtr); cpu.w32(SP + 4, evAddr);
    cpu.d[0] = 0x5A5A;
    palm.traps[trap](palm);
    return cpu.d[0] >>> 0;
  };
  // 418: CtlHandleEvent penDown/penUp inside the button queues
  // ctlEnter/ctlSelect (handler-less form) and returns true; the
  // control value is not overwritten from the event pointer.
  palm.eventQueue.length = 0;
  check('418: CtlHandleEvent penDown handled', sendEv(0xA115, ctlPtr, 1, 20, 15) === 1);
  check('418: ctlEnter queued', palm.eventQueue.some(e => e[1] === 7),
    palm.eventQueue.map(e => e[1]).join(','));
  check('418: CtlHandleEvent penUp handled', sendEv(0xA115, ctlPtr, 2, 20, 15) === 1);
  check('418: ctlSelect queued', palm.eventQueue.some(e => e[1] === 9),
    palm.eventQueue.map(e => e[1]).join(','));
  check('418: penDown outside control not handled', sendEv(0xA115, ctlPtr, 1, 100, 100) === 0);
  // CtlSetValue is still $A112.
  ctl.style = 2; // checkbox: CtlSetValue's documented target
  cpu.a[7] = SP; cpu.w32(SP, ctlPtr); cpu.w16(SP + 4, 1);
  palm.traps[0xA112](palm);
  check('418: CtlSetValue $A112 still sets value', ctl.value === 1, ctl.value);
  // 337: TblHandleEvent penDown -> penMove -> penUp queues
  // tblEnter then tblSelect (handler-less form).
  palm.eventQueue.length = 0;
  check('337: TblHandleEvent penDown handled', sendEv(0xA1CC, tblPtr, 1, 20, 35) === 1);
  check('337: tblEnter queued', palm.eventQueue.some(e => e[1] === 18),
    palm.eventQueue.map(e => e[1]).join(','));
  check('337: TblHandleEvent penMove handled', sendEv(0xA1CC, tblPtr, 3, 22, 36) === 1);
  check('337: TblHandleEvent penUp handled', sendEv(0xA1CC, tblPtr, 2, 22, 36) === 1);
  check('337: tblSelect queued', palm.eventQueue.some(e => e[1] === 19),
    palm.eventQueue.map(e => e[1]).join(','));
  // Release outside: tblExit.
  palm.eventQueue.length = 0;
  sendEv(0xA1CC, tblPtr, 1, 20, 35);
  check('337: penUp outside handled', sendEv(0xA1CC, tblPtr, 2, 20, 100) === 1);
  check('337: tblExit queued', palm.eventQueue.some(e => e[1] === 31),
    palm.eventQueue.map(e => e[1]).join(','));
  // keyDown with no edit in progress is not handled by the table.
  check('337: keyDown without edit not handled', sendEv(0xA1CC, tblPtr, 4, 0, 0) === 0);
}

console.log(fails ? `FAILURES: ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
