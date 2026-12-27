'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
// Address Book VIEW (detail form 1700) rendering + v37-era data
// repair regression (2026-11-24).
//
// The user reported on his phone: the contact list showed nothing at
// launch, garbled names after PageUp/PageDown, and the Address View
// painted each field as single characters stacked vertically down the
// left edge ("0","0","i","8","8","r","y","u"). Two separate causes:
//
//  1. DISPLAY (all builds, good data included): FldWordWrap (0xA156)
//     was implemented as an estimated LINE COUNT. Its real contract —
//     like FntWordWrap — is "how many bytes of the string fit on one
//     line of maxWidth pixels". Address Book's view draw advances
//     through each field by the return value and passes it as the
//     WinDrawChars length, so the stub's "1" drew one character per
//     line. Fixed: FldWordWrap now shares FntWordWrap's semantics.
//     (FldCalcFieldHeight, 0xA152, is the one that returns a line
//     count, and it already did.)
//
//  2. DATA (v37-era build only): the broken TblFindRowID fixed in v38
//     sent the edit form into a ~19,000-iteration re-layout storm
//     while a contact was being edited, and the storm interleaved a
//     copy of the record header's bytes (01 04 32 10) at the start of
//     every field string after the first. The damage is
//     insertion-only, so importDataDbs now strips those fragments
//     (and stray C0 controls) from AddressDB records on restore:
//     _repairAddressRecord in parmos.js. Contacts destroyed outright
//     by the same era's DmMoveRecord/DmAttachRecord bugs are NOT
//     recoverable — no bytes remain to repair.
//
// This test pins: FldWordWrap's unit semantics, the view drawing
// full fields end-to-end with good data, and the import repair
// (corrupted record healed, clean record untouched, other databases
// untouched).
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
const PEN = 0xFF0000;
const IDLE = new Set([0xA11D, 0xA0A9, 0xA1BF, 0xA1A0]);
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  ok ' : '  FAIL ') + name + (extra !== undefined ? ' (' + extra + ')' : ''));
  if (!cond) failures++;
}

// ---------- 1. FldWordWrap unit semantics ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const scratch = 0x2F0000;
  const strP = scratch + 0x100;
  function wordWrap(str, maxW) {
    for (let i = 0; i < str.length; i++) cpu.w8(strP + i, str.charCodeAt(i));
    cpu.w8(strP + str.length, 0);
    cpu.a[7] = scratch;
    for (let i = 0; i < 64; i++) cpu.w8(scratch + i, 0);
    cpu.w32(scratch + 0, strP);
    cpu.w16(scratch + 4, maxW);
    palm.traps[0xA156](palm);
    return cpu.d[0];
  }
  check('FldWordWrap: whole short string fits a wide line', wordWrap('Hanako', 150) === 6, wordWrap('Hanako', 150));
  check('FldWordWrap: whole long string fits a wide line', wordWrap('07099998888', 150) === 11);
  check('FldWordWrap: zero width still makes progress (1)', wordWrap('Hanako', 0) === 1, wordWrap('Hanako', 0));
  const wSpace = palm._textWidth('aaaa ');
  check('FldWordWrap: breaks after a space at the boundary', wordWrap('aaaa bbbb', wSpace) === 5, wordWrap('aaaa bbbb', wSpace));
  check('FldWordWrap: newline ends the line', wordWrap('ab\ncd', 150) === 3, wordWrap('ab\ncd', 150));
  check('FldWordWrap: empty string wraps to 0', wordWrap('', 150) === 0);
}

// ---------- shared app environment ----------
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

// ---------- 2. the view draws full fields with good data ----------
{
  const env = makeEnv(null);
  const { palm } = env;
  env.tapCtl(env.ctlByText(palm.activeForm, 'New'));
  check('edit form opened', !!palm.activeForm && palm.activeForm.id === 1800);
  const tbl = palm.activeForm.objects.find(o => o.type === 3);
  check('fill last name', env.fillRow(tbl, 0, 'Suzuki'));
  check('fill first name', env.fillRow(tbl, 1, 'Hanako'));
  env.tapCtl(env.ctlByText(palm.activeForm, 'Done'));
  check('back to list', !!palm.activeForm && palm.activeForm.id === 1000);
  // Add the phone number through the Edit form (the path the app's
  // table editing takes for an existing record): open the contact,
  // Edit, tap the phone row, clear, type, Done.
  const ltbl0 = palm.activeForm.objects.find(o => o.type === 3);
  env.tap(ltbl0.bounds.x + 30, ltbl0.bounds.y + 5);
  env.tapCtl(env.ctlByText(palm.activeForm, 'Edit'));
  check('edit form reopened', !!palm.activeForm && palm.activeForm.id === 1800);
  const etbl = palm.activeForm.objects.find(o => o.type === 3);
  env.tap(etbl.bounds.x + 100, etbl.bounds.y + 3 * 11 + 5);
  for (let i = 0; i < 24; i++) { palm.queueKey(8); env.runWork(5000000); }
  for (const ch of '07099998888') { palm.queueKey(ch.charCodeAt(0)); env.runWork(20000000); }
  env.tapCtl(env.ctlByText(palm.activeForm, 'Done'));
  check('back to list after phone edit', !!palm.activeForm && palm.activeForm.id === 1000);

  const draws = [];
  const orig = palm.traps[0xA220]; // WinDrawChars
  palm.traps[0xA220] = (os) => {
    const p = os.a32(0), len = os.a16(4);
    let s = '';
    for (let k = 0; k < len; k++) s += String.fromCharCode(env.cpu.r8(p + k));
    draws.push({ s, len, x: os.a16(6), y: os.a16(8) });
    return orig(os);
  };
  const ltbl = palm.activeForm.objects.find(o => o.type === 3);
  env.tap(ltbl.bounds.x + 30, ltbl.bounds.y + 5); // open the only row
  palm.traps[0xA220] = orig;
  check('view form opened', !!palm.activeForm && palm.activeForm.id === 1700);
  const name1 = draws.find(d => d.s === 'Hanako');
  const name2 = draws.find(d => d.s === 'Suzuki');
  const phone = draws.find(d => d.s === '07099998888');
  check('view draws the first name whole, on one call', !!name1 && name1.len === 6, JSON.stringify(name1));
  check('view draws the last name whole, on the same line', !!name2 && name2.len === 6 && !!name1 && name2.y === name1.y, JSON.stringify(name2));
  check('view draws the phone number whole', !!phone && phone.len === 11, JSON.stringify(phone));
  check('view never draws these fields one char at a time',
    !draws.some(d => d.len === 1 && 'HanakoSuzuki07099998888'.includes(d.s) && d.s.length === 1 && d.x === 0 && d.y >= 17));
  check('no unimplemented traps', palm.trapLog.length === 0, palm.trapLog.join(','));
  check('no cpu error', !env.cpu.error, env.cpu.error || '');
}

// ---------- 3. import-time repair of v37-era records ----------
{
  const FRAG = [0x01, 0x04, 0x32, 0x10];
  const header = [0x01, 0x04, 0x32, 0x10, 0x00, 0x00, 0x20, 0x03, 0x00];
  const str = (s) => [...s.split('').map(c => c.charCodeAt(0)), 0];
  const corrupted = [...header, ...str('Suzuki'), ...FRAG, ...str('Hanako'), ...FRAG, ...str('07055556666'), 0];
  const clean = [...header, ...str('Suzuki'), ...str('Hanako'), ...str('07055556666'), 0];
  const b64 = (arr) => Buffer.from(arr).toString('base64');
  function snapWith(dbName, bytes) {
    return { v: 1, dbs: [{ name: dbName, creator: 'addr', type: 'DATA', records: [{ uniqueID: 26, attr: 0x40, data: b64(bytes) }] }], prefs: {} };
  }
  function readBack(palm, dbName) {
    const db = palm.databases.find(d => d.name === dbName);
    const blk = palm.heap.blockForCell(db.records[0].cell);
    const bytes = [];
    for (let k = 0; k < blk.size; k++) bytes.push(palm.cpu.r8(blk.addr + k));
    return bytes;
  }
  function fieldsOf(bytes) {
    const out = [];
    let cur = '';
    for (let i = 9; i < bytes.length; i++) {
      if (bytes[i] === 0) { out.push(cur); cur = ''; } else cur += String.fromCharCode(bytes[i]);
    }
    return out.filter(s => s.length > 0);
  }
  const p1 = new PalmOS(new CPU68K());
  p1.importDataDbs(snapWith('AddressDB', corrupted));
  check('repair ran on the corrupted AddressDB record', p1._repairedAddressRecords === 1, p1._repairedAddressRecords);
  const healed = readBack(p1, 'AddressDB');
  check('healed record keeps its size and header', healed.length === corrupted.length &&
    JSON.stringify(healed.slice(0, 9)) === JSON.stringify(header));
  check('healed fields are the original text', JSON.stringify(fieldsOf(healed)) === JSON.stringify(['Suzuki', 'Hanako', '07055556666']),
    JSON.stringify(fieldsOf(healed)));

  const p2 = new PalmOS(new CPU68K());
  p2.importDataDbs(snapWith('AddressDB', clean));
  check('clean AddressDB record is not counted as repaired', !p2._repairedAddressRecords);
  check('clean AddressDB record is byte-identical after import', JSON.stringify(readBack(p2, 'AddressDB')) === JSON.stringify(clean));

  const p3 = new PalmOS(new CPU68K());
  p3.importDataDbs(snapWith('MemoDB', corrupted));
  check('other databases are never repaired', !p3._repairedAddressRecords &&
    JSON.stringify(readBack(p3, 'MemoDB')) === JSON.stringify(corrupted));
}

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
