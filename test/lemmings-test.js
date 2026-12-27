'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc', 'testapp/Lemmings.prc');
/*
 * §4-66 / §4-69: Lemmings (ardiri demo, testapp/Lemmings.prc).
 *
 * §4-66 — seven traps the game calls, identified from the public trap
 * table (CoreTraps.h) and implemented from the public API semantics:
 *   MemSemaphoreReserve ($A03C) / MemSemaphoreRelease ($A03D):
 *     the storage-heap semaphore; single-tasked HLE -> always succeeds.
 *   DmDatabaseProtect ($A2EB): reference-counted deletion lock;
 *     DmDeleteDatabase refuses while the count is positive (the game
 *     protects its LEMM_game_buffer database at startup).
 *   CtlDrawControl ($A10D): redraw a visible control in place.
 *   FrmActiveState ($A33B): the trap behind the FrmSaveActiveState /
 *     FrmRestoreActiveState macros (22-byte opaque state block; ToDo 265).
 *   OEMDispatch ($A349): selector dispatch into a vendor OEM layer;
 *     this clean-room HLE has no OEM layer, so the call is accepted
 *     with errNone (the game probes selectors 0x0200-0x020F and only
 *     uses the results to gate HandEra-specific paths).
 *   WinPalette ($A39D): get/set the display palette of the current
 *     depth; the game installs its 16-color palette at startup.
 * Byte-sized arguments (Boolean / UInt8) sit in the HIGH byte of
 * their stack word slot; the unit checks below pass them that way.
 *
 * §4-69 — the briefing screen never appeared after PLAY: the game
 * form's nilEvent handler compares WinGetActiveWindow() with
 * FrmGetActiveForm() and idles unless they are equal. On hardware a
 * FormType begins with its WindowType, so activating a form makes
 * its window the active window and the two pointers match. The HLE
 * kept them apart (active window fell back to the display window),
 * so the handler bailed on every nilEvent: no briefing (form 2600),
 * no game tick. Fixed by following the active form with
 * activeWinPtr at every activation site (FrmSetActiveForm,
 * FrmGotoForm's return path, FrmDoDialog, dialog teardown,
 * FrmCloseAllForms, FrmDeleteForm).
 *
 * App flow pinned: boot -> license (1200) -> Accept -> menu (3100)
 * -> PLAY -> briefing (2600, "Lets Go!") -> tap -> game (3200)
 * running, with zero unimplemented traps and an empty error log.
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
const FCC = (s) => { let v = 0; for (const c of s) v = ((v << 8) | c.charCodeAt(0)) >>> 0; return v; };

// ================= unit checks (bare PalmOS, direct trap calls) =====
{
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

  for (const [trap, name] of [[0xA03C, 'MemSemaphoreReserve'], [0xA03D, 'MemSemaphoreRelease'],
    [0xA2EB, 'DmDatabaseProtect'], [0xA10D, 'CtlDrawControl'], [0xA33B, 'FrmActiveState'],
    [0xA349, 'OEMDispatch'], [0xA39D, 'WinPalette']])
    check(name + ' ($' + trap.toString(16).toUpperCase() + ') is registered', typeof palm.traps[trap] === 'function');

  // ---------- MemSemaphoreReserve / Release ----------
  check('MemSemaphoreReserve returns errNone', (call(0xA03C).d0 & 0xFFFF) === 0);
  check('MemSemaphoreRelease returns errNone', (call(0xA03D).d0 & 0xFFFF) === 0);

  // ---------- OEMDispatch ----------
  cpu.d[2] = 0x0201;
  check('OEMDispatch(selector 0x0201) returns errNone', (call(0xA349).d0 & 0xFFFF) === 0);
  cpu.d[2] = 0x020F;
  check('OEMDispatch(selector 0x020F) returns errNone', (call(0xA349).d0 & 0xFFFF) === 0);

  // ---------- DmDatabaseProtect ----------
  function writeStr(addr, s) { for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i)); cpu.w8(addr + s.length, 0); }
  writeStr(SCR, 'ProtectDB');
  let r = call(0xA041, both(w16(0, 0), w32(2, SCR), w32(6, FCC('TEST')), w32(10, FCC('DATA')), w16(14, 0)));
  check('DmCreateDatabase(record) ok', (r.d0 & 0xFFFF) === 0, r.d0);
  const pdb = palm.databases.find(d => d.name === 'ProtectDB');
  const prot = (on) => call(0xA2EB, both(w16(0, 0), w32(2, pdb.localId), w16(6, on ? 0x0100 : 0)));
  check('DmDatabaseProtect(true) ok', (prot(true).d0 & 0xFFFF) === 0);
  check('protectCount is 1', pdb.protectCount === 1, pdb.protectCount);
  prot(true);
  check('protectCount is 2 after a second protect', pdb.protectCount === 2, pdb.protectCount);
  r = call(0xA042, both(w16(0, 0), w32(2, pdb.localId)));
  check('DmDeleteDatabase refuses a protected database', (r.d0 & 0xFFFF) !== 0);
  check('protected database still present', palm.databases.includes(pdb));
  prot(false);
  check('protectCount back to 1', pdb.protectCount === 1, pdb.protectCount);
  prot(false); prot(false);
  check('protectCount floors at 0', pdb.protectCount === 0, pdb.protectCount);
  r = call(0xA042, both(w16(0, 0), w32(2, pdb.localId)));
  check('DmDeleteDatabase succeeds once unprotected', (r.d0 & 0xFFFF) === 0);
  check('database deleted', !palm.databases.includes(pdb));
  r = call(0xA2EB, both(w16(0, 0), w32(2, 0x77770000), w16(6, 0x0100)));
  check('DmDatabaseProtect on an unknown dbID fails', (r.d0 & 0xFFFF) !== 0);

  // ---------- WinPalette ----------
  const TAB = SCR + 0x100, TAB2 = SCR + 0x200;
  const entries = [[10, 20, 30], [40, 50, 60], [70, 80, 90], [100, 110, 120]];
  entries.forEach((rgb, i) => { cpu.w8(TAB + i * 4, i); cpu.w8(TAB + i * 4 + 1, rgb[0]); cpu.w8(TAB + i * 4 + 2, rgb[1]); cpu.w8(TAB + i * 4 + 3, rgb[2]); });
  r = call(0xA39D, both(w16(0, 0x0100), w16(2, 0), w16(4, 4), w32(6, TAB))); // op 1 = Set, in the high byte
  check('WinPalette(Set) returns errNone', (r.d0 & 0xFFFF) === 0);
  // §4-168: screenPaletteRGB is the DISPLAY-stage conversion — at 8bpp it applies
  // the IIIc 12-bit nibble replication q(v) = (v&0xF0)|(v>>4); the logical palette
  // (WinPalette Get below) keeps the stored values verbatim.
  const q8 = v => (v & 0xF0) | (v >> 4);
  check('WinPalette Set reaches screenPaletteRGB (display-quantized, §4-168)',
    JSON.stringify(palm.screenPaletteRGB().slice(0, 4)) === JSON.stringify(entries.map(rgb => rgb.map(q8))),
    JSON.stringify(palm.screenPaletteRGB().slice(0, 4)));
  for (let i = 0; i < 16; i++) cpu.w8(TAB2 + i, 0);
  r = call(0xA39D, both(w16(0, 0x0000), w16(2, 0), w16(4, 4), w32(6, TAB2))); // op 0 = Get
  check('WinPalette(Get) returns errNone', (r.d0 & 0xFFFF) === 0);
  check('WinPalette Get reads the entries back',
    entries.every((rgb, i) => cpu.r8(TAB2 + i * 4) === i && cpu.r8(TAB2 + i * 4 + 1) === rgb[0] && cpu.r8(TAB2 + i * 4 + 2) === rgb[1] && cpu.r8(TAB2 + i * 4 + 3) === rgb[2]));
  // WinUseTableIndexes: negative startIndex, each entry's own index byte rules
  cpu.w8(TAB + 0, 7); cpu.w8(TAB + 1, 1); cpu.w8(TAB + 2, 2); cpu.w8(TAB + 3, 3);
  r = call(0xA39D, both(w16(0, 0x0100), w16(2, 0xFFFF), w16(4, 1), w32(6, TAB)));
  check('WinPalette Set with WinUseTableIndexes hits entry 7',
    JSON.stringify(palm.screenPaletteRGB()[7]) === JSON.stringify([1, 2, 3].map(q8)),
    JSON.stringify(palm.screenPaletteRGB()[7]));
  r = call(0xA39D, both(w16(0, 0x0200), w16(2, 0), w16(4, 0), w32(6, 0))); // op 2 = SetToDefault
  check('WinPalette(SetToDefault) returns errNone', (r.d0 & 0xFFFF) === 0);
  check('SetToDefault restores the default palette',
    JSON.stringify(palm.screenPaletteRGB()[0]) === JSON.stringify([255, 255, 255]) &&
    JSON.stringify(palm.screenPaletteRGB()[1]) === JSON.stringify([255, 204, 255]),
    JSON.stringify(palm.screenPaletteRGB().slice(0, 2)));

  // ---------- FrmActiveState ----------
  const fakeForm = { id: 777, ptr: 0x510000, objects: [] };
  palm.formsByPtr.set(fakeForm.ptr, fakeForm);
  palm.activeForm = fakeForm;
  palm.drawWinPtr = 0x520000;
  palm.activeWinPtr = 0x530000;
  const STATE = SCR + 0x300;
  r = call(0xA33B, both(w32(0, STATE), w16(4, 0x0100))); // save = true (high byte)
  check('FrmActiveState(save) returns errNone', (r.d0 & 0xFFFF) === 0);
  check('state block holds the form pointer', cpu.r32(STATE + 0) === fakeForm.ptr, '0x' + cpu.r32(STATE).toString(16));
  check('state block holds the draw window', cpu.r32(STATE + 4) === 0x520000);
  check('state block holds the active window', cpu.r32(STATE + 8) === 0x530000);
  palm.activeForm = null; palm.drawWinPtr = 0; palm.activeWinPtr = 0;
  r = call(0xA33B, both(w32(0, STATE), w16(4, 0))); // save = false -> restore
  check('FrmActiveState(restore) returns errNone', (r.d0 & 0xFFFF) === 0);
  check('restore brings back the form', palm.activeForm === fakeForm);
  check('restore brings back the draw window', palm.drawWinPtr === 0x520000);
  check('restore brings back the active window', palm.activeWinPtr === 0x530000);
  r = call(0xA33B, both(w32(0, 0), w16(4, 0x0100)));
  check('FrmActiveState(NULL) fails', (r.d0 & 0xFFFF) !== 0);

  // ---------- CtlDrawControl ----------
  const cform = { id: 888, ptr: 0x540000, drawn: true, objects: [] };
  const btn = { id: 42, type: 1, style: 0, text: 'OK', attr: 0xC900, bounds: { x: 20, y: 20, w: 36, h: 12 }, ptr: 0x540100, hidden: false };
  const btnH = { id: 43, type: 1, style: 0, text: 'NO', attr: 0x4900, bounds: { x: 20, y: 60, w: 36, h: 12 }, ptr: 0x540200, hidden: true }; // CtlHideControl state: usable cleared (ToDo 537)
  cform.objects.push(btn, btnH);
  palm.forms.set(palm._formKey(cform.ownerDb, cform.id), cform);
  palm.formsByPtr.set(cform.ptr, cform);
  function inkIn(b) { const t = palm._screenTarget(); let n = 0; for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (palm._getVal(t, x, y) !== 0) n++; return n; }
  check('button area starts blank', inkIn(btn.bounds) === 0, inkIn(btn.bounds));
  call(0xA10D, w32(0, btn.ptr));
  check('CtlDrawControl paints a visible control', inkIn(btn.bounds) > 20, inkIn(btn.bounds) + ' px');
  call(0xA10D, w32(0, btnH.ptr));
  check('CtlDrawControl leaves a hidden control unpainted', inkIn(btnH.bounds) === 0, inkIn(btnH.bounds));

  // ---------- §4-197: WindowType bitmapP is real guest memory ----------
  // Games that need an oversized window create a small bitmap window,
  // BmpDelete the placeholder, then store their own BitmapType into
  // WindowType.bitmapP (@26) and clear windowFlags.freeBitmap (@8,
  // 0x0100). WinGetBitmap must return the replacement, and
  // WinDeleteWindow must not free it. Before the fix the struct
  // fields were zero and WinGetBitmap returned the freed placeholder
  // (whose heap block the next BmpCreate reuses), so Lemmings' mask
  // and sprite atlases aliased one buffer and sprites drew black.
  const bmpA = call(0xA3DD, both(w16(0, 16), w16(2, 16), w16(4, 0x0400), w32(6, 0), w32(10, 0))).a0;
  check('BmpCreate(16x16x4) ok', bmpA !== 0, '0x' + bmpA.toString(16));
  const winA = call(0xA3E4, both(w32(0, bmpA), w32(4, 0))).a0;
  check('WinCreateBitmapWindow ok', winA !== 0, '0x' + winA.toString(16));
  check('WindowType.bitmapP @26 holds the bitmap', cpu.r32(winA + 26) === bmpA,
    '0x' + cpu.r32(winA + 26).toString(16));
  check('WindowType.displayAddrV20 @4 holds the bits', cpu.r32(winA + 4) === bmpA + 16,
    '0x' + cpu.r32(winA + 4).toString(16));
  call(0xA3DE, w32(0, bmpA)); // BmpDelete the placeholder, as the game does
  const bmpB = call(0xA3DD, both(w16(0, 128), w16(2, 32), w16(4, 0x0400), w32(6, 0), w32(10, 0))).a0;
  cpu.w32(winA + 26, bmpB); // install the app's own bitmap
  cpu.w16(winA + 8, cpu.r16(winA + 8) & ~0x0100); // clear freeBitmap
  const got = call(0xA3A2, w32(0, winA)).a0;
  check('WinGetBitmap returns the replaced bitmapP', got === bmpB,
    '0x' + got.toString(16) + ' vs 0x' + bmpB.toString(16));
  const bitsB = call(0xA376, w32(0, got)).a0;
  check('BmpGetBits of the replacement is its own bits', bitsB === bmpB + 16,
    '0x' + bitsB.toString(16));
  call(0xA1F8, both(w32(0, winA), w16(4, 0))); // WinDeleteWindow(win, false)
  check('WinDeleteWindow does not free the app bitmap (freeBitmap cleared)',
    cpu.r16(bmpB) === 128 && cpu.r16(bmpB + 2) === 32);
  call(0xA3DE, w32(0, bmpB));
}

// ================= app flow (Lemmings demo) ==========================
{
  const D = path.join(BASE, 'bundleApp') + '/';
  const T = path.join(BASE, 'testapp') + '/';
  const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
  const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
    'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
  const launcherBytes = new Uint8Array(fs.readFileSync(T + '../bundleApp/Launcher.prc'));
  const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + f)))];
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(T + 'Lemmings.prc')),
    { systemBytes, installedApps: installed });
  const PEN = 0xFF0000;
  const run = virtualRun(cpu, palm, { base: 0 });
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y, hold, after) { setPen(x, y, true); run(hold || 150000); setPen(x, y, false); run(after || 3000000); }
  function fbPx() { const t = palm._screenTarget(); let px = 0; for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (palm._getVal(t, x, y) !== 0) px++; return px; }
  function fbSnap() { const t = palm._screenTarget(); const out = new Uint8Array(160 * 160); for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) out[y * 160 + x] = palm._getVal(t, x, y); return out; }
  function unimplSeen() { return palm.trapLog.map(t => trapName(t.trap)); }

  run(20000000);
  check('boots to the license form (1200)', palm.activeForm && palm.activeForm.id === 1200,
    palm.activeForm ? 'form ' + palm.activeForm.id : 'none');
  check('no unimplemented traps at boot', unimplSeen().length === 0, unimplSeen().join(','));
  check('errorLog empty at boot', !palm.errorLog || palm.errorLog.length === 0);
  const bufDb = palm.databases.find(d => d.name === 'LEMM_game_buffer');
  check('game buffer database exists', !!bufDb);
  check('DmDatabaseProtect: game buffer protectCount is 1', !!bufDb && bufDb.protectCount === 1,
    bufDb ? String(bufDb.protectCount) : 'n/a');
  check('WinPalette: the game palette is installed',
    JSON.stringify(palm.screenPaletteRGB().slice(0, 4)) === JSON.stringify([[255, 255, 255], [128, 128, 128], [128, 0, 0], [128, 128, 0]]),
    JSON.stringify(palm.screenPaletteRGB().slice(0, 4)));

  tap(52, 146, 150000, 5000000); // Accept
  check('Accept reaches the main menu (3100)', palm.activeForm && palm.activeForm.id === 3100,
    palm.activeForm ? 'form ' + palm.activeForm.id : 'none');

  // §4-184: the game sets depth 8 then depth 4 with enableColorP
  // NULL; color mode must survive (NULL leaves it unchanged), and
  // the menu bitmap's compressed 4bpp family member must be the
  // one drawn (nextDepthOffset counts 4-byte units) -- TRAINER is
  // glyphs on the gray menu, not a solid black rectangle
  // (WinInvertChars inverts glyph on-bits only).
  check('menu runs at depth 4 in color mode', palm.screenDepth === 4 && palm.screenColor === true,
    'depth ' + palm.screenDepth + ' color ' + palm.screenColor);
  {
    const t = palm._screenTarget(); let black = 0, total = 0;
    for (let y = 30; y < 42; y++) for (let x = 30; x < 100; x++) { total++; if (palm._getVal(t, x, y) === 15) black++; }
    check('TRAINER is not a solid black rectangle', black < total / 2, black + '/' + total + ' black');
  }

  tap(79, 122, 150000, 20000000); // PLAY
  const briefing = palm._formById(2600);
  check('PLAY shows the briefing form (2600)', !!briefing && briefing.drawn === true,
    briefing ? 'drawn=' + briefing.drawn : 'form missing');
  check('briefing screen is painted', fbPx() > 3000, fbPx() + ' px');

  tap(80, 146, 150000, 20000000); // "Lets Go!"
  check('Lets Go! starts the game form (3200)', palm.activeForm && palm.activeForm.id === 3200,
    palm.activeForm ? 'form ' + palm.activeForm.id : 'none');
  check('game screen is painted (terrain + toolbar)', fbPx() > 15000, fbPx() + ' px');
  // §4-184: title band clean (no briefing title remnants), toolbar
  // icons present in color indices (not a blank strip).
  {
    const t = palm._screenTarget();
    let bandInk = 0;
    for (let y = 0; y < 13; y++) for (let x = 70; x < 130; x++) if (palm._getVal(t, x, y) !== 0) bandInk++;
    check('game title band has no briefing remnants', bandInk === 0, bandInk + ' px');
    const vals = new Set();
    for (let y = 147; y < 160; y++) for (let x = 0; x < 160; x++) vals.add(palm._getVal(t, x, y));
    check('toolbar strip carries color icon indices', vals.size >= 6, [...vals].sort((a, b) => a - b).join(','));
    check('game runs at depth 4 in color mode', palm.screenDepth === 4 && palm.screenColor === true,
      'depth ' + palm.screenDepth + ' color ' + palm.screenColor);
  }
  // §4-69 invariant: with a form active, the active window IS the form.
  {
    const sp0 = cpu.a[7];
    cpu.a[7] = 0x3000;
    palm.traps[0xA1FF](palm);
    const aw = cpu.a[0] >>> 0;
    palm.traps[0xA173](palm);
    const af = cpu.a[0] >>> 0;
    cpu.a[7] = sp0;
    check('WinGetActiveWindow == FrmGetActiveForm on the game form', aw === af && af === (palm.activeForm.ptr >>> 0),
      'activeWin=0x' + aw.toString(16) + ' form=0x' + af.toString(16));
  }
  let ticked = false;
  for (let k = 0; k < 6 && !ticked; k++) {
    const a = fbSnap();
    run(30000000);
    const b = fbSnap();
    let d = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
    if (d > 0) ticked = true;
  }
  check('the game advances (framebuffer changes as lemmings walk)', ticked);
  // §4-197: sprites/cursor/timer draw in color, not black silhouettes.
  // The cursor cross and timer digits use palette index 2 (yellow);
  // lemming bodies add indices 1/3/4. Before the fix the mask and
  // sprite atlases aliased one buffer, so all of these were index 15.
  {
    const t = palm._screenTarget();
    const hist = {};
    for (let y = 13; y < 140; y++) for (let x = 0; x < 160; x++) {
      const v = palm._getVal(t, x, y); hist[v] = (hist[v] || 0) + 1;
    }
    check('cursor/timer yellow (index 2) present in playfield', (hist[2] || 0) > 10,
      (hist[2] || 0) + ' px');
    check('sprite color indices 1/3/4 present in playfield',
      [1, 3, 4].every(v => (hist[v] || 0) > 0),
      [1, 3, 4, 5].map(v => v + ':' + (hist[v] || 0)).join(' '));
  }
  check('no CPU error during play', !cpu.error, cpu.error || '');
  check('no unimplemented traps in the whole session', unimplSeen().length === 0, unimplSeen().join(','));
  check('errorLog stayed empty', !palm.errorLog || palm.errorLog.length === 0,
    palm.errorLog && palm.errorLog.length ? JSON.stringify(palm.errorLog[0]) : '');
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
