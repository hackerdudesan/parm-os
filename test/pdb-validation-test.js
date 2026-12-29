'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/doc-ascii24.prc', 'testapp/doc-mplug-bbs.prc', 'testapp/Hanoi.prc');
/*
 * ToDo 76: a non-database file persisted as an "installed app"
 * exhausts the dynamic heap at registration time.
 *
 * User report 2026-12-02: on the Edge tablet every Launcher icon
 * showed the generic glyph and no app would start. The storage held
 * a PNG screenshot that the (then unvalidating) install flow had
 * saved into parmos.apps.v1. parseDbImage misread it as a record
 * database: its header bytes decode to 12,544 "records" whose
 * offsets point billions of bytes past EOF, and _registerPdbDb
 * materialized the phantom records until the whole 1 MiB dynamic
 * heap was gone (silently — nothing in the error log). With no heap
 * left, DmOpenDatabase could not allocate its 16-byte ref (icons
 * fell back to the generic glyph, tAIN names failed too) and every
 * app starved at startup (BigClock exited after 18 CPU steps).
 *
 * Fix pinned here (OS/loader layer): parseDbImage rejects a record
 * database whose directory disagrees with the file — the directory
 * itself (78 + 8/record) must fit in the file, and every record
 * offset must point inside it. Legitimate .pdb files (the DOC
 * fixtures below) always satisfy both bounds. _registerPdbDb also
 * clamps materialization to the bytes the file actually holds.
 * The page half (install rejection + load self-heal) is pinned in
 * pdb-install-page-test.js.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { parseDbImage, launchApp } = require(path.join(BASE, 'prcloader.js'));

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// A synthetic stand-in for the specimen PNG: resource flag clear
// (record database), a huge record count, garbage elsewhere.
function fakeRecordDb(fileLen, numRecords, recordOffset) {
  const b = new Uint8Array(fileLen);
  b[0x20] = 0x82; b[0x21] = 0x00;              // flags: bit 0 clear -> record DB
  b[0x4C] = (numRecords >> 8) & 0xFF; b[0x4D] = numRecords & 0xFF;
  for (let i = 0; i < numRecords; i++) {
    const o = 78 + i * 8;
    if (o + 8 > fileLen) break;
    b[o] = (recordOffset >>> 24) & 0xFF; b[o + 1] = (recordOffset >>> 16) & 0xFF;
    b[o + 2] = (recordOffset >>> 8) & 0xFF; b[o + 3] = recordOffset & 0xFF;
  }
  return b;
}

function throwsWith(bytes, re) {
  try { parseDbImage(bytes); return null; } catch (e) { return re.test(e.message) ? e.message : 'wrong error: ' + e.message; }
}

// --- the two directory-inconsistency rejections ---
{
  const dirOverflow = fakeRecordDb(4096, 12544, 0); // directory alone needs 100,430 B
  const err = throwsWith(dirOverflow, /レコードディレクトリが範囲外/);
  check('record count whose directory cannot fit in the file is rejected', !!err && !String(err).startsWith('wrong'), err || 'no throw');
}
{
  const offBeyond = fakeRecordDb(200000, 12544, 0x02000000); // directory fits, offsets do not
  const err = throwsWith(offBeyond, /レコードオフセットが範囲外/);
  check('record offset beyond the file length is rejected', !!err && !String(err).startsWith('wrong'), err || 'no throw');
}

// --- the real specimen, when present in the workspace ---
const EXPORT = require('./local-specimen').specimenExport();
let specPng = null, specBig = null;
if (EXPORT && fs.existsSync(EXPORT)) {
  const expFile = JSON.parse(fs.readFileSync(EXPORT, 'utf8'));
  const appsObj = JSON.parse(expFile.localStorage['parmos.apps.v1']);
  specPng = new Uint8Array(Buffer.from(appsObj.apps[0].b64, 'base64'));
  specBig = new Uint8Array(Buffer.from(appsObj.apps[1].b64, 'base64'));
  const err = throwsWith(specPng, /範囲外です/);
  check('the specimen PNG itself is rejected', !!err && !String(err).startsWith('wrong'), err || 'no throw');
  const big = parseDbImage(specBig);
  check('the specimen BigClock still parses as a resource DB', big.pdb === false && big.resources.length === 104,
    'resources=' + big.resources.length);
} else {
  console.log('SKIP specimen checks (export file not present)');
}

// --- legitimate files keep parsing ---
{
  const doc = parseDbImage(new Uint8Array(fs.readFileSync(path.join(BASE, 'testapp', 'doc-ascii24.prc'))));
  check('legitimate PDB (DOC fixture) parses as a record DB', doc.pdb === true && doc.records.length === 8,
    'records=' + doc.records.length);
  check('every DOC record offset/size stays inside the file',
    doc.records.every(r => r.data && r.data.length === r.size));
  const doc2 = parseDbImage(new Uint8Array(fs.readFileSync(path.join(BASE, 'testapp', 'doc-mplug-bbs.prc'))));
  check('second DOC fixture parses (3 records)', doc2.pdb === true && doc2.records.length === 3,
    'records=' + doc2.records.length);
  const prc = parseDbImage(new Uint8Array(fs.readFileSync(path.join(BASE, 'testapp', 'Hanoi.prc'))));
  check('legitimate PRC still parses as a resource DB', prc.pdb === false && prc.resources.length > 0,
    'resources=' + prc.resources.length);
}

// --- end to end: booting with the poisoned file installed harms nothing ---
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const launcher = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp', 'Launcher.prc')));
  const system = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp', 'System.prc')));
  const poison = specPng || fakeRecordDb(200000, 12544, 0x02000000);
  const big = specBig || new Uint8Array(fs.readFileSync(path.join(BASE, 'testapp', 'Hanoi.prc')));
  const res = launchApp(cpu, palm, launcher, {
    installedApps: [poison, big], embeddedApps: [], systemBytes: system,
  });
  check('launchApp survives the poisoned installed file', !!res);
  check('the registration failure is surfaced, not silent',
    res.warnings.some(w => w.includes('登録に失敗')), res.warnings.join(' | ').slice(0, 120));
  let free = 0;
  for (const b of palm.heap.blocks) if (!b.used) free += b.size;
  check('dynamic heap is NOT exhausted after registration', free > 800000, 'free=' + free);
  const bigDb = palm.databases.find(d => d.name === 'BigClock') || palm.databases[palm.databases.length - 1];
  check('the valid installed app registered', !!bigDb && palm.databases.length >= 2,
    palm.databases.map(d => d.name).join(','));
  const ref = palm._openDb(bigDb);
  check('DmOpenDatabase can allocate its ref (the icon chain first step)', ref !== 0, 'ref=' + ref);
  check('a plain 16-byte heap allocation succeeds', palm.heap.alloc(16) !== 0);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
