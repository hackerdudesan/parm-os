'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * PARM OS 3.5 - sound-volume preferences test (ToDo 96).
 *
 * Amida de Go's character-select jingle never played: the app reads
 * PrefGetPreference(31) (prefGameSoundVolume) at startup and, when
 * the value is 0, never issues SndDoCmd at all. Parm's accessor
 * returned the default 0 for the three sound-volume choices.
 *
 * Documented prototypes (Palm OS Programmer's API Reference,
 * Preferences chapter; enum values per the SDK Preferences.h):
 *   UInt32 PrefGetPreference(SystemPreferencesChoice choice)
 *   void   PrefSetPreference(SystemPreferencesChoice choice,
 *                            UInt32 value)
 *   30 prefSysSoundVolume, 31 prefGameSoundVolume,
 *   32 prefAlarmSoundVolume. The Sound Manager chapter directs
 *   apps to pass these selectors to PrefGetPreference for the
 *   amplitude handed to SndDoCmd; the amplitude range is
 *   0..sndMaxAmp (64) and sndDefaultAmp = sndMaxAmp.
 *
 * What this suite pins:
 *  1. The factory defaults of choices 30/31/32 are 64 (audible),
 *     read through the real trap handler.
 *  2. PrefSetPreference stores values (clamped to 0..64) and
 *     PrefGetPreference returns them, per choice, independently.
 *  3. An explicit set to 0 reads back 0 (a deliberate mute is
 *     distinct from "never set").
 *  4. The values ride the existing sysprefs image: the exported
 *     78-byte image seeds a fresh OS instance with the same values
 *     (the page's parmos.sysprefs.v1 path), the image stays 78
 *     bytes, and a legacy image whose volume bytes are 0 (every
 *     image saved before this feature existed) still reads the
 *     default 64, not a mute.
 *  5. End to end with the bundled Amida de Go (Color): at the
 *     default volume, assigning a character on the character-
 *     select form issues the jingle as SndDoCmd tones
 *     800Hz/100ms -> 900Hz/50ms -> 1000Hz/150ms (measured with a
 *     trap-boundary probe: PrefGetPreference(31) is read once at
 *     startup, and each character-assignment tap on form 1000 is
 *     answered with that tone sequence at amp = the pref value);
 *     with the game volume set to 0 before launch it is NOT
 *     issued, while the game still reaches character select.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const D = path.join(__dirname, '../bundleApp/');
const T = path.join(__dirname, '../testapp/');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// ---------- direct trap accessors ----------
const SCRATCH = 0x2F0000;
function prefGet(cpu, palm, choice) {
  cpu.a[7] = SCRATCH;
  cpu.w8(SCRATCH, choice);
  palm.traps[0xA2D1](palm); // PrefGetPreference
  return cpu.d[0] >>> 0;
}
function prefSet(cpu, palm, choice, value) {
  cpu.a[7] = SCRATCH;
  cpu.w8(SCRATCH, choice);
  cpu.w32(SCRATCH + 2, value >>> 0);
  palm.traps[0xA2D2](palm); // PrefSetPreference
}
function freshOS() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  return { cpu, palm };
}

// ---------- 1-4: accessor behaviour ----------
{
  const { cpu, palm } = freshOS();
  check('factory defaults: sys/game/alarm volumes are 64 (sndDefaultAmp)',
    prefGet(cpu, palm, 30) === 64 && prefGet(cpu, palm, 31) === 64 && prefGet(cpu, palm, 32) === 64,
    [30, 31, 32].map(c => prefGet(cpu, palm, c)).join(','));
  prefSet(cpu, palm, 31, 7);
  check('set game volume 7 reads back 7, others stay 64',
    prefGet(cpu, palm, 31) === 7 && prefGet(cpu, palm, 30) === 64 && prefGet(cpu, palm, 32) === 64,
    [30, 31, 32].map(c => prefGet(cpu, palm, c)).join(','));
  prefSet(cpu, palm, 30, 20);
  prefSet(cpu, palm, 32, 1);
  check('each choice stores independently',
    prefGet(cpu, palm, 30) === 20 && prefGet(cpu, palm, 31) === 7 && prefGet(cpu, palm, 32) === 1,
    [30, 31, 32].map(c => prefGet(cpu, palm, c)).join(','));
  prefSet(cpu, palm, 31, 0);
  check('explicit game volume 0 reads back 0 (deliberate mute)',
    prefGet(cpu, palm, 31) === 0, 'got ' + prefGet(cpu, palm, 31));
  prefSet(cpu, palm, 30, 100);
  check('values above sndMaxAmp clamp to 64',
    prefGet(cpu, palm, 30) === 64, 'got ' + prefGet(cpu, palm, 30));

  // Persistence through the exported sysprefs image.
  const img = palm.sysPrefsBytes();
  check('sysprefs image is still 78 bytes', img.length === 78, 'len=' + img.length);
  const again = freshOS();
  again.palm.setSysPrefsBytes(img);
  check('volumes survive an OS re-creation via the sysprefs image',
    prefGet(again.cpu, again.palm, 30) === 64 && prefGet(again.cpu, again.palm, 31) === 0 && prefGet(again.cpu, again.palm, 32) === 1,
    [30, 31, 32].map(c => prefGet(again.cpu, again.palm, c)).join(','));
  check('other image fields untouched by the volume storage (language byte 10 = 6, country byte 2 = 13)',
    img[10] === 6 && img[2] === 13, 'b10=' + img[10] + ' b2=' + img[2]);

  // Legacy image: volume bytes never written (0) must read as the
  // default, not as a mute.
  const legacy = palm.sysPrefsBytes();
  legacy[11] = 0; legacy[12] = 0; legacy[13] = 0;
  const old = freshOS();
  old.palm.setSysPrefsBytes(legacy);
  check('legacy image (volume bytes 0 = never set) reads the default 64 on all three',
    prefGet(old.cpu, old.palm, 30) === 64 && prefGet(old.cpu, old.palm, 31) === 64 && prefGet(old.cpu, old.palm, 32) === 64,
    [30, 31, 32].map(c => prefGet(old.cpu, old.palm, c)).join(','));
}

// ---------- 5: Amida de Go end to end ----------
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(T + '../bundleApp/Launcher.prc'));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + f)))];
const PEN = 0xFF0000;

function driveAmida(muteGameVolume) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const events = [];
  palm.onSound = (ev) => events.push(Object.assign({}, ev));
  if (muteGameVolume) prefSet(cpu, palm, 31, 0);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(T + '../bundleApp/AmidaDeGoColor.prc')),
    { systemBytes, installedApps: installed });
  const run = virtualRun(cpu, palm);
  // Wait (in virtual time) until a form is active, instead of the
  // old fixed wall-clock sleeps between transitions.
  function runUntilForm(id) {
    for (let i = 0; i < 60 && !(palm.activeForm && palm.activeForm.id === id) && !cpu.error && !palm.appExited; i++) run(1500000);
  }
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y, hold, after) { setPen(x, y, true); run(hold || 150000); setPen(x, y, false); run(after || 3000000); }
  run(5000000);
  for (let i = 0; i < 2 && palm.alert; i++) {
    const b = palm.alert.buttons[0];
    tap(Math.floor(b.x + b.w / 2), Math.floor(b.y + b.h / 2), 150000, 4000000);
  }
  for (let i = 0; i < 30 && !(palm.activeForm && palm.activeForm.id === 1200); i++) run(1500000);
  const titleOk = !!(palm.activeForm && palm.activeForm.id === 1200);
  setPen(80, 151, true); run(400000); setPen(80, 151, false); run(3000000); // START
  runUntilForm(1300);
  const setupOk = !!(palm.activeForm && palm.activeForm.id === 1300);
  tap(79, 149, 200000, 3000000); // OK -> character select
  runUntilForm(1000);
  const charselOk = !!(palm.activeForm && palm.activeForm.id === 1000);
  run(3000000);
  tap(17, 110, 200000, 3000000); // assign the first character (bottom-row icon): the jingle answers this tap
  run(3000000);
  return { events, titleOk, setupOk, charselOk, cpuErr: cpu.error || '', exited: !!palm.appExited };
}

function jingleIndex(tones) {
  for (let i = 0; i + 2 < tones.length + 1 && i + 2 <= tones.length - 1; i++) {
    if (tones[i].freq === 800 && tones[i].durMs === 100 &&
        tones[i + 1].freq === 900 && tones[i + 1].durMs === 50 &&
        tones[i + 2].freq === 1000 && tones[i + 2].durMs === 150) return i;
  }
  return -1;
}

{
  const r = driveAmida(false);
  const tones = r.events.filter(e => e.kind === 'tone');
  check('Amida (default volume): title -> setup -> character select flow works',
    r.titleOk && r.setupOk && r.charselOk && !r.cpuErr && !r.exited,
    'title=' + r.titleOk + ' setup=' + r.setupOk + ' charsel=' + r.charselOk + ' err=' + r.cpuErr);
  check('Amida (default volume): character-select jingle issued (800/100 -> 900/50 -> 1000/150)',
    jingleIndex(tones) >= 0, 'tones=' + JSON.stringify(tones));
}
{
  const r = driveAmida(true);
  const tones = r.events.filter(e => e.kind === 'tone');
  check('Amida (game volume 0): flow still reaches character select',
    r.titleOk && r.setupOk && r.charselOk && !r.cpuErr && !r.exited,
    'title=' + r.titleOk + ' setup=' + r.setupOk + ' charsel=' + r.charselOk + ' err=' + r.cpuErr);
  check('Amida (game volume 0): the jingle is NOT issued (the gate works as on hardware)',
    jingleIndex(tones) === -1 && !tones.some(t => t.freq === 800),
    'tones=' + JSON.stringify(tones));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
