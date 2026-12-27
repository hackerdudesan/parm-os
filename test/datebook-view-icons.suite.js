'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc', 'testapp/DatebookReference.prc');
// Parm OS ToDo 68 pin test (2026-12-02): Date Book's day-view
// view-switcher icons (Day/Week/Month/Agenda, graphical push buttons
// 1011-1014 referencing Tbmp 2000-2003) showed as one solid black
// square plus empty frames on the user's phone (v118 build).
//
// Finding (measured, not a Parm OS defect): the bundled replacement
// app Datebook2.prc (bundleApp/Datebook.prc since the §4-87/§4-93
// swaps to the user's own uploads) did not contain Tbmp 2000-2003
// at all -- its resource index held a single Tbmp (3000). The
// reference OS 3.5 Date Book (testapp/DatebookReference.prc, the
// fallback-exported rollback asset, sha256 fb828f19...) ships all
// four. With no bitmap resource anywhere in the chain, hardware
// draws exactly what Parm draws: the frame, the white fill, and --
// for the selected Day button -- the solid black selected block.
// Verified with tools/compare on 2026-12-02 (CloudpilotEmu + OS 3.5
// ROM, Palm Vx, 1bpp): Datebook2 launch frame is pixel-identical
// between Parm and the reference (diff 0 px, ink 3106 both), and so
// is the reference Date Book's (diff 0 px, ink 3138 both -- the +32
// is the glyphs). The two regression suspects are exonerated by
// measurement: section 4-117's xref relocation applies 0 entries to
// Datebook2 (its DATA 0 xref section is three zero counts), and the
// rendering is byte-identical on every build from v114 to v119.
// The icons disappeared when the bundled binary changed (v96/v102),
// not when the OS changed.
//
// Re-baselined at v120 (§4-122, ToDo 70): the user's rebuilt
// Datebook2 (sha256 c120d9f6...) DOES ship Tbmp 2000-2003, so the
// bundled half now pins the resources-present behaviour, same as
// the genuine half:
//  - resources present (rebuilt Datebook2 and genuine alike):
//    frames drawn, unselected icons render their glyphs, and the
//    selected icon keeps the glyph's white hole under inversion.
// If a future change breaks graphical-pushbutton bitmap drawing,
// both halves fail; if a future bundled Date Book loses the
// resources again, the Datebook2 half needs re-baselining (by
// design).
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, parsePrc } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(__dirname + '/../bundleApp/Launcher.prc'));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + '/' + f)))];
const FB = 0xF00000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

function boot(prcPath) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(prcPath)),
    { systemBytes, installedApps: installed });
  virtualRun(cpu, palm)(5000000);
  return { cpu, palm, px: (x, y) => cpu.r8(FB + y * 160 + x) };
}
function boundsInk(px, b) { // ink over the full bounds (frame ring is outside)
  let n = 0;
  for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (px(x, y) !== 0) n++; // ToDo 449: selected block is purple, count non-white
  return n;
}
function icons(palm) {
  const form = palm._formById(1000);
  if (!form) return null;
  return [1011, 1012, 1013, 1014].map(id => form.objects.find(o => o.id === id));
}

// ---- Case A: bundled Datebook2 (rebuilt, resources present) ----
{
  const bytes = new Uint8Array(fs.readFileSync(D + 'Datebook.prc'));
  const prc = parsePrc(bytes);
  check('A: rebuilt Datebook2 ships Tbmp 2000-2003 (ToDo 70)',
    [2000, 2001, 2002, 2003].every(id => !!prc.find('Tbmp', id)));
  check('A: parser sanity — Tbmp 3000 is present', !!prc.find('Tbmp', 3000));
  const { cpu, palm, px } = boot(D + 'Datebook.prc');
  check('A: boots to the day view (form 1000)', !!palm._formById(1000) && !cpu.error, String(cpu.error || ''));
  const ic = icons(palm);
  check('A: view-switcher controls reference bitmaps 2000-2003',
    !!ic && ic.every((o, k) => o && o.bitmapID === 2000 + k),
    ic ? ic.map(o => o && o.bitmapID).join(',') : 'none');
  // Frames: the shared frame ring's top row (y=147) is inked across all four.
  check('A: frames drawn for all four icons',
    ic.every(o => px(o.bounds.x + 4, o.bounds.y - 1) > 127 && px(o.bounds.x + 4, o.bounds.y + o.bounds.h) > 127));
  check('A: unselected icons render their glyphs',
    ic.slice(1).every(o => boundsInk(px, o.bounds) >= 3),
    ic.slice(1).map(o => boundsInk(px, o.bounds)).join(','));
  check('A: selected Day icon keeps the glyph hole on selected fill',
    boundsInk(px, ic[0].bounds) < ic[0].bounds.w * ic[0].bounds.h && boundsInk(px, ic[0].bounds) > 50,
    'ink=' + boundsInk(px, ic[0].bounds) + '/' + (ic[0].bounds.w * ic[0].bounds.h));
  check('A: zero unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
  check('A: app still running', !palm.appExited && !cpu.error, String(cpu.error || ''));
}

// ---- Case B: reference Date Book (resources present) ----
{
  const G = __dirname + '/../testapp/DatebookReference.prc';
  const prc = parsePrc(new Uint8Array(fs.readFileSync(G)));
  check('B: reference Date Book ships Tbmp 2000-2003',
    [2000, 2001, 2002, 2003].every(id => !!prc.find('Tbmp', id)));
  const { cpu, palm, px } = boot(G);
  check('B: boots to the day view (form 1000)', !!palm._formById(1000) && !cpu.error, String(cpu.error || ''));
  const ic = icons(palm);
  check('B: unselected icons render their glyphs (drawing path healthy)',
    !!ic && ic.slice(1).every(o => boundsInk(px, o.bounds) >= 3),
    ic ? ic.slice(1).map(o => boundsInk(px, o.bounds)).join(',') : 'none');
  check('B: selected Day icon keeps the glyph hole on selected fill',
    boundsInk(px, ic[0].bounds) < ic[0].bounds.w * ic[0].bounds.h && boundsInk(px, ic[0].bounds) > 50,
    'ink=' + boundsInk(px, ic[0].bounds) + '/' + (ic[0].bounds.w * ic[0].bounds.h));
  check('B: zero unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
  check('B: app still running', !palm.appExited && !cpu.error, String(cpu.error || ''));
}

console.log(fails === 0 ? 'DATEBOOK-VIEW-ICONS ALL PASS' : ('DATEBOOK-VIEW-ICONS FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
