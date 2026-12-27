'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * §4-70: J-DOC Reader -- opening a document (the path §4-68's
 * enumeration test never covered).
 *
 * User report (2026-11-28 10:52, live v85): the document list
 * displays, but opening "About J-DOC Reader" (the document JDoc
 * auto-creates on first launch) shows no content; the error log has
 * "[callback] divide by zero @PC=0x1031f6".
 *
 * Root cause (pinned by this test): the fault is in JDoc's
 * reading-position percent computation, which divides by
 * (numRecords - 1) where numRecords comes from the DOC header
 * (record 0, offset 8). When the stored header's numRecs field is 0,
 * the divisor is 0 and the draw aborts -- the same divide-by-zero
 * real hardware would raise on such a DOC. The current build's
 * creation path (DmCreateDatabaseFromImage from the bundled 'Dimg'
 * image) and the localStorage export/import round trip both produce
 * and preserve the correct header (numRecs = 2, storyLen = 6636);
 * the corrupt stub on the user's phone predates that (its exact
 * historical write path could not be reproduced -- see the §4-70
 * status entry). FntCharsInWidth was audited per the user's lead:
 * its in/out pointer semantics match the public spec and JDoc's two
 * call sites (a list-line drawer) contain no division -- not the
 * cause.
 *
 * This test pins:
 *  1. Clean launch -> About auto-created with the correct header ->
 *     list -> open -> reader form 1200 renders text, zero errors.
 *  2. The same after an export -> JSON -> import round trip.
 *  3. A numRecs=0 stub reproduces the user's exact error
 *     (divide by zero @PC=0x1031f6, blank reader), and the in-app
 *     recovery works: MENU -> Doc -> Delete Document -> confirm ->
 *     relaunch -> About is recreated correctly and opens.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
const { virtualRun } = require('./vclock.js');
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

function makeEnv(seedStub, importSnap) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (importSnap) palm.importDataDbs(importSnap);
  launchApp(cpu, palm, jdocBytes, { systemBytes, installedApps: installed });
  if (seedStub) {
    const docDb = palm._createDb('About J-DOC Reader', 0x52454164, 0x54455874, false);
    const hb = palm._newHandleBlock(16); // 16 zero bytes: header with numRecs = 0
    docDb.records.push({ cell: hb.cell, uniqueID: 7307264, attr: 64 });
  }
  const PEN = 0xFF0000;
  const run = virtualRun(cpu, palm, { base: 0 });
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y, hold, after) { setPen(x, y, true); run(hold || 150000); setPen(x, y, false); run(after || 3000000); }
  function ink() {
    const depth = palm.screenDepth; let n = 0;
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
      let v;
      if (depth === 8) v = cpu.mem[0xF00000 + y * 160 + x];
      else if (depth === 1) v = (cpu.mem[0xF00000 + y * 20 + (x >> 3)] >> (7 - (x & 7))) & 1;
      else v = 1;
      if (v) n++;
    }
    return n;
  }
  function bootToList() {
    run(30000000);
    if (palm.alert) { const b = palm.alert.buttons[0]; tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 150000, 10000000); }
    run(10000000);
  }
  function aboutHeader() {
    const db = palm.databases.find(d => d.name === 'About J-DOC Reader');
    if (!db || !db.records.length) return null;
    const blk = palm.heap.blockForCell(db.records[0].cell);
    if (!blk) return null;
    return {
      records: db.records.length,
      version: (cpu.r8(blk.addr) << 8) | cpu.r8(blk.addr + 1),
      storyLen: cpu.r32(blk.addr + 4) >>> 0,
      numRecs: (cpu.r8(blk.addr + 8) << 8) | cpu.r8(blk.addr + 9),
      recSize: (cpu.r8(blk.addr + 10) << 8) | cpu.r8(blk.addr + 11),
    };
  }
  return { cpu, palm, run, tap, ink, bootToList, aboutHeader };
}

// ---------- 1. clean launch: create -> open -> renders ----------
{
  const env = makeEnv(false, null);
  const { palm } = env;
  env.bootToList();
  check('list form 1000 reached', palm.activeForm && palm.activeForm.id === 1000, palm.activeForm && palm.activeForm.id);
  const hdr = env.aboutHeader();
  check('About auto-created: 3 records', hdr && hdr.records === 3, hdr && hdr.records);
  check('About header: version 2, storyLen 6636, numRecs 2, recSize 4096',
    hdr && hdr.version === 2 && hdr.storyLen === 6636 && hdr.numRecs === 2 && hdr.recSize === 4096, JSON.stringify(hdr));
  env.tap(75, 21, 150000, 5000000); env.run(20000000);
  check('reader form 1200 reached', palm.activeForm && palm.activeForm.id === 1200, palm.activeForm && palm.activeForm.id);
  check('reader renders the document text (ink > 1000)', env.ink() > 1000, env.ink());
  check('no errors opening the auto-created document', palm.errorLog.length === 0, JSON.stringify(palm.errorLog.map(e => e.detail)));

  // ---------- 2. persistence round trip ----------
  const snap = JSON.parse(JSON.stringify(palm.exportDataDbs()));
  const env2 = makeEnv(false, snap);
  env2.bootToList();
  const hdr2 = env2.aboutHeader();
  check('round trip preserves the header (numRecs 2, storyLen 6636)', hdr2 && hdr2.numRecs === 2 && hdr2.storyLen === 6636, JSON.stringify(hdr2));
  env2.tap(75, 21, 150000, 5000000); env2.run(20000000);
  check('round-tripped document opens and renders', env2.palm.activeForm && env2.palm.activeForm.id === 1200 && env2.ink() > 1000, env2.ink());
  check('no errors after the round trip', env2.palm.errorLog.length === 0, JSON.stringify(env2.palm.errorLog.map(e => e.detail)));
}

// ---------- 3. numRecs=0 stub: exact fault + in-app recovery ----------
{
  const env = makeEnv(true, null);
  const { palm } = env;
  env.bootToList();
  check('stub: list form reached', palm.activeForm && palm.activeForm.id === 1000);
  env.tap(75, 21, 150000, 5000000); env.run(10000000);
  check('stub: reader form reached but blank', palm.activeForm && palm.activeForm.id === 1200 && env.ink() === 0, env.ink());
  check('stub: exact user error (divide by zero @PC=0x1031f6)',
    palm.errorLog.some(e => e.kind === 'callback' && /divide by zero @PC=0x1031f6/.test(e.detail)),
    JSON.stringify(palm.errorLog.map(e => e.detail)));
  // recovery: MENU -> Doc pull-down -> Delete Document -> confirm
  palm.pressMenuButton(); env.run(2000000);
  check('stub: menu opens after the fault', !!palm.menuUI);
  if (palm.menuUI) {
    const t = palm.menuUI.titleXs[1];
    env.tap(t.x + (t.w >> 1), 6, 150000, 3000000);
    check('stub: Doc pull-down opens', palm.menuUI && palm.menuUI.open === 1, palm.menuUI && palm.menuUI.open);
    const pd = palm.menuUI.bar.pulldowns[1];
    const j = pd.items.findIndex(it => it.text === 'Delete Document');
    const pull = palm.menuUI.pull;
    env.tap(pull.x + (pull.w >> 1), pull.y + 1 + j * 11 + 5, 150000, 5000000);
    env.run(5000000);
    check('stub: delete confirmation form 1600', palm.activeForm && palm.activeForm.id === 1600, palm.activeForm && palm.activeForm.id);
    const del = palm.activeForm.objects.find(o => o.bounds && o.type === 1 && (o.text || '') === 'Delete');
    check('stub: Delete button present', !!del);
    if (del) env.tap(del.bounds.x + (del.bounds.w >> 1), del.bounds.y + (del.bounds.h >> 1), 150000, 5000000);
    env.run(5000000);
    check('stub: document database deleted', !palm.databases.some(d => d.name === 'About J-DOC Reader'),
      JSON.stringify(palm.databases.map(d => d.name)));
    // relaunch: recreated correctly and opens
    const snap = JSON.parse(JSON.stringify(palm.exportDataDbs()));
    const env3 = makeEnv(false, snap);
    env3.bootToList();
    const hdr3 = env3.aboutHeader();
    check('recovery: About recreated with numRecs 2', hdr3 && hdr3.numRecs === 2 && hdr3.records === 3, JSON.stringify(hdr3));
    env3.tap(75, 21, 150000, 5000000); env3.run(20000000);
    check('recovery: recreated document renders with no errors',
      env3.palm.activeForm && env3.palm.activeForm.id === 1200 && env3.ink() > 1000 && env3.palm.errorLog.length === 0,
      'ink=' + env3.ink() + ' errors=' + JSON.stringify(env3.palm.errorLog.map(e => e.detail)));
  }
}

console.log(fails ? ('JDOC OPEN-DOC TESTS FAILED: ' + fails) : 'ALL JDOC OPEN-DOC TESTS PASSED');
process.exitCode = fails ? 1 : 0;
