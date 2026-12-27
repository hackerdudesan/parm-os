'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
// Address Book EDIT form field-binding regression (2026-11-24).
//
// The user reported: open a contact to edit its phone number and the
// edit form shows text he typed earlier in OTHER fields
// (Last iii88 / First uuuuu / Title huuuu / Work huuuul / Home Fax
// Other E-mail all huuuu) — and saving stored the fields merged into
// one string under one field's flag.
//
// Root cause: Address Book's table load proc answers an ABSENT field
// with dataHandle = the record chunk, dataOffset = the field's
// insertion position in the packed record, and dataSize = 0.
// _tblLoadText treated size 0 as "read until NUL" (max 8192), which
// reads the NEXT present field's string — so the absent field
// displayed its neighbour's text, and for an editable load the edit
// field was bound into the record at that offset, so typed text was
// written into the wrong field and the save proc stored the merged
// string under one flag. (Verified pre-fix: filling Last/First/
// Title/Company/Work stored ONE string "TitleCCompD0901111" with
// flags = title only; adding a Work number to a name+title contact
// stored "Chief09022223333" as the title.)
//
// Fix: in _tblLoadText, dataSize === 0 means the cell is EMPTY —
// return '' for display loads and bind a fresh manager-owned handle
// for editable loads (the same treatment as a missing binding).
//
// This test pins both scenarios end-to-end through the real app:
// the stored record bytes must keep the fields separate, in enum
// order, under their own presence flags.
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
function makeEnv(seed) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (seed) palm.importDataDbs(JSON.parse(JSON.stringify(seed)));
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
  function rowY(tbl, row) { // the row being edited is taller; use live heights
    let y = tbl.bounds.y;
    for (let i = 0; i < row; i++) y += tbl.table.rows[i].height || 11;
    return y + ((tbl.table.rows[row].height || 11) >> 1);
  }
  function fillRow(tbl, row, text) {
    tap(tbl.bounds.x + 100, rowY(tbl, row));
    if (!tbl.table.editing) return false;
    for (const ch of text) { palm.queueKey(ch.charCodeAt(0)); runWork(20000000); }
    return true;
  }
  runWork(60000000);
  return { cpu, palm, runWork, tap, ctlByText, tapCtl, fillRow };
}
function storedFields(palm) {
  const snap = palm.exportDataDbs();
  const db = snap.dbs.find(d => d.name === 'AddressDB');
  if (!db || !db.records.length) return null;
  const b = Buffer.from(db.records[0].data, 'base64');
  const flags = b.readUInt32BE(4);
  const fields = [];
  let cur = '';
  for (let i = 9; i < b.length; i++) {
    if (b[i] === 0) { if (cur) { fields.push(cur); cur = ''; } } else cur += String.fromCharCode(b[i]);
  }
  return { flags: '0x' + flags.toString(16), fields };
}

// ---------- 1. five fields filled on a new contact stay separate ----------
{
  const env = makeEnv(null);
  const { palm } = env;
  env.tapCtl(env.ctlByText(palm.activeForm, 'New'));
  const tbl = palm.activeForm.objects.find(o => o.type === 3);
  check('fill Last', env.fillRow(tbl, 0, 'LastA'));
  check('fill First', env.fillRow(tbl, 1, 'FirstB'));
  check('fill Title', env.fillRow(tbl, 2, 'TitleC'));
  check('fill Company', env.fillRow(tbl, 3, 'CompD'));
  check('fill Work', env.fillRow(tbl, 4, '0901111'));
  env.tapCtl(env.ctlByText(palm.activeForm, 'Done'));
  const st = storedFields(palm);
  check('five separate fields stored (no merging)',
    !!st && JSON.stringify(st.fields) === JSON.stringify(['LastA', 'FirstB', 'CompD', '0901111', 'TitleC']),
    st && st.fields.join('|'));
  check('flags = name|first|company|phone1|title (0x200f)', !!st && st.flags === '0x200f', st && st.flags);
  check('no unimplemented traps', palm.trapLog.length === 0, palm.trapLog.join(','));
  check('no cpu error', !env.cpu.error, env.cpu.error || '');
}

// ---------- 2. adding a phone number to an existing contact ----------
{
  const env = makeEnv(null);
  const { palm } = env;
  env.tapCtl(env.ctlByText(palm.activeForm, 'New'));
  let tbl = palm.activeForm.objects.find(o => o.type === 3);
  check('fill Last', env.fillRow(tbl, 0, 'Yamada'));
  check('fill Title', env.fillRow(tbl, 2, 'Chief'));
  env.tapCtl(env.ctlByText(palm.activeForm, 'Done'));
  let st = storedFields(palm);
  check('name+title stored', !!st && JSON.stringify(st.fields) === JSON.stringify(['Yamada', 'Chief']),
    st && st.fields.join('|'));
  const ltbl = palm.activeForm.objects.find(o => o.type === 3);
  env.tap(ltbl.bounds.x + 30, ltbl.bounds.y + 5); // open the contact
  env.tapCtl(env.ctlByText(palm.activeForm, 'Edit'));
  tbl = palm.activeForm.objects.find(o => o.type === 3);
  check('fill Work on the existing contact', env.fillRow(tbl, 4, '09022223333'));
  env.tapCtl(env.ctlByText(palm.activeForm, 'Done'));
  st = storedFields(palm);
  check('phone stored as its own field (not appended to title)',
    !!st && JSON.stringify(st.fields) === JSON.stringify(['Yamada', '09022223333', 'Chief']),
    st && st.fields.join('|'));
  check('flags = name|phone1|title (0x2009)', !!st && st.flags === '0x2009', st && st.flags);
}

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
