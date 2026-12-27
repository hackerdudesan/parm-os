'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDos 284-290 (internal 293 pre-test):
 *  284 $A332 FileOpen (Memo PLUS)
 *  285 $A335 FileReadLow (Memo PLUS)
 *  286 $A403 ExgSetDefaultApplication (Agenda)
 *  287 $A406 ExgGetRegisteredApplications (Agenda)
 *  288 $A41F AttnIndicatorEnable (Agenda)
 *  289 $A428 AttnForgetIt (Agenda)
 *  290 $A454 FrmGetObjectIndexFromPtr (Agenda)
 *
 * Official prototypes verified before implementation against
 * the Palm OS Programmer's API Reference / SDK headers:
 *   FileHand FileOpen(UInt16 cardNo, const Char *nameP,
 *     UInt32 type, UInt32 creator, UInt32 openMode, Err *errP)
 *   Int32 FileReadLow(FileHand stream, void *baseP,
 *     Int32 offset, Boolean dataStoreBased, Int32 objSize,
 *     Int32 numObj, Err *errP)
 *   Err ExgSetDefaultApplication(UInt32 creatorID, UInt16 id,
 *     const Char *dataTypeP)
 *   Err ExgGetRegisteredApplications(UInt32 **creatorIDsP,
 *     UInt32 *numAppsP, Char **namesP, Char **descriptionsP,
 *     UInt16 id, const Char *dataTypeP)
 *   void AttnIndicatorEnable(Boolean enableIt)
 *   Boolean AttnForgetIt(UInt16 cardNo, LocalID dbID,
 *     UInt32 userData)
 *   UInt16 FrmGetObjectIndexFromPtr(const FormType *formP,
 *     void *objP)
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
const ERRP = 0x9000;
const BUF = 0x9100;
const NAMEP = 0x9200;
const TYPEP = 0x9300;
const DESCP = 0x9400;

function setStr(addr, s) {
  for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i));
  cpu.w8(addr + s.length, 0);
}
function getStr(addr, max = 128) {
  let s = '';
  for (let i = 0; i < max; i++) {
    const c = cpu.r8(addr + i);
    if (!c) break;
    s += String.fromCharCode(c);
  }
  return s;
}
function getBytes(addr, n) {
  return Array.from({ length: n }, (_, i) => cpu.r8(addr + i));
}
function call(trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 64; i++) cpu.w8(SP + i, 0);
  setup();
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
function fileOpen(name, type, creator, mode, cardNo = 0) {
  setStr(NAMEP, name);
  cpu.w16(ERRP, 0x7777);
  const handle = call(0xA332, () => {
    cpu.w16(SP, cardNo);
    cpu.w32(SP + 2, NAMEP);
    cpu.w32(SP + 6, type >>> 0);
    cpu.w32(SP + 10, creator >>> 0);
    cpu.w32(SP + 14, mode >>> 0);
    cpu.w32(SP + 18, ERRP);
  });
  return { handle, err: cpu.r16(ERRP) };
}
function fileReadLow(stream, base, offset, dataStore, objSize, numObj) {
  cpu.w16(ERRP, 0x7777);
  const ret = call(0xA335, () => {
    cpu.w32(SP, stream >>> 0);
    cpu.w32(SP + 4, base >>> 0);
    cpu.w32(SP + 8, offset >>> 0);
    cpu.w8(SP + 12, dataStore ? 1 : 0); // Boolean: high byte
    cpu.w32(SP + 14, objSize >>> 0);
    cpu.w32(SP + 18, numObj >>> 0);
    cpu.w32(SP + 22, ERRP);
  }) | 0;
  return { ret, err: cpu.r16(ERRP) };
}
function seedRecord(db, text) {
  const hb = palm._newHandleBlock(Math.max(4, text.length), true,
    palm._storageTags(db));
  for (let i = 0; i < text.length; i++) cpu.w8(hb.addr + i, text.charCodeAt(i));
  db.records.push({ cell: hb.cell, uniqueID: db.records.length + 1, attr: 0 });
  return hb;
}

for (const [trap, name] of [
  [0xA332, 'FileOpen'], [0xA335, 'FileReadLow'],
  [0xA403, 'ExgSetDefaultApplication'],
  [0xA406, 'ExgGetRegisteredApplications'],
  [0xA41F, 'AttnIndicatorEnable'], [0xA428, 'AttnForgetIt'],
  [0xA454, 'FrmGetObjectIndexFromPtr'],
]) {
  check(name + ' trap is implemented and named',
    typeof palm.traps[trap] === 'function' && trapName(trap) === name,
    trapName(trap));
}
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

// ---------- 284/285: Memo PLUS absent temporary probe ----------
{
  const r = fileOpen('Memo PLUS-TempBeam', 0, 0, 0x81000000);
  check('FileOpen read-only absent stream returns NULL',
    r.handle === 0, r.handle);
  check('FileOpen absent stream stores fileErrNotFound 0x1604',
    r.err === 0x1604, '0x' + r.err.toString(16));
  const bad = fileReadLow(0, BUF, 0, false, 1, 1001);
  check('FileReadLow NULL stream returns -1/fileErrInvalidDescriptor',
    bad.ret === -1 && bad.err === 0x160B,
    bad.ret + '/0x' + bad.err.toString(16));
}

// ---------- 284/285: existing stream bytes, whole objects, EOF ----------
{
  palm.appDb = { name: 'TestApp', type: palm._fourcc('appl'),
    creator: palm._fourcc('test'), resourceDb: true, records: [] };
  const db = palm._createDb('StreamDB', palm._fourcc('test'),
    palm._fourcc('strm'), false);
  seedRecord(db, 'hello');
  seedRecord(db, ' world');
  const opened = fileOpen('StreamDB', 0, 0, 0x80000000);
  check('FileOpen existing stream succeeds with errNone',
    opened.handle !== 0 && opened.err === 0,
    opened.handle + '/' + opened.err);
  for (let i = 0; i < 32; i++) cpu.w8(BUF + i, 0xEE);
  let r = fileReadLow(opened.handle, BUF, 0, false, 5, 2);
  check('FileReadLow reads two whole 5-byte objects',
    r.ret === 2 && r.err === 0 &&
    String.fromCharCode(...getBytes(BUF, 10)) === 'hello worl',
    r.ret + '/' + String.fromCharCode(...getBytes(BUF, 10)));
  r = fileReadLow(opened.handle, BUF, 0, false, 1, 10);
  check('FileReadLow short read returns available objects and EOF',
    r.ret === 1 && r.err === 0x1610 && cpu.r8(BUF) === 0x64,
    r.ret + '/0x' + r.err.toString(16));
  r = fileReadLow(opened.handle, BUF, 0, false, 1, 1);
  check('FileReadLow at EOF returns 0 and EOF',
    r.ret === 0 && r.err === 0x1610, r.ret + '/0x' + r.err.toString(16));

  const update = fileOpen('StreamDB', palm._fourcc('strm'),
    palm._fourcc('test'), 0x20000000);
  check('FileOpen update preserves contents and starts at 0',
    update.handle !== 0 && update.err === 0);
  for (let i = 0; i < 16; i++) cpu.w8(BUF + i, 0xEE);
  r = fileReadLow(update.handle, BUF, 3, true, 2, 2);
  check('FileReadLow dataStoreBased writes at base+offset',
    r.ret === 2 && getBytes(BUF, 3).every(b => b === 0xEE) &&
    String.fromCharCode(...getBytes(BUF + 3, 4)) === 'hell',
    String.fromCharCode(...getBytes(BUF, 8)));
  const badOffset = fileReadLow(update.handle, BUF, -1, true, 1, 1);
  check('FileReadLow negative data-store offset is invalid',
    badOffset.ret === -1 && badOffset.err === 0x1602);

  const mismatch = fileOpen('StreamDB', palm._fourcc('DATA'), 0, 0x80000000);
  check('FileOpen type mismatch returns fileErrTypeCreatorMismatch',
    mismatch.handle === 0 && mismatch.err === 0x1605,
    '0x' + mismatch.err.toString(16));
  const any = fileOpen('StreamDB', palm._fourcc('DATA'),
    palm._fourcc('zzzz'), 0x82000000);
  check('fileModeAnyTypeCreator bypasses type/creator mismatch',
    any.handle !== 0 && any.err === 0);

  const exclusive = fileOpen('StreamDB', 0, 0, 0x84000000);
  check('fileModeExclusive while open returns fileErrInUse',
    exclusive.handle === 0 && exclusive.err === 0x1609,
    '0x' + exclusive.err.toString(16));
  const dont = fileOpen('StreamDB', 0, 0, 0x40800000);
  check('fileModeDontOverwrite existing returns fileErrReplaceError',
    dont.handle === 0 && dont.err === 0x1606,
    '0x' + dont.err.toString(16));
}

// ---------- 284: creation, append, truncate, not-stream, invalid ----------
{
  const created = fileOpen('CreatedStream', 0, 0, 0x20000000);
  const db = palm.databases.find(d => d.name === 'CreatedStream');
  check('FileOpen update creates strm DB with current app creator',
    created.handle !== 0 && db && db.type === palm._fourcc('strm') &&
    db.creator === palm._fourcc('test'));
  seedRecord(db, 'abc');
  const append = fileOpen('CreatedStream', 0, 0, 0x10000000);
  const r = fileReadLow(append.handle, BUF, 0, false, 1, 1);
  check('fileModeAppend starts at EOF', r.ret === 0 && r.err === 0x1610);

  // Close the other handles through the reset helper's ordinary
  // path by removing them from the map is not used here; a
  // destructive open while streams are open must be in-use.
  const destructiveBusy = fileOpen('CreatedStream', 0, 0, 0x40000000);
  check('fileModeReadWrite while open returns fileErrInUse',
    destructiveBusy.handle === 0 && destructiveBusy.err === 0x1609);
  for (const h of [...palm.fileStreams.keys()])
    if (palm.fileStreams.get(h).db === db) palm._closeFileStream(h);
  const destructive = fileOpen('CreatedStream', 0, 0, 0x40000000);
  check('fileModeReadWrite truncates existing stream',
    destructive.handle !== 0 && db.records.length === 0);

  const plain = palm._createDb('PlainDB', palm._fourcc('test'),
    palm._fourcc('DATA'), false);
  seedRecord(plain, 'data');
  const notStream = fileOpen('PlainDB', 0, 0, 0x80000000);
  check('FileOpen non-stream DB returns fileErrNotStream',
    notStream.handle === 0 && notStream.err === 0x1611,
    '0x' + notStream.err.toString(16));
  const invalidMode = fileOpen('CreatedStream', 0, 0, 0xC0000000);
  check('FileOpen two primary modes is invalid',
    invalidMode.handle === 0 && invalidMode.err === 0x1602);
  const invalidCard = fileOpen('CreatedStream', 0, 0, 0x80000000, 1);
  check('FileOpen nonzero card is invalid in Parm single-card model',
    invalidCard.handle === 0 && invalidCard.err === 0x1602);
  const invalidName = fileOpen('Bad*Name', 0, 0, 0x20000000);
  check('FileOpen wildcard name is invalid',
    invalidName.handle === 0 && invalidName.err === 0x1602);
}

// ---------- 284: temporary and leave-open lifetimes ----------
{
  const temp = fileOpen('TempStream', 0, 0, 0x21000000);
  const tempDb = palm.databases.find(d => d.name === 'TempStream');
  check('fileModeTemporary creates temp DB',
    temp.handle !== 0 && tempDb.type === palm._fourcc('temp'));
  check('temporary stream is excluded from data snapshot',
    !palm.exportDataDbs().dbs.some(d => d.name === 'TempStream'));
  const leave = fileOpen('LeaveStream', 0, 0, 0x28000000);
  check('fileModeLeaveOpen stream opens', leave.handle !== 0);
  palm._closeFileStreamsForReset();
  check('reset closes ordinary/temporary stream and deletes temp DB',
    !palm.fileStreams.has(temp.handle) &&
    !palm.databases.some(d => d.name === 'TempStream'));
  check('reset keeps fileModeLeaveOpen stream',
    palm.fileStreams.has(leave.handle));
}

// ---------- 286/287: Exchange registry/defaults ----------
function exgRegister(creator, id, types, descriptions) {
  setStr(TYPEP, types); setStr(DESCP, descriptions);
  return call(0xA3FF, () => {
    cpu.w32(SP, creator >>> 0);
    cpu.w16(SP + 4, id);
    cpu.w32(SP + 6, TYPEP);
    cpu.w32(SP + 10, DESCP);
    cpu.w32(SP + 14, 0);
  });
}
function exgSetDefault(creator, id, dataType) {
  setStr(TYPEP, dataType);
  return call(0xA403, () => {
    cpu.w32(SP, creator >>> 0);
    cpu.w16(SP + 4, id);
    cpu.w32(SP + 6, TYPEP);
  });
}
function exgGetRegistered(id, dataType, wantArrays = true) {
  const creatorIDsP = BUF, numAppsP = BUF + 4;
  const namesP = BUF + 8, descriptionsP = BUF + 12;
  setStr(TYPEP, dataType);
  cpu.w32(creatorIDsP, 0x11111111); cpu.w32(numAppsP, 0x22222222);
  cpu.w32(namesP, 0x33333333); cpu.w32(descriptionsP, 0x44444444);
  const err = call(0xA406, () => {
    cpu.w32(SP, wantArrays ? creatorIDsP : 0);
    cpu.w32(SP + 4, numAppsP);
    cpu.w32(SP + 8, wantArrays ? namesP : 0);
    cpu.w32(SP + 12, wantArrays ? descriptionsP : 0);
    cpu.w16(SP + 16, id);
    cpu.w32(SP + 18, TYPEP);
  });
  return {
    err, num: cpu.r32(numAppsP),
    creatorIDs: cpu.r32(creatorIDsP), names: cpu.r32(namesP),
    descriptions: cpu.r32(descriptionsP),
  };
}
{
  const ksDB = palm._fourcc('ksDB');
  check('ExgSetDefaultApplication unregistered returns exgErrNoKnownTarget',
    exgSetDefault(ksDB, 0xFFFD, 'vcs') === 0x1505);
  check('ExgRegisterDatatype accepts Agenda extension registration',
    exgRegister(ksDB, 0xFFFD, 'vcs\tics',
      'vCalendar file\tiCalendar file') === 0);
  check('ExgSetDefaultApplication registered extension succeeds',
    exgSetDefault(ksDB, 0xFFFD, 'VCS') === 0);
  check('Exg default choice is recorded resident-side',
    palm.exgDefaults.length === 1 &&
    palm.exgDefaults[0].creatorID === ksDB &&
    palm.exgDefaults[0].id === 0xFFFD);
  exgRegister(ksDB, 0xFFFE, 'text/x-vCalendar', 'vCalendar data');
  exgRegister(ksDB, 0xFFFB, 'date', 'Date data');
  check('Agenda MIME and creator defaults succeed after registration',
    exgSetDefault(ksDB, 0xFFFE, 'text/x-vCalendar') === 0 &&
    exgSetDefault(ksDB, 0xFFFB, 'date') === 0);

  const agendaDb = palm._createDb('Agenda', ksDB,
    palm._fourcc('appl'), true);
  agendaDb.prc = { find: () => null, data: () => new Uint8Array(0) };
  const got = exgGetRegistered(0xFFFD, 'ics');
  check('ExgGetRegisteredApplications finds tab-registered extension',
    got.err === 0 && got.num === 1 && got.creatorIDs !== 0 &&
    cpu.r32(got.creatorIDs) === ksDB,
    JSON.stringify(got));
  check('ExgGetRegisteredApplications returns packed name/description',
    getStr(got.names) === 'Agenda' &&
    getStr(got.descriptions) === 'iCalendar file',
    getStr(got.names) + '/' + getStr(got.descriptions));
  const countOnly = exgGetRegistered(0xFFFE, 'TEXT/X-VCALENDAR', false);
  check('ExgGetRegisteredApplications count-only form works',
    countOnly.err === 0 && countOnly.num === 1);
  const none = exgGetRegistered(0xFFFD, 'xyz');
  check('ExgGetRegisteredApplications no match returns zero/null arrays',
    none.err === 0 && none.num === 0 && none.creatorIDs === 0 &&
    none.names === 0 && none.descriptions === 0);
  const bad = exgGetRegistered(0x1234, 'vcs');
  check('ExgGetRegisteredApplications bad registry id is exgErrBadParam',
    bad.err === 0x150E && bad.num === 0);
  check('ExgSetDefaultApplication bad data type is exgErrBadParam',
    exgSetDefault(ksDB, 0xFFFD, '') === 0x150E);

  const own = palm._fourcc('ownC');
  const ownDb = palm._createDb('OwnApp', own, palm._fourcc('appl'), true);
  ownDb.prc = { find: () => null, data: () => new Uint8Array(0) };
  check('own creator ID may be default without explicit registration',
    exgSetDefault(own, 0xFFFB, 'ownC') === 0);
  const ownGot = exgGetRegistered(0xFFFB, 'ownC');
  check('creator-ID query finds owning application',
    ownGot.err === 0 && ownGot.num === 1 &&
    cpu.r32(ownGot.creatorIDs) === own);

  const resident = palm.exportSystemResidentState();
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  palm2.importSystemResidentState(resident);
  check('Exg registrations/defaults survive ResidentState export/import',
    palm2.exgRegistrations.length === palm.exgRegistrations.length &&
    palm2.exgDefaults.length === palm.exgDefaults.length);
}

// ---------- 288/289: Attention indicator/items ----------
{
  check('AttnIndicatorEnable default state is enabled',
    palm.attnIndicatorEnabled === true);
  call(0xA41F, () => cpu.w8(SP, 0));
  check('AttnIndicatorEnable(false) records disabled state',
    palm.attnIndicatorEnabled === false);
  call(0xA41F, () => cpu.w8(SP, 1));
  check('AttnIndicatorEnable(true) records enabled state',
    palm.attnIndicatorEnabled === true);
  const forget = (cardNo, dbID, userData) => call(0xA428, () => {
    cpu.w16(SP, cardNo);
    cpu.w32(SP + 2, dbID >>> 0);
    cpu.w32(SP + 6, userData >>> 0);
  });
  check('AttnForgetIt empty set returns false', forget(0, 0x10000, 7) === 0);
  palm.attnItems.push({ cardNo: 0, dbID: 0x10000, userData: 7 });
  check('AttnForgetIt matching item returns true and removes it',
    forget(0, 0x10000, 7) === 1 && palm.attnItems.length === 0);
  check('AttnForgetIt second call returns false',
    forget(0, 0x10000, 7) === 0);
  palm.attnIndicatorEnabled = false;
  palm.attnItems.push({ cardNo: 0, dbID: 0x20000, userData: 9 });
  const resident = palm.exportSystemResidentState();
  const palm2 = new PalmOS(new CPU68K());
  palm2.importSystemResidentState(resident);
  check('Attn state survives ResidentState export/import',
    palm2.attnIndicatorEnabled === false &&
    palm2.attnItems.length === 1 && palm2.attnItems[0].userData === 9);
}

// ---------- 290: FrmGetObjectIndexFromPtr ----------
{
  const form = {
    id: 1000, ptr: 0x50000,
    objects: [
      { id: 1001, type: 1, ptr: 0x51000 },
      { id: 1002, type: 2, ptr: 0x52000 },
      { id: 1001, type: 10, ptr: 0x53000 },
    ],
  };
  palm.formsByPtr.set(form.ptr, form);
  const indexFromPtr = (formP, objP) => call(0xA454, () => {
    cpu.w32(SP, formP >>> 0);
    cpu.w32(SP + 4, objP >>> 0);
  });
  check('FrmGetObjectIndexFromPtr direct object index',
    indexFromPtr(form.ptr, 0x52000) === 1);
  check('FrmGetObjectIndexFromPtr direct control wins over popup link',
    indexFromPtr(form.ptr, 0x51000) === 0);
  check('FrmGetObjectIndexFromPtr unknown object is frmInvalidObjectId',
    indexFromPtr(form.ptr, 0x54000) === 0xFFFF);
  check('FrmGetObjectIndexFromPtr invalid form is frmInvalidObjectId',
    indexFromPtr(0x60000, 0x51000) === 0xFFFF);
  check('FrmGetObjectIndexFromPtr NULL object is frmInvalidObjectId',
    indexFromPtr(form.ptr, 0) === 0xFFFF);
}

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
