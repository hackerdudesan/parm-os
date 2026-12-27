'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDos 323-325: fixes for the Parm-side errors of the
 * internal 304 1M-input monkey run.
 *
 * ToDo 324: all 8 CPU faults were "os is not defined" --
 * the fldSnapshot/fldReplaceSel helpers in _buildTraps
 * referenced a free `os`, so FldPaste ($A13C) threw and
 * FldCut ($A134) with a selection would have too. The
 * helpers now take os explicitly. Field Manager prototypes
 * (SDK Field.h): void FldCopy(const FieldType *fldP),
 * void FldCut(FieldType *fldP), void FldPaste(FieldType
 * *fldP), void FldUndo(FieldType *fldP); clipboard format
 * 0 is text.
 *
 * ToDo 323: $A449 UdaMgrDispatch was unimplemented
 * (Agenda, once). Official prototypes (SDK 5r4 UDAMgr.h;
 * selector in D2 per _CALL_WITH_SELECTOR):
 *   Err UDAControl(UDAObjectType *ioObject,
 *     UInt16 parameter, ...)              selector 0
 *   UDAReaderType *UDAMemoryReaderNew(
 *     const UInt8 *bufferP,
 *     UDABufferSize bufferSizeInBytes)    selector 1
 *   UDAReaderType *UDAExchangeReaderNew(
 *     ExgSocketType *socket)              selector 11
 *   UDAWriterType *UDAExchangeWriterNew(
 *     ExgSocketType *socket,
 *     UDABufferSize bufferSize)           selector 12
 * UDAObjectType (2-byte alignment): optionFlags @0,
 * deleteF @2, controlF @6; reader readF @10; writer
 * initiateWriteF @10, flushF @14, upperReader @18.
 * kUDAEndOfReader 1, kUDAMoreData 2, kUDAReinitialize 1,
 * udaErrControl 0x3201, kUDAZeroTerminatedBuffer 0xFFFF.
 * Apps call the function pointers through the UDADelete /
 * UDARead / UDAInitiateWrite / UDAWriterFlush macros, so
 * this test calls them the same way (JSR to the pointer).
 *
 * ToDo 325: one resident-state duplicate database
 * (Project Planner). DmSetDatabaseInfo renamed onto an
 * existing database name unconditionally. Documented
 * prototype (DataMgr.h): Err DmSetDatabaseInfo(UInt16
 * cardNo, LocalID dbID, const Char *nameP, UInt16
 * *attributesP, UInt16 *versionP, UInt32 *crDateP,
 * UInt32 *modDateP, UInt32 *bckUpDateP, UInt32 *modNumP,
 * LocalID *appInfoIDP, LocalID *sortInfoIDP, UInt32
 * *typeP, UInt32 *creatorP). A duplicate name returns
 * dmErrAlreadyExists (dmErrorClass|25 = 0x0219) and an
 * invalid name dmErrInvalidDatabaseName (0x021A); the
 * same errors now also come from DmCreateDatabase and
 * DmCreateDatabaseFromImage duplicates (previously the
 * dmErrCantFind value 0x0207).
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
const SP = 0xF0000;
cpu.a[7] = SP;

check('UdaMgrDispatch trap is implemented',
  typeof palm.traps[0xA449] === 'function');
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);

// ---------- ToDo 324: FldCopy/Cut/Paste/Undo ----------
const FLD = 0x9000;
const field = { ptr: FLD, form: null, type: 0, attr: 0xE000, font: 0,
  bounds: { x: 0, y: 0, w: 100, h: 12 }, maxChars: 0,
  fieldText: 'hello world', insPt: 5, selFirst: 0, selLast: 5 };
palm._extraObjs = new Map([[FLD, field]]);
const fldTrap = (word) => { cpu.a[7] = SP; cpu.w32(SP, FLD); palm.traps[word](palm); };
const clipText = () => {
  cpu.a[7] = SP; cpu.w16(SP, 0); cpu.w32(SP + 2, 0x9100);
  palm.traps[0xA10C](palm); // ClipboardGetItem(0, &len)
  const h = cpu.a[0] >>> 0;
  if (!h) return null;
  const b = palm.heap.blockForCell(h);
  return b ? palm.readStr(b.addr, cpu.r16(0x9100)) : null;
};

// Paste with an empty clipboard is a no-op (and no throw).
let threw = null;
try { fldTrap(0xA13C); } catch (e) { threw = e; }
check('FldPaste with empty clipboard does not throw', !threw, threw && threw.message);
check('FldPaste with empty clipboard leaves text', field.fieldText === 'hello world');

fldTrap(0xA133); // FldCopy: selection "hello"
check('FldCopy copies selection to clipboard', clipText() === 'hello', clipText());
check('FldCopy leaves text and selection',
  field.fieldText === 'hello world' && field.selFirst === 0 && field.selLast === 5);

field.selFirst = field.selLast = field.insPt = 5;
fldTrap(0xA134); // FldCut with no selection: no-op
check('FldCut with no selection leaves text', field.fieldText === 'hello world');
check('FldCut with no selection leaves clipboard', clipText() === 'hello');

field.selFirst = 0; field.selLast = 5; field.insPt = 5;
threw = null;
try { fldTrap(0xA134); } catch (e) { threw = e; } // FldCut "hello"
check('FldCut with selection does not throw', !threw, threw && threw.message);
check('FldCut removes selection', field.fieldText === ' world', field.fieldText);
check('FldCut puts selection on clipboard', clipText() === 'hello');
check('FldCut collapses selection to cut point',
  field.insPt === 0 && field.selFirst === 0 && field.selLast === 0);

threw = null;
try { fldTrap(0xA13C); } catch (e) { threw = e; } // FldPaste at 0
check('FldPaste does not throw', !threw, threw && threw.message);
check('FldPaste inserts clipboard text', field.fieldText === 'hello world', field.fieldText);
check('FldPaste moves insertion point past pasted text', field.insPt === 5);

fldTrap(0xA15F); // FldUndo undoes the paste
check('FldUndo restores pre-paste text', field.fieldText === ' world', field.fieldText);
fldTrap(0xA15F); // and toggles back
check('FldUndo again redoes', field.fieldText === 'hello world', field.fieldText);

// Paste replacing a selection.
field.selFirst = 6; field.selLast = 11; field.insPt = 11;
fldTrap(0xA13C);
check('FldPaste replaces selection', field.fieldText === 'hello hello', field.fieldText);

// ---------- ToDo 323: UdaMgrDispatch ----------
const uda = (sel, setup) => {
  cpu.a[7] = SP; cpu.d[2] = sel;
  if (setup) setup();
  palm.traps[0xA449](palm);
  return cpu.d[0] >>> 0;
};
// Call a UDA function pointer the way the macros do: JSR.
const callPtr = (fn, args) => palm.call68kArgs(fn, args) >>> 0;

const SRC = 0x9200;
palm.writeStr(SRC, 'UDA memory payload!');
const memReader = uda(1, () => { cpu.w32(SP, SRC); cpu.w16(SP + 4, 0xFFFF); });
check('UDAMemoryReaderNew returns an object', memReader !== 0);
check('memory reader optionFlags has kUDAMoreData', cpu.r16(memReader) === 2,
  'flags=' + cpu.r16(memReader));
check('memory reader deleteF/controlF/readF are set',
  cpu.r32(memReader + 2) !== 0 && cpu.r32(memReader + 6) !== 0 &&
  cpu.r32(memReader + 10) !== 0);
const RBUF = 0x9300, RERR = 0x9380;
let n = callPtr(cpu.r32(memReader + 10),
  [{ v: memReader, s: 4 }, { v: RBUF, s: 4 }, { v: 4, s: 2 }, { v: RERR, s: 4 }]);
check('UDARead reads first chunk', n === 4 && palm.readStr(RBUF, 4) === 'UDA ',
  'n=' + n + ' err=' + cpu.r16(RERR));
check('UDARead leaves kUDAMoreData while data remains', cpu.r16(memReader) === 2);
n = callPtr(cpu.r32(memReader + 10),
  [{ v: memReader, s: 4 }, { v: RBUF, s: 4 }, { v: 64, s: 2 }, { v: RERR, s: 4 }]);
check('UDARead reads the rest', n === 15 && palm.readStr(RBUF, 15) === 'memory payload!',
  'n=' + n);
check('UDARead sets kUDAEndOfReader at end', cpu.r16(memReader) === 1);
n = callPtr(cpu.r32(memReader + 10),
  [{ v: memReader, s: 4 }, { v: RBUF, s: 4 }, { v: 64, s: 2 }, { v: RERR, s: 4 }]);
check('UDARead at end returns 0 with errNone', n === 0 && cpu.r16(RERR) === 0);

// UDAControl kUDAReinitialize rewinds the memory reader.
let err = uda(0, () => { cpu.w32(SP, memReader); cpu.w16(SP + 4, 1); }) & 0xFFFF;
check('UDAControl(kUDAReinitialize) returns errNone', err === 0, 'err=0x' + err.toString(16));
n = callPtr(cpu.r32(memReader + 10),
  [{ v: memReader, s: 4 }, { v: RBUF, s: 4 }, { v: 64, s: 2 }, { v: RERR, s: 4 }]);
check('reinitialized reader reads from the start',
  n === 19 && palm.readStr(RBUF, 19) === 'UDA memory payload!', 'n=' + n);
err = uda(0, () => { cpu.w32(SP, memReader); cpu.w16(SP + 4, 99); }) & 0xFFFF;
check('UDAControl unknown parameter is udaErrControl', err === 0x3201,
  'err=0x' + err.toString(16));

// Exchange writer drains a memory reader into the loopback;
// exchange reader reads it back. This is the Agenda path.
palm.exgBuffer = [];
const SOCK = 0x9400;
const writer = uda(12, () => { cpu.w32(SP, SOCK); cpu.w16(SP + 4, 8); });
check('UDAExchangeWriterNew returns an object', writer !== 0);
check('writer initiateWriteF/flushF are set',
  cpu.r32(writer + 10) !== 0 && cpu.r32(writer + 14) !== 0);
const srcReader = uda(1, () => { cpu.w32(SP, SRC); cpu.w16(SP + 4, 19); });
cpu.w32(writer + 18, srcReader); // UDAWriterJoin
err = callPtr(cpu.r32(writer + 10), [{ v: writer, s: 4 }]) & 0xFFFF;
check('UDAInitiateWrite returns errNone', err === 0, 'err=0x' + err.toString(16));
check('exchange loopback received the payload',
  String.fromCharCode(...palm.exgBuffer) === 'UDA memory payload!',
  JSON.stringify(String.fromCharCode(...palm.exgBuffer)));
err = callPtr(cpu.r32(writer + 14), [{ v: writer, s: 4 }]) & 0xFFFF;
check('UDAWriterFlush returns errNone', err === 0);

const exgReader = uda(11, () => { cpu.w32(SP, SOCK); });
check('UDAExchangeReaderNew returns an object', exgReader !== 0);
n = callPtr(cpu.r32(exgReader + 10),
  [{ v: exgReader, s: 4 }, { v: RBUF, s: 4 }, { v: 64, s: 2 }, { v: RERR, s: 4 }]);
check('exchange reader reads the written payload',
  n === 19 && palm.readStr(RBUF, 19) === 'UDA memory payload!', 'n=' + n);
check('exchange reader sets kUDAEndOfReader when drained',
  cpu.r16(exgReader) === 1);
n = callPtr(cpu.r32(exgReader + 10),
  [{ v: exgReader, s: 4 }, { v: RBUF, s: 4 }, { v: 64, s: 2 }, { v: RERR, s: 4 }]);
check('exchange reader at end returns 0 with errNone', n === 0 && cpu.r16(RERR) === 0);

// UDADelete frees and NULLs the caller's pointer.
const PP = 0x9500;
cpu.w32(PP, memReader);
callPtr(cpu.r32(memReader + 2), [{ v: PP, s: 4 }]);
check('UDADelete NULLs the object pointer', cpu.r32(PP) === 0);
check('UDADelete unregisters the object', !palm._udaRegistry().has(memReader));

// Unknown selector returns NULL, never a fake object.
check('unknown UDA selector returns NULL', uda(7, () => { cpu.w32(SP, SOCK); }) === 0);
check('UDAMemoryReaderNew(NULL) returns NULL',
  uda(1, () => { cpu.w32(SP, 0); cpu.w16(SP + 4, 4); }) === 0);

// ---------- ToDo 325: duplicate database names ----------
const fourcc = (s) => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) |
  (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;
const dmCreate = (name) => {
  cpu.a[7] = SP; cpu.w16(SP, 0); palm.writeStr(0x9600, name);
  cpu.w32(SP + 2, 0x9600); cpu.w32(SP + 6, fourcc('test'));
  cpu.w32(SP + 10, fourcc('DATA')); cpu.w16(SP + 14, 0);
  palm.traps[0xA041](palm);
  return cpu.d[0] & 0xFFFF;
};
check('DmCreateDatabase creates', dmCreate('AlphaDB') === 0);
check('DmCreateDatabase creates second', dmCreate('BetaDB') === 0);
check('DmCreateDatabase duplicate is dmErrAlreadyExists',
  dmCreate('AlphaDB') === 0x0219);
check('DmCreateDatabase empty name is dmErrInvalidDatabaseName',
  dmCreate('') === 0x021A);
const alpha = palm.databases.find(d => d.name === 'AlphaDB');
const beta = palm.databases.find(d => d.name === 'BetaDB');
const dmSetInfo = (db, name, attrP) => {
  cpu.a[7] = SP; cpu.w16(SP, 0); cpu.w32(SP + 2, db.localId);
  if (name !== null) { palm.writeStr(0x9600, name); cpu.w32(SP + 6, 0x9600); }
  else cpu.w32(SP + 6, 0);
  cpu.w32(SP + 10, attrP || 0);
  for (let o = 14; o <= 46; o += 4) cpu.w32(SP + o, 0);
  palm.traps[0xA047](palm);
  return cpu.d[0] & 0xFFFF;
};
cpu.w16(0x9680, 0x0008);
check('DmSetDatabaseInfo rename onto existing name is dmErrAlreadyExists',
  dmSetInfo(beta, 'AlphaDB', 0x9680) === 0x0219);
check('refused rename keeps the old name', beta.name === 'BetaDB');
check('refused rename applies nothing else', (beta.hdrAttrs || 0) !== 0x0008);
check('no duplicate database names exist',
  palm.databases.filter(d => d.name === 'AlphaDB').length === 1);
check('DmSetDatabaseInfo rename to own name succeeds',
  dmSetInfo(beta, 'BetaDB') === 0 && beta.name === 'BetaDB');
check('DmSetDatabaseInfo rename to a free name succeeds',
  dmSetInfo(beta, 'GammaDB') === 0 && beta.name === 'GammaDB');
check('DmSetDatabaseInfo empty name is dmErrInvalidDatabaseName',
  dmSetInfo(beta, '') === 0x021A && beta.name === 'GammaDB');
check('DmSetDatabaseInfo attributes-only update still works',
  dmSetInfo(alpha, null, 0x9680) === 0 && alpha.hdrAttrs === 0x0008);

console.log(fails ? `FAILURES: ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
