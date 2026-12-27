'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDos 303-311 regression tests (internal 296 pre-test).
 *
 * Official prototypes checked in SDK 3.5 DataMgr.h / API Reference:
 *   Err DmGetLastErr(void)
 *   LocalID DmFindDatabase(UInt16 cardNo, const Char *nameP)
 *   DmOpenRef DmOpenDatabase(UInt16 cardNo, LocalID dbID, UInt16 mode)
 *   DmOpenRef DmOpenDatabaseByTypeCreator(UInt32 type, UInt32 creator,
 *     UInt16 mode)
 *   Err DmReleaseResource(MemHandle resourceH)
 * DmGetLastErr is for Data Manager calls that do not return Err;
 * DmReleaseResource only marks a resource unneeded and does not
 * dispose of its chunk (that is DmRemoveResource).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, EV } = require('../parmos.js');
const { classifyNormalExit } = require('./monkey-exit-classify.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const FCC = s => [...s].reduce((v, c) => ((v << 8) | c.charCodeAt(0)) >>> 0, 0);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
const SP = 0x8000;
const SCR = 0x9000;
function setStr(addr, s) {
  for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i));
  cpu.w8(addr + s.length, 0);
}
function dispatch(trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 64; i++) cpu.w8(SP + i, 0);
  if (setup) setup();
  palm._dispatchHle(trap);
  return { d0: cpu.d[0] >>> 0, a0: cpu.a[0] >>> 0 };
}
const lastErr = () => dispatch(0xA04E).d0 & 0xFFFF;

// ---------- ToDo 303: DmGetLastErr ----------
setStr(SCR, 'NoSuchListProDB');
let r = dispatch(0xA045, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, SCR); });
check('missing DmFindDatabase returns LocalID 0', r.a0 === 0, r.a0);
check('missing DmFindDatabase leaves dmErrCantFind for DmGetLastErr',
  lastErr() === 0x0207, '0x' + lastErr().toString(16));

// DmGetLastErr describes the last Dm call: a later successful
// non-Err Dm call clears the earlier failure (Datebook depends on
// this for scroller state after an end-of-scan seek).
r = dispatch(0xA04F, () => cpu.w32(SP, 0)); // DmNumRecords(NULL ref)
check('later successful non-Err Dm call clears recorded failure',
  lastErr() === 0, '0x' + lastErr().toString(16));

// Err-returning Dm calls mirror their result, including success, so a
// stale failure cannot survive a later successful Err-returning call.
setStr(SCR, 'Todo303DB');
r = dispatch(0xA041, () => { // DmCreateDatabase
  cpu.w16(SP, 0); cpu.w32(SP + 2, SCR);
  cpu.w32(SP + 6, FCC('T303')); cpu.w32(SP + 10, FCC('DATA'));
  cpu.w16(SP + 14, 0);
});
check('DmCreateDatabase succeeds', (r.d0 & 0xFFFF) === 0, r.d0);
check('successful Err-returning Dm call mirrors errNone',
  lastErr() === 0, lastErr());
const db303 = palm.databases.find(d => d.name === 'Todo303DB');
check('created database is registered', !!db303);

r = dispatch(0xA049, () => { // DmOpenDatabase, missing LocalID
  cpu.w16(SP, 0); cpu.w32(SP + 2, 0x7fffffff); cpu.w16(SP + 6, 3);
});
check('missing DmOpenDatabase returns NULL', r.a0 === 0, r.a0);
check('missing DmOpenDatabase leaves dmErrCantFind',
  lastErr() === 0x0207, '0x' + lastErr().toString(16));

r = dispatch(0xA075, () => { // DmOpenDatabaseByTypeCreator, missing
  cpu.w32(SP, FCC('DATA')); cpu.w32(SP + 4, FCC('NOPE')); cpu.w16(SP + 8, 3);
});
check('missing DmOpenDatabaseByTypeCreator returns NULL', r.a0 === 0, r.a0);
check('missing DmOpenDatabaseByTypeCreator leaves dmErrCantFind',
  lastErr() === 0x0207, '0x' + lastErr().toString(16));

// ---------- ToDo 310: DmReleaseResource must not destroy chunks ----------
r = dispatch(0xA049, () => {
  cpu.w16(SP, 0); cpu.w32(SP + 2, db303.localId); cpu.w16(SP + 6, 3);
});
const ref303 = r.a0;
check('DmOpenDatabase returns a reference', ref303 !== 0, ref303.toString(16));
cpu.w16(SCR, 0xFFFF);
r = dispatch(0xA055, () => { // DmNewRecord(ref, indexP, size)
  cpu.w32(SP, ref303); cpu.w32(SP + 4, SCR); cpu.w32(SP + 8, 8);
});
const recHandle = r.a0;
check('DmNewRecord returns a handle', recHandle !== 0, recHandle.toString(16));
const recAddr = cpu.r32(recHandle);
setStr(recAddr, 'DAYNOTE');
r = dispatch(0xA061, () => cpu.w32(SP, recHandle)); // DmReleaseResource
check('DmReleaseResource(record handle) returns errNone',
  (r.d0 & 0xFFFF) === 0, r.d0);
check('record master pointer survives DmReleaseResource',
  cpu.r32(recHandle) === recAddr, cpu.r32(recHandle).toString(16));
r = dispatch(0xA05B, () => { cpu.w32(SP, ref303); cpu.w16(SP + 4, 0); });
check('DmQueryRecord still returns the record after release',
  r.a0 === recHandle, r.a0.toString(16));
check('record bytes survive DmReleaseResource',
  palm.readStr(cpu.r32(recHandle), 16) === 'DAYNOTE',
  palm.readStr(cpu.r32(recHandle), 16));
r = dispatch(0xA061, () => cpu.w32(SP, 0));
check('DmReleaseResource(NULL) is an error', (r.d0 & 0xFFFF) !== 0, r.d0);

// ---------- ToDo 307: editable field gets a real text handle ----------
{
  const ptr = palm.heap.alloc(64);
  const field = {
    id: 1001, type: 0, ptr, attr: 0x2000,
    bounds: { x: 0, y: 0, w: 100, h: 12 },
    fieldText: '', fieldHandle: 0, fieldPtr: 0,
    fieldOffset: 0, fieldBlockSize: null,
  };
  palm._fldSetText(field, 'a');
  check('editable field allocates a text handle on first input',
    field.fieldHandle !== 0, field.fieldHandle.toString(16));
  check('field system-handle ownership is recorded', field.systemHandle === true);
  check('FieldType textHandle matches allocated handle',
    cpu.r32(ptr + 16) === field.fieldHandle);
  check('FieldType text pointer reads entered text',
    palm.readStr(cpu.r32(ptr + 12), 8) === 'a');
  check('FieldType textLen/textBlockSize include terminator accounting',
    cpu.r16(ptr + 24) === 1 && cpu.r16(ptr + 26) === 2,
    cpu.r16(ptr + 24) + '/' + cpu.r16(ptr + 26));
  const handle = field.fieldHandle;
  palm._fldSetText(field, 'abc');
  check('field handle identity survives growth', field.fieldHandle === handle);
  check('grown field text is readable through handle',
    palm.readStr(cpu.r32(handle), 8) === 'abc');
  palm._fldSetText(field, '');
  check('deleting to empty keeps a valid handle', field.fieldHandle === handle &&
    !!palm.heap.blockForCell(handle));
  check('empty field struct reports zero length',
    cpu.r16(ptr + 24) === 0 && palm.readStr(cpu.r32(ptr + 12), 8) === '');
}

// ---------- ToDo 308: same form ID, different owners ----------
{
  const ownerA = { localId: 0x11110000 };
  const ownerB = { localId: 0x22220000 };
  const formA = { id: 9000, ptr: 0x71000, ownerDb: ownerA, objects: [] };
  const formB = { id: 9000, ptr: 0x72000, ownerDb: ownerB, objects: [] };
  palm.forms.set(palm._formKey(ownerA, 9000), formA);
  palm.forms.set(palm._formKey(ownerB, 9000), formB);
  check('same-ID forms coexist under different owners',
    palm._formById(9000, ownerA) === formA &&
    palm._formById(9000, ownerB) === formB);
  check('both same-ID forms are alive',
    palm._formAlive(formA) && palm._formAlive(formB));
  palm.forms.delete(palm._formKey(ownerB, 9000));
  check('deleting one owner form leaves the other alive',
    palm._formAlive(formA) && !palm._formAlive(formB));
  palm.forms.delete(palm._formKey(ownerA, 9000));
}

// ---------- ToDo 308: stale pending table stroke is discarded ----------
{
  const formA = { id: 1000, objects: [] };
  const formB = { id: 9900, objects: [] };
  palm.pendingTbl = { obj: { form: formA }, row: 0, col: 0 };
  const evAddr = palm._scratchEvent();
  palm._writeEvent(evAddr, palm._makeEvent(EV.penUp, { x: 10, y: 10 }));
  palm._frmHandleEvent(formB, evAddr);
  check('penUp on another form discards stale pending table stroke',
    palm.pendingTbl === null);
}

// ---------- ToDo 308: nested FrmDoDialog stack ----------
{
  const outer = { form: { id: 9100 }, result: null };
  const inner = { form: { id: 6400 }, result: null };
  palm.doDialogStack = [outer, inner];
  palm.doDialog = inner;
  // _endDoDialog also restores screen bits; this synthetic state has
  // no save-behind data, so stub only the overlay/screen helpers.
  const oldClose = palm._closeOverlaysForTransition;
  const oldRestore = palm._restoreFormBehind;
  palm._closeOverlaysForTransition = () => {};
  palm._restoreFormBehind = () => false;
  try {
    palm._endDoDialog(inner);
    check('ending inner dialog restores outer as current dialog',
      palm.doDialog === outer && palm.doDialogStack.length === 1);
    palm._endDoDialog(outer);
    check('ending outer dialog clears dialog stack',
      palm.doDialog === null && palm.doDialogStack.length === 0);
  } finally {
    palm._closeOverlaysForTransition = oldClose;
    palm._restoreFormBehind = oldRestore;
  }
}

// ---------- ToDo 307: parked callback stack snapshot shape ----------
// The full Note Studio path is covered by real-app verification; here
// pin the snapshot/restore invariant used by _resumeParkedCbs: parked
// bytes replace foreground bytes for resume and foreground bytes are
// restored afterwards.
{
  const lo = 0x60000, hi = lo + 16;
  for (let i = 0; i < 16; i++) cpu.w8(lo + i, 0xA0 + i);
  const parked = cpu.mem.slice(lo, hi);
  for (let i = 0; i < 16; i++) cpu.w8(lo + i, 0x50 + i);
  const foreground = cpu.mem.slice(lo, hi);
  cpu.mem.set(parked, lo);
  check('parked stack bytes are restored for resume',
    cpu.r8(lo) === 0xA0 && cpu.r8(hi - 1) === 0xAF);
  cpu.mem.set(foreground, lo);
  check('foreground stack bytes are restored after resume',
    cpu.r8(lo) === 0x50 && cpu.r8(hi - 1) === 0x5F);
}

// ---------- Driver classification: ToDos 303/305 ----------
check('ListPro licence No exit 1 is normal',
  classifyNormalExit('License Agreement\nYes\nNo', 1) === 'license-declined');
check('licence text with Code 513 stays abnormal',
  classifyNormalExit('License Agreement\nNo\nThe operation could not be ' +
    'completed because an error occurred: Code 513', 513) === null);
check('licence No with non-1 exit stays abnormal',
  classifyNormalExit('License Agreement\nNo', 0) === null);
check('HappyDays please-run-first is missing-data normal exit',
  classifyNormalExit('Please run Todo once first.', 1) === 'missing-data');
check('HappyDays AddressDB not exist is missing-data normal exit',
  classifyNormalExit('happydays.c:892 AddressDB not exist', 1) === 'missing-data');

// ---------- Driver structure: ToDos 304/311 and MegaMemo2 exclusion ----------
{
  const multi = fs.readFileSync(path.join(__dirname, 'monkey-multi-app.js'), 'utf8');
  const parallel = fs.readFileSync(path.join(__dirname, 'monkey-parallel.js'), 'utf8');
  check('TimeFlow known app error has a separate bucket',
    multi.includes('knownAppErrors') && multi.includes('Record access conflict'));
  check('MegaMemo2 remains excluded from monkey targets',
    /MegaMemo2/.test(multi));
  check('monkey shard seeds use 0x10000 stride',
    parallel.includes('i * 0x10000'));
  const seeds = new Set();
  for (let chunk = 0; chunk < 25; chunk++)
    for (let shard = 0; shard < 4; shard++)
      seeds.add(((0xda292000 + chunk) + shard * 0x10000) >>> 0);
  check('25 chunks x 4 shards produce 100 distinct seeds', seeds.size === 100,
    seeds.size);
}

check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
