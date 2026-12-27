'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * §4-57: Address Book list — the phone label letter ("W") was clipped
 * at the right edge of the list (user report 2026-11-27 22:28).
 *
 * Root cause: FntCharWidth (trap $A16A) takes a Char argument. In the
 * 68k Palm ABI a byte-sized argument sits in the HIGH byte of its
 * stack word slot (the same convention this emulator already uses for
 * FntSetFont, MemSet, DmSet, BmpCreate depth, WinSetForeColor...).
 * The handler read the LOW byte instead, so when Address Book measured
 * 'W' (pushed as 0x5700) it got the width of char 0 (or of whatever
 * garbage byte trailed in the low half — observed 0x5784), i.e. 5
 * instead of 8. The app right-aligns the label as x = 153 -
 * FntCharWidth(label), so the letter landed at x=148 instead of 145
 * and its right columns ran into the list cell's clip (~x153) and
 * were cut mid-glyph. The same wrong read made FntCharWidth('.')
 * return 5 instead of 2, which also threw off the app's phone
 * truncation ("..." budgeting) for long numbers.
 *
 * Ground truth: Cloudpilot + Palm OS 3.5 ROM (Palm Vx), AddressDB
 * built from app-generated records (drive-58 / gt58-list.json): the
 * three list rows match the reference framebuffer with 0 differing
 * pixels in the row bands after this fix.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, parsePrc } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const FB = 0xF00000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// ---------- unit: FntCharWidth reads the Char from the high byte ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.fontID = 0; // std font
  const SP = 0x3000;
  const widthOf = (word) => {
    cpu.a[7] = SP;
    cpu.w16(SP, word);
    palm.traps[0xA16A](palm);
    return cpu.d[0];
  };
  check("FntCharWidth('W' as 0x5700) = 8", widthOf(0x5700) === 8, widthOf(0x5700));
  check("FntCharWidth('W' as 0x5784, garbage low byte) = 8", widthOf(0x5784) === 8, widthOf(0x5784));
  check("FntCharWidth('.' as 0x2E00) = 2", widthOf(0x2E00) === 2, widthOf(0x2E00));
  check("FntCharWidth('7' as 0x3700) = 5", widthOf(0x3700) === 5, widthOf(0x3700));
}

// ---------- integration: Address list label lands at x=145, complete ----------
{
  const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
  const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
    'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
  const launcherBytes = new Uint8Array(fs.readFileSync(__dirname + '/../bundleApp/Launcher.prc'));
  const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + f)))];
  const byCreator = {};
  for (const b of installed) byCreator[parsePrc(b).creator] = b;
  const APPINFO = 'AA9VbmZpbGVkAAAAAAAAAAAAQnVzaW5lc3MAAAAAAAAAAFBlcnNvbmFsAAAAAAAAAABRdWlja0xpc3QAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAECAwQFBgcICQoLDA0ODw8AAAAAP///TGFzdCBuYW1lAAAAAAAAAEZpcnN0IG5hbWUAAAAAAABDb21wYW55AAAAAAAAAAAAV29yawAAAAAAAAAAAAAAAEhvbWUAAAAAAAAAAAAAAABGYXgAAAAAAAAAAAAAAAAAT3RoZXIAAAAAAAAAAAAAAEUtbWFpbAAAAAAAAAAAAABBZGRyZXNzAAAAAAAAAAAAQ2l0eQAAAAAAAAAAAAAAAFN0YXRlAAAAAAAAAAAAAABaaXAgQ29kZQAAAAAAAAAAQ291bnRyeQAAAAAAAAAAAFRpdGxlAAAAAAAAAAAAAABDdXN0b20gMQAAAAAAAAAAQ3VzdG9tIDIAAAAAAAAAAEN1c3RvbSAzAAAAAAAAAABDdXN0b20gNAAAAAAAAAAATm90ZQAAAAAAAAAAAAAAAE1haW4AAAAAAAAAAAAAAABQYWdlcgAAAAAAAAAAAAAATW9iaWxlAAAAAAAAAAAAABcAAAAAAA==';
  // APPINFO and the records below are bytes the app itself generated
  // (captured from an exportDataDbs snapshot of a UI-created database).
  const b64 = (hex) => Buffer.from(hex, 'hex').toString('base64');
  const seed = { v: 1, dbs: [{ name: 'AddressDB', creator: 'addr', type: 'DATA', appInfo: APPINFO,
    records: [
      { uniqueID: 101, attr: 0x40, data: b64('000432100000000b00557365720054657374003435000000') },
      { uniqueID: 102, attr: 0x40, data: b64('000432100000000b004c6f6e676e616d65004c6669727374003039303132333435363738393031323334353637383900') },
      { uniqueID: 103, attr: 0x40, data: b64('000432100000000b004e6f746564004e666972737400373737000000') },
    ] }], prefs: {} };
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  palm.importDataDbs(seed);
  const draws = [];
  const orig = palm.traps[0xA220];
  palm.traps[0xA220] = (os) => {
    let s = '';
    const len = os.a16(4);
    for (let i = 0; i < len; i++) s += String.fromCharCode(cpu.r8(os.a32(0) + i));
    draws.push({ s, x: os.a16(6), y: os.a16(8) });
    return orig(os);
  };
  launchApp(cpu, palm, byCreator['addr'], { systemBytes, installedApps: installed });
  const IDLE = new Set([0xA11D, 0xA0A9, 0xA1BF, 0xA1A0]);
  let steps = 0, sinceWork = 0, lastWork = -1;
  const workTotal = () => { let t = 0; for (const [w, c] of palm.callCounts) if (!IDLE.has(w)) t += c; return t; };
  while (steps < 60000000) {
    if (cpu.error || palm.appExited) break;
    for (let i = 0; i < 50000; i++) { cpu.step(); steps++; if (cpu.error || palm.appExited) break; }
    const w = workTotal();
    if (w === lastWork) { sinceWork += 50000; if (sinceWork >= 1000000) break; } else { lastWork = w; sinceWork = 0; }
  }
  const labels = draws.filter(d => d.s === 'W');
  check('three list rows draw the W label', labels.length === 3, JSON.stringify(labels));
  check('every W label is drawn at x=145 (hardware position)', labels.every(d => d.x === 145), JSON.stringify(labels.map(d => d.x)));
  const phone777 = draws.find(d => d.s === '777');
  check('short phone "777" starts at x=129 (right edge 143, as hardware)', !!phone777 && phone777.x === 129, phone777 && phone777.x);
  // The W glyph must be COMPLETE: its right stem inks x=151 in the row band.
  const inkAt = (x, y0, y1) => { for (let y = y0; y <= y1; y++) if (cpu.r8(FB + y * 160 + x) === 255) return true; return false; };
  check('W right stem present at x=151 (User row)', inkAt(151, 19, 27));
  check('W right stem present at x=151 (Noted row)', inkAt(151, 41, 49));
  check('no label ink beyond x=152', !inkAt(153, 19, 49) && !inkAt(154, 19, 49) && !inkAt(155, 19, 49));
  check('error log empty', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
