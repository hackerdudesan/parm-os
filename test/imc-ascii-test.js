'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * §4-59: trap $A31D = ImcStringIsAscii (identified from the public
 * MAME trap table, palm_dbg.inc: sysTrapImcStringIsAscii, in the IMC
 * family $A316-$A31D). The user's error log (2026-11-27 20:30:53)
 * showed Memo Pad calling it twice (its send/Exchange path checks
 * whether the memo text is pure ASCII).
 *
 * Semantics (public API documentation): Boolean ImcStringIsAscii(
 * const Char *strP) — true iff every character of the string is
 * ASCII (<= 0x7F). A NULL pointer is treated as an empty string.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp, parsePrc } = require(path.join(BASE, 'prcloader.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// ---------- unit: the trap itself ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const SP = 0x3000, STR = 0x4000;
  const isAscii = (bytes) => {
    for (let i = 0; i < bytes.length; i++) cpu.w8(STR + i, bytes[i]);
    cpu.w8(STR + bytes.length, 0);
    cpu.a[7] = SP;
    cpu.w32(SP, STR);
    palm.traps[0xA31D](palm);
    return cpu.d[0];
  };
  check('plain ASCII is ASCII', isAscii([0x48, 0x65, 0x6C, 0x6C, 0x6F]) === 1);
  check('empty string is ASCII', isAscii([]) === 1);
  check('0x7F is still ASCII', isAscii([0x41, 0x7F]) === 1);
  check('0x80 is not ASCII', isAscii([0x41, 0x80]) === 0);
  check('SJIS bytes are not ASCII', isAscii([0x82, 0xA0]) === 0);
  cpu.a[7] = SP; cpu.w32(SP, 0);
  palm.traps[0xA31D](palm);
  check('NULL pointer counts as ASCII (empty)', cpu.d[0] === 1, cpu.d[0]);
}

// ---------- smoke: Memo Pad boots and edits with no $A31D log entry ----------
{
  const REAL = path.join(BASE, 'bundleApp');
  const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
  const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
    'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
  const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
  const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
  const byCreator = {};
  for (const b of installed) byCreator[parsePrc(b).creator] = b;
  const PEN = 0xFF0000;
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, byCreator['memo'], { systemBytes, installedApps: installed });
  const run = (n) => { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; } };
  const setPen = (x, y, d) => { cpu.mem[PEN] = d ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, s) => { setPen(x, y, true); run(s || 300000); setPen(x, y, false); run(s || 300000); };
  const ctlByText = (form, text) => form ? form.objects.find(o => o.label === text) : null;
  const tapCtl = (o, s) => { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); };
  run(5000000);
  tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
  for (const ch of 'Ascii memo') { palm.queueKey(ch.charCodeAt(0)); run(60000); }
  tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
  const db = palm.databases.find(d => d.name === 'MemoDB');
  check('memo saved', !!db && db.records.length === 1, db && db.records.length);
  check('no unimplemented traps (incl. $A31D)', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
  check('no errors', palm.errorLog.length === 0 && !cpu.error, JSON.stringify(palm.errorLog.map(e => e.detail)));
}
console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
