'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
// AddressDB app info block: persistence round-trip integrity and the
// behaviour when the block is missing (§4-63, 2026-11-28).
//
// The user reported on v83 that Address View / Address Edit showed
// almost no field labels (View showed only ": 9" / ": 99" fragments),
// and his error log carried one app report: Address.c:358 "Missing
// app info block". Diagnosis (see the §4-63 status entry):
//
//  - The app info block holds Address Book's category names and field
//    labels. Without it the app reports Address.c:358 and the View /
//    Edit forms render without labels. Ground truth on the real 3.5
//    ROM (Cloudpilot, Palm Vx): the same record bytes WITHOUT an app
//    info block make Address Book die at startup with a Fatal Alert
//    "Address.c, Line:358, Missing app info block"; WITH the block
//    the View renders "Work: 9" / "Home: 99" with labels, exactly as
//    Parm OS does when the block is present.
//  - Parm OS's persistence is NOT the loss path: a database created
//    in-session exports its 640-byte app info block and re-imports it
//    byte-identically (this test pins that). The user's phone DB lost
//    the block in an early persistence-era build; the app only creates
//    the block for a brand-new database and never recreates it for an
//    existing one (also pinned here: appInfoCell stays 0).
//
// (§4-64's import-time healing -- attaching the standard block to a
// block-less AddressDB at import -- was implemented and verified
// against this file's part 2, then CANCELLED before shipping when the
// user decided to wipe all PIM databases instead; see §4-67. Part 2
// below is the §4-63 behaviour again.)
//
// This test pins: (1) create -> export -> JSON round trip -> import
// keeps the app info bytes identical and the labels render after
// restore with no app report; (2) importing an AddressDB stripped of
// its app info reproduces the report + label loss.
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc } = require('../prcloader.js');
const REAL = path.join(__dirname, '../bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
const byCreator = {};
for (const b of installed) byCreator[parsePrc(b).creator] = b;
const PEN = 0xFF0000, FB = 0xF00000;
const IDLE = new Set([0xA11D, 0xA0A9, 0xA1BF, 0xA1A0]);
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  ok ' : '  FAIL ') + name + (extra !== undefined ? ' (' + extra + ')' : ''));
  if (!cond) failures++;
}

function makeEnv(seed) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (seed) palm.importDataDbs(seed);
  launchApp(cpu, palm, byCreator['addr'], { systemBytes, installedApps: installed });
  const vrun = virtualRun(cpu, palm);
  function runWork(budget, quietWin) {
    quietWin = quietWin || 1000000;
    let steps = 0, sinceWork = 0;
    const workTotal = () => { let t = 0; for (const [w, c] of palm.callCounts) if (!IDLE.has(w)) t += c; return t; };
    let lastWork = workTotal();
    while (steps < budget) {
      if (cpu.error || palm.appExited) break;
      const chunk = Math.min(50000, budget - steps);
      steps += vrun(chunk);
      const w = workTotal();
      if (w === lastWork) { sinceWork += chunk; if (sinceWork >= quietWin) break; }
      else { lastWork = w; sinceWork = 0; }
    }
  }
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y) { setPen(x, y, true); runWork(20000000); setPen(x, y, false); runWork(250000000); }
  function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
  function tapCtl(o) { tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1)); }
  function fillRow(tbl, row, text) {
    tap(tbl.bounds.x + 100, tbl.bounds.y + row * 11 + 5);
    if (!tbl.table.editing) return false;
    for (const ch of text) { palm.queueKey(ch.charCodeAt(0)); runWork(20000000); }
    return true;
  }
  runWork(60000000);
  return { cpu, palm, runWork, tap, ctlByText, tapCtl, fillRow };
}

function viewLabelInk(env) {
  const { palm, cpu } = env;
  const ltbl = palm.activeForm.objects.find(o => o.type === 3);
  env.tap(ltbl.bounds.x + 30, ltbl.bounds.y + 5);
  let ink = 0;
  // y=28 is excluded: after Edit->Done the list form leaves a 152px
  // separator line there that the View form does not erase, while a
  // restored session's list has no such line. The label draws
  // themselves are identical; this check is about the labels.
  for (let y = 29; y < 62; y++) for (let x = 0; x < 60; x++) if (cpu.mem[FB + y * 160 + x]) ink++;
  return ink;
}
function missingReport(palm) {
  return (palm.errorLog || []).some(e => /Missing app info block/.test(e.detail || ''));
}

// ---------- 1. round trip preserves the app info block ----------
let healthyInk = 0;
{
  const env1 = makeEnv(null);
  const { palm } = env1;
  env1.tapCtl(env1.ctlByText(palm.activeForm, 'New'));
  const tbl = palm.activeForm.objects.find(o => o.type === 3);
  check('fill Work phone', env1.fillRow(tbl, 4, '9'));
  check('fill Home phone', env1.fillRow(tbl, 5, '99'));
  env1.tapCtl(env1.ctlByText(palm.activeForm, 'Done'));
  const db1 = palm.databases.find(d => d.name === 'AddressDB');
  check('fresh DB has an app info block', !!db1.appInfoCell);
  healthyInk = viewLabelInk(env1);
  check('fresh session: view labels render', healthyInk > 250, healthyInk);
  check('fresh session: no Missing app info report', !missingReport(palm));

  const snap1 = JSON.parse(JSON.stringify(palm.exportDataDbs())); // localStorage-style JSON round trip
  const sdb = snap1.dbs.find(d => d.name === 'AddressDB');
  check('export carries the app info block', !!sdb.appInfo && sdb.appInfo.length > 100, sdb.appInfo && sdb.appInfo.length);

  const env2 = makeEnv(snap1);
  const db2 = env2.palm.databases.find(d => d.name === 'AddressDB');
  check('restored DB has an app info block', !!db2.appInfoCell);
  const ink2 = viewLabelInk(env2);
  check('restored session: view labels render identically', ink2 === healthyInk, ink2 + ' vs ' + healthyInk);
  check('restored session: no Missing app info report', !missingReport(env2.palm));
  const snap2 = JSON.parse(JSON.stringify(env2.palm.exportDataDbs()));
  check('app info bytes identical after a full round trip',
    snap2.dbs.find(d => d.name === 'AddressDB').appInfo === sdb.appInfo);

  // keep the healthy snapshot for part 2
  var healthySnap = snap1;
}

// ---------- 2. a database stripped of its app info loses its labels ----------
{
  const snap = JSON.parse(JSON.stringify(healthySnap));
  snap.dbs.find(d => d.name === 'AddressDB').appInfo = null;
  const env = makeEnv(snap);
  const ink = viewLabelInk(env);
  check('missing app info: the app reports Address.c:358 Missing app info block', missingReport(env.palm));
  check('missing app info: view labels are (mostly) gone', ink < healthyInk * 0.6, ink + ' vs ' + healthyInk);
  const db = env.palm.databases.find(d => d.name === 'AddressDB');
  check('the app does not recreate the block for an existing DB', !db.appInfoCell);
  check('no unimplemented traps', env.palm.trapLog.length === 0, env.palm.trapLog.join(','));
  check('no cpu error', !env.cpu.error, env.cpu.error || '');
}

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
