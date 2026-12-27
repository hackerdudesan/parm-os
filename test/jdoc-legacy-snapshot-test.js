'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * §4-79: J-DOC Reader -- the poisoned legacy snapshot.
 *
 * User report (2026-11-28 13:53, reopening §4-70): on his phone the
 * "About J-DOC Reader" document JDoc generates at first launch is
 * itself broken, and he named DmCreateDatabaseFromImage ($A07F) as
 * the suspect.
 *
 * Findings (all measured on the current build):
 *  - DmCreateDatabaseFromImage is CORRECT for JDoc's bundled 'Dimg'
 *    image: the three created records are byte-identical to the
 *    image chunks (16 / 2495 / 1724 bytes; header version 2,
 *    storyLen 6636, numRecs 2, recSize 4096). The image carries no
 *    appInfo/sortInfo (appInfoID = sortInfoID = 0), so the §4-60
 *    "does not import appInfo/sortInfo" limitation cannot be the
 *    cause. A build with $A07F unimplemented creates no database at
 *    all, and a database missing its text records still opens
 *    without the divide-by-zero -- so neither explains the phone.
 *  - The phone's shape IS reproduced by a snapshot whose About
 *    records carry data:null -- the value exportDataDbs writes when
 *    a record chunk cannot be read back (_chunkB64 -> null). On
 *    import, putChunk(null) yields no cell and importDataDbs
 *    silently substitutes a 4-byte ZERO record. Record 0's DOC
 *    header then reads numRecs = 0, JDoc divides by (numRecs)
 *    at PC=0x1031f6 -- the user's exact error -- and the zero
 *    records re-export as zero bytes, so the damage is
 *    self-perpetuating: no later build can heal it, and because a
 *    database with that name exists, JDoc never recreates the
 *    document. §4-70's test missed this because it only round-
 *    tripped snapshots produced by a healthy export (record data
 *    always present); it never imported a legacy poisoned one.
 *
 * Fix (importDataDbs): a database whose EVERY record lacks data
 * (null / non-string / empty) has already lost its content; the
 * empty shell is no longer imported, so the owning app recreates
 * the database (JDoc recreates About via DmCreateDatabaseFromImage;
 * the PIM apps recreate theirs empty). Partial loss keeps the old
 * behaviour (the surviving records import; the lost ones become
 * zero records as before). A genuine record chunk is at least
 * 4 bytes, so its base64 is never empty -- an all-missing database
 * can only be a loss artifact, never real data.
 *
 * This test pins:
 *  1. The poisoned snapshot reproduces the fault shape before the
 *     fix's condition applies -- checked indirectly: a PARTIALLY
 *     poisoned About (record 0 data null, text records intact)
 *     still imports (old behaviour preserved for partial loss).
 *  2. A fully poisoned About snapshot is dropped on import, JDoc
 *     recreates the document at first launch (numRecs 2), and it
 *     opens and renders with no errors.
 *  3. A healthy snapshot is untouched (imports as before).
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { virtualRun } = require('./vclock.js');
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const D = path.join(BASE, 'bundleApp') + '/';
const T = path.join(BASE, 'testapp') + '/';
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const REAL = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const installed = [new Uint8Array(fs.readFileSync(T + '../bundleApp/Launcher.prc')),
  ...REAL.map(f => new Uint8Array(fs.readFileSync(D + f)))];
const jdocBytes = new Uint8Array(fs.readFileSync(T + 'JDocReader.prc'));

function makeEnv(importSnap) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (importSnap) palm.importDataDbs(importSnap);
  launchApp(cpu, palm, jdocBytes, { systemBytes, installedApps: installed });
  const PEN = 0xFF0000;
  const run = virtualRun(cpu, palm, { base: 0 });
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y, hold, after) { setPen(x, y, true); run(hold || 150000); setPen(x, y, false); run(after || 3000000); }
  function bootToList() {
    run(30000000);
    if (palm.alert) { const b = palm.alert.buttons[0]; tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 150000, 10000000); }
    run(10000000);
  }
  function ink() {
    let n = 0;
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (cpu.mem[0xF00000 + y * 160 + x]) n++;
    return n;
  }
  function aboutHeader() {
    const db = palm.databases.find(d => d.name === 'About J-DOC Reader');
    if (!db || !db.records.length) return null;
    const blk = palm.heap.blockForCell(db.records[0].cell);
    if (!blk || blk.size < 12) return { records: db.records.length, rec0size: blk ? blk.size : -1 };
    return {
      records: db.records.length,
      numRecs: (cpu.r8(blk.addr + 8) << 8) | cpu.r8(blk.addr + 9),
      storyLen: cpu.r32(blk.addr + 4) >>> 0,
    };
  }
  return { cpu, palm, run, tap, bootToList, ink, aboutHeader };
}

// healthy snapshot produced by the current build's export
const healthyEnv = makeEnv(null);
healthyEnv.bootToList();
const healthy = JSON.parse(JSON.stringify(healthyEnv.palm.exportDataDbs()));
const healthyAbout = healthy.dbs.find(d => d.name === 'About J-DOC Reader');
check('setup: healthy snapshot has About with 3 data-carrying records',
  !!healthyAbout && healthyAbout.records.length === 3 && healthyAbout.records.every(r => typeof r.data === 'string' && r.data.length > 0));

// ---------- 1. fully poisoned snapshot: dropped, recreated, opens ----------
{
  const poison = JSON.parse(JSON.stringify(healthy));
  poison.dbs.find(d => d.name === 'About J-DOC Reader').records.forEach(r => { r.data = null; });
  const env = makeEnv(poison);
  env.bootToList();
  check('poisoned: list form 1000 reached', env.palm.activeForm && env.palm.activeForm.id === 1000, env.palm.activeForm && env.palm.activeForm.id);
  const hdr = env.aboutHeader();
  check('poisoned: About recreated by JDoc with numRecs 2 (not imported as zero records)',
    hdr && hdr.numRecs === 2 && hdr.records === 3, JSON.stringify(hdr));
  env.tap(75, 21, 150000, 5000000); env.run(20000000);
  check('poisoned: recreated document opens and renders',
    env.palm.activeForm && env.palm.activeForm.id === 1200 && env.ink() > 1000, 'ink=' + env.ink());
  check('poisoned: no errors (no divide by zero)', env.palm.errorLog.length === 0,
    JSON.stringify(env.palm.errorLog.map(e => e.detail)));
  const snap2 = JSON.parse(JSON.stringify(env.palm.exportDataDbs()));
  const ab2 = snap2.dbs.find(d => d.name === 'About J-DOC Reader');
  check('poisoned: healed state persists (re-export carries real record data)',
    !!ab2 && ab2.records.every(r => typeof r.data === 'string' && r.data.length > 0));
}

// ---------- 2. partially poisoned snapshot: old behaviour preserved ----------
{
  const partial = JSON.parse(JSON.stringify(healthy));
  const ab = partial.dbs.find(d => d.name === 'About J-DOC Reader');
  ab.records[1].data = null; // one text record lost; header + other record intact
  const env = makeEnv(partial);
  env.bootToList();
  const db = env.palm.databases.find(d => d.name === 'About J-DOC Reader');
  check('partial: database still imported with all 3 record slots', !!db && db.records.length === 3,
    db && db.records.length);
  const hdr = env.aboutHeader();
  check('partial: header record intact (numRecs 2)', hdr && hdr.numRecs === 2, JSON.stringify(hdr));
}

// ---------- 3. healthy snapshot: untouched ----------
{
  const env = makeEnv(JSON.parse(JSON.stringify(healthy)));
  env.bootToList();
  const hdr = env.aboutHeader();
  check('healthy: imported as before (numRecs 2, storyLen 6636)', hdr && hdr.numRecs === 2 && hdr.storyLen === 6636, JSON.stringify(hdr));
  env.tap(75, 21, 150000, 5000000); env.run(20000000);
  check('healthy: opens and renders with no errors',
    env.palm.activeForm && env.palm.activeForm.id === 1200 && env.ink() > 1000 && env.palm.errorLog.length === 0);
}

console.log(fails ? ('JDOC LEGACY-SNAPSHOT TESTS FAILED: ' + fails) : 'ALL JDOC LEGACY-SNAPSHOT TESTS PASSED');
process.exitCode = fails ? 1 : 0;
