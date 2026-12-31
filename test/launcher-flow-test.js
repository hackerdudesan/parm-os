'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc', 'testapp/PiledCard.prc', 'testapp/STASOL_GRAY.PRC', 'testapp/PalmMJmono.prc', 'testapp/TapStepMusic.prc');
/*
 * Parm OS Launcher integrated flow test (2026-12-12, user order
 * "Launcher系もまとめて"): the six former Launcher tests are merged
 * into one file, run as sequential sections in one process. Every
 * check the former files pinned is kept verbatim, in this order:
 *  - launcher-test.js: Launcher integration: icon grid, tap launch, HOME return, scrolling (drag/rocker/scrollbar), long-press menu, Info, Delete App/Data, built-in delete protection. *  - launcher-about-menu-test.js: Launcher menu/command bar: standard form, about Launcher via menu and command-bar button, cbar broadcast. *  - launcher-event-chain-test.js: Event-loop order SysHandleEvent -> MenuHandleEvent -> app -> FrmDispatchEvent; grid does not repaint over sub-screens. *  - todo202-launcher-enum-cap-test.js: ToDo 202: >48 installed apps enumeration cap (cmpi), 128-entry table, asm68k rejects cmp to memory. *  - launcher-page-test.js: Page level: seeded user app launch/HOME, Delete App persistence in parmos.apps.v1 across reload. *  - launcher-delete-page-test.js: Page level: no PIM wipe menu; Delete Data removes MemoDB only, persists, Memo Pad recreates DB and memo survives reloads. *
 * todo202-launcher-enum-cap is included because it pins the
 * Launcher's own app-enumeration table (the same grid the other
 * sections drive), not a separate subsystem.
 *
 * One deliberate harness change vs the former files:
 * launcher-delete-page lacked the synthetic performance clock the
 * other page tests carry (ToDo 183/185), so every pump() ran the
 * full 400,000-step ceiling and that section alone took ~106 s of
 * the ~157 s former total. The clock is added here (assertions
 * unchanged), which is what lets the merged file fit the 180 s
 * regression timeout with room to spare.
 */

// ==================== former launcher-test.js ====================
async function sectionLauncher() {
/*
 * PARM OS 3.5 - Launcher integration test (2026-11-24, icon-grid
 * edition). The Launcher (.prc, creator 'NLCH', testapp/launcher.asm)
 * is the device entry point: it enumerates the installed apps through
 * DmGetNextDatabaseByTypeCreator + DmDatabaseInfo and draws a
 * scrollable 3-column icon grid (each app's 'tAIB' 1000 icon above its
 * name, like the real Palm launcher). Cells are 53 x 35, so 4 rows
 * are visible at once under the title. Interactions verified here:
 *   - tap launches the app (SysAppLaunch -> palm.launchRequest)
 *   - HOME returns to the Launcher (the harness plays the host role)
 *   - 12 apps fill exactly 4 rows: all visible, no scrolling
 *   - with 13 apps the grid scrolls: pen drag, rocker page keys and
 *     scrollbar taps all move it, and the last app stays reachable
 *   - long press (~0.5 s) opens the app menu; Info shows name /
 *     creator / type / version / size / resource count and Back and
 *     Cancel return to the grid
 *   - Delete App (with confirm) removes a user app and all its
 *     same-creator databases from the database list and records
 *     them in palm.deletedDatabases (the page glue drains that
 *     list to drop the app from parmos.apps.v1)
 *   - built-in apps (registered as embedded) cannot be deleted:
 *     the menu shows an explanatory note instead of a Delete App
 *     button
 *   - Delete Data (§4-81, with confirm) removes only the app's
 *     same-creator data databases -- the app itself stays. It works
 *     for built-in PIM apps too (Memo Pad -> MemoDB), which is how
 *     PIM data is wiped since the page-side wipe (§4-67) was
 *     removed; the owning app recreates an empty database on its
 *     next launch. An app with no data databases gets a notice.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc } = require('../prcloader.js');
const { saveFbPng } = require('./dump-png.js');

const REAL = path.join(__dirname, '../bundleApp');
const TESTAPP = path.join(__dirname, '../testapp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const USER_FILES = ['PiledCard.prc', 'AmidaDeGo.prc', 'STASOL_GRAY.PRC', 'PalmMJmono.prc', 'TapStepMusic.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(TESTAPP, '../bundleApp/Launcher.prc')));
const embedded = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
const userApps = USER_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(TESTAPP, f))));
const installed13 = [...embedded, ...userApps];
const byCreator = {};
for (const b of installed13) byCreator[parsePrc(b).creator] = b;

const PEN = 0xFF0000, BTN = 0xFF0006, FB = 0xF00000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

let cpu, palm, info, vrun;
function startApp(bytes, opts = {}) {
  cpu = new CPU68K();
  palm = new PalmOS(cpu);
  vrun = virtualRun(cpu, palm);
  info = launchApp(cpu, palm, bytes, { systemBytes, installedApps: embedded, ...opts });
}
function run(n) { vrun(n); }
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y) { setPen(x, y, true); run(300000); setPen(x, y, false); run(300000); }
function pressHome() { cpu.mem[BTN] = 1; run(300000); cpu.mem[BTN] = 0; run(300000); }
function dragUp() {
  setPen(80, 130, true); run(200000);
  for (let y = 115; y >= 85; y -= 15) { setPen(80, y, true); run(100000); }
  setPen(80, 85, false); run(300000);
}
// Hold the pen for 3M steps (~1.8 s of virtual time at the
// 10 ms/16384-step rate, past the ~0.5 s long-press threshold).
function longPress(x, y) { setPen(x, y, true); run(3000000); setPen(x, y, false); run(300000); }
function readStr(addr, max = 64) {
  let s = '';
  for (let i = 0; i < max; i++) { const c = cpu.r8(addr + i); if (!c) break; s += String.fromCharCode(c); }
  return s;
}
// The launcher keeps its table at fixed addresses (see launcher.asm):
// count $530A0, totalRows $530A2, topRow $530A8, entries $54000 (44 B).
function launcherNames() {
  const n = cpu.r16(0x530A0), out = [];
  for (let i = 0; i < n; i++) out.push(readStr(0x54000 + i * 44 + 12, 32));
  return out;
}
const topRow = () => cpu.r16(0x530A8);
const cellXY = (idx) => {
  const row = Math.floor(idx / 3) - topRow(), col = idx % 3;
  return [col * 53 + 26, 20 + row * 35 + 17];
};
function fbBits(x0, y0, x1, y1) {
  // Ink-pixel count, depth-aware since SS4-31 (the power-on mode
  // is 8bpp color now): a pixel counts when its value is not the
  // background 0 -- at 1bpp this is exactly the old set-bit count.
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (fbInkAt(x, y)) n++;
  }
  return n;
}
// Depth-aware ink test (any screen depth): a pixel paints when
// its framebuffer value is not the background value 0.
function fbInkAt(x, y) {
  const d = palm.screenDepth, rb = 160 * d / 8, ppb = 8 / d;
  const byte = cpu.mem[FB + y * rb + ((x * d) >> 3)];
  return ((byte >> (8 - d - (x % ppb) * d)) & ((1 << d) - 1)) !== 0;
}
// The fixed cell layout (user directives 2026-11-24/25): a
// cell is 53 x 35; the icon area is 32 x 21 at cellY+1 ..
// cellY+21 and the 11 rows under it (cellY+22 .. cellY+32)
// are the name's display area (the spare 3 rows of the cell
// are split 1 above the icon area, 2 below the name area).
// The name is drawn on the fixed line cellY+22 (its glyphs
// begin 2 rows into their box, so the name ink top is
// cellY+24) and truncated to at most 50 px wide. The
// scrollbar strip (x >= 152) is excluded from cell scans so
// its track cannot pollute a cell's measurements in the
// 13-app view.
function inkRowsIn(x0, y0, x1, y1) {
  const rows = [];
  for (let y = y0; y < y1; y++) {
    let ink = false;
    for (let x = x0; x < x1 && !ink; x++) ink = fbInkAt(x, y);
    if (ink) rows.push(y);
  }
  return rows;
}
// The name ink inside a cell's name area: scan starts at
// cellY+23 because an icon's artwork may legitimately reach
// cellY+22 (icons are drawn from cellY+1; e.g. Space Trader's
// glyph bottom row) -- that row belongs to the icon, not the
// name. Returns {top, width}.
function nameInk(cx, cy) {
  const x1 = Math.min(cx + 53, 152);
  let top = -1, minX = Infinity, maxX = -1;
  for (let y = cy + 23; y < cy + 33; y++) {
    for (let x = cx; x < x1; x++) {
      if (fbInkAt(x, y)) { if (top < 0) top = y; if (x < minX) minX = x; if (x > maxX) maxX = x; }
    }
  }
  return top < 0 ? null : { top, width: maxX - minX + 1 };
}
const cellOf = (idx) => [(idx % 3) * 53, 20 + (Math.floor(idx / 3) - topRow()) * 35];
const fourccStr = (v) => String.fromCharCode((v >>> 24) & 0xFF, (v >> 16) & 0xFF, (v >> 8) & 0xFF, v & 0xFF);
const EXPECTED = ['Address2', 'BigClock', 'Date2', 'DiddleBug', 'Memo2', 'Pyramid', 'Snakey', 'ToDo2']; // ToDo 508: sorted by display name (ASCII caseless) // §4-90: the Launcher displays each app's tAIN icon name when it has one (measured from the .prc resources); §4-93: bundled Datebook2/Address2 swapped to the user's 2026-11-28 uploads, whose tAIN names were Date2 / Adrs2 (MemoPad->Memo2, ToDoList->ToDo2 unchanged); §4-397 (ToDo 282): swapped again to the user's 2026-12-19 uploads, whose tAIN names are Address2 / Date2 / ToDo2 / Memo2; DiddleBug/BigClock have no tAIN and keep their database names

// --- 1: the Launcher boots and lists the 8 installed apps ---
startApp(launcherBytes);
run(3000000);
check('launcher boots without cpu error', !cpu.error, cpu.error || '');
check('launcher hits no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
const names = launcherNames();
check('launcher lists all 8 apps in display-name order (ToDo 508)', JSON.stringify(names) === JSON.stringify(EXPECTED), JSON.stringify(names));
check('launcher itself is not in the list', !names.includes('Launcher'));
check('icons are drawn (DiddleBug cell has bitmap pixels)', fbBits(57, 20, 103, 54) > 100, 'bits=' + fbBits(57, 20, 103, 54));
check('grid starts at y=20 (2 px margin under the separator line)', fbBits(0, 18, 152, 20) === 0, 'bits=' + fbBits(0, 18, 152, 20));
// Fixed layout (user directives 2026-11-24/25): every app --
// built-in or user-installed, one enumerate/draw path -- is
// drawn at the same place: icon in the 32 x 21 area at
// cellY+1 .. cellY+21, name on the fixed line cellY+22 inside
// the 11-row name area under it, truncated to 50 px. (Earlier
// revisions measured each icon's artwork bottom to place the
// name; the user replaced that with this hard-coded layout:
// the 32x32 icons carry their artwork in the top ~21 rows and
// the 11 rows below are the name's area.)
check('fixed layout: every icon paints in the 21-row icon area', (() => {
  for (let idx = 0; idx < 8; idx++) {
    const [cx, cy] = cellOf(idx);
    if (inkRowsIn(cx, cy + 1, Math.min(cx + 53, 152), cy + 22).length === 0) return false;
  }
  return true;
})());
check('fixed layout: every name sits on the fixed line (ink top = cellY+24)', (() => {
  for (let idx = 0; idx < 8; idx++) {
    const [cx, cy] = cellOf(idx);
    const n = nameInk(cx, cy);
    if (!n || n.top !== cy + 24) return false;
  }
  return true;
})(), 'tops=' + Array.from({ length: 8 }, (_, i) => { const [cx, cy] = cellOf(i); const n = nameInk(cx, cy); return n ? n.top - cy : 'none'; }).join(','));
check('fixed layout: no name spills below the 11-row name area', (() => {
  for (let idx = 0; idx < 8; idx++) {
    const [cx, cy] = cellOf(idx);
    if (inkRowsIn(cx, cy + 33, Math.min(cx + 53, 152), cy + 35).length !== 0) return false;
  }
  return true;
})());
check('fixed layout: every name is at most 50 px wide', (() => {
  for (let idx = 0; idx < 8; idx++) {
    const [cx, cy] = cellOf(idx);
    const n = nameInk(cx, cy);
    if (!n || n.width > 50) return false;
  }
  return true;
})(), 'widths=' + Array.from({ length: 8 }, (_, i) => { const [cx, cy] = cellOf(i); const n = nameInk(cx, cy); return n ? n.width : 'none'; }).join(','));
saveFbPng(cpu, path.join(__dirname, 'shots/launcher.png'), 2);

// --- 2: tap "Memo Pad" (idx 4) -> launch request ---
tap(...cellXY(4));
check('launcher exited after the tap', palm.appExited === true);
check('launch request names Memo Pad', !!palm.launchRequest && fourccStr(palm.launchRequest.creator) === 'memo',
  palm.launchRequest ? fourccStr(palm.launchRequest.creator) : 'no request');

// --- 3: the environment performs the switch ---
startApp(byCreator['memo']);
run(8000000);
check('Memo Pad boots to its list form', !!palm.activeForm && palm.activeForm.id === 1000,
  'form=' + (palm.activeForm && palm.activeForm.id));
check('Memo Pad hits no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));

// --- 4: HOME stops Memo Pad with no launch request ---
pressHome();
check('Memo Pad exited on HOME', palm.appExited === true);
check('HOME leaves no launch request', palm.launchRequest === null);

// --- 5: back at the Launcher, tap "To Do List" (idx 7) ---
startApp(launcherBytes);
run(3000000);
check('launcher lists the 8 apps again after HOME', JSON.stringify(launcherNames()) === JSON.stringify(EXPECTED));
tap(...cellXY(7));
check('launch request names To Do List', !!palm.launchRequest && fourccStr(palm.launchRequest.creator) === 'todo',
  palm.launchRequest ? fourccStr(palm.launchRequest.creator) : 'no request');
startApp(byCreator['todo']);
run(8000000);
check('To Do List boots to its list form', !!palm.activeForm && palm.activeForm.id === 1000,
  'form=' + (palm.activeForm && palm.activeForm.id));
check('To Do List hits no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));

// --- 6: 13 apps -- scrolling by rocker, drag and scrollbar ---
startApp(launcherBytes, { installedApps: installed13 });
run(3000000);
check('13 apps listed over 5 rows', cpu.r16(0x530A0) === 13 && cpu.r16(0x530A2) === 5,
  'count=' + cpu.r16(0x530A0) + ' rows=' + cpu.r16(0x530A2));
check('scrollbar track is drawn', fbBits(152, 20, 160, 160) > 30, 'bits=' + fbBits(152, 20, 160, 160));
palm.queueKey(0x0C); run(300000); // pageDown rocker key
check('rocker pageDown scrolls to the bottom (clamped)', topRow() === 1, 'topRow=' + topRow());
palm.queueKey(0x0B); run(300000); // pageUp rocker key
check('rocker pageUp scrolls back to the top', topRow() === 0, 'topRow=' + topRow());
dragUp();
check('pen drag scrolls one row', topRow() === 1, 'topRow=' + topRow());
tap(155, 25); // scrollbar track above the thumb: page up
check('scrollbar tap above thumb pages up', topRow() === 0, 'topRow=' + topRow());
tap(155, 150); // scrollbar track below the thumb: page down
check('scrollbar tap below thumb pages down (clamped)', topRow() === 1, 'topRow=' + topRow());
// User-added apps are drawn by the same fixed layout, in
// display-name order (ToDo 508; topRow is 1 here): PiledCard
// (idx 7, cell x=53, y=55), TapStepMusic (idx 11, cell
// x=106, y=90) and Snakey (idx 9, cell x=0, y=90) all show
// their names on the fixed line inside the name area.
check('user app name on the fixed line (PiledCard)', !!nameInk(53, 55) && nameInk(53, 55).top === 55 + 24,
  'top=' + (nameInk(53, 55) ? nameInk(53, 55).top : 'none'));
check('user app name on the fixed line (TapStepMusic)', !!nameInk(106, 90) && nameInk(106, 90).top === 90 + 24,
  'top=' + (nameInk(106, 90) ? nameInk(106, 90).top : 'none'));
check('user app name on the fixed line (Snakey)', !!nameInk(0, 90) && nameInk(0, 90).top === 90 + 24,
  'top=' + (nameInk(0, 90) ? nameInk(0, 90).top : 'none'));
tap(...cellXY(11)); // TapStepMusic
check('TapStepMusic launches from its sorted cell', !!palm.launchRequest && fourccStr(palm.launchRequest.creator) === 'TSMU',
  palm.launchRequest ? fourccStr(palm.launchRequest.creator) : 'no request');
check('no unimplemented traps during scroll tests', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));

// --- 7: long press -> menu -> Info -> Back -> Cancel ---
startApp(launcherBytes);
run(3000000);
longPress(...cellXY(4)); // Memo Pad
check('long press opens the menu (buttons drawn)', fbBits(28, 40, 132, 112) > 150, 'bits=' + fbBits(28, 40, 132, 112));
check('menu selected Memo Pad', cpu.r16(0x530AA) === 4, 'sel=' + cpu.r16(0x530AA));
tap(80, 50); // Info
check('info screen shows the six info lines', fbBits(0, 28, 160, 108) > 300, 'bits=' + fbBits(0, 28, 160, 108));
saveFbPng(cpu, path.join(__dirname, 'shots/launcher-info.png'), 2);
// ToDo 171: infoDraw fell through into infoRedraw, so the info
// screen erased/redrew forever and never reached EvtGetEvent
// (the old checks above passed on the flickering screen). The
// framebuffer must be stable while idling on the info screen,
// and Back must actually leave it.
const fbHash = () => { let h = 0; for (let i = 0; i < 160 * 160; i++) h = (Math.imul(h, 31) + cpu.mem[0xF00000 + i]) >>> 0; return h; };
run(1000000);
const infoHash = fbHash();
run(2000000);
check('info screen is stable while idle (ToDo 171)', fbHash() === infoHash && infoHash !== 0,
  'hash=' + infoHash.toString(16) + ' -> ' + fbHash().toString(16));
tap(80, 146); // Back -> menu
check('Back returns to the menu', fbBits(28, 40, 132, 112) > 150 && fbHash() !== infoHash,
  'bits=' + fbBits(28, 40, 132, 112));
tap(80, 116); // Cancel -> grid
check('Cancel returns to the grid with all apps', JSON.stringify(launcherNames()) === JSON.stringify(EXPECTED)
  && fbBits(4, 20, 50, 54) > 100);
check('no unimplemented traps in menu/info flow', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error in menu/info flow', !cpu.error, cpu.error || '');

// --- 8: long press -> Delete App (with confirm) removes a user app ---
startApp(launcherBytes, { installedApps: installed13 });
run(3000000);
dragUp(); // scroll one row
longPress(...cellXY(7)); // PiledCard (idx 7 in name order)
tap(80, 68); // Delete App -> confirm screen
check('confirm screen is shown', fbBits(14, 96, 146, 120) > 100, 'bits=' + fbBits(14, 96, 146, 120));
tap(44, 108); // confirm Delete
run(500000);
check('app count drops to 12 after delete', cpu.r16(0x530A0) === 12, 'count=' + cpu.r16(0x530A0));
check('PiledCard is gone from the list', !launcherNames().includes('PiledCard'), JSON.stringify(launcherNames()));
check('PiledCard database is deleted', !palm.databases.some(d => d.creator === 0x50494C44));
check('deletion is recorded for the page glue', palm.deletedDatabases.some(d => d.type === 'appl' && d.creator === 'PILD'),
  JSON.stringify(palm.deletedDatabases));
check('no unimplemented traps in delete flow', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));

// --- 9: built-in apps cannot be deleted ---
startApp(launcherBytes, { installedApps: installed13, embeddedApps: embedded });
run(3000000);
check('embedded apps carry the read-only attribute', (() => {
  const attrs = [];
  for (let i = 0; i < cpu.r16(0x530A0); i++) attrs.push(cpu.r16(0x54000 + i * 44 + 8));
  const names13 = launcherNames(); // ToDo 508: name order mixes built-in and user apps
  return names13.every((nm, i) => EXPECTED.includes(nm) === ((attrs[i] & 2) !== 0));
})(), 'attrs=' + Array.from({ length: 13 }, (_, i) => cpu.r16(0x54000 + i * 44 + 8)).join(','));
longPress(...cellXY(5)); // Memo Pad (built-in, idx 5 in name order)
check('built-in menu shows the note instead of Delete App', fbBits(28, 58, 132, 84) > 40, 'bits=' + fbBits(28, 58, 132, 84));
tap(80, 68); // the note area: must not delete anything
check('tapping the note area deletes nothing', palm.deletedDatabases.length === 0
  && palm.databases.some(d => d.creator === 0x6D656D6F));
tap(80, 116); // Cancel
check('grid intact after built-in menu', cpu.r16(0x530A0) === 13 && JSON.stringify(launcherNames().filter(nm => EXPECTED.includes(nm))) === JSON.stringify(EXPECTED));
check('no unimplemented traps in built-in flow', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error anywhere', !cpu.error, cpu.error || '');

// --- 10: the fixed layout is depth-independent ---
// On device the launcher can be showing at a grayscale depth
// (the device default is 8bpp color since SS4-31). The layout is hard-coded --
// icon in the 32 x 21 area at cellY+1, name on the fixed line
// cellY+22 -- with no measurement of any kind, so the
// positions cannot depend on the depth. (An earlier
// framebuffer-scan layout silently fell back to per-icon
// positions at non-1bpp depths and came out uneven on
// device.) Switch depth the way WinScreenMode SetToDefaults
// / Set would, force a full redraw, and re-measure with a
// depth-aware reader (ink = value != 0).
function fbVal(x, y) {
  const d = palm.screenDepth, rb = 160 * d / 8, ppb = 8 / d;
  const byte = cpu.mem[FB + y * rb + ((x * d) >> 3)];
  return (byte >> (8 - d - (x % ppb) * d)) & ((1 << d) - 1);
}
function fbInk(x0, y0, x1, y1) {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (fbVal(x, y) !== 0) n++;
  return n;
}
function allFixedOk() {
  for (let idx = 0; idx < 8; idx++) {
    const [cx, cy] = cellOf(idx);
    const n = nameInk(cx, cy);
    if (!n || n.top !== cy + 24 || n.width > 50) return false;
    if (inkRowsIn(cx, cy + 33, Math.min(cx + 53, 152), cy + 35).length !== 0) return false;
    if (inkRowsIn(cx, cy + 1, Math.min(cx + 53, 152), cy + 22).length === 0) return false;
  }
  return true;
}
for (const d of [2, 4]) {
  startApp(launcherBytes);
  run(3000000);
  palm._setScreenMode(d, false); // what the WinScreenMode Set/SetToDefaults traps call
  palm.queueKey(0x0C); run(300000); // pageDown: full redraw at the new depth
  palm.queueKey(0x0B); run(300000); // pageUp: back to the top page
  check('depth ' + d + 'bpp: launcher is running at that depth', palm.screenDepth === d, 'depth=' + palm.screenDepth);
  check('depth ' + d + 'bpp: icons are drawn (DiddleBug cell)', fbInk(57, 22, 103, 54) > 100, 'ink=' + fbInk(57, 22, 103, 54));
  check('depth ' + d + 'bpp: all 8 apps keep the fixed layout', allFixedOk());
  check('depth ' + d + 'bpp: no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
  check('depth ' + d + 'bpp: no cpu error', !cpu.error, cpu.error || '');
}

// --- 11: a long app name is truncated to 50 px when drawn ---
// A DiddleBug clone whose database name is 31 characters (the
// header's full name field): the entry table keeps the full
// name, but drawName drops trailing characters until
// FntCharsWidth fits in 50 px. DiddleBug is the base because it
// has no tAIN resource (§4-90), so the database name is what the
// entry keeps; Snakey's tAIN ("Snakey") would replace it.
const LONG_NAME = 'ABCDEFGHIJKLMNOPQRSTUVWXYZABCDE';
const longNameBytes = new Uint8Array(fs.readFileSync(path.join(REAL, '../testapp/real/DiddleBug.prc')));
for (let i = 0; i < 32; i++) longNameBytes[i] = i < LONG_NAME.length ? LONG_NAME.charCodeAt(i) : 0;
startApp(launcherBytes, { installedApps: [...embedded, longNameBytes] });
run(3000000);
check('long-named app is listed with its full name', launcherNames()[0] === LONG_NAME,
  JSON.stringify(launcherNames()[0])); // ToDo 508: 'ABC...' sorts first
palm.queueKey(0x0C); run(300000); // pageDown: 9 apps are exactly 3 rows, nowhere to scroll
check('long-named app is visible without scrolling', topRow() === 0, 'topRow=' + topRow());
const longInk = nameInk(0, 20);
check('long name is drawn on the fixed line, truncated to <= 50 px',
  !!longInk && longInk.top === 20 + 24 && longInk.width <= 50,
  longInk ? 'top=' + longInk.top + ' width=' + longInk.width : 'no name ink');
check('no unimplemented traps in long-name flow', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error in long-name flow', !cpu.error, cpu.error || '');

// --- 12: 12 apps -- 4 rows of 35 px fill the screen (user
// proposal 2026-11-25): everything is visible at once under
// the title, with no scrollbar and no scrolling, and the
// bottom-row apps launch by tap. Verified at the 8bpp
// power-on default (SS4-31) and at an explicit 2bpp.
const installed12 = [...embedded, ...userApps.slice(0, 4)];
function all12FixedOk() {
  for (let idx = 0; idx < 12; idx++) {
    const [cx, cy] = cellOf(idx);
    if (inkRowsIn(cx, cy + 1, Math.min(cx + 53, 152), cy + 22).length === 0) return false;
    const n = nameInk(cx, cy);
    // §4-90: the name ink top is cy+24 for ASCII names; PalmMJmono's
    // tAIN is a Shift-JIS byte string ("Palm" + two kanji) whose
    // Latin-1 glyph renderings ink 1 px higher (cy+23). The drawing
    // origin (the fixed name line) is the same; only the glyphs differ.
    if (!n || (n.top !== cy + 24 && n.top !== cy + 23) || n.width > 50) return false;
    if (inkRowsIn(cx, cy + 33, Math.min(cx + 53, 152), cy + 35).length !== 0) return false;
  }
  return true;
}
startApp(launcherBytes, { installedApps: installed12 });
run(3000000);
check('12 apps listed over exactly 4 rows', cpu.r16(0x530A0) === 12 && cpu.r16(0x530A2) === 4,
  'count=' + cpu.r16(0x530A0) + ' rows=' + cpu.r16(0x530A2));
check('title remains above the 4-row grid', fbBits(0, 0, 152, 17) > 20, 'bits=' + fbBits(0, 0, 152, 17));
// (The strip x >= 152 can carry centered-name ink from the
// right column, so probe the track's own edges instead: its
// bottom edge row y=159 and its right edge column x=158,
// which no icon or name can reach.)
check('no scrollbar is drawn for exactly 4 rows', fbBits(152, 159, 160, 160) === 0 && fbBits(158, 20, 159, 160) === 0,
  'bottom=' + fbBits(152, 159, 160, 160) + ' right=' + fbBits(158, 20, 159, 160));
palm.queueKey(0x0C); run(300000); // pageDown: a full 4-row grid cannot scroll
check('pageDown cannot scroll a full 4-row grid', topRow() === 0, 'topRow=' + topRow());
check('all 12 apps sit at the fixed positions (8bpp power-on default)', all12FixedOk());
saveFbPng(cpu, path.join(__dirname, 'shots/launcher-4rows.png'), 2);
palm._setScreenMode(2, false); // explicit 2bpp
palm.queueKey(0x0C); run(300000); // force a full redraw at 2bpp
palm.queueKey(0x0B); run(300000);
check('depth 2bpp: launcher is running at that depth', palm.screenDepth === 2, 'depth=' + palm.screenDepth);
check('all 12 apps sit at the fixed positions (2bpp)', all12FixedOk());
tap(...cellXY(10)); // STASOL (Star Soldier), bottom row
check('bottom-row app launches without scrolling', !!palm.launchRequest
  && fourccStr(palm.launchRequest.creator) === 'HUSS',
  palm.launchRequest ? fourccStr(palm.launchRequest.creator) : 'no request');
check('no unimplemented traps in 12-app flow', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error in 12-app flow', !cpu.error, cpu.error || '');

// --- 11: Delete Data on a built-in PIM app removes only its data ---
// (§4-81: the per-app replacement for the removed §4-67 page wipe.
// The data databases are seeded JS-side into the running instance;
// the whole deletion path -- long press, menu, confirm,
// DmDeleteDatabase -- runs in the real Launcher.)
startApp(launcherBytes, { installedApps: installed13, embeddedApps: embedded });
run(3000000);
palm._createDb('MemoDB', 0x6D656D6F, 0x64617461, false);     // 'memo' / 'data'
palm._createDb('MemoPlusDB', 0x6D656D6F, 0x64617461, false); // second same-creator data DB
palm._createDb('OtherDB', 0x7A7A7A7A, 0x64617461, false);    // 'zzzz': must survive
longPress(...cellXY(5)); // Memo Pad (built-in, idx 5 in name order)
tap(80, 92); // Delete Data -> confirm screen
check('data confirm screen is shown', fbBits(14, 96, 146, 120) > 100, 'bits=' + fbBits(14, 96, 146, 120));
tap(44, 108); // confirm Delete
run(500000);
check('both memo data databases are deleted',
  !palm.databases.some(d => d.name === 'MemoDB') && !palm.databases.some(d => d.name === 'MemoPlusDB'));
check('the Memo Pad app itself stays', palm.databases.some(d => d.creator === 0x6D656D6F && d.prc));
check('an unrelated database is untouched', palm.databases.some(d => d.name === 'OtherDB'));
check('deletions recorded as data (not appl) for the page glue',
  palm.deletedDatabases.filter(d => d.creator === 'memo').length === 2
  && palm.deletedDatabases.every(d => d.type === 'data'),
  JSON.stringify(palm.deletedDatabases));
check('grid still lists all 13 apps', cpu.r16(0x530A0) === 13 && launcherNames().includes('Memo2')); // §4-90: MemoPad's tAIN display name
check('no unimplemented traps in data-delete flow', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
// The owning app recreates an empty database on its next launch:
// export what the page would persist, seed a fresh Memo Pad
// instance with it, and boot.
const seedAfterDelete = palm.exportDataDbs();
startApp(byCreator['memo']);
palm.importDataDbs(seedAfterDelete);
run(8000000);
check('Memo Pad boots after its data was deleted', !!palm.activeForm && palm.activeForm.id === 1000,
  'form=' + (palm.activeForm && palm.activeForm.id));
const freshMemoDb = palm.databases.find(d => d.name === 'MemoDB');
check('Memo Pad recreated a fresh empty MemoDB', !!freshMemoDb && freshMemoDb.records.length === 0,
  freshMemoDb ? 'records=' + freshMemoDb.records.length : 'no MemoDB');
check('no unimplemented traps in recreate flow', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));

// --- 12: Delete Data on a user app; the no-data notice ---
startApp(launcherBytes, { installedApps: installed13, embeddedApps: embedded });
run(3000000);
palm._createDb('PiledData', 0x50494C44, 0x64617461, false); // 'PILD' / 'data'
dragUp(); // scroll one row
longPress(...cellXY(7)); // PiledCard (idx 7 in name order)
tap(80, 92); // Delete Data -> confirm screen
tap(44, 108); // confirm Delete
run(500000);
check('user app data database is deleted', !palm.databases.some(d => d.name === 'PiledData'));
check('the user app itself stays listed', cpu.r16(0x530A0) === 13 && launcherNames().includes('PiledCard')
  && palm.databases.some(d => d.creator === 0x50494C44 && d.prc));
check('only the data deletion was recorded',
  palm.deletedDatabases.length === 1 && palm.deletedDatabases[0].type === 'data' && palm.deletedDatabases[0].creator === 'PILD',
  JSON.stringify(palm.deletedDatabases));
const delsBeforeNotice = palm.deletedDatabases.length;
longPress(...cellXY(9)); // Snakey (idx 9 in name order): no data databases in this instance
tap(80, 92); // Delete Data -> notice (nothing to delete)
check('no-data notice is shown', fbBits(0, 55, 160, 82) > 20 && fbBits(52, 96, 108, 112) > 20,
  'text=' + fbBits(0, 55, 160, 82) + ' btn=' + fbBits(52, 96, 108, 112));
tap(80, 104); // OK -> back to the menu
check('OK returns to the menu', fbBits(28, 40, 132, 112) > 150, 'bits=' + fbBits(28, 40, 132, 112));
tap(80, 116); // Cancel -> grid
check('nothing was deleted through the notice flow', palm.deletedDatabases.length === delsBeforeNotice);
check('no unimplemented traps in user data-delete flow', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error anywhere (§4-81 flows)', !cpu.error, cpu.error || '');

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
return failures;

}

// ==================== former launcher-about-menu-test.js ====================
async function sectionAboutMenu() {
/*
 * §4-212 (ToDo 142): the Launcher's own menu and command bar.
 * §4-215 (ToDo 145): the Launcher screen is a standard form like
 * the PIM apps' (tFRM 1000, title object "Launcher", menuRscId
 * 1000), loaded via FrmGotoForm -> frmLoadEvent -> FrmInitForm /
 * FrmSetActiveForm / FrmSetEventHandler.
 *
 * Official basis (Palm OS SDK Reference, Document 3003-002):
 * the form's menuRscId names the MBAR 1000 menu bar
 * (Launcher > about Launcher, item 1000); MenuHandleEvent(NULL,
 * ...) drives the pull-down and queues menuEvent with the item
 * ID at event+8. On menuCmdBarOpenEvent the Launcher adds a
 * BarInfoBitmap (10037) button at the left end
 * (menuCmdBarOnLeft, ToDo 191: like the PIM apps' buttons) with MenuCmdBarAddButton (result type
 * menuCmdBarResultMenuItem, result 1000) and passes the event
 * to FrmDispatchEvent, whose default handling broadcasts
 * sysNotifyMenuCmdBarOpenEvent ('cbar', so resident utilities
 * such as DA Launcher add their icon, ToDo 194) and displays
 * the bar; tapping it queues the same menuEvent.
 * Either path shows FrmAlert(1000): "Launcher 1.0 2026".
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const launcherBytes = new Uint8Array(
    fs.readFileSync(path.join(__dirname, '../bundleApp/Launcher.prc')));
  launchApp(cpu, palm, launcherBytes, {
    systemBytes: new Uint8Array(
      fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))),
    installedApps: [launcherBytes],
  });
  const s = {
    cpu, palm,
    run: virtualRun(cpu, palm),
    tap(x, y) {
      cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      this.run(300000);
      cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      this.run(300000);
    },
    tapAlertOk() {
      const b = palm.alert && palm.alert.buttons[0];
      if (b) this.tap(b.x + (b.w >> 1), b.y + (b.h >> 1));
      this.run(300000);
    },
  };
  s.run(3000000);
  return s;
}

function checkAbout(s, label) {
  const a = s.palm.alert;
  check(label + ': about dialog is up', !!a && a.id === 1000,
    a ? 'id=' + a.id : 'no alert');
  if (!a) return;
  check(label + ': dialog title is about Launcher',
    a.title === 'about Launcher', JSON.stringify(a.title));
  check(label + ': dialog shows Launcher 1.0 2026',
    JSON.stringify(a.lines) === JSON.stringify(['Launcher 1.0 2026']),
    JSON.stringify(a.lines));
  check(label + ': one OK button',
    a.buttons.length === 1 && a.buttons[0].label === 'OK',
    JSON.stringify(a.buttons));
  s.tapAlertOk();
  check(label + ': OK dismisses the dialog', !s.palm.alert);
}

// ---- menu bar: MENU button -> Launcher > about Launcher ----
{
  const s = boot();
  check('launcher boots without cpu error', !s.cpu.error, s.cpu.error || '');
  const form = s.palm.activeForm;
  check('standard form 1000 is active (title object, menuRscId 1000, handler set)',
    !!form && form.id === 1000 && form.menuID === 1000 && !!form.handler &&
    form.objects.length === 1 && form.objects[0].type === 9 &&
    form.objects[0].text === 'Launcher' && form.drawn === true,
    form && JSON.stringify({ id: form.id, menuID: form.menuID,
      handler: !!form.handler, drawn: form.drawn,
      objects: form.objects.map(o => [o.type, o.text]) }));
  const cm = s.palm._currentMenu();
  check('menu bar is Launcher > about Launcher (item 1000)',
    !!cm && cm.id === 1000 && cm.bar.pulldowns.length === 1 &&
    cm.bar.pulldowns[0].title === 'Launcher' &&
    cm.bar.pulldowns[0].items.length === 1 &&
    cm.bar.pulldowns[0].items[0].id === 1000 &&
    cm.bar.pulldowns[0].items[0].text === 'about Launcher',
    cm && JSON.stringify(cm.bar.pulldowns));
  s.palm.pressMenuButton();
  s.run(300000);
  check('MENU button opens the pull-down', !!s.palm.menuUI && s.palm.menuUI.open === 0);
  if (s.palm.menuUI) {
    const ui = s.palm.menuUI;
    s.tap(ui.pull.x + 12, ui.pull.y + 1 + 5); // the about Launcher item
    s.run(300000);
  }
  checkAbout(s, 'menu');
  check('no unimplemented traps in menu flow', s.palm.trapLog.length === 0,
    JSON.stringify(s.palm.trapLog.slice(0, 3)));
  check('no errors logged in menu flow', s.palm.errorLog.length === 0,
    JSON.stringify(s.palm.errorLog));
}

// ---- title tap drops the pull-down (standard form, §4-95);
// ---- item shows the dialog ----
{
  const s = boot();
  s.tap(20, 5); // the "Launcher" title
  check('title tap drops the pull-down', !!s.palm.menuUI && s.palm.menuUI.open === 0);
  if (s.palm.menuUI) {
    const ui = s.palm.menuUI;
    s.tap(ui.pull.x + 12, ui.pull.y + 1 + 5);
    s.run(300000);
  }
  checkAbout(s, 'title menu');
  check('no errors logged in title flow', s.palm.errorLog.length === 0,
    JSON.stringify(s.palm.errorLog));
}

// ---- command bar: CMD -> about button -> same dialog ----
{
  const s = boot();
  s.palm.pressCommandButton();
  s.run(1000000);
  const bar = s.palm.cmdBar;
  check('CMD displays the command bar', !!bar && bar.displayed === true);
  check('about button added at the left (info bitmap, menu-item result)',
    !!bar && !!bar.buttons[7] && bar.buttons[7].name === 'about Launcher' &&
    bar.buttons[7].bitmapId === 10037 && bar.buttons[7].resultType === 2 &&
    bar.buttons[7].result === 1000 && !bar.buttons[0],
    bar && JSON.stringify(bar.buttons.map(b => b && b.name)));
  s.tap(10, 152); // leftmost slot
  // The selected command is shown for ~0.5 s, the strip is
  // restored, and only then it executes (ToDo 223); run past
  // the feedback period before checking for the dialog.
  s.run(1000000);
  checkAbout(s, 'command bar');
  check('no unimplemented traps in command-bar flow', s.palm.trapLog.length === 0,
    JSON.stringify(s.palm.trapLog.slice(0, 3)));
  check('no errors logged in command-bar flow', s.palm.errorLog.length === 0,
    JSON.stringify(s.palm.errorLog));
  check('no cpu error anywhere', !s.cpu.error, s.cpu.error || '');
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
return failures;

}

// ==================== former launcher-event-chain-test.js ====================
async function sectionEventChain() {
/*
 * §4-267 (audit after ToDo 194): does the Parm Launcher handle
 * anything itself that belongs to the OS default processing?
 *
 * Findings fixed here:
 *  - menuDispatch intercepted frmLoadEvent / menuCmdBarOpenEvent /
 *    menuEvent ahead of SysHandleEvent and MenuHandleEvent. The
 *    documented event-loop order (Palm OS SDK Reference, Document
 *    3003-002, Event Loop) is SysHandleEvent -> MenuHandleEvent
 *    -> application handling -> FrmDispatchEvent.
 *  - The form handler painted the icon grid on every
 *    frmOpenEvent / frmUpdateEvent, including while a custom
 *    sub-screen (long-press menu, info, confirm, notices) was up
 *    over the form. An frmUpdateEvent queued by the OS when a
 *    dialog/DA above the sub-screen closes (FrmReturnToForm /
 *    exposed-form redraw) repainted the grid over the sub-screen
 *    while its loop was still answering taps (invisible buttons).
 *    The handler now paints only while the grid is the current
 *    screen (screen mode at $53A7C).
 *
 * Audited and left as-is: the sub-screens are custom-drawn (not
 * forms) with penDown button hits; draw()'s full-screen erase is
 * the app painting its grid background (a plain form draw does
 * not blank the window, §4-175); exitApp's FrmCloseAllForms on
 * appStopEvent is the documented stop path; winEnter/winExit,
 * frmClose, menuOpen/menuClose and key/pen events all pass
 * through FrmDispatchEvent's default handling.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const PEN = 0xFF0000, FB = 0xF00000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  // Virtual clock: wall-clock timed waits flaked under parallel
  // regression load twice (solo ALL PASS both times); advance
  // virtual time with steps so long-press/tap timing is exact.
  const launcher = new Uint8Array(
    fs.readFileSync(path.join(__dirname, '../bundleApp/Launcher.prc')));
  const memo = new Uint8Array(
    fs.readFileSync(path.join(__dirname, '../bundleApp/MemoPad.prc')));
  launchApp(cpu, palm, launcher, {
    systemBytes: new Uint8Array(
      fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))),
    installedApps: [launcher, memo],
  });
  const s = {
    cpu, palm,
    run: virtualRun(cpu, palm, { base: 0 }),
    setPen(x, y, d) { cpu.mem[PEN] = d ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); },
    tap(x, y) { s.setPen(x, y, true); s.run(600000); s.setPen(x, y, false); s.run(600000); },
    // 2M steps ≈ 1.2 s of virtual time, past the 0.5 s threshold.
    longPress(x, y) { s.setPen(x, y, true); s.run(2000000); s.setPen(x, y, false); s.run(600000); },
    hash() {
      let h = 0;
      for (let i = 0; i < 160 * 160; i++) h = (h * 31 + cpu.mem[FB + i]) >>> 0;
      return h;
    },
  };
  s.run(3000000);
  return s;
}

const s = boot();
check('launcher boots to the grid', cpu16(s) === 1 && !s.cpu.error,
  'apps=' + cpu16(s) + ' err=' + s.cpu.error);
function cpu16(s) { return s.cpu.r16(0x530A0); }
const gridHash = s.hash();

// frmUpdate on the grid redraws the grid.
s.palm._queueEvent(26, { formID: 1000, updateCode: 0xFFFF });
s.run(1000000);
check('frmUpdate on the grid redraws the grid', s.hash() === gridHash);

// Long-press menu (custom sub-screen) survives an frmUpdate.
s.longPress(26, 37);
const menuHash = s.hash();
check('long press opens the app menu', menuHash !== gridHash &&
  s.cpu.r16(0x530AA) === 0, 'sel=' + s.cpu.r16(0x530AA));
s.palm._queueEvent(26, { formID: 1000, updateCode: 0xFFFF });
s.run(1000000);
check('frmUpdate does not paint the grid over the sub-screen',
  s.hash() === menuHash);
// The sub-screen loop is still the one answering taps: Cancel
// (28,108,104,16) returns to the grid.
s.tap(80, 116);
check('Cancel still returns to the grid', s.hash() === gridHash);

// Info sub-screen likewise.
s.longPress(26, 37);
s.tap(80, 44); // Info button (28,36,104,16)
const infoHash = s.hash();
check('Info screen is up', infoHash !== gridHash && infoHash !== menuHash);
s.palm._queueEvent(26, { formID: 1000, updateCode: 0xFFFF });
s.run(1000000);
check('frmUpdate does not paint over the Info screen',
  s.hash() === infoHash);
s.tap(80, 146); // Back (52,138,56,16)
check('Back returns to the menu', s.hash() === menuHash);
s.tap(80, 116); // Cancel
check('grid restored after Info round trip', s.hash() === gridHash);

// Event chain order: menu bar and command bar still work after
// SysHandleEvent/MenuHandleEvent moved ahead of app handling.
s.palm.pressCommandButton();
s.run(1000000);
const bar = s.palm.cmdBar;
check('command bar still gains the info button at the left end',
  !!bar && bar.displayed === true && !!bar.buttons[7] &&
  bar.buttons[7].bitmapId === 10037,
  JSON.stringify(bar && bar.buttons.map(b => b && b.bitmapId)));
s.tap(10, 152);
s.run(300000);
check('info button still shows the about dialog',
  !!s.palm.alert && s.palm.alert.id === 1000);
if (s.palm.alert) {
  const b = s.palm.alert.buttons[0];
  s.tap(b.x + (b.w >> 1), b.y + (b.h >> 1));
  s.run(300000);
}
check('about OK dismisses and grid is intact',
  !s.palm.alert && s.hash() === gridHash);
check('no errors or unimplemented traps',
  s.palm.errorLog.length === 0 && s.palm.trapLog.length === 0 && !s.cpu.error,
  JSON.stringify(s.palm.errorLog));

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
return failures;

}

// ==================== former todo202-launcher-enum-cap-test.js ====================
async function sectionEnumCap() {
/*
 * ToDo 202: Bejeweled! "Application error ... error code -1" in
 * multi-app monkey runs.
 *
 * Mechanism (measured, seed 0xda17d003 replay): the Launcher's
 * entry table holds 48 apps (launcher.asm fixed RAM map, entries
 * $53100, 48 x 44 B ending at $53940), but the capacity check was
 * written `cmp.w #48, $530A0` -- not a 68000 form (CMP is
 * <ea>,Dn; the immediate-to-memory form is CMPI). asm68k assumed
 * the destination was a register and silently assembled it as
 * `cmp.w d2, #48` (register field from parseInt("530A0") & 7),
 * so the cap never fired. With more than 48 installed 'appl'
 * databases the enumeration overflowed the table into the
 * scratch cells above it, including the icon open-ref cell
 * $53A30: a tAIN name copy overwrote the stored DmOpenRef, the
 * matching DmCloseDatabase closed a garbage ref, and that app's
 * database stayed open. At the next app switch Parm's
 * carried-open-resource-db conversion (§4-217) made the leaked
 * open resident, so leaked databases accumulated across visits
 * and joined the DmGetResource chain. Bejeweled's Tbmp probes
 * then succeeded with foreign bitmaps (measured: Tbmp/2400 <-
 * Amida De Go, Tbmp/2401 <- Filez, Tbmp/2405 <- MegaLauncher)
 * instead of missing, and the game quit with its internal-error
 * alert, error code -1. Solo / few-app runs never overflow the
 * table, which is why it only appeared in multi-app state.
 *
 * Fix: launcher.asm uses cmpi.w for both capacity checks (the
 * enumeration cap and the delete-list cap at $539F0, same bug),
 * the entry table moves to $54000 with room for 128 apps (clear
 * of every scratch cell, so apps past the old 48 stay reachable
 * instead of being cut off), and asm68k rejects a cmp/cmpa whose
 * destination is not a register instead of silently
 * mis-assembling it.
 *
 * This suite pins: with 60 synthetic installed apps the Launcher
 * lists all 60 and leaves no database open besides itself; with
 * 140 it stops at the 128-entry capacity, again leaking no open
 * database; and asm68k throws on the invalid form while
 * accepting cmpi.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { wrapPrc } = require('./../testapp/make-prc.js');
const { assemble } = require('../asm68k.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// asm68k must refuse the invalid form, not mis-assemble it.
let threw = false;
try {
  assemble('.org $100000\ncmp.w #48, $530A0\n');
} catch (e) { threw = true; }
check('asm68k rejects cmp.w #imm, <memory>', threw);
let cmpiOk = true;
try {
  assemble('.org $100000\ncmpi.w #48, $530A0\n');
} catch (e) { cmpiOk = false; }
check('asm68k accepts cmpi.w #imm, <memory>', cmpiOk);

// Synthetic apps, each carrying a tAIN 1000 icon name so the
// enumeration takes the open/find/lock/copy/close path.
const SYS = fs.readFileSync(
  path.join(__dirname, '../bundleApp/System.prc'));
const LAUNCHER = fs.readFileSync(
  path.join(__dirname, '../bundleApp/Launcher.prc'));
function drive(nDummies) {
  const dummies = [];
  for (let i = 0; i < nDummies; i++) {
    const name = 'Dummy' + String(i).padStart(3, '0');
    const creator = 'D' + String(i).padStart(3, '0');
    dummies.push(wrapPrc(name, creator, [
      { type: 'code', id: 0, data: new Uint8Array(8) },
      { type: 'code', id: 1, data: new Uint8Array([0x4E, 0x75]) },
      { type: 'tAIN', id: 1000,
        data: Buffer.from(name + '\0', 'ascii') },
    ]));
  }
  const installed = [LAUNCHER, ...dummies];
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  let vnow = 0;
  palm.nowFn = () => vnow;
  palm._setScreenMode(8, true);
  launchApp(cpu, palm, LAUNCHER, {
    systemBytes: SYS, installedApps: installed,
    embeddedApps: installed,
  });
  for (let i = 0; i < 20000000 && !cpu.error && !palm.appExited; i++) {
    cpu.step();
    if ((i & 16383) === 0) vnow += 10;
  }
  const open = [...palm.openDbs]
    .filter(([ref, db]) => ref !== db.enumRef)
    .map(([, db]) => db.name);
  return { cpu, palm, count: cpu.r16(0x530A0), open };
}

const d60 = drive(60);
check('60 apps: launcher reaches its form',
  !!d60.palm.activeForm && d60.palm.activeForm.id === 1000,
  'form=' + (d60.palm.activeForm && d60.palm.activeForm.id));
check('60 apps: all listed (past the old 48-entry table)',
  d60.count === 60, 'count=' + d60.count);
check('60 apps: no enumerated database is left open',
  d60.open.length === 1 && d60.open[0] === 'Launcher',
  'open=' + d60.open.join(','));

const d140 = drive(140);
check('140 apps: enumeration stops at the 128-entry capacity',
  d140.count === 128, 'count=' + d140.count);
check('140 apps: no enumerated database is left open',
  d140.open.length === 1 && d140.open[0] === 'Launcher',
  'open=' + d140.open.join(','));

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
return failures;

}

// ==================== former launcher-page-test.js ====================
async function sectionLauncherPage() {
/*
 * Page-level test for the icon-grid Launcher's delete persistence.
 * Loads the BUILT index.html into a vm context with a DOM stub and a
 * Map-backed localStorage (same harness shape as errlog-page-test),
 * with one user app (PiledCard) pre-seeded in parmos.apps.v1:
 *   1. Boot: the Launcher auto-starts; after a pen-drag scroll the
 *      seeded app is reachable and a tap launches it; HOME returns.
 *   2. Long press on the app -> menu -> Delete -> confirm: the app
 *      disappears AND parmos.apps.v1 no longer contains it (the
 *      page glue drains palm.deletedDatabases via applyDbDeletions).
 *   3. Reload (fresh context, same storage): the deleted app does
 *      not come back -- the same grid cell now holds the next app.
 */
const fs = require('fs');
const vm = require('vm');
const BASE = __dirname + '/../';
const html = fs.readFileSync(BASE + 'index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// ---------- DOM / browser stubs (mirrors errlog-page-test) ----------
class El {
  constructor(tag, id) {
    this.tagName = (tag || 'div').toUpperCase();
    this.id = id || '';
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.textContent = '';
    this.className = '';
    this.value = '';
    this.files = null;
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c) => { classes.has(c) ? classes.delete(c) : classes.add(c); },
      contains: (c) => classes.has(c),
    };
  }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  removeEventListener() {}
  fire(t, ev) { ev = ev || {}; ev.preventDefault = ev.preventDefault || (() => {}); ev.stopPropagation = ev.stopPropagation || (() => {}); ev.target = this; (this.listeners[t] || []).slice().forEach(fn => fn(ev)); }
  click() { this.fire('click'); }
  appendChild(c) { this.children.push(c); return c; }
  set innerHTML(v) { if (v === '') this.children = []; this._html = v; }
  get innerHTML() { return this._html || ''; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 160, height: 160 }; }
  setPointerCapture() {}
  getContext() {
    if (!this._ctx) {
      const self = this;
      this._ctx = {
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (img) => { self._lastImage = img; },
      };
    }
    return this._ctx;
  }
}

function makePage(storage) {
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install'); mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-reset-address');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')]; mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
  const prcFile = mk('input', 'prc-file');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  const sandbox = {
    // Synthetic performance clock (2026-12-10, ToDo 183/185):
    // without one, cpu.run ignores the page's 25 ms frame budget
    // and every pump() runs the full 400,000-step ceiling, making
    // frames take hundreds of ms of wall time under parallel load
    // -- long-press/drag timing then misfires and seeded-app taps
    // miss. Advancing 1 ms per now() call runs a deterministic
    // 25 blocks x 512 steps per frame (the budget path a real
    // browser takes); assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(),
    atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn) => 0,
    requestAnimationFrame: (fn) => { rafCb = fn; },
    addEventListener: () => {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  const pumpWall = (ms) => { pump(Math.ceil(ms / 2.5)); }; // ~400 frames/s of ticks
  const fireInterval = (ms) => { intervals.filter(i => i.ms === ms).forEach(i => i.fn()); };
  return { byId, canvas, kb, pump, pumpWall, fireInterval, prcFile };
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map,
  };
}

// Canvas pointer helpers: the stub rect is 160x160 at (0,0), so the
// client coordinates are the LCD coordinates.
function penDown(page, x, y) { page.canvas.fire('pointerdown', { clientX: x, clientY: y }); }
function penMove(page, x, y) { page.canvas.fire('pointermove', { clientX: x, clientY: y }); }
function penUp(page, x, y) { page.canvas.fire('pointerup', { clientX: x, clientY: y }); }
function tapAt(page, x, y) { penDown(page, x, y); page.pump(3); penUp(page, x, y); page.pump(5); }
function dragScroll(page) {
  // Keep the wall-clock time between penDown and the first penMove
  // well under the launcher's 0.5 s long-press threshold: pump only
  // one frame per step (under heavy parallel load a frame can take
  // hundreds of ms, and a slow "drag" would open the long-press menu
  // instead of scrolling).
  penDown(page, 80, 130); page.pump(1);
  for (let y = 115; y >= 40; y -= 15) { penMove(page, 80, y); page.pump(1); }
  penUp(page, 80, 40); page.pump(5);
}
function longPressAt(page, x, y) {
  penDown(page, x, y);
  page.pumpWall(1000); // the launcher's long press is ~0.5 s of ticks
  penUp(page, x, y);
  page.pump(5);
}
const status = (page) => page.byId['app-status'].textContent;

return await (async () => {
  const storage = makeStorage();
  const piled = fs.readFileSync(BASE + 'testapp/PiledCard.prc');
  storage.setItem('parmos.apps.v1', JSON.stringify({
    v: 1,
    apps: [{ name: 'PiledCard', creator: 'PILD', b64: piled.toString('base64') }],
  }));
  require('./downloaded-pim-seed').seedDownloadedPim(storage); // ToDo 604

  // ---------- page 1: boot, launch the seeded app, delete it ----------
  let page = makePage(storage);
  page.pump(40);
  check('boot: Launcher auto-started', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  // §4-222 (ToDo 152): HOME while the Launcher itself is in front
  // must not strand the device on a stopped Launcher (appStopEvent
  // with no launch request and no relaunch). The user reported the
  // halted Launcher with final event appStopEvent.
  page.byId['btn-home'].fire('pointerdown');
  page.byId['btn-home'].fire('pointerup');
  page.pump(40);
  check('HOME in the Launcher leaves it running', status(page).startsWith('アプリ: Launcher')
    && status(page).includes('状態: 実行中'), status(page).split('\n').slice(0, 4).join(' / '));
  dragScroll(page); // PiledCard is entry 4 (row 1): everything fits on screen, so this drag is clamped to a no-op
  tapAt(page, 79, 72); // PiledCard cell (row 1, col 1) — entry 4 in display-name order (ToDo 508)
  page.pump(20);
  check('seeded user app launches from the grid', status(page).startsWith('アプリ: PiledCard'), status(page).split('\n')[0]);
  page.byId['btn-home'].fire('pointerdown');
  page.pump(20);
  check('HOME returns to the Launcher', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);

  dragScroll(page);
  longPressAt(page, 79, 72); // PiledCard menu
  tapAt(page, 80, 74); // Delete -> confirm screen
  tapAt(page, 44, 108); // confirm Delete
  page.pump(20);
  const appsRaw = storage.getItem('parmos.apps.v1');
  check('deleted app removed from parmos.apps.v1', !!appsRaw && !appsRaw.includes('PILD'), (appsRaw || 'null').slice(0, 80));
  check('still in the Launcher after delete', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);

  // ---------- page 2: reload -- the app must not come back ----------
  page = makePage(storage);
  page.pump(40);
  check('reload: Launcher auto-started', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  dragScroll(page);
  tapAt(page, 79, 72); // the cell that used to hold PiledCard (row 1, col 1)
  page.pump(20);
  check('deleted app does not resurrect after reload', !status(page).includes('PiledCard'), status(page).split('\n')[0]);

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  return failures;
})().catch(e => { console.error('HARNESS ERROR', e); throw e; });

}

// ==================== former launcher-delete-page-test.js ====================
async function sectionDeletePage() {
/*
 * Page-level test for §4-81: database deletion moved into the
 * Launcher, and the §4-67 page-side PIM wipe was removed.
 *
 * The ⋯ menu's "PIMデータベースを削除" item is gone. Instead, the
 * Launcher's long-press menu offers "Delete Data" for every app --
 * including the built-in PIM apps -- which deletes that app's
 * same-creator data databases through DmDeleteDatabase while the
 * app itself stays. The deletion rides the normal persistence
 * path (the in-device store is what exportDataDbs snapshots), so
 * it survives reloads without any page-side snapshot surgery, and
 * the owning app recreates an empty database on its next launch.
 *
 * Scenario (all through the real page, black-box like the other
 * page tests -- the page script is an IIFE, so state is observed
 * through the DOM, the canvas and localStorage):
 *   1. The built page carries no wipe menu item any more.
 *   2. Seeded snapshot (MemoDB with a memo + another app's DB):
 *      long-press Memo Pad in the Launcher, Delete Data, confirm.
 *      After the autosave flush the snapshot has no MemoDB; the
 *      other app's DB is untouched.
 *   3. Reloaded page: Memo Pad creates a fresh empty MemoDB; a
 *      new memo can be created and persists across another reload.
 */
const fs = require('fs');
const vm = require('vm');
const BASE = __dirname + '/../';
const html = fs.readFileSync(BASE + 'index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// ---------- DOM / browser stubs (mirrors pim-wipe-page-test) ----------
class El {
  constructor(tag, id) {
    this.tagName = (tag || 'div').toUpperCase();
    this.id = id || '';
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.textContent = '';
    this.className = '';
    this.value = '';
    this.files = null;
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c) => { classes.has(c) ? classes.delete(c) : classes.add(c); },
      contains: (c) => classes.has(c),
    };
  }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  removeEventListener() {}
  fire(t, ev) { ev = ev || {}; ev.preventDefault = ev.preventDefault || (() => {}); ev.stopPropagation = ev.stopPropagation || (() => {}); ev.target = this; (this.listeners[t] || []).slice().forEach(fn => fn(ev)); }
  click() { this.fire('click'); }
  appendChild(c) { this.children.push(c); return c; }
  set innerHTML(v) { if (v === '') this.children = []; this._html = v; }
  get innerHTML() { return this._html || ''; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 160, height: 160 }; }
  setPointerCapture() {}
  getContext() {
    if (!this._ctx) {
      const self = this;
      this._ctx = {
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (img) => { self._lastImage = img; },
      };
    }
    return this._ctx;
  }
}

function makePage(storage) {
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install');
  mk('button', 'mi-backup');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')]; mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  const prcFile = mk('input', 'prc-file');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  const confirmCalls = [];
  let reloadCount = 0;
  const sandbox = {
    // Synthetic performance clock (as in launcher-page, ToDo 183/185):
    // without one every pump() runs the full step ceiling.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(), atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
    confirm: (msg) => { confirmCalls.push(String(msg)); return true; },
    location: { reload: () => { reloadCount++; } },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn) => 0,
    requestAnimationFrame: (fn) => { rafCb = fn; },
    addEventListener: () => {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  const fireInterval = (ms) => { intervals.filter(i => i.ms === ms).forEach(i => i.fn()); };
  const fireKey = (ch) => { (docListeners['keydown'] || []).slice().forEach(fn => fn({ key: ch, target: { tagName: 'BODY' }, preventDefault: () => {} })); };
  return { byId, canvas, kb, pump, fireInterval, fireKey, prcFile, confirmCalls, reloads: () => reloadCount };
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map,
  };
}

// ---------- seed: MemoDB with a memo + another app's DB ----------
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const fourccNum = (s) => String(((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0);
function strBytes(s) { const out = []; for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xFF); return out; }
function seedStorage() {
  const storage = makeStorage();
  const mkDb = (name, creator, records) => ({
    name, type: 'DATA', creator, resourceDb: false, appInfo: null, sortInfo: null,
    records: records.map((data, i) => ({ attr: 0, uniqueID: 50 + i, data: b64(data) })),
  });
  const dbs = [
    mkDb('MemoDB', 'memo', [strBytes('Old memo\0')]),
    mkDb('GameDB', 'GAME', [[7, 7, 7, 7]]),
  ];
  const prefs = {};
  prefs[fourccNum('GAME') + '/0'] = { version: 1, data: b64([4, 5, 6]) };
  storage.setItem('parmos.dbs.v1', JSON.stringify({ v: 1, dbs, prefs }));
  require('./downloaded-pim-seed').seedDownloadedPim(storage); // ToDo 604
  return storage;
}

// ---------- page driving helpers ----------
const status = (page) => page.byId['app-status'].textContent;
function pumpUntil(page, pred, max) {
  for (let i = 0; i < (max || 400); i++) { if (pred()) return true; page.pump(1); }
  return pred();
}
function tapAt(page, x, y, settle) {
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  page.pump(8);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  page.pump(settle || 30);
}
// The Launcher opens its menu after ~0.5 s of held pen (TimGetTicks
// is cycle-based and the timed waits track wall time), so hold the
// pen down while real time passes, pumping frames throughout.
function longPressAt(page, x, y) {
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  // 400 frames: TimGetTicks is cycle-based, so frames advance the
  // long-press threshold deterministically without wall time.
  page.pump(400);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  page.pump(30);
}
function pim(page, id) {
  page.byId[id].fire('pointerdown');
  page.byId[id].fire('pointerup');
}
function typeText(page, text) { for (const ch of text) { page.fireKey(ch); page.pump(4); } }
function goHomeAndFlush(page) {
  page.byId['btn-home'].fire('pointerdown'); // HOME is a pointer press, not a click
  page.byId['btn-home'].fire('pointerup');
  pumpUntil(page, () => status(page).startsWith('アプリ: Launcher'), 300);
  page.pump(10);
  page.fireInterval(700);
}
function inkIn(page, x0, y0, x1, y1) {
  const img = page.canvas._lastImage;
  if (!img) return 0;
  let ink = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * 160 + x) * 4;
    if (img.data[i] < 100 && img.data[i + 1] < 100 && img.data[i + 2] < 100) ink++;
  }
  return ink;
}
const snapDbs = (storage) => JSON.parse(storage.getItem('parmos.dbs.v1')).dbs;
const dbByName = (storage, name) => snapDbs(storage).find(d => d.name === name);
const recText = (db) => (db && db.records.length) ? Buffer.from(db.records[0].data, 'base64').toString('latin1') : '';

return await (async () => {
  // ---------- 1. the §4-67 wipe is gone from the built page ----------
  check('built page has no PIM wipe menu item', !html.includes('mi-wipe-pim') && !html.includes('PIMデータベースを削除'));
  check('built page has no wipe code path', !html.includes('PIM_WIPE_TARGETS') && !html.includes('wipePimDatabases'));

  // ---------- 2. delete MemoDB from the Launcher ----------
  const storage = seedStorage();
  const page1 = makePage(storage);
  page1.pump(40);
  check('page 1: Launcher running', status(page1).startsWith('アプリ: Launcher'), status(page1).split('\n')[0]);
  check('seeded MemoDB is in the snapshot', !!dbByName(storage, 'MemoDB'));
  // Memo2 is entry 3 in the Launcher grid (display-name order, ToDo 508;
  // DALauncher preinstalled 2026-12-24): cell center (26, 72).
  longPressAt(page1, 26, 72);
  check('long press opens the app menu (buttons drawn)', inkIn(page1, 28, 36, 132, 124) > 150,
    'ink=' + inkIn(page1, 28, 36, 132, 124));
  tapAt(page1, 80, 92); // Delete Data
  check('data-delete confirm screen is shown', inkIn(page1, 10, 40, 150, 120) > 100,
    'ink=' + inkIn(page1, 10, 40, 150, 120));
  check('nothing deleted before the confirm', !!dbByName(storage, 'MemoDB'));
  tapAt(page1, 44, 108); // confirm Delete
  page1.pump(20);
  page1.fireInterval(700); // autosave flush
  check('MemoDB is gone from the persisted snapshot', !dbByName(storage, 'MemoDB'),
    snapDbs(storage).map(d => d.name).join(','));
  check('the other app database survived', !!dbByName(storage, 'GameDB'));
  check('still on the Launcher afterwards', status(page1).startsWith('アプリ: Launcher'), status(page1).split('\n')[0]);
  check('confirm() is never used', page1.confirmCalls.length === 0);
  check('no page reload was needed', page1.reloads() === 0);

  // ---------- 3. reloaded page: Memo Pad recreates its database ----------
  const page2 = makePage(storage);
  page2.pump(40);
  check('page 2: Launcher running', status(page2).startsWith('アプリ: Launcher'), status(page2).split('\n')[0]);
  pim(page2, 'pim-memo');
  check('Memo Pad launches', pumpUntil(page2, () => status(page2).startsWith('アプリ: Memo'), 300), status(page2).split('\n')[0]);
  goHomeAndFlush(page2);
  const freshMemoDb = dbByName(storage, 'MemoDB');
  check('Memo Pad created a fresh empty MemoDB', !!freshMemoDb && freshMemoDb.records.length === 0,
    freshMemoDb ? 'records=' + freshMemoDb.records.length : 'no DB in snapshot');
  pim(page2, 'pim-memo');
  check('Memo Pad launches again', pumpUntil(page2, () => status(page2).startsWith('アプリ: Memo'), 300), status(page2).split('\n')[0]);
  tapAt(page2, 14, 153); // "New"
  page2.pump(20);
  // ToDo 651: e/s are hard-key assignments by default, so the
  // typed title avoids assigned letters (the stub fires keys at
  // BODY; a real editing field focuses the IME input instead).
  typeText(page2, 'Jumpin');
  tapAt(page2, 16, 153); // "Done"
  page2.pump(20);
  goHomeAndFlush(page2);
  const memoDb2 = dbByName(storage, 'MemoDB');
  check('the fresh MemoDB holds the new memo', !!memoDb2 && memoDb2.records.length === 1 && recText(memoDb2).includes('Jumpin'),
    memoDb2 ? 'records=' + memoDb2.records.length + ' text=' + recText(memoDb2).replace(/\0/g, '|') : 'no DB in snapshot');
  check('the other app database survived the whole flow', !!dbByName(storage, 'GameDB'));

  // ---------- 4. another reload: the new memo persists ----------
  const page3 = makePage(storage);
  page3.pump(40);
  pim(page3, 'pim-memo');
  check('page 3: Memo Pad launches', pumpUntil(page3, () => status(page3).startsWith('アプリ: Memo'), 300), status(page3).split('\n')[0]);
  goHomeAndFlush(page3);
  check('the memo survived the reload', recText(dbByName(storage, 'MemoDB')).includes('Jumpin'));

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  return failures;
})().catch(e => { console.error('ERROR', e); throw e; });

}

(async () => {
  let total = 0;
  const sections = [
    ['launcher-test.js', sectionLauncher],
    ['launcher-about-menu-test.js', sectionAboutMenu],
    ['launcher-event-chain-test.js', sectionEventChain],
    ['todo202-launcher-enum-cap-test.js', sectionEnumCap],
    ['launcher-page-test.js', sectionLauncherPage],
    ['launcher-delete-page-test.js', sectionDeletePage],
  ];
  const only = process.env.LAUNCHER_FLOW_ONLY;
  for (const [name, fn] of sections) {
    if (only && !name.includes(only)) continue;
    console.log('=== section: ' + name + ' ===');
    const t0 = Date.now();
    const f = await fn();
    console.log('=== ' + name + ': ' + (f === 0 ? 'ALL PASS' : f + ' FAILURES') +
      ' (' + ((Date.now() - t0) / 1000).toFixed(1) + 's) ===');
    total += f;
  }
  console.log(total === 0 ? 'ALL PASS' : total + ' FAILURES');
  process.exit(total === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
