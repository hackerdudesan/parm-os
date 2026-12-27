'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 190: the eight unimplemented traps surfaced by the monkey
 * test (library-dispatch $A813/$AB07 excluded by the user):
 *   $A36F MemPtrDataStorage      (MegaLauncher; name from CoreTraps.h)
 *   $A342 ExgDBRead              $A227 WinModal
 *   $A2AD SndPlaySmf             $A204 WinGetWindowFrameRect
 *   $A129 EvtFlushNextPenStroke  $A33D SysGetStackInfo
 *   $A302 FldSetInsertionPoint
 *
 * Documented prototypes (Palm OS SDK Reference, Document 3003-002;
 * SndPlaySmf from the Palm OS Programmer's API Reference, Sound
 * Manager):
 *   Boolean MemPtrDataStorage(MemPtr p)
 *   Err ExgDBRead(ExgDBReadProcPtr readProcP,
 *                 ExgDBDeleteProcPtr deleteProcP, void *userDataP,
 *                 LocalID *dbIDP, UInt16 cardNo, Boolean *needResetP,
 *                 Boolean keepDates)
 *   Boolean WinModal(WinHandle winHandle)
 *   Err SndPlaySmf(void *channelP, SndSmfCmdEnum command,
 *                  UInt8 *midiDataP, SndSmfOptionsType *optionsP,
 *                  SndSmfChanRangeType *channelRangeP,
 *                  SndSmfCallbacksType *callbacksP, Boolean noWait)
 *   void WinGetWindowFrameRect(WinHandle winHandle, RectangleType *r)
 *   Err EvtFlushNextPenStroke(void)
 *   Boolean SysGetStackInfo(MemPtr *startPP, MemPtr *endPP)
 *   void FldSetInsertionPoint(FieldType *fldP, UInt16 pos)
 */
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
const { assemble } = require(path.join(BASE, 'asm68k.js'));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const fourcc = s => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) |
  (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;

const TRAPS = [[0xA36F, 'MemPtrDataStorage'], [0xA342, 'ExgDBRead'],
  [0xA227, 'WinModal'], [0xA2AD, 'SndPlaySmf'],
  [0xA204, 'WinGetWindowFrameRect'], [0xA129, 'EvtFlushNextPenStroke'],
  [0xA33D, 'SysGetStackInfo'], [0xA302, 'FldSetInsertionPoint']];
for (const [n, name] of TRAPS)
  check('trap $' + n.toString(16).toUpperCase() + ' is named ' + name,
    trapName(n) === name, trapName(n));

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
let vnow = 0;
palm.nowFn = () => vnow;
for (const [n] of TRAPS)
  check('trap $' + n.toString(16).toUpperCase() + ' is registered',
    typeof palm.traps[n] === 'function');
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  'count=' + Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

const SP = 0x30000;
function call(trap, slots) { // 32-bit stack slots; returns D0 unsigned
  cpu.a[7] = SP;
  slots.forEach((v, i) => cpu.w32(SP + i * 4, v >>> 0));
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}

// ---------- MemPtrDataStorage ----------
const dynP = call(0xA013, [64]);            // MemPtrNew: dynamic chunk
const dmH = call(0xA059, [0, 64]);          // DmNewHandle: storage handle
const dmP = call(0xA021, [dmH]);            // MemHandleLock
check('dynamic chunk is not data storage', call(0xA36F, [dynP]) === 0);
check('storage chunk is data storage', call(0xA36F, [dmP]) === 1);
check('interior storage pointer is data storage', call(0xA36F, [dmP + 10]) === 1);
check('NULL is not data storage', call(0xA36F, [0]) === 0);
check('unknown pointer is not data storage', call(0xA36F, [0x12345]) === 0);

// ---------- WinModal / WinGetWindowFrameRect ----------
const FORM = 0x50000, FLD = 0x50100;
const form = {
  ptr: FORM, bounds: { x: 10, y: 20, w: 100, h: 80 },
  modal: true, dialog: true, frameType: 0x0302, drawn: false,
  objects: [{ ptr: FLD, insPt: 0, fieldText: 'hello', font: 0 }],
};
palm.forms.set(palm._formKey(form.ownerDb, 999), form);
palm.formsByPtr.set(FORM, form);
check('modal form window is modal', call(0xA227, [FORM]) === 1);
form.modal = false;
check('modeless form window is not modal', call(0xA227, [FORM]) === 0);
check('NULL window is not modal', call(0xA227, [0]) === 0);
const RECT = 0x6000;
call(0xA204, [FORM, RECT]);
const rdRect = () => [cpu.r16(RECT), cpu.r16(RECT + 2), cpu.r16(RECT + 4), cpu.r16(RECT + 6)];
check('frame rect outsets dialog frame by 2',
  rdRect().join() === '8,18,104,84', rdRect().join());
form.frameType = 0;
call(0xA204, [FORM, RECT]);
check('frameless window frame rect equals bounds',
  rdRect().join() === '10,20,100,80', rdRect().join());
call(0xA204, [0, RECT]);
check('NULL window frame rect is zero', rdRect().join() === '0,0,0,0', rdRect().join());

// ---------- FldSetInsertionPoint ----------
cpu.a[7] = SP;
cpu.w32(SP, FLD); cpu.w16(SP + 4, 3);
palm.traps[0xA302](palm);
check('insertion point set to byte offset', form.objects[0].insPt === 3,
  'insPt=' + form.objects[0].insPt);
cpu.a[7] = SP;
cpu.w32(SP, FLD); cpu.w16(SP + 4, 99);
palm.traps[0xA302](palm);
check('insertion point clamps to text length', form.objects[0].insPt === 5,
  'insPt=' + form.objects[0].insPt);

// ---------- EvtFlushNextPenStroke ----------
const ev = t => { const b = new Uint8Array(24); b[1] = t; return b; };
const types = () => palm.eventQueue.map(e => (e[0] << 8) | e[1]).join();
palm.eventQueue = [ev(1), ev(3), ev(4), ev(2), ev(1), ev(2)]; // stroke, key, stroke
check('flush next stroke returns errNone', call(0xA129, []) === 0);
check('only first stroke flushed, key and second stroke kept',
  types() === '4,1,2', types());
palm.eventQueue = [ev(3), ev(2), ev(4)]; // mid-stroke remainder
call(0xA129, []);
check('partially dequeued stroke finished', types() === '4', types());
palm.eventQueue = [ev(4)];
check('no pen stroke queued is a no-op errNone',
  call(0xA129, []) === 0 && types() === '4');
palm.eventQueue = [];

// ---------- SysGetStackInfo ----------
const STARTP = 0x6100, ENDP = 0x6104;
cpu.a[7] = 0x0E0000;
cpu.w32(cpu.a[7], STARTP); cpu.w32(cpu.a[7] + 4, ENDP);
palm.traps[0xA33D](palm);
const stackStart = cpu.r32(STARTP), stackEnd = cpu.r32(ENDP);
check('stack info returns true inside the window', (cpu.d[0] & 0xFF) === 1);
check('stack window brackets SP, end at stack top',
  stackStart < 0x0E0000 && stackEnd === 0x0F0000,
  'start=0x' + stackStart.toString(16) + ' end=0x' + stackEnd.toString(16));
check('NULL output pointers tolerated', call(0xA33D, [0, 0]) !== undefined);

// ---------- ExgDBRead ----------
// ReadProc at $40000: serves the image at $11000 (length $5FE0,
// position $5FE4), at most LIMIT ($5FE8, 0 = unlimited) bytes per
// call, records userDataP at $5FF8, returns Err at $5FEC.
// DeleteProc at $40200: records name/version/cardNo/dbID/userData,
// mode at $5FD0: 0 = return false, 1 = return true without
// deleting, 2 = DmDeleteDatabase the old DB and return true.
const READPROC = 0x40000, DELPROC = 0x40200, SRC = 0x11000;
const SRCLEN = 0x5FE0, SRCPOS = 0x5FE4, LIMIT = 0x5FE8, RERR = 0x5FEC;
const DELMODE = 0x5FD0, DELVER = 0x5FD4, DELCARD = 0x5FD6, DELID = 0x5FD8;
const DELNAME = 0x7200, DELUSER = 0x5FDC;
const cbBytes = assemble(`
        .org $40000
ReadProc:
        move.l  12(sp), $5FF8
        movea.l 4(sp), a1
        movea.l 8(sp), a2
        move.l  (a2), d1
        move.l  $5FE0, d0
        sub.l   $5FE4, d0
        cmp.l   d0, d1
        bls     have
        move.l  d0, d1
have:   move.l  $5FE8, d2
        beq     nolimit
        cmp.l   d2, d1
        bls     nolimit
        move.l  d2, d1
nolimit:
        move.l  d1, (a2)
        lea     $11000, a0
        adda.l  $5FE4, a0
        add.l   d1, $5FE4
loop:   tst.l   d1
        beq     done
        move.b  (a0)+, (a1)+
        subq.l  #1, d1
        bra     loop
done:   move.w  $5FEC, d0
        rts
        .org $40200
DeleteProc:
        movea.l 4(sp), a0
        lea     $7200, a1
nloop:  move.b  (a0), (a1)+
        tst.b   (a0)+
        bne     nloop
        move.w  8(sp), $5FD4
        move.w  10(sp), $5FD6
        move.l  12(sp), $5FD8
        move.l  16(sp), $5FDC
        move.b  $5FD0, d0
        cmpi.b  #2, d0
        bne     dret
        move.l  12(sp), -(sp)
        move.w  10(sp), -(sp)
        .dc.w   $4E4F, $A042
        lea     6(sp), sp
        moveq   #1, d0
dret:   rts
`);
cpu.mem.set(cbBytes.slice(READPROC, READPROC + 0x400), READPROC);

// Build a PDB image by hand: appInfo + two records, reset-after-
// install attribute set, version 5.
function buildImage(name, attrs) {
  const appInfo = [1, 2, 3, 4, 5];
  const rec0 = [10, 20, 30];
  const rec1 = Array.from({ length: 500 }, (_, i) => (i * 7) & 0xFF);
  const entryOff = 78, dataOff = 78 + 2 * 8 + 2;
  const appOff = dataOff, rec0Off = appOff + appInfo.length;
  const rec1Off = rec0Off + rec0.length;
  const img = new Uint8Array(rec1Off + rec1.length);
  const w16 = (o, v) => { img[o] = v >> 8; img[o + 1] = v & 0xFF; };
  const w32 = (o, v) => { img[o] = v >>> 24; img[o + 1] = v >> 16; img[o + 2] = v >> 8; img[o + 3] = v; };
  for (let i = 0; i < name.length; i++) img[i] = name.charCodeAt(i);
  w16(32, attrs); w16(34, 5);
  w32(52, appOff); w32(60, fourcc('DATA')); w32(64, fourcc('EXGT'));
  w16(76, 2);
  w32(entryOff, rec0Off); img[entryOff + 4] = 0x40;
  img[entryOff + 5] = 0x01; img[entryOff + 6] = 0x02; img[entryOff + 7] = 0x03;
  w32(entryOff + 8, rec1Off); img[entryOff + 15] = 7;
  img.set(appInfo, appOff); img.set(rec0, rec0Off); img.set(rec1, rec1Off);
  return img;
}
const DBIDP = 0x6200, NEEDRESET = 0x6204;
function readDb(img, { limit = 0, err = 0, delMode = 0, deleteProc = DELPROC } = {}) {
  cpu.mem.set(img, SRC);
  cpu.w32(SRCLEN, img.length); cpu.w32(SRCPOS, 0);
  cpu.w32(LIMIT, limit); cpu.w16(RERR, err);
  cpu.w8(DELMODE, delMode);
  cpu.w32(DBIDP, 0); cpu.w8(NEEDRESET, 0xEE);
  cpu.a[7] = SP;
  cpu.w32(SP, READPROC);                 // readProcP
  cpu.w32(SP + 4, deleteProc);           // deleteProcP
  cpu.w32(SP + 8, 0x12345678);           // userDataP
  cpu.w32(SP + 12, DBIDP);               // dbIDP
  cpu.w16(SP + 16, 0);                   // cardNo
  cpu.w32(SP + 18, NEEDRESET);           // needResetP
  cpu.w8(SP + 22, 1);                    // keepDates (Boolean, high byte)
  palm.traps[0xA342](palm);
  return cpu.d[0] & 0xFFFF;
}
const recBytes = (db, i) => {
  const b = palm.heap.blockForCell(db.records[i].cell);
  return [...cpu.mem.slice(b.addr, b.addr + palm.heap.logicalSize(b))];
};

const img1 = buildImage('ExgReadDB', 0x0020);
check('ExgDBRead succeeds', readDb(img1) === 0);
let db = palm.databases.find(d => d.name === 'ExgReadDB');
check('database created with type/creator/version',
  !!db && db.type === fourcc('DATA') && db.creator === fourcc('EXGT') && db.version === 5);
check('dbIDP receives the LocalID', !!db && cpu.r32(DBIDP) === db.localId);
check('needResetP set from dmHdrAttrResetAfterInstall', cpu.r8(NEEDRESET) === 1);
check('userDataP reaches readProc', cpu.r32(0x5FF8) === 0x12345678);
check('records preserved with attr/uniqueID',
  !!db && db.records.length === 2 && db.records[0].attr === 0x40 &&
  db.records[0].uniqueID === 0x010203 &&
  recBytes(db, 0).slice(0, 3).join() === '10,20,30',
  db && JSON.stringify(db.records.map(r => [r.attr, r.uniqueID])) +
    ' bytes=' + (db && recBytes(db, 0).join()));
check('long last record read to end of stream',
  !!db && recBytes(db, 1).length === 500 && recBytes(db, 1)[499] === ((499 * 7) & 0xFF));
{
  const b = db && palm.heap.blockForCell(db.appInfoCell);
  check('appInfo chunk imported',
    !!b && [...cpu.mem.slice(b.addr, b.addr + 5)].join() === '1,2,3,4,5');
}
// Partial reads: callback returns at most 37 bytes per call.
palm._deleteDb(db, { recordDeletion: false });
check('ExgDBRead with partial reads succeeds', readDb(img1, { limit: 37 }) === 0);
db = palm.databases.find(d => d.name === 'ExgReadDB');
check('partial-read database intact',
  !!db && db.records.length === 2 && recBytes(db, 1).length === 500,
  db && ('records=' + db.records.length + ' rec1=' + recBytes(db, 1).length));
// Same name, deleteProc returns false: no error, old DB kept.
check('deleteProc false exits with no error', readDb(img1, { delMode: 0 }) === 0);
check('deleteProc saw name/version/cardNo/dbID/userData',
  cpu.r16(DELVER) === 5 && cpu.r16(DELCARD) === 0 &&
  cpu.r32(DELID) === db.localId && cpu.r32(DELUSER) === 0x12345678 &&
  String.fromCharCode(...cpu.mem.slice(DELNAME, DELNAME + 9)) === 'ExgReadDB');
check('old database kept after cancel',
  palm.databases.filter(d => d.name === 'ExgReadDB').length === 1 &&
  palm.databases.find(d => d.name === 'ExgReadDB') === db);
// Same name, deleteProc claims handled but does not delete: error.
check('deleteProc true without deleting errors',
  readDb(img1, { delMode: 1 }) === 0x0219);
// Same name, deleteProc deletes the old DB: replaced.
const oldId = db.localId;
check('deleteProc deleting old DB allows replace',
  readDb(img1, { delMode: 2 }) === 0);
db = palm.databases.find(d => d.name === 'ExgReadDB');
check('replacement is a new database',
  !!db && db.localId !== oldId && db.records.length === 2);
// No deleteProc with a name clash: error.
check('name clash without deleteProc errors',
  readDb(img1, { deleteProc: 0 }) === 0x0219);
// Callback error propagates, no partial database.
const img2 = buildImage('ExgErrDB', 0);
check('readProc error propagates', readDb(img2, { err: 0x1234 }) === 0x1234);
check('no partial database after read error',
  !palm.databases.some(d => d.name === 'ExgErrDB'));
// needReset clear when the attribute is absent.
check('ExgDBRead without reset attribute succeeds', readDb(img2) === 0);
check('needResetP clear without the attribute', cpu.r8(NEEDRESET) === 0);

// ---------- SndPlaySmf ----------
// One track, division 480, default tempo 500000us: note 60 vel 100
// on ch0 for 480 ticks (500 ms), then note 62 on ch1.
const smf = [
  0x4D, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xE0, // MThd fmt0 1trk 480
  0x4D, 0x54, 0x72, 0x6B, 0, 0, 0, 17,                        // MTrk 17 bytes
  0x00, 0x90, 60, 100,        // note on ch0
  0x83, 0x60, 0x80, 60, 0,    // +480 ticks note off
  0x00, 0x91, 62, 90,         // note on ch1
  0x83, 0x60, 0x81, 62, 0,    // +480 note off
  0x00, 0xFF, 0x2F, 0x00,     // end of track
];
const MIDIP = 0x8000, OPTP = 0x8200, RANGEP = 0x8240, CBP = 0x8280;
cpu.mem.set(smf, MIDIP);
const sounds = [];
palm.onSound = ev2 => sounds.push(ev2);
function playSmf({ command = 1, dataP = MIDIP, optionsP = 0, rangeP = 0, cbP = 0, channelP = 0 } = {}) {
  cpu.a[7] = SP;
  cpu.w32(SP, channelP);
  cpu.w8(SP + 4, command); cpu.w8(SP + 5, 0);
  cpu.w32(SP + 6, dataP);
  cpu.w32(SP + 10, optionsP);
  cpu.w32(SP + 14, rangeP);
  cpu.w32(SP + 18, cbP);
  cpu.w8(SP + 22, 0); cpu.w8(SP + 23, 0); // noWait
  palm.traps[0xA2AD](palm);
  return cpu.d[0] & 0xFFFF;
}
// Duration command.
cpu.w32(OPTP, 0xAAAAAAAA); cpu.w32(OPTP + 4, 0xBBBBBBBB);
check('sndSmfCmdDuration succeeds', playSmf({ command: 2, optionsP: OPTP }) === 0);
check('duration written to options (1000 ms)',
  cpu.r32(OPTP) === 0 && cpu.r32(OPTP + 4) === 1000,
  'start=' + cpu.r32(OPTP) + ' end=' + cpu.r32(OPTP + 4));
check('duration command plays nothing', sounds.length === 0);
// Play: notes emitted with delay, synchronous wait begun.
sounds.length = 0;
playSmf({});
check('play emits both notes', sounds.length === 2 &&
  sounds[0].kind === 'note' && sounds[0].note === 60 &&
  sounds[1].note === 62, JSON.stringify(sounds));
check('note timing from tempo/division',
  sounds[0].delayMs === 0 && sounds[0].durMs === 500 &&
  sounds[1].delayMs === 500 && sounds[1].durMs === 500,
  JSON.stringify(sounds));
check('play blocks synchronously (timed wait)',
  !!palm.timedWait && palm.timedWait.kind === 'smf');
palm.timedWait.done = true; cpu.suspended = false; // _pollTimedWait does this on the real path
playSmf({}); // re-dispatch consumes the wait
check('wait re-dispatch does not re-emit', sounds.length === 2);
// Channel range filters ch1 out.
cpu.w8(RANGEP, 0); cpu.w8(RANGEP + 1, 0);
sounds.length = 0;
playSmf({ rangeP: RANGEP });
check('channel range filters notes', sounds.length === 1 && sounds[0].note === 60);
palm.timedWait.done = true; cpu.suspended = false; playSmf({ rangeP: RANGEP });
// Amplitude 0: nothing played, no wait.
cpu.w32(OPTP, 0); cpu.w32(OPTP + 4, 0xFFFFFFFF);
cpu.w16(OPTP + 8, 0); cpu.w8(OPTP + 10, 1);
sounds.length = 0;
check('amplitude 0 succeeds silently',
  playSmf({ optionsP: OPTP }) === 0 && sounds.length === 0 && !palm.timedWait);
// PMrc record header wrapper.
const PMRC = 0x8400;
cpu.mem.set([0x50, 0x4D, 0x72, 0x63, 16, 0], PMRC);
for (let i = 6; i < 16; i++) cpu.w8(PMRC + i, 0);
cpu.mem.set(smf, PMRC + 16);
sounds.length = 0;
playSmf({ dataP: PMRC });
check('PMrc-wrapped SMF plays', sounds.length === 2);
palm.timedWait.done = true; cpu.suspended = false; playSmf({ dataP: PMRC });
// Completion + blocking callbacks (guest code at $40300/$40340).
const smfCb = assemble(`
        .org $40300
Completion:
        move.l  4(sp), $5FC0
        move.l  8(sp), $5FC4
        rts
        .org $40340
Blocking:
        move.l  8(sp), $5FC8
        move.b  $5FCC, d0
        rts
`);
cpu.mem.set(smfCb.slice(0x40300, 0x40380), 0x40300);
cpu.w32(CBP, 0x40300); cpu.w32(CBP + 4, 0xABCDEF01);
cpu.w32(CBP + 8, 0x40340); cpu.w32(CBP + 12, 0x10203040);
cpu.w8(0x5FCC, 1); cpu.w32(0x5FC0, 0xEEEEEEEE);
sounds.length = 0;
const smfErr = playSmf({ cbP: CBP });
check('blocking callback consulted with userData',
  cpu.r32(0x5FC8) === 0x10203040 && sounds.length === 2,
  'err=0x' + smfErr.toString(16) + ' user=0x' + cpu.r32(0x5FC8).toString(16) + ' sounds=' + sounds.length + ' cpuErr=' + cpu.error);
palm.timedWait.done = true; cpu.suspended = false;
playSmf({ cbP: CBP });
check('completion callback runs after playback',
  cpu.r32(0x5FC0) === 0 && (cpu.r32(0x5FC4) >>> 0) === 0xABCDEF01,
  'chan=0x' + cpu.r32(0x5FC0).toString(16) + ' user=0x' + cpu.r32(0x5FC4).toString(16));
cpu.w8(0x5FCC, 0);
sounds.length = 0;
check('blocking callback false aborts playback',
  playSmf({ cbP: CBP }) === 0 && sounds.length === 0 && !palm.timedWait);
// Bad arguments.
check('non-NULL channelP rejected', playSmf({ channelP: 0x9000 }) !== 0);
check('unknown command rejected', playSmf({ command: 9 }) !== 0);
cpu.mem.set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], 0x8600);
check('non-SMF data rejected', playSmf({ dataP: 0x8600 }) !== 0);

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
