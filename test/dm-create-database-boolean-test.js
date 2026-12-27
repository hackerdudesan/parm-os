'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/Bang.prc');
/*
 * DmCreateDatabase ($A041) resourceDB Boolean read (user order
 * 2026-12-04; the second Bang! defect, found during the v130
 * investigation).
 *
 * Documented prototype (SDK DataMgr.h; Palm OS API Reference, Data
 * Manager chapter): Err DmCreateDatabase(UInt16 cardNo,
 * const Char *nameP, UInt32 creator, UInt32 type, Boolean
 * resourceDB). The fifth argument is a Boolean, and in this ABI a
 * Boolean's value byte is the HIGH byte of its word slot (the §4-68
 * rule — DmDatabaseProtect's handler already reads its Boolean that
 * way). Parm read the whole word (os.a16(14) !== 0).
 *
 * Bang! (Astraware, 'AsBC') passes 0x0098 — high byte 0x00 = FALSE
 * with 0x98 residue in the low byte — so its "Bang! Bang! graphics"
 * database was created as a RESOURCE database. The empty resource
 * DB then headed the open resource chain, DmGet1Resource('aPPP',
 * 3000) searched it instead of the app's own PRC (which carries
 * aPPP 3000), and Bang! died with alert 1018 "Can't Create Graphics
 * Bitmap". With the high-byte read the graphics DB is a record DB
 * and Bang! starts completely (main form 100, no alerts, no errors).
 *
 * Pins:
 *  1. Direct trap calls: resourceDB word 0x0098 -> record DB,
 *     0x9800 -> resource DB, 0x0000 -> record, 0xFF00 -> resource.
 *  2. The genuine Bang! binary (user-sent 2026-12-03, copied to
 *     testapp/Bang.prc on the Climb2002.prc precedent) starts: no
 *     alert 1018, main form 100 up, graphics DB is a record DB with
 *     records in it, empty error/trap logs.
 * On the v130 code check 1's 0x0098 case and every check in part 2
 * fail (verified via git stash).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// ---------- 1. direct trap calls ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const SP = 0x3000, NP = 0x3200;
  function createDb(name, resWord) {
    for (let i = 0; i < name.length; i++) cpu.w8(NP + i, name.charCodeAt(i));
    cpu.w8(NP + name.length, 0);
    cpu.a[7] = SP;
    cpu.w16(SP, 0);               // cardNo
    cpu.w32(SP + 2, NP);          // nameP
    cpu.w32(SP + 6, 0x424F4F4C);  // creator 'BOOL'
    cpu.w32(SP + 10, 0x44415441); // type 'DATA'
    cpu.w16(SP + 14, resWord);    // resourceDB word slot
    palm.traps[0xA041](palm);
    return cpu.d[0];
  }
  const dbOf = (name) => palm.databases.find(d => d.name === name);
  check('word 0x0098 (FALSE + low-byte residue) returns errNone', createDb('BoolResA', 0x0098) === 0);
  check('word 0x0098 creates a RECORD database', !!dbOf('BoolResA') && dbOf('BoolResA').resourceDb === false,
    'resourceDb=' + (dbOf('BoolResA') && dbOf('BoolResA').resourceDb));
  check('word 0x9800 (TRUE in the high byte) returns errNone', createDb('BoolResB', 0x9800) === 0);
  check('word 0x9800 creates a RESOURCE database', !!dbOf('BoolResB') && dbOf('BoolResB').resourceDb === true,
    'resourceDb=' + (dbOf('BoolResB') && dbOf('BoolResB').resourceDb));
  check('word 0x0000 creates a record database', createDb('BoolResC', 0x0000) === 0 && dbOf('BoolResC').resourceDb === false);
  check('word 0xFF00 creates a resource database', createDb('BoolResD', 0xFF00) === 0 && dbOf('BoolResD').resourceDb === true);
}

// ---------- 2. the genuine Bang! binary starts ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  let vnow = 0;
  palm.nowFn = () => vnow;
  function run(n) {
    let i = 0;
    while (i < n && !cpu.halted && !palm.appExited && !cpu.error) {
      try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
      i++;
      if ((i & 8191) === 0) vnow += 5;
    }
  }
  launchApp(cpu, palm, fs.readFileSync(path.join(__dirname, '../testapp/Bang.prc')), {
    systemBytes: fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')),
  });
  for (let k = 0; k < 20 && !(palm.activeForm && palm.activeForm.id === 100); k++) run(500000);
  if (palm.activeForm && palm.activeForm.id === 100) run(500000); // let it settle in its event loop
  check('Bang! shows no alert (1018 on the defective build)', palm.lastAlert === null || palm.lastAlert === undefined,
    'lastAlert=' + palm.lastAlert);
  check('Bang! main form 100 is up', !!palm.activeForm && palm.activeForm.id === 100,
    'form=' + (palm.activeForm && palm.activeForm.id));
  const gfx = palm.databases.find(d => d.name === 'Bang! Bang! graphics');
  check('the graphics database was created as a RECORD database', !!gfx && gfx.resourceDb === false,
    'resourceDb=' + (gfx && gfx.resourceDb));
  check('the graphics database holds its records', !!gfx && (gfx.records || []).length > 0,
    'records=' + (gfx && (gfx.records || []).length));
  check('no errors, unimplemented traps or fatal stops', !cpu.error && !palm.fatalStop && palm.errorLog.length === 0 && palm.trapLog.length === 0,
    (cpu.error || '') + JSON.stringify(palm.errorLog) + JSON.stringify(palm.trapLog.slice(0, 5)));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
