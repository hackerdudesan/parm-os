'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc', 'testapp/Hanoi.prc', 'testapp/Froggy.prc', 'testapp/Galax.prc', 'testapp/MiniGolf.prc', 'testapp/PalmMJC.prc', 'testapp/NapalmRacing.prc', 'testapp/PacTrial.prc', 'testapp/PalmLife.prc', 'testapp/GundamFortune.prc', 'testapp/Pool.prc', 'testapp/Lemmings.prc');
/*
 * §4-68: J-DOC Reader searched databases forever on a phone with
 * many databases installed. Two defects in DmGetNextDatabaseByType-
 * Creator ($A078) combined:
 *
 *   1. newSearch is a Boolean: its value byte is the HIGH byte of
 *      the word slot (byte arguments are pushed as single bytes and
 *      the 68k stack keeps the slot word-sized), and the low byte is
 *      caller residue. The handler tested the WHOLE word, so every
 *      continuation call with nonzero residue (J-DOC Reader passes
 *      0x0120 first, 0x0050 to continue) was mistaken for a new
 *      search and the scan restarted at the first match forever --
 *      millions of calls, always returning the first DOC.
 *   2. The end-of-scan error was a generic 0x0205. J-DOC Reader's
 *      scan loop terminates only on 0x0207 (measured in its code1:
 *      cmpi.w #$207, d0 after the trap), so even a correct
 *      enumeration never ended the loop.
 *
 * Pinned here with the phone-like condition from the report: every
 * user-supplied .prc installed, the four PIM databases present, two
 * DOC databases and a game data database -- and again without the
 * PIM databases. After the first-run welcome alert is dismissed,
 * the DOC scan must take a handful of $A078 calls (3 matches + 1
 * exhaustion), reach the main form (1000), and stay settled.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
const { virtualRun } = require('./vclock.js');
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const D = path.join(BASE, 'bundleApp') + '/';
const T = path.join(BASE, 'testapp') + '/';
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const REAL = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const USER = ['Hanoi.prc', 'Froggy.prc', 'Galax.prc', 'MiniGolf.prc', 'PalmMJC.prc',
  'NapalmRacing.prc', 'PacTrial.prc', 'PalmLife.prc', 'GundamFortune.prc', 'Pool.prc', 'Lemmings.prc'];
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
function docBytes() { const b = new Uint8Array(64); b[1] = 1; for (let i = 2; i < 64; i++) b[i] = 65 + (i % 26); return b; }

function boot(withPim, label) {
  const installed = [new Uint8Array(fs.readFileSync(T + '../bundleApp/Launcher.prc')),
    ...REAL.map(f => new Uint8Array(fs.readFileSync(D + f))),
    ...USER.map(f => new Uint8Array(fs.readFileSync(T + f)))];
  const dbs = [];
  if (withPim) dbs.push(
    { name: 'DatebookDB', creator: 'date', type: 'DATA', records: [] },
    { name: 'AddressDB', creator: 'addr', type: 'DATA', records: [] },
    { name: 'ToDoDB', creator: 'todo', type: 'DATA', records: [] },
    { name: 'MemoDB', creator: 'memo', type: 'DATA', records: [] });
  dbs.push(
    { name: 'SampleDoc', creator: 'REAd', type: 'TEXt', records: [{ data: b64(docBytes()) }, { data: b64(docBytes()) }] },
    { name: 'AnotherDoc', creator: 'REAd', type: 'TEXt', records: [{ data: b64(docBytes()) }] },
    { name: 'LEMM_game_buffer', creator: 'LEMM', type: 'DATA', records: [{ data: b64(new Uint8Array(128)) }] });
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.importDataDbs(JSON.parse(JSON.stringify({ v: 1, dbs })));
  let total78 = 0;
  const orig78 = palm.traps[0xA078];
  palm.traps[0xA078] = (os) => { total78++; return orig78(os); };
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(T + 'JDocReader.prc')),
    { systemBytes, installedApps: installed });
  const PEN = 0xFF0000;
  const run = virtualRun(cpu, palm, { base: 0 });
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y, hold, after) { setPen(x, y, true); run(hold || 150000); setPen(x, y, false); run(after || 3000000); }
  run(30000000);
  check(label + ': first-run welcome alert (1100) is shown', !!palm.alert && palm.alert.id === 1100,
    palm.alert ? 'alert ' + palm.alert.id : 'none');
  if (palm.alert) { const b = palm.alert.buttons[0]; tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 150000, 10000000); }
  check(label + ': DOC scan terminates (bounded $A078 calls)', total78 > 0 && total78 <= 20, total78 + ' calls');
  check(label + ': reaches the main form (1000)', !!palm.activeForm && palm.activeForm.id === 1000,
    palm.activeForm ? 'form ' + palm.activeForm.id : 'none');
  const settled = total78;
  run(60000000);
  check(label + ': scan stays settled (no further $A078 calls)', total78 === settled, total78 + ' calls');
  check(label + ': still on the main form', !!palm.activeForm && palm.activeForm.id === 1000);
  check(label + ': no unimplemented traps', palm.trapLog.length === 0,
    palm.trapLog.map(t => trapName(t.trap)).join(','));
  check(label + ': errorLog empty', !palm.errorLog || palm.errorLog.length === 0);
  check(label + ': no CPU error', !cpu.error, cpu.error || '');
}

boot(true, 'phone-like set (PIM DBs present)');
boot(false, 'no PIM databases');

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
