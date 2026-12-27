'use strict';
/*
 * DmDatabaseInfo header attributes (BGammon/Enigma investigation,
 * §4-345 monkey run): the PRC/PDB header flags word (offset 0x20)
 * carries dmHdrAttr* bits -- BGammon 0x0041 (ResDB |
 * CopyPrevention), Enigma 0x0049 (ResDB | Backup |
 * CopyPrevention). Parm reported only ResDB | (builtin ?
 * ReadOnly), dropping CopyPrevention. The PSG framework's
 * preference loader treats a missing CopyPrevention bit as a
 * copied app: once BGammon's main preferences existed (saved on
 * exit), every later launch took the "insufficient memory,
 * killed by death" path (292 app errors in the focus-32 run,
 * plus SysReset). Report the stored header attributes, keep
 * them through DmSetDatabaseInfo, DB image export and the data
 * snapshot.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { parseDbImage } = require('../prcloader.js');

const ROOT = path.join(__dirname, '..');
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const SP = 0xE0000;
const ATTR_P = 0xE1000;

// DmDatabaseInfo(cardNo, dbID, nameP, attrP, rest NULL) via the
// trap dispatcher, as guest code calls it.
function dbAttr(db) {
  cpu.a[7] = SP;
  cpu.w16(SP, 0); cpu.w32(SP + 2, db.localId);
  cpu.w32(SP + 6, 0); cpu.w32(SP + 10, ATTR_P);
  for (let i = 14; i < 50; i += 4) cpu.w32(SP + i, 0);
  cpu.w16(ATTR_P, 0xFFFF);
  palm.dispatch(0x046);
  return cpu.r16(ATTR_P);
}
function setDbAttr(db, attr) {
  cpu.a[7] = SP;
  cpu.w16(SP, 0); cpu.w32(SP + 2, db.localId);
  cpu.w32(SP + 6, 0); cpu.w32(SP + 10, ATTR_P);
  for (let i = 14; i < 50; i += 4) cpu.w32(SP + i, 0);
  cpu.w16(ATTR_P, attr);
  palm.dispatch(0x047); // DmSetDatabaseInfo
}

const bg = palm._registerDb(parseDbImage(
  new Uint8Array(fs.readFileSync(path.join(ROOT, 'testapp/Backgammon.prc')))));
check('BGammon reports ResDB | CopyPrevention (0x41)',
  dbAttr(bg) === 0x0041, 'attr=0x' + dbAttr(bg).toString(16));

const en = palm._registerDb(parseDbImage(
  new Uint8Array(fs.readFileSync(path.join(ROOT, 'testapp/Enigma.prc')))));
check('Enigma reports ResDB | Backup | CopyPrevention (0x49)',
  dbAttr(en) === 0x0049, 'attr=0x' + dbAttr(en).toString(16));

const memo = palm._registerDb(parseDbImage(
  new Uint8Array(fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc')))), true);
check('built-in app still carries ReadOnly on top of header attrs',
  dbAttr(memo) === 0x0003, 'attr=0x' + dbAttr(memo).toString(16));

// DmSetDatabaseInfo writes the attribute word back.
setDbAttr(bg, 0x0049);
check('DmSetDatabaseInfo updates the reported attributes',
  dbAttr(bg) === 0x0049, 'attr=0x' + dbAttr(bg).toString(16));

// DB image export carries the header attributes.
const img = palm._dbImageBytes(bg);
const imgAttr = (img[32] << 8) | img[33];
check('exported DB image header carries the attributes',
  imgAttr === 0x0049, 'attr=0x' + imgAttr.toString(16));

// Runtime data DB: attributes set by the app survive the
// snapshot round-trip.
const data = palm._createDb('AttrTestDB', palm._fourcc('test'),
  palm._fourcc('DATA'), false);
setDbAttr(data, 0x0008); // dmHdrAttrBackup
check('runtime DB reports the set backup attribute',
  dbAttr(data) === 0x0008, 'attr=0x' + dbAttr(data).toString(16));
const snap = palm.exportDataDbs();
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
palm2.importDataDbs(snap);
const restored = palm2.databases.find(d => d.name === 'AttrTestDB');
check('snapshot round-trip keeps header attributes',
  !!restored && restored.hdrAttrs === 0x0008,
  restored ? 'hdrAttrs=' + restored.hdrAttrs : 'missing');

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
