'use strict';
/*
 * ToDo 178: trap $A343 = ExgDBWrite, called once by DA Launcher
 * in the 100,000-input monkey run (shard 1, input 20091) when a
 * DA is beamed from the DA list.
 *
 * Documented signature (Palm OS SDK Reference, Document
 * 3003-002, Exchange Manager):
 *   Err ExgDBWrite(ExgDBWriteProcPtr writeProcP, void *userDataP,
 *                  const Char *nameP, LocalID dbID, UInt16 cardNo);
 *   Err WriteProc(const void *dataP, UInt32 *sizeP, void *userDataP);
 * The database image (PDB/PRC form) is delivered through repeated
 * writeProc calls; *sizeP is the chunk size in and the processed
 * byte count out, and a callback Err propagates.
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

check('trap $A343 is named ExgDBWrite',
  trapName(0xA343) === 'ExgDBWrite', trapName(0xA343));

// WriteProc at $40000: appends min(*sizeP, limit at $5FF0) bytes
// from dataP to the buffer at $10000 (length at $5FFC), records
// userDataP at $5FF8, writes the processed count back to *sizeP,
// and returns the Err at $5FF4.
const CB = 0x40000, OUT = 0x10000, OUTLEN = 0x5FFC;
const USERDATA = 0x5FF8, ERR = 0x5FF4, LIMIT = 0x5FF0;
const cbBytes = assemble(`
        .org $40000
WriteProc:
        move.l  12(sp), $5FF8
        movea.l 4(sp), a0
        movea.l 8(sp), a2
        move.l  (a2), d1
        move.l  $5FF0, d2
        beq     nolimit
        cmp.l   d2, d1
        bls     nolimit
        move.l  d2, d1
nolimit:
        move.l  d1, (a2)
        move.l  $5FFC, d0
        lea     $10000, a1
        adda.l  d0, a1
        add.l   d1, d0
        move.l  d0, $5FFC
loop:   tst.l   d1
        beq     done
        move.b  (a0)+, (a1)+
        subq.l  #1, d1
        bra     loop
done:   move.w  $5FF4, d0
        rts
`);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
cpu.mem.set(cbBytes.slice(CB, CB + 256), CB);
check('ExgDBWrite is registered', typeof palm.traps[0xA343] === 'function');

// A record database with appInfo and two records.
const fourcc = s => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) |
  (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;
const db = palm._createDb('ExgTestDB', fourcc('EXGT'), fourcc('DATA'), false);
db.version = 3;
function putChunk(bytes) {
  const hb = palm._newHandleBlock(Math.max(4, bytes.length), true);
  bytes.forEach((b, i) => cpu.w8(hb.addr + i, b));
  return hb.cell;
}
db.appInfoCell = putChunk([1, 2, 3, 4, 5]);
db.records.push({ cell: putChunk([10, 20, 30]), uniqueID: 0x010203, attr: 0x40 });
const longRec = Array.from({ length: 500 }, (_, i) => i & 0xFF);
db.records.push({ cell: putChunk(longRec), uniqueID: 7, attr: 0 });

const SP = 0x30000, NAME = 0x7000;
function writeDb({ byName = false, limit = 0, err = 0 } = {}) {
  const name = 'ExgTestDB';
  for (let i = 0; i < name.length; i++) cpu.w8(NAME + i, name.charCodeAt(i));
  cpu.w8(NAME + name.length, 0);
  cpu.w32(OUTLEN, 0); cpu.w32(USERDATA, 0);
  cpu.w16(ERR, err); cpu.w32(LIMIT, limit);
  cpu.a[7] = SP;
  cpu.w32(SP, CB);                       // writeProcP
  cpu.w32(SP + 4, 0x12345678);           // userDataP
  cpu.w32(SP + 8, byName ? NAME : 0);    // nameP
  cpu.w32(SP + 12, byName ? 0 : db.localId); // dbID
  cpu.w16(SP + 16, 0);                   // cardNo
  palm.traps[0xA343](palm);
  const n = cpu.r32(OUTLEN);
  return { err: cpu.d[0] & 0xFFFF, bytes: cpu.mem.slice(OUT, OUT + n) };
}

const full = writeDb();
check('write by dbID succeeds', full.err === 0, 'err=0x' + full.err.toString(16));
check('userDataP reaches the callback', cpu.r32(USERDATA) === 0x12345678);
const img = full.bytes;
const rd16 = o => (img[o] << 8) | img[o + 1];
const rd32 = o => ((img[o] << 24) | (img[o + 1] << 16) |
  (img[o + 2] << 8) | img[o + 3]) >>> 0;
check('image header name/type/creator/version',
  String.fromCharCode(...img.slice(0, 9)) === 'ExgTestDB' &&
  rd32(60) === fourcc('DATA') && rd32(64) === fourcc('EXGT') &&
  rd16(34) === 3 && rd16(32) === 0);
check('image record count', rd16(76) === 2, 'n=' + rd16(76));
const appInfoOff = rd32(52);
check('appInfo chunk in image',
  appInfoOff > 0 && [...img.slice(appInfoOff, appInfoOff + 5)]
    .join() === '1,2,3,4,5');
const rec0Off = rd32(78), rec1Off = rd32(86);
check('record entries carry attr/uniqueID',
  img[82] === 0x40 && img[83] === 1 && img[84] === 2 && img[85] === 3);
check('record data in image',
  [...img.slice(rec0Off, rec0Off + 3)].join() === '10,20,30' &&
  img.length === rec1Off + 500 &&
  img[rec1Off + 499] === (499 & 0xFF));

const byName = writeDb({ byName: true });
check('write by name succeeds with same image',
  byName.err === 0 && byName.bytes.length === img.length);

const partial = writeDb({ limit: 37 });
check('partial consumption is re-called losslessly',
  partial.err === 0 && partial.bytes.length === img.length &&
  partial.bytes.every((b, i) => b === img[i] ||
    (i >= 36 && i < 44))); // header dates may tick between calls

const failed = writeDb({ err: 0x2B03 });
check('callback Err propagates', failed.err === 0x2B03,
  'err=0x' + failed.err.toString(16));

cpu.a[7] = SP;
cpu.w32(SP, CB); cpu.w32(SP + 4, 0); cpu.w32(SP + 8, 0);
cpu.w32(SP + 12, 0xDEADBEEF); cpu.w16(SP + 16, 0);
palm.traps[0xA343](palm);
check('unknown dbID returns dmErrCantFind',
  (cpu.d[0] & 0xFFFF) === 0x0207, 'err=0x' + (cpu.d[0] & 0xFFFF).toString(16));

check('no unimplemented traps logged', palm.trapLog.length === 0,
  JSON.stringify(palm.trapLog));
check('no CPU error', !cpu.error, cpu.error || '');

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
