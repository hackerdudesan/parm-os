'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * §4-60 / §4-61 / §4-62 (and the §4-97 reversal of §4-61): Data
 * Manager resource traps and related fixes from the user's
 * 2026-11-27 error logs.
 *
 *  - MemHeapFlags ($A00D, Froggy): both heaps are plain RAM -> 0.
 *  - DmResetRecordStates ($A04D, Hanoi/Galax/Froggy): clears the busy
 *    and dirty bits of every record in the open database.
 *  - DmNewResource ($A06C) / DmResizeResource ($A062) /
 *    DmRemoveResource ($A06D, Hanoi/NSBasic): runtime resources on an
 *    open resource database, visible to DmGetResource, DmFindResource
 *    and DmNumResources.
 *  - DmCreateDatabaseFromImage ($A07F, J-DOC Reader): installs a
 *    database from a complete PDB/PRC image in memory.
 *  - DmGetNextDatabaseByTypeCreator ($A078) ABI fix: the documented
 *    out-parameters (cardNoP/dbIDP) were never written, so callers
 *    passed a garbage dbID to DmDatabaseInfo, it always failed, and
 *    the enumeration looped forever (J-DOC Reader jdoc.c:268 x218395;
 *    Napalm Racing's startup scan). The LocalID stays in A0 for
 *    v1.0-style callers.
 *  - SysGetAppInfo ($A33C, Napalm Racing): returns the SysAppInfoType
 *    built at SysAppStartup.
 *  - SysFatalAlert ($A0AD, Hanoi): shows the fatal alert and halts.
 *  - SysGetTrapAddress ($A093): §4-61 originally left it NOT
 *    implemented (dispatch showed the fatal alert and stopped the
 *    app); §4-97 (ToDo 25) reversed that -- it is now implemented
 *    and returns synthetic trap addresses (see
 *    sysgettrapaddress-test.js for the full comparison pattern).
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp, parsePrc } = require(path.join(BASE, 'prcloader.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const FCC = (s) => { let v = 0; for (const c of s) v = ((v << 8) | c.charCodeAt(0)) >>> 0; return v; };

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const SP = 0x3000, SCR = 0x5000;
function call(trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 40; i++) cpu.w8(SP + i, 0);
  if (setup) setup(cpu, SP);
  palm.traps[trap](palm);
  return { d0: cpu.d[0], a0: cpu.a[0] >>> 0 };
}
const w32 = (off, v) => (c, sp) => c.w32(sp + off, v);
const w16 = (off, v) => (c, sp) => c.w16(sp + off, v);
const both = (...fs2) => (c, sp) => fs2.forEach(f => f(c, sp));

// ---------- MemHeapFlags ----------
check('MemHeapFlags(0) = 0', call(0xA00D, w16(0, 0)).d0 === 0);
check('MemHeapFlags(1) = 0', call(0xA00D, w16(0, 1)).d0 === 0);

// ---------- a runtime resource database ----------
function writeStr(addr, s) { for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i)); cpu.w8(addr + s.length, 0); }
writeStr(SCR, 'TestResDB');
let r = call(0xA041, both(w16(0, 0), w32(2, SCR), w32(6, FCC('TEST')), w32(10, FCC('DATA')), w16(14, 1)));
check('DmCreateDatabase(resource) ok', (r.d0 & 0xFFFF) === 0, r.d0);
const resDb = palm.databases.find(d => d.name === 'TestResDB');
r = call(0xA049, both(w16(0, 0), w32(2, resDb.localId), w16(6, 3)));
const ref = r.a0;
check('DmOpenDatabase returns a ref', ref !== 0, ref.toString(16));

// ---------- DmNewResource / DmGetResource / DmFindResource / count ----------
r = call(0xA06C, both(w32(0, ref), w32(4, FCC('tSTR')), w16(8, 1000), w32(10, 64)));
const h1 = r.a0;
check('DmNewResource returns a handle', h1 !== 0);
check('DmNewResource chunk has the requested size', palm.heap.sizeOf(cpu.r32(h1)) === 64, palm.heap.sizeOf(cpu.r32(h1)));
r = call(0xA06C, both(w32(0, ref), w32(4, FCC('tSTR')), w16(8, 1000), w32(10, 32)));
check('DmNewResource with a duplicate type/id returns NULL', r.a0 === 0);
r = call(0xA05F, both(w32(0, FCC('tSTR')), w16(4, 1000)));
check('DmGetResource finds the runtime resource', r.a0 === h1, (r.a0 >>> 0).toString(16) + ' vs ' + h1.toString(16));
r = call(0xA065, both(w32(0, ref), w32(4, FCC('tSTR')), w16(8, 1000), w32(10, 0)));
check('DmFindResource finds the runtime resource at index 0', (r.d0 | 0) === 0, r.d0);
r = call(0xA067, w32(0, ref));
check('DmNumResources counts the runtime resource', r.d0 === 1, r.d0);

// ---------- DmResizeResource ----------
r = call(0xA062, both(w32(0, h1), w32(4, 200)));
check('DmResizeResource keeps the handle', r.a0 === h1);
check('DmResizeResource grew the chunk', palm.heap.sizeOf(cpu.r32(h1)) === 200, palm.heap.sizeOf(cpu.r32(h1)));
r = call(0xA062, both(w32(0, h1), w32(4, 16)));
check('DmResizeResource shrank the chunk', palm.heap.sizeOf(cpu.r32(h1)) === 16, palm.heap.sizeOf(cpu.r32(h1)));

// ---------- DmRemoveResource ----------
r = call(0xA06D, both(w32(0, ref), w16(4, 0)));
check('DmRemoveResource ok', (r.d0 & 0xFFFF) === 0, r.d0);
r = call(0xA067, w32(0, ref));
check('DmNumResources back to 0', r.d0 === 0, r.d0);
r = call(0xA05F, both(w32(0, FCC('tSTR')), w16(4, 1000)));
check('DmGetResource no longer finds it', r.a0 === 0);

// ---------- DmRemoveResource on a .prc-backed resource (ToDo 189) ----------
// An installer embedding its payload as resources deletes them from
// its own database after installing (Vexed removes its 'file'
// resources on OK). Parm used to refuse .prc-backed entries, so the
// installer's DmFindResourceType/DmRemoveResource loop spun on the
// same entry forever and every monkey-test visit burned the full
// stuck-escape budget.
{
  const pyrBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'testapp/real/Pyramid.prc')));
  const pyr = parsePrc(pyrBytes);
  const pyrDb = palm.registerInstalledDb(pyr, false);
  r = call(0xA049, both(w16(0, 0), w32(2, pyrDb.localId), w16(6, 3)));
  const pyrRef = r.a0;
  const victim = pyr.resources.find(x => x.type === 'tFRM') || pyr.resources[0];
  const count0 = call(0xA067, w32(0, pyrRef)).d0;
  r = call(0xA065, both(w32(0, pyrRef), w32(4, FCC(victim.type)), w16(8, victim.id), w32(10, 0)));
  const idx = r.d0 | 0;
  check('DmFindResource finds the .prc-backed resource', idx >= 0, idx);
  r = call(0xA06D, both(w32(0, pyrRef), w16(4, idx)));
  check('DmRemoveResource removes a .prc-backed resource', (r.d0 & 0xFFFF) === 0, r.d0);
  check('DmNumResources drops by one', call(0xA067, w32(0, pyrRef)).d0 === count0 - 1);
  r = call(0xA065, both(w32(0, pyrRef), w32(4, FCC(victim.type)), w16(8, victim.id), w32(10, 0)));
  check('DmFindResource no longer finds the removed resource', (r.d0 | 0) === -1, r.d0);
  r = call(0xA06D, both(w32(0, pyrRef), w16(4, 0x7FFF)));
  check('DmRemoveResource out of range still fails', (r.d0 & 0xFFFF) !== 0, r.d0);
}

// ---------- DmResetRecordStates ----------
palm.importDataDbs({ v: 1, dbs: [{ name: 'StateDB', type: 'DATA', creator: 'TEST', appInfo: null, sortInfo: null,
  records: [{ data: Buffer.from([1, 2, 3]).toString('base64'), uniqueID: 11, attr: 0x65 }, { data: Buffer.from([4, 5]).toString('base64'), uniqueID: 12, attr: 0x53 }] }], prefs: {} });
const stateDb = palm.databases.find(d => d.name === 'StateDB');
r = call(0xA049, both(w16(0, 0), w32(2, stateDb.localId), w16(6, 3)));
const stateRef = r.a0;
r = call(0xA04D, w32(0, stateRef));
check('DmResetRecordStates ok', (r.d0 & 0xFFFF) === 0, r.d0);
check('busy+dirty cleared, secret+category kept', stateDb.records[0].attr === 0x05 && stateDb.records[1].attr === 0x13,
  stateDb.records.map(x => '0x' + x.attr.toString(16)).join(','));

// ---------- DmCreateDatabaseFromImage ----------
{
  // Hand-built record-database image: 2 records "AAAA" and "BBBBBB".
  const recs = [[0x41, 0x41, 0x41, 0x41], [0x42, 0x42, 0x42, 0x42, 0x42, 0x42]];
  const entryBytes = 78 + recs.length * 8;
  const total = entryBytes + recs.reduce((a, b) => a + b.length, 0);
  const img = palm.heap.alloc(total);
  const W8 = (o, v) => cpu.w8(img + o, v), W16 = (o, v) => cpu.w16(img + o, v), W32 = (o, v) => cpu.w32(img + o, v);
  for (let i = 0; i < total; i++) W8(i, 0);
  writeStr(img, 'ImageDB');
  W32(0x3C, FCC('DATA')); W32(0x40, FCC('IMGU'));
  W16(0x4C, recs.length);
  let off = entryBytes;
  recs.forEach((rec, i) => {
    W32(78 + i * 8, off);
    W8(78 + i * 8 + 4, 0x40);
    W8(78 + i * 8 + 5, 0); W8(78 + i * 8 + 6, 0); W8(78 + i * 8 + 7, 21 + i);
    rec.forEach((b, j) => W8(off + j, b));
    off += rec.length;
  });
  r = call(0xA07F, w32(0, img));
  check('DmCreateDatabaseFromImage ok', (r.d0 & 0xFFFF) === 0, '0x' + (r.d0 & 0xFFFF).toString(16));
  const idb = palm.databases.find(d => d.name === 'ImageDB');
  check('image database exists with 2 records', !!idb && idb.records.length === 2, idb && idb.records.length);
  if (idb) {
    const t0 = cpu.r32(idb.records[0].cell), t1 = cpu.r32(idb.records[1].cell);
    check('record contents match the image',
      cpu.r8(t0) === 0x41 && cpu.r8(t0 + 3) === 0x41 && cpu.r8(t1) === 0x42 && cpu.r8(t1 + 5) === 0x42 &&
      idb.records[0].uniqueID === 21 && idb.records[1].uniqueID === 22);
  }
  r = call(0xA07F, w32(0, img));
  check('DmCreateDatabaseFromImage with a duplicate name fails', (r.d0 & 0xFFFF) !== 0, '0x' + (r.d0 & 0xFFFF).toString(16));
}

// ---------- DmGetNextDatabaseByTypeCreator out-params (JDoc/Napalm) ----------
// The Boolean newSearch travels in the HIGH byte of its word slot;
// the low byte is caller residue. The words below are the exact ones
// J-DOC Reader puts on the stack (0x0120 first, 0x0050 to continue):
// a whole-word test restarts the scan on every continuation call and
// the enumeration never terminates (§4-68).
{
  const stateP = SCR, cardP = SCR + 64, idP = SCR + 68, nameP = SCR + 128;
  const seen = [];
  let newSearch = 0x0120, err = 0, guard = 0;
  cpu.w32(stateP, 0); // the search state persists across calls (opaque to the app)
  do {
    cpu.w16(cardP, 0xFFFF); cpu.w32(idP, 0);
    r = call(0xA078, both(w16(0, newSearch), w32(2, stateP), w32(6, 0), w32(10, 0), w16(14, 0), w32(16, cardP), w32(20, idP)));
    newSearch = 0x0050;
    err = r.d0 & 0xFFFF;
    if (err === 0) {
      const dbID = cpu.r32(idP);
      seen.push(dbID);
      // The exact next call J-DOC Reader makes: it must succeed.
      for (let i = 0; i < 32; i++) cpu.w8(nameP + i, 0);
      const ri = call(0xA046, both(w16(0, 0), w32(2, dbID), w32(6, nameP)));
      if ((ri.d0 & 0xFFFF) !== 0) { check('DmDatabaseInfo succeeds for enumerated dbID', false, 'dbID 0x' + dbID.toString(16)); break; }
    }
  } while (err === 0 && ++guard < 1000);
  check('enumeration terminates with a nonzero Err', err !== 0 && guard < 1000, 'err 0x' + err.toString(16));
  check('enumeration visited every database exactly once',
    seen.length === palm.databases.length && new Set(seen).size === seen.length &&
    palm.databases.every(d => seen.includes(d.localId)),
    seen.length + ' of ' + palm.databases.length);
}

// ---------- launched-app context: SysGetAppInfo / fatal stops ----------
{
  const REAL = path.join(BASE, 'bundleApp');
  const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
  const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
    'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
  const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
  const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
  const byCreator = {};
  for (const b of installed) byCreator[parsePrc(b).creator] = b;
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  launchApp(cpu2, palm2, byCreator['memo'], { systemBytes, installedApps: installed });
  let i = 0; while (i < 3000000 && !cpu2.halted && !palm2.appExited && !cpu2.error) { cpu2.step(); i++; }
  const SP2 = 0x3000, SCR2 = 0x5000;
  cpu2.a[7] = SP2;
  cpu2.w32(SP2, SCR2); cpu2.w32(SP2 + 4, SCR2 + 8); cpu2.w32(SP2 + 8, SCR2 + 16);
  cpu2.w32(SCR2, 0); cpu2.w32(SCR2 + 8, 0xFFFFFFFF); cpu2.w32(SCR2 + 16, 0xFFFFFFFF);
  palm2.traps[0xA33C](palm2);
  check('SysGetAppInfo returns the app info block', (cpu2.a[0] >>> 0) === palm2.appInfoAddr && palm2.appInfoAddr !== 0, (cpu2.a[0] >>> 0).toString(16));
  check('SysGetAppInfo writes rootAppPP', cpu2.r32(SCR2) === palm2.appInfoAddr);
  check('SysGetAppInfo cmd field is the launch code', cpu2.r16(palm2.appInfoAddr) === palm2.launchCmd);

  // SysFatalAlert: message logged, alert state set, CPU halted.
  const MSG = 0x6000;
  const msg = 'Test fatal message';
  for (let k = 0; k < msg.length; k++) cpu2.w8(MSG + k, msg.charCodeAt(k));
  cpu2.w8(MSG + msg.length, 0);
  cpu2.a[7] = SP2; cpu2.w32(SP2, MSG);
  palm2.traps[0xA0AD](palm2);
  check('SysFatalAlert sets the fatal stop', !!palm2.fatalStop && palm2.fatalStop.includes('Test fatal message'), palm2.fatalStop);
  check('SysFatalAlert halts the CPU', cpu2.halted === true);
  // ToDo 599-7: the detail is a catalog template {id, params}.
  check('SysFatalAlert is in the error log', palm2.errorLog.some(e => e.kind === 'app' &&
    e.detail && e.detail.id === 'os.errorLog.sysFatalAlert' &&
    e.detail.params && e.detail.params.detail === 'Test fatal message'));

  // SysGetTrapAddress (§4-97, ToDo 25 -- reverses the §4-61 policy):
  // a registered trap; dispatch returns the synthetic address of the
  // requested trap and neither stops the app nor logs anything.
  const cpu3 = new CPU68K();
  const palm3 = new PalmOS(cpu3);
  check('SysGetTrapAddress is a registered trap (§4-97)', typeof palm3.traps[0xA093] === 'function');
  cpu3.a[7] = 0x3000;
  cpu3.w16(0x3000, 0xA0CF); // StrToLower: implemented
  palm3.dispatch(0x93);
  check('$A093 dispatch returns the trap address', (cpu3.a[0] >>> 0) === 0x10000000 + (0xA0CF - 0xA000) * 4, (cpu3.a[0] >>> 0).toString(16));
  check('$A093 dispatch does NOT fatal-stop (§4-97)', !palm3.fatalStop);
  check('$A093 dispatch does NOT halt the CPU (§4-97)', cpu3.halted === false);
  check('$A093 is NOT recorded in the error log (§4-97)', !palm3.errorLog.some(e => JSON.stringify(e.detail).includes('SysGetTrapAddress')));
}
console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
