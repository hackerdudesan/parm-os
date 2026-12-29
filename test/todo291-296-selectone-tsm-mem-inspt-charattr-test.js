'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDos 291-296 (internal 294 pre-test):
 *  291 $A34F SelectOneTime (TimeFlow)
 *  292 $A3AE TsmDispatch (SmartListToGo)
 *  293 $A02F MemHandleHeapID (zdocj)
 *  294 $A1A9 InsPtSetLocation (ThoughtMill)
 *  295 $A1AD InsPtSetHeight (ThoughtMill)
 *  296 $A295 GetCharAttr (ThoughtMill)
 *
 * Official prototypes verified before implementation against
 * the Palm OS Programmer's API Reference / SDK 3.5 headers:
 *   Boolean SelectOneTime(Int16 *hour, Int16 *minute,
 *                         const Char *titleP)
 * (ABI corrected in ToDo 319/internal 300: the packed
 * TimeType form pinned here originally was wrong.)
 *   TsmFepModeType TsmGetFepMode(
 *     const TsmFepStatusType *inStatusP)          selector 0
 *   TsmFepModeType TsmSetFepMode(
 *     TsmFepStatusType *ioStatusP,
 *     TsmFepModeType inNewMode)                   selector 1
 *   tsmHandleEvent                                selector 2
 *   UInt16 MemHandleHeapID(MemHandle h)
 *   void InsPtSetLocation(Int16 x, Int16 y)
 *   void InsPtSetHeight(Int16 height)
 *   const UInt16 *GetCharAttr(void)
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const SP = 0x8000;
const PEN = 0xFF0000;
const TIME = 0x9000;
const TITLE = 0x9100;

function call(trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 64; i++) cpu.w8(SP + i, 0);
  if (setup) setup();
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
function setStr(addr, s) {
  for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i));
  cpu.w8(addr + s.length, 0);
}
function tap(x, y) {
  const setPen = (down) => {
    cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  };
  palm.selTime.phase = 'waitDown';
  setPen(true); palm._pollSelectTime();
  setPen(false); palm._pollSelectTime();
}

for (const [trap, name] of [
  [0xA34F, 'SelectOneTime'], [0xA3AE, 'TsmDispatch'],
  [0xA02F, 'MemHandleHeapID'], [0xA1A9, 'InsPtSetLocation'],
  [0xA1AD, 'InsPtSetHeight'], [0xA295, 'GetCharAttr'],
]) {
  check(name + ' trap is implemented and named',
    typeof palm.traps[trap] === 'function' && trapName(trap) === name,
    trapName(trap));
}
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

// ---------- 291: SelectOneTime ----------
{
  const HOUR = TIME, MIN = TIME + 2;
  cpu.w16(HOUR, 9); cpu.w16(MIN, 5);
  setStr(TITLE, 'Start');
  cpu.w8(PEN, 0);
  const args = () => { cpu.w32(SP, HOUR); cpu.w32(SP + 4, MIN); cpu.w32(SP + 8, TITLE); };
  call(0xA34F, args);
  check('SelectOneTime opens one-time dialog with caller hour/minute/title',
    !!palm.selTime && palm.selTime.oneTime === true &&
    palm.selTime.start.h === 9 && palm.selTime.start.m === 5 &&
    palm.selTime.title === 'Start');
  check('SelectOneTime hour list starts at the selected hour',
    palm.selTime.hourTop === 9, 'top=' + palm.selTime.hourTop);
  check('SelectOneTime has no End/All Day/No Time hit areas',
    palm._selTimeHit(30, 69) === null &&
    palm._selTimeHit(37, 103) === null &&
    palm._selTimeHit(37, 123) === null);
  // Pick hour row 1 (10) and minute row 6 (30), then OK.
  tap(105, 20 + 11);
  tap(140, 20 + 66);
  check('hour/minute picks update the single working time',
    palm.selTime.start.h === 10 && palm.selTime.start.m === 30,
    palm.selTime.start.h + ':' + palm.selTime.start.m);
  tap(25, 146); // OK
  const ret = call(0xA34F, args);
  check('OK returns true and writes back hour=10 minute=30 separately',
    ret === 1 && cpu.r16(HOUR) === 10 && cpu.r16(MIN) === 30,
    ret + '/' + cpu.r16(HOUR) + ':' + cpu.r16(MIN));
  check('dialog is dismissed after OK', palm.selTime === null);
}
{
  const HOUR = TIME, MIN = TIME + 2;
  cpu.w16(HOUR, 18); cpu.w16(MIN, 5);
  cpu.w8(PEN, 0);
  const args = () => { cpu.w32(SP, HOUR); cpu.w32(SP + 4, MIN); cpu.w32(SP + 8, 0); };
  call(0xA34F, args);
  check('NULL title uses the default dialog title',
    palm.selTime.title === '\x8e\x9e\x8d\x8f\x82\xf0\x90\xdd\x92\xe8', palm.selTime.title);
  tap(105, 20); // change working hour to hourTop row
  tap(68, 146); // Cancel
  const ret = call(0xA34F, args);
  check('Cancel returns false and leaves caller hour/minute unchanged',
    ret === 0 && cpu.r16(HOUR) === 18 && cpu.r16(MIN) === 5,
    ret + '/' + cpu.r16(HOUR) + ':' + cpu.r16(MIN));
}
{
  const HOUR = TIME, MIN = TIME + 2;
  cpu.w16(HOUR, 0xFFFF); cpu.w16(MIN, 0xFFFF); // -1/-1
  cpu.w8(PEN, 0);
  const args = () => { cpu.w32(SP, HOUR); cpu.w32(SP + 4, MIN); cpu.w32(SP + 8, 0); };
  call(0xA34F, args);
  check('-1/-1 input takes the 7:00 working default',
    palm.selTime.start.h === 7 && palm.selTime.start.m === 0);
  tap(25, 146);
  const ret = call(0xA34F, args);
  check('OK on the default writes hour=7 minute=0',
    ret === 1 && cpu.r16(HOUR) === 7 && cpu.r16(MIN) === 0);
  const nullRet = call(0xA34F, () => { cpu.w32(SP, 0); cpu.w32(SP + 4, MIN); cpu.w32(SP + 8, 0); });
  check('NULL hourP returns false without opening a dialog',
    nullRet === 0 && palm.selTime === null);
  const nullRet2 = call(0xA34F, () => { cpu.w32(SP, HOUR); cpu.w32(SP + 4, 0); cpu.w32(SP + 8, 0); });
  check('NULL minuteP returns false without opening a dialog',
    nullRet2 === 0 && palm.selTime === null);
}

// ---------- 292: TsmDispatch ----------
{
  const tsm = (sel, statusP, mode) => {
    cpu.d[2] = sel;
    return call(0xA3AE, () => {
      cpu.w32(SP, statusP || 0);
      if (mode !== undefined) cpu.w16(SP + 4, mode);
    });
  };
  check('TsmGetFepMode(NULL) reports tsmFepModeOff (no guest FEP)',
    tsm(0, 0) === 1);
  check('TsmGetFepMode(statusP) does not dereference it and reports off',
    tsm(0, 0xDEAD00) === 1);
  check('TsmSetFepMode(default) stays off and returns current mode off',
    tsm(1, 0, 0) === 1 && palm.tsmFepMode === 1);
  check('TsmSetFepMode(custom) stays off and returns current mode off',
    tsm(1, 0, 128) === 1 && palm.tsmFepMode === 1);
  check('TsmSetFepMode(off) returns off',
    tsm(1, 0, 1) === 1);
  check('tsmHandleEvent reports not handled',
    tsm(2, 0x9000) === 0);
  check('unknown TSM selector returns 0 safely',
    tsm(99, 0) === 0);
}

// ---------- 293: MemHandleHeapID ----------
{
  const dyn = palm._newHandleBlock(32, false);
  const sto = palm._newHandleBlock(32, true);
  const heapId = (h) => call(0xA02F, () => cpu.w32(SP, h));
  check('dynamic handle reports heap 0', heapId(dyn.cell) === 0);
  check('storage handle reports heap 1', heapId(sto.cell) === 1);
  check('NULL handle reports heap 0 without dereferencing',
    heapId(0) === 0);
  check('invalid handle reports heap 0 without dereferencing',
    heapId(0x123456) === 0);
  check('MemHandleHeapID agrees with MemHandleDataStorage',
    heapId(sto.cell) === 1 &&
    call(0xA030, () => cpu.w32(SP, sto.cell)) === 1 &&
    heapId(dyn.cell) === 0 &&
    call(0xA030, () => cpu.w32(SP, dyn.cell)) === 0);
}

// ---------- 294/295: InsPtSetLocation / InsPtSetHeight ----------
{
  const setLoc = (x, y) => call(0xA1A9, () => {
    cpu.w16(SP, x & 0xFFFF); cpu.w16(SP + 2, y & 0xFFFF);
  });
  const setHeight = (h) => call(0xA1AD, () => cpu.w16(SP, h & 0xFFFF));
  const getLoc = () => {
    call(0xA1AA, () => { cpu.w32(SP, TIME); cpu.w32(SP + 4, TIME + 2); });
    const sx = cpu.r16(TIME), sy = cpu.r16(TIME + 2);
    return { x: sx & 0x8000 ? sx - 0x10000 : sx,
             y: sy & 0x8000 ? sy - 0x10000 : sy };
  };
  setHeight(9);
  setLoc(20, 30);
  check('InsPtSetLocation records the custom location',
    palm.insPtCustom === true && getLoc().x === 20 && getLoc().y === 30);
  check('custom caret footprint uses InsPtSetHeight height',
    !!palm.insPtRect && palm.insPtRect.x === 20 &&
    palm.insPtRect.y === 30 && palm.insPtRect.w === 2 &&
    palm.insPtRect.h === 9,
    JSON.stringify(palm.insPtRect));
  setHeight(14);
  check('InsPtSetHeight redraws the custom caret at the new height',
    palm.insPtHeight === 14 && palm.insPtRect.h === 14);
  setLoc(-5, 999);
  check('InsPtSetLocation clamps coordinates onto the screen',
    getLoc().x === 0 && getLoc().y === 159 &&
    palm.insPtRect.h === 1,
    JSON.stringify(getLoc()) + ' ' + JSON.stringify(palm.insPtRect));
  setHeight(0);
  check('InsPtSetHeight(0) restores the font-height default',
    palm.insPtHeight === 0);
  setHeight(-3);
  check('negative InsPtSetHeight restores the default too',
    palm.insPtHeight === 0);
  setHeight(999);
  check('oversized InsPtSetHeight clamps to screen height',
    palm.insPtHeight === 160);
  setHeight(11);
  setLoc(40, 40);
  call(0xA1AB, () => cpu.w8(SP, 0)); // InsPtEnable(false): Boolean high byte
  check('InsPtEnable(false) erases the custom caret but keeps state',
    palm.insPtEnabled === false && palm.insPtRect === null &&
    palm.insPtCustom === true && getLoc().x === 40);
  setLoc(50, 50);
  check('InsPtSetLocation while disabled updates state, draws nothing',
    getLoc().x === 50 && getLoc().y === 50 && palm.insPtRect === null);
  call(0xA1AB, () => cpu.w8(SP, 1)); // InsPtEnable(true)
  check('InsPtEnable(true) redraws the custom caret',
    palm.insPtEnabled === true && !!palm.insPtRect &&
    palm.insPtRect.x === 50 && palm.insPtRect.y === 50);
}

// ---------- 296: GetCharAttr ----------
{
  const table1 = call(0xA295);
  const table2 = call(0xA295);
  check('GetCharAttr returns a stable non-NULL table pointer',
    table1 !== 0 && table1 === table2 && cpu.a[0] >>> 0 === table2,
    '0x' + table1.toString(16));
  const attr = (ch) => cpu.r16(table1 + ch * 2);
  check('digits are _DI|_XD', attr(0x35) === (0x0020 | 0x0001));
  check('hex uppercase is _UP|_XD, non-hex uppercase is _UP',
    attr(0x41) === (0x0002 | 0x0001) && attr(0x47) === 0x0002);
  check('hex lowercase is _LO|_XD, non-hex lowercase is _LO',
    attr(0x61) === (0x0010 | 0x0001) && attr(0x67) === 0x0010);
  check('ASCII letters do not carry extra-alphabetic _XA',
    (attr(0x41) & 0x0200) === 0 && (attr(0x61) & 0x0200) === 0);
  check('space is _SP', attr(0x20) === 0x0004);
  check('tab/LF/CR are _CN|_SP',
    attr(0x09) === (0x0040 | 0x0004) &&
    attr(0x0A) === (0x0040 | 0x0004) &&
    attr(0x0D) === (0x0040 | 0x0004));
  check('BEL/BS are _CN|_BB, other controls are _CN',
    attr(0x07) === (0x0040 | 0x0080) &&
    attr(0x08) === (0x0040 | 0x0080) &&
    attr(0x00) === 0x0040 && attr(0x7F) === 0x0040);
  check('ASCII punctuation is _PU', attr(0x21) === 0x0008);
  // Default language is Japanese: CP932 bytes must not look like
  // delimiters to legacy byte-wise classification.
  check('Japanese mode: CP932 lead/trail/halfwidth bytes are _XA',
    palm._langEntry().sjis === true &&
    attr(0x82) === 0x0200 && attr(0xA0) === 0x0200 &&
    attr(0xB6) === 0x0200 && attr(0xFD) === 0x0200);
  check('Japanese mode: high bytes are not space/punct/control',
    [0x80, 0x82, 0xA0, 0xB6, 0xFF].every(ch =>
      (attr(ch) & (0x0004 | 0x0008 | 0x0040 | 0x0100)) === 0));
  // Palm Latin mode rewrites the same stable table.
  const savedLang = palm.getLangType;
  palm.getLangType = () => 0;
  const table3 = call(0xA295);
  check('Latin mode reuses the same table pointer', table3 === table1);
  check('Latin mode: NBSP is _SP|_XS', attr(0xA0) === (0x0004 | 0x0100));
  check('Latin mode: extended uppercase is _XA|_UP',
    attr(0xC0) === (0x0200 | 0x0002));
  check('Latin mode: extended lowercase is _XA|_LO',
    attr(0xE0) === (0x0200 | 0x0010) && attr(0xFF) === (0x0200 | 0x0010));
  check('Latin mode: extended symbol is _PU', attr(0xA9) === 0x0008);
  palm.getLangType = savedLang;
  call(0xA295);
  check('returning to Japanese mode restores CP932 high-byte attrs',
    attr(0xA0) === 0x0200);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
