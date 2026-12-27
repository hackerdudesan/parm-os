'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
// Parm OS Amida de Go integrated flow test (2026-12-12, user
// order): the four former Amida tests are merged into one
// continuous drive so the expensive boot -> setup -> charsel ->
// board path is walked once per app instead of three times for
// the color edition alone. Every check the four files pinned is
// kept, in flow order:
//
//  1. Monochrome edition (former amidadeogo-test.js): welcome
//     alerts, attract screen at depth 2 in 4-level grayscale,
//     Start -> game form, playable start circle, and the direct
//     WinScreenMode truthfulness matrix (supported-depths mask
//     0x8B, supports-color, defaults 160x160x8, current depth 2,
//     Set to depth 2).
//  2. Color edition boot/rendering (former
//     amidadeogo-color-test.js): title in color, About round
//     trips from title (SS4-37) and setup (SS4-40) restoring
//     pixels exactly, pressed graphical-button corners showing
//     the background (SS4-35) on START and PLAY, genericFormat
//     offscreen windows at screen depth holding artwork, no
//     transparent-index pixels and the hand-cursor sprite
//     reaching the screen (SS4-34), charsel rendering.
//  3. Pause/Resume (former amida-pause-test.js, ToDo 4): PLAY
//     delivers ctlSelect 1101 exactly once and is hidden, PAUSE
//     (1103) becomes usable via CtlShowControl, the game
//     animates, PAUSE delivers 1103 (never a phantom PLAY),
//     RESUME (1104) is shown usable, the game freezes while
//     paused, RESUME delivers 1104 and animation resumes.
//     CtlHideControl/CtlShowControl usable-bit semantics are the
//     general OS path pinned here. The charsel OK button
//     starting hidden and appearing after assignments is also
//     pinned in this drive.
//  4. Cancel/replay + heap (former amida-cancel-resume-test.js,
//     ToDo 92): after Pause -> Cancel the board form is rebuilt
//     from its resource (new record, PAUSE/RESUME back at
//     resource attrs, PLAY usable/visible), the replay tap
//     delivers 1101 not 1104, the fresh game animates, and 4
//     further setup->board->PLAY->PAUSE->Cancel round trips do
//     not drain the dynamic heap (frmCloseEvent default
//     erase+delete on FrmGotoForm/FrmCloseAllForms).
//  5. Heap health + native load + copy matrix (former color
//     test tail): MemHandleNew never NULL / MemHandleResize
//     never failed across the whole color drive, cumulative
//     allocations past the old 16,384-cell arena under native
//     load (racing virtual clock, SS4-103), and _copyRectFast
//     pixel-identical to the per-pixel reference plus its speed
//     batch (SS4-34).
// Throughout the color drive: no error-log entries, no
// unimplemented traps, no CPU error / early exit.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const T = __dirname + '/../testapp/';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(T + '../bundleApp/Launcher.prc'));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + f)))];

// ================= 1. monochrome edition =================
{
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(T + 'AmidaDeGo.prc')),
  { systemBytes, installedApps: installed });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm);
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, hold, after) { setPen(x, y, true); run(hold || 150000); setPen(x, y, false); run(after || 3000000); }
function scrDist() {
  const s = palm._screenTarget(); const dist = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) dist[palm._getVal(s, x, y)]++;
  return dist;
}
function scrNz() { const d = scrDist(); return d[1] + d[2] + d[3]; }
function unimplSeen() { return palm.trapLog.map(t => trapName(t.trap)); }
function dismissAlert(after) {
  const b = palm.alert && palm.alert.buttons && palm.alert.buttons[0];
  if (!b) return false;
  tap(Math.floor(b.x + b.w / 2), Math.floor(b.y + b.h / 2), 150000, after || 4000000);
  return true;
}

// ---------- boot: welcome alerts, then the attract screen ----------
run(15000000);
check('welcome alert (1200) is up at boot', !!palm.alert, palm.alert ? 'id ' + palm.alert.id : 'none');
const firstAlertId = palm.alert && palm.alert.id;
check('first alert dismissed', dismissAlert() && (!palm.alert || palm.alert.id !== firstAlertId),
  palm.alert ? 'now id ' + palm.alert.id : 'no alert');
run(4000000);
check('second alert (1300) follows', !!palm.alert && palm.alert.id !== firstAlertId,
  palm.alert ? 'id ' + palm.alert.id : 'none');
check('second alert dismissed', dismissAlert() && !palm.alert);
run(6000000);
check('attract screen form (1200) opens', palm.activeForm && palm.activeForm.id === 1200,
  palm.activeForm ? 'form ' + palm.activeForm.id : 'no form');
check('app switched the screen to depth 2', palm.screenDepth === 2, 'depth ' + palm.screenDepth);
const adist = scrDist();
check('attract screen renders in 4-level grayscale',
  adist[1] > 500 && adist[2] > 100 && adist[3] > 100,
  JSON.stringify(adist));
check('no CPU error at boot', !cpu.error, cpu.error || '');
check('no unimplemented traps at boot', unimplSeen().length === 0, unimplSeen().join(','));
// Title-form artwork alignment (2026-12-25 comparison test): the
// START (Tbmp 2300, at 55,145) and (i) (Tbmp 2400, at 143,144)
// bitmaps are UNcompressed 2bpp with a zero-entry color table
// (flags 0x4000, numEntries 0). The bits follow the 2-byte count
// at +18 (Bitmap.h ColorTableType); reading a 4-byte prefix sheared
// both 8px left with the next row wrapping in at the right edge.
// Reference-verified: START top row starts white, ink from +9, and
// ends before the right edge; the (i) disc top is inset, not flush.
{
  const s = palm._screenTarget();
  const v = (x, y) => palm._getVal(s, x, y);
  check('START artwork is not sheared (zero-entry color table, bits at +18)',
    v(55, 145) === 0 && v(64, 145) === 3 && v(104, 145) === 0 && v(105, 145) === 0,
    [55, 64, 104, 105].map(x => v(x, 145)).join(','));
  check('(i) artwork is not sheared (zero-entry color table, bits at +18)',
    v(143, 144) === 0 && v(149, 145) === 3 && v(159, 144) === 0,
    [v(143, 144), v(149, 145), v(159, 144)].join(','));
}

// ---------- Start reaches the game, and the game responds ----------
tap(80, 152, 150000, 8000000);
check('Start reaches the game form (1300)', palm.activeForm && palm.activeForm.id === 1300,
  palm.activeForm ? 'form ' + palm.activeForm.id : 'no form');
const gameNz = scrNz();
check('game screen renders', gameNz > 3000, gameNz + ' non-white px');
tap(23, 48, 150000, 6000000); // first start circle
const afterTapNz = scrNz();
check('tapping a start circle changes the screen (playable)', afterTapNz !== gameNz,
  gameNz + ' -> ' + afterTapNz);
check('no CPU error in the game loop', !cpu.error, cpu.error || '');
check('no unimplemented traps in the whole session', unimplSeen().length === 0, unimplSeen().join(','));
check('errorLog stayed empty', !palm.errorLog || palm.errorLog.length === 0,
  palm.errorLog && palm.errorLog.length ? JSON.stringify(palm.errorLog[0]) : '');

// ---------- direct trap behavior: WinScreenMode truthfulness ----------
{
  const sp0 = cpu.a[7];
  const scratch = 0x2F0000;
  const wP = scratch + 0x100, hP = scratch + 0x104, dP = scratch + 0x108, cP = scratch + 0x10C;
  cpu.a[7] = scratch;
  const setArgs = (op) => { cpu.w16(scratch + 0, op); cpu.w32(scratch + 2, wP); cpu.w32(scratch + 6, hP); cpu.w32(scratch + 10, dP); cpu.w32(scratch + 14, cP); };
  setArgs(4); cpu.w32(dP, 0xDEADBEEF);
  palm.traps[0xA33E](palm); // GetSupportedDepths
  check('WinScreenMode GetSupportedDepths reports depths {1,2,4,8} (mask 0x8B)', cpu.r32(dP) === 0x8B, 'mask=0x' + cpu.r32(dP).toString(16));
  setArgs(5); cpu.w8(cP, 0xEE);
  palm.traps[0xA33E](palm); // GetSupportsColor
  check('WinScreenMode GetSupportsColor reports true', cpu.r8(cP) !== 0, 'color=' + cpu.r8(cP));
  setArgs(0); cpu.w32(wP, 0); cpu.w32(hP, 0); cpu.w32(dP, 0);
  palm.traps[0xA33E](palm); // GetDefaults
  check('WinScreenMode GetDefaults reports 160x160 depth 8 (color device default, SS4-31)',
    cpu.r32(wP) === 160 && cpu.r32(hP) === 160 && cpu.r32(dP) === 8,
    cpu.r32(wP) + 'x' + cpu.r32(hP) + 'x' + cpu.r32(dP));
  setArgs(1); cpu.w32(wP, 0); cpu.w32(hP, 0); cpu.w32(dP, 0);
  palm.traps[0xA33E](palm); // Get
  check('WinScreenMode Get reports the current 160x160 depth 2',
    cpu.r32(wP) === 160 && cpu.r32(hP) === 160 && cpu.r32(dP) === 2,
    cpu.r32(wP) + 'x' + cpu.r32(hP) + 'x' + cpu.r32(dP));
  setArgs(3); cpu.w32(wP, 160); cpu.w32(hP, 160); cpu.w32(dP, 2); cpu.w8(cP, 0);
  palm.traps[0xA33E](palm); // Set to depth 2 -> succeeds now
  check('WinScreenMode Set to depth 2 succeeds', (cpu.d[0] & 0xFFFF) === 0, 'err=0x' + (cpu.d[0] & 0xFFFF).toString(16));
  cpu.a[7] = sp0;
}

}

// ================= 2-5. color edition: boot -> Pause/Resume -> Cancel -> heap =================
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
// Record every ctlSelect the OS manufactures (queued or delivered
// straight to a form handler -- both go through _makeEvent).
const selects = [];
{
  const origMake = palm._makeEvent.bind(palm);
  palm._makeEvent = function (eType, o) {
    if (eType === 9 && o) selects.push(o.controlID); // ctlSelectEvent
    return origMake(eType, o);
  };
}
// §4-103 note: this suite's main run drives the app on the
// virtual clock (test/vclock.js): the shipped EvtGetEvent
// pacing (a fixed 15 ms no-event wait) elapses in virtual
// time, fast-forwarded inside the same step budgets, so all
// progression, rendering and heap-health checks observe the
// same event sequence without waiting out real milliseconds. The one exception is the cumulative-allocation arena
// check: the pacing throttles the app's polling loop by design,
// so within this suite's budgets the counter only reaches ~860
// calls (measured at the 15 ms wait), far below the >20,000 the
// check pins. That count is therefore measured in a dedicated
// native-load segment at the end of the file: a fresh instance
// whose virtual clock races, so every pacing wait resolves on
// the next poll and the app iterates at its unthrottled rate.
// (The pacing's own behavior with this same app -- progression
// under the 15 ms wait -- is pinned by test/evt-pacing-test.js.)
// Heap-health instrumentation (installed before launch).
let handleNewCalls = 0, handleNewNull = 0, resizeCalls = 0, resizeFails = 0;
{
  const origNew = palm.traps[0xA01E];
  palm.traps[0xA01E] = (os) => { const r = origNew(os); handleNewCalls++; if (cpu.d[0] === 0) handleNewNull++; return r; };
  const origResize = palm.traps[0xA033];
  palm.traps[0xA033] = (os) => { const r = origResize(os); resizeCalls++; if ((cpu.d[0] & 0xFFFF) !== 0) resizeFails++; return r; };
}
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(T + '../bundleApp/AmidaDeGoColor.prc')),
  { systemBytes, installedApps: installed });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm);
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, hold, after) { setPen(x, y, true); run(hold || 150000); setPen(x, y, false); run(after || 3000000); }
function scrNz() { const t = palm._screenTarget(); let n = 0; for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (palm._getVal(t, x, y) !== 0) n++; return n; }
function winNz(t) { let n = 0; for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) if (palm._getVal(t, x, y) !== 0) n++; return n; }

// --- flow helpers (former pause/cancel tests) ---
function waitForm(id, budget) {
  for (let i = 0; i < (budget || 60) && !(palm.activeForm && palm.activeForm.id === id); i++) run(1000000);
  return !!(palm.activeForm && palm.activeForm.id === id);
}
function scrHash() { const t = palm._screenTarget(); let h = 0; for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) { h = (h * 31 + palm._getVal(t, x, y) + 1) >>> 0; } return h.toString(16); }
function distinctFrames(steps, chunk) {
  const seen = new Set([scrHash()]);
  for (let s = 0; s < steps; s += chunk) { run(chunk); seen.add(scrHash()); }
  return seen.size;
}
function ctl(id) { return palm.activeForm.objects.find(o => o.id === id); }
function heapFree() { let s = 0; for (const b of palm.heap.blocks) if (!b.used) s += b.size; return s; }
// One full setup -> charsel -> board drive (round trips after
// Cancel; the first arrival is driven inline above with the
// rendering checks).
function driveToBoard() {
  tap(79, 149, 200000, 2000000); // setup OK
  if (!waitForm(1000)) return false;
  run(2000000); // let the charsel screen settle
  const okBtn = ctl(1001);
  for (const x of [17, 43, 69, 95, 121, 147]) {
    if (!okBtn.hidden) break;
    tap(x, 110, 200000, 1000000);
    run(500000);
  }
  if (okBtn.hidden) return false;
  tap(114, 152, 200000, 1000000); // charsel OK
  return waitForm(1100);
}
// Tap and then poll until the expected ctlSelect has been
// manufactured (the app's event waits are wall-clock paced, so a
// fixed post-tap budget can read the array too early).
function tapSelect(x, y, wantID, budget) {
  selects.length = 0;
  setPen(x, y, true); run(400000); setPen(x, y, false);
  for (let i = 0; i < (budget || 60) && !selects.includes(wantID); i++) run(500000);
  return selects.slice();
}
// Board -> PLAY -> PAUSE -> Cancel -> setup, leaving the machine
// on the setup form (1300). Wait until the game is visibly
// animating before tapping PAUSE: CtlShowControl(1103) happens
// early, but the app then builds the stage for a long stretch
// without pumping events, and a tap fired into that stretch is
// never sampled.
function playPauseCancel() {
  let got = tapSelect(113, 152, 1101);
  if (!(got.length === 1 && got[0] === 1101)) return 'PLAY select: ' + JSON.stringify(got);
  const h0 = scrHash();
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) { run(1000000); ready = (ctl(1103).attr & 0x8000) !== 0 && scrHash() !== h0; }
  if (!ready) return 'game never started animating after PLAY';
  got = tapSelect(113, 152, 1103);
  if (!(got.length === 1 && got[0] === 1103)) return 'PAUSE select: ' + JSON.stringify(got);
  if (ctl(1103).hidden !== true && !(ctl(1104).attr & 0x8000)) return 'RESUME (1104) not usable in the paused state';
  got = tapSelect(53, 152, 1102); // Cancel (1102), left button
  if (!got.includes(1102)) return 'Cancel select: ' + JSON.stringify(got);
  if (!waitForm(1300)) return 'setup form after Cancel not reached';
  return null;
}

// Boot + welcome alerts + title.
run(5000000);
for (let i = 0; i < 2 && palm.alert; i++) {
  const b = palm.alert.buttons[0];
  tap(Math.floor(b.x + b.w / 2), Math.floor(b.y + b.h / 2), 150000, 4000000);
}
for (let i = 0; i < 30 && !(palm.activeForm && palm.activeForm.id === 1200); i++) run(1500000);
check('title form 1200 reached', !!(palm.activeForm && palm.activeForm.id === 1200));
check('title renders in color', scrNz() > 8000, 'nz=' + scrNz());

// §4-37: the title's (i) button opens the About dialog (form 1400,
// a full-screen modal) via FrmDoDialog. When the dialog ends, the
// app performs the canonical cleanup -- FrmEraseForm +
// FrmDeleteForm on the dialog form -- which erases the whole
// screen; on hardware that erase sends the exposed form a
// frmUpdateEvent (frmRedrawUpdateCode) and the title is redrawn
// whole. Parm OS sent no such event, so the app repainted only
// its own artwork and the OS-drawn controls (START 1201 and the
// (i) button 1204) stayed blank (user report 2026-11-26). Pin the
// round trip: both controls' pixels must come back exactly.
function ctlNz(id) {
  const o = palm.activeForm.objects.find(q => q.id === id);
  if (!o) return -1;
  const t = palm._screenTarget(); let n = 0;
  for (let y = o.bounds.y; y < o.bounds.y + o.bounds.h; y++)
    for (let x = o.bounds.x; x < o.bounds.x + o.bounds.w; x++)
      if (palm._getVal(t, x, y) !== 0) n++;
  return n;
}
const startNzBefore = ctlNz(1201), infoNzBefore = ctlNz(1204);
check('title controls drawn before About trip', startNzBefore > 100 && infoNzBefore > 50,
  'start=' + startNzBefore + ' info=' + infoNzBefore);
tap(147, 151, 200000, 3000000); // the (i) button, bottom-right
run(1000000);
check('About form 1400 reached', !!(palm.activeForm && palm.activeForm.id === 1400),
  'form=' + (palm.activeForm && palm.activeForm.id));
tap(84, 153, 200000, 3000000); // OK (1410, bounds 66,147,36,12)
run(1000000);
check('back on title form 1200 after About OK', !!(palm.activeForm && palm.activeForm.id === 1200),
  'form=' + (palm.activeForm && palm.activeForm.id));
check('START button pixels restored after About trip', ctlNz(1201) === startNzBefore,
  'before=' + startNzBefore + ' after=' + ctlNz(1201));
check('(i) button pixels restored after About trip', ctlNz(1204) === infoNzBefore,
  'before=' + infoNzBefore + ' after=' + ctlNz(1204));

// §4-35: while a graphical button is PRESSED, the OS draws its
// selected bitmap -- the bitmap's transparent corners must keep
// showing the form background. The graphical branch of _drawControl
// used to fill the control bounds first (black when selected), and
// the fill showed through the transparent corners of the pill
// artwork: every button press wore solid black corners (user report
// 2026-11-25). The press+release below doubles as the START tap.
function cornerVals(b) {
  const t = palm._screenTarget();
  return [palm._getVal(t, b.x, b.y), palm._getVal(t, b.x + b.w - 1, b.y),
    palm._getVal(t, b.x, b.y + b.h - 1), palm._getVal(t, b.x + b.w - 1, b.y + b.h - 1)];
}
const startBtn = palm.activeForm.objects.find(o => o.id === 1201);
const startCorners = cornerVals(startBtn.bounds);
const startCenter = palm._getVal(palm._screenTarget(), 80, 151);
setPen(80, 151, true); run(400000);
check('START button tracks the press (state=1)', startBtn.state === 1, 'state=' + startBtn.state);
check('pressed START corners show the background, not black',
  JSON.stringify(cornerVals(startBtn.bounds)) === JSON.stringify(startCorners),
  'before=' + JSON.stringify(startCorners) + ' pressed=' + JSON.stringify(cornerVals(startBtn.bounds)));
check('pressed START still draws its selected bitmap', palm._getVal(palm._screenTarget(), 80, 151) !== startCenter);
setPen(80, 151, false); run(3000000);
waitForm(1300); run(2000000);
check('setup form 1300 reached', !!(palm.activeForm && palm.activeForm.id === 1300));
// The app's two genericFormat offscreen windows must be at screen
// depth and hold real artwork (they were depth 1 / blank pre-fix).
let strip = null, board = null;
for (const [ptr, rec] of palm.windows) {
  if (rec.screen) continue;
  const t = palm._windowTarget(ptr);
  if (t.w === 96 && t.h === 14) strip = t;
  if (t.w === 160 && t.h === 140) board = t;
}
check('genericFormat strip window (96x14) exists at screen depth', !!strip && strip.depth === palm.screenDepth,
  strip ? 'depth=' + strip.depth : 'missing');
check('genericFormat board window (160x140) exists at screen depth', !!board && board.depth === palm.screenDepth,
  board ? 'depth=' + board.depth : 'missing');
check('offscreen artwork present', !!strip && !!board && winNz(strip) > 0 && winNz(board) > 1000,
  'strip nz=' + (strip ? winNz(strip) : -1) + ' board nz=' + (board ? winNz(board) : -1));
check('setup screen renders (players/winners pickers)', scrNz() > 4000, 'nz=' + scrNz());

// §4-34: the hand-cursor sprite must render WITHOUT its transparent
// color. The app keeps a sprite atlas in a bitmap window (220x190)
// whose header it flags transparent (flags & 0x2000, index 210 --
// pure green in the standard palette) and blits the 17x17 hand
// cursor out of it with WinCopyRectangle. A winPaint copy must skip
// the transparent index, exactly as WinDrawBitmap does; pre-fix the
// cursor wore a solid green box (260 green pixels on screen).
{
  const st = palm._screenTarget();
  let green = 0;
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (palm._getVal(st, x, y) === 210) green++;
  check('no transparent-index (210) pixels on the setup screen', green === 0, 'green=' + green);
  // ... while the hand itself IS drawn: the atlas sprite's
  // non-transparent pixels must appear on screen at the two cursor
  // positions the app uses (sprite rect 160,143 in the atlas).
  let atlas = null;
  for (const [ptr, rec] of palm.windows) {
    if (rec.screen) continue;
    const t = palm._windowTarget(ptr);
    if (t.w === 220 && t.h === 190) atlas = t;
  }
  let spriteOpaque = 0, spriteMatched = 0;
  if (atlas) {
    for (const [cx, cy] of [[128, 58], [35, 115]]) {
      for (let j = 0; j < 17; j++) for (let i = 0; i < 17; i++) {
        const sv = palm._getVal(atlas, 160 + i, 143 + j);
        if (sv === 210) continue;
        spriteOpaque++;
        if (palm._getVal(st, cx + i, cy + j) === sv) spriteMatched++;
      }
    }
  }
  check('hand-cursor sprite pixels reach the screen', !!atlas && spriteOpaque > 100 && spriteMatched >= spriteOpaque * 0.9,
    'opaque=' + spriteOpaque + ' matched=' + spriteMatched);
}

// §4-40: the SAME About round trip from the setup form 1300 broke
// differently (user report 2026-11-26, after §4-37 fixed the title):
// the headings and the number buttons vanished, leaving only the
// OS-drawn OK / (i) controls and the two hand cursors. The dialog
// opens identically (FrmDoDialog, form 1400), but _endDoDialog
// dropped the dialog's save-behind bits and fully redrew the form
// underneath -- a redraw repaints only OS-managed objects, while
// this form's headings and button artwork are painted by the app
// itself, which repaints them only on frmOpen/frmUpdate. The title
// survived §4-37 only because its loop repaints the whole screen
// every iteration. _endDoDialog now restores the saved bits
// verbatim (the FrmReturnToForm treatment, §4-32) and redraws only
// when no bits were saved. Pin the round trip: every band and
// control must come back with exactly its pre-trip pixel count.
function bandNz(y0, y1) {
  const t = palm._screenTarget(); let n = 0;
  for (let y = y0; y < y1; y++) for (let x = 0; x < 160; x++) if (palm._getVal(t, x, y) !== 0) n++;
  return n;
}
const setupBandsBefore = [bandNz(0, 40), bandNz(40, 80), bandNz(80, 120), bandNz(120, 160)];
const numBtnNzBefore = ctlNz(1302), winBtnNzBefore = ctlNz(1308);
check('setup artwork present before its About trip',
  setupBandsBefore[0] > 500 && setupBandsBefore[1] > 2000 && setupBandsBefore[2] > 2000 && numBtnNzBefore > 100 && winBtnNzBefore > 100,
  'bands=' + JSON.stringify(setupBandsBefore) + ' num=' + numBtnNzBefore + ' win=' + winBtnNzBefore);
tap(147, 151, 200000, 3000000); // the (i) button on form 1300
run(1000000);
check('About form 1400 reached from setup', !!(palm.activeForm && palm.activeForm.id === 1400),
  'form=' + (palm.activeForm && palm.activeForm.id));
tap(84, 153, 200000, 3000000); // OK
run(1000000);
check('back on setup form 1300 after About OK', !!(palm.activeForm && palm.activeForm.id === 1300),
  'form=' + (palm.activeForm && palm.activeForm.id));
check('setup headings and number buttons restored after About trip',
  JSON.stringify([bandNz(0, 40), bandNz(40, 80), bandNz(80, 120), bandNz(120, 160)]) === JSON.stringify(setupBandsBefore),
  'before=' + JSON.stringify(setupBandsBefore) + ' after=' + JSON.stringify([bandNz(0, 40), bandNz(40, 80), bandNz(80, 120), bandNz(120, 160)]));
check('setup number-button pixels restored after About trip',
  ctlNz(1302) === numBtnNzBefore && ctlNz(1308) === winBtnNzBefore,
  'num before=' + numBtnNzBefore + ' after=' + ctlNz(1302) + ' win before=' + winBtnNzBefore + ' after=' + ctlNz(1308));

// OK -> game form 1000 (character select).
tap(79, 149, 200000, 3000000);
waitForm(1000); run(2000000);
check('game form 1000 reached after OK', !!(palm.activeForm && palm.activeForm.id === 1000),
  'form=' + (palm.activeForm && palm.activeForm.id));
check('game screen renders (character cards)', scrNz() > 3000, 'nz=' + scrNz());

// Charsel -> board form 1100: assign one character per player via
// the bottom-row icons; the app FrmShowObject's its OK button
// (1001) only after the last assignment, and its tap opens the
// board. (Drive corrected for ToDo 4: this used to tap the OK
// spot directly, which reached the board only through the
// phantom hit on the still-hidden button -- the same defect that
// made Pause restart the game. The real flow is pinned by
// test/amida-pause-test.js.) Same pressed-corner check on PLAY
// (§4-35; the user's screenshot showed the board itself was
// already fine unpressed -- the black only appears while pressed).
{
  const okBtn = palm.activeForm.objects.find(o => o.id === 1001);
  check('charsel OK (1001) starts hidden', !!okBtn && !!okBtn.hidden);
  for (const x of [17, 43, 69, 95, 121, 147]) {
    tap(x, 110, 200000, 1500000);
    run(1000000);
    if (!okBtn.hidden) break;
  }
  check('charsel OK (1001) shown after all assignments', !okBtn.hidden);
}
tap(114, 152, 200000, 3000000);
waitForm(1100); run(2000000);
check('board form 1100 reached', !!(palm.activeForm && palm.activeForm.id === 1100),
  'form=' + (palm.activeForm && palm.activeForm.id));
run(2000000);
const board1 = palm.activeForm;
const heapAtBoard1 = heapFree();
check('first board: RESUME (1104) at resource state (not usable)',
  !(ctl(1104).attr & 0x8000), 'attr=0x' + (ctl(1104).attr >>> 0).toString(16));
const playBtn = palm.activeForm.objects.find(o => o.id === 1101);
const playCorners = cornerVals(playBtn.bounds);
const playCenter = palm._getVal(palm._screenTarget(), 113, 152);
selects.length = 0;
setPen(113, 152, true); run(400000);
check('PLAY button tracks the press (state=1)', playBtn.state === 1, 'state=' + playBtn.state);
check('pressed PLAY corners show the background, not black',
  JSON.stringify(cornerVals(playBtn.bounds)) === JSON.stringify(playCorners),
  'before=' + JSON.stringify(playCorners) + ' pressed=' + JSON.stringify(cornerVals(playBtn.bounds)));
check('pressed PLAY still draws its selected bitmap', palm._getVal(palm._screenTarget(), 113, 152) !== playCenter);
setPen(113, 152, false); run(2000000);
check('PLAY press delivered ctlSelect 1101', selects.length === 1 && selects[0] === 1101,
  'selects=' + JSON.stringify(selects));
check('PLAY (1101) hidden by the app after PLAY', !!ctl(1101).hidden);
for (let i = 0; i < 20 && !(ctl(1103).attr & 0x8000); i++) run(1000000);
check('PAUSE (1103) usable after CtlShowControl (attr gains the usable bit)',
  !ctl(1103).hidden && !!(ctl(1103).attr & 0x8000),
  'attr=0x' + (ctl(1103).attr >>> 0).toString(16) + ' hidden=' + !!ctl(1103).hidden);
check('game animation is running', distinctFrames(6000000, 500000) >= 3);


// PAUSE: the same spot must now select 1103 -- never 1101 again --
// and the game must freeze.
let got = tapSelect(113, 152, 1103);
check('PAUSE press delivered ctlSelect 1103 (not a phantom PLAY)',
  got.length === 1 && got[0] === 1103, 'selects=' + JSON.stringify(got));
check('PAUSE (1103) hidden and RESUME (1104) shown in the paused state',
  !!ctl(1103).hidden && !ctl(1104).hidden && !!(ctl(1104).attr & 0x8000),
  '1103 hidden=' + !!ctl(1103).hidden + ' 1104 attr=0x' + (ctl(1104).attr >>> 0).toString(16));
check('game is frozen while paused', distinctFrames(8000000, 1000000) === 1);

// RESUME: the same spot now selects 1104 and the game runs on.
got = tapSelect(113, 152, 1104);
check('RESUME press delivered ctlSelect 1104', got.length === 1 && got[0] === 1104,
  'selects=' + JSON.stringify(got));
check('game animation resumes', distinctFrames(6000000, 500000) >= 3);

// Cancel out of the resumed game: PAUSE again, then Cancel
// (1102) back to setup. This completes the first game of the
// former cancel test (PLAY/PAUSE/Cancel), with the Resume leg
// inserted between the two pauses.
got = tapSelect(113, 152, 1103);
check('second PAUSE press delivered ctlSelect 1103',
  got.length === 1 && got[0] === 1103, 'selects=' + JSON.stringify(got));
got = tapSelect(53, 152, 1102); // Cancel (1102), left button
check('Cancel press delivered ctlSelect 1102', got.includes(1102),
  'selects=' + JSON.stringify(got));
check('setup form 1300 reached after Cancel', waitForm(1300));

// Second arrival: the board must have been rebuilt from its
// resource (new record, resource attrs), and PLAY must win the
// shared tap position again.
check('second drive to the board', driveToBoard());
run(2000000);
const board2 = palm.activeForm;
check('board form was rebuilt (new form record)', board2 !== board1);
check('rebuilt board: RESUME (1104) back at resource state (not usable)',
  !(ctl(1104).attr & 0x8000), 'attr=0x' + (ctl(1104).attr >>> 0).toString(16));
check('rebuilt board: PAUSE (1103) back at resource state (not usable)',
  !(ctl(1103).attr & 0x8000), 'attr=0x' + (ctl(1103).attr >>> 0).toString(16));
check('rebuilt board: PLAY (1101) usable and visible',
  !!(ctl(1101).attr & 0x8000) && !ctl(1101).hidden,
  'attr=0x' + (ctl(1101).attr >>> 0).toString(16) + ' hidden=' + !!ctl(1101).hidden);
const heapAtBoard2 = heapFree();
const replayGot = tapSelect(113, 152, 1101);
check('replay tap delivers ctlSelect 1101 (PLAY), not 1104 (RESUME)',
  replayGot.length === 1 && replayGot[0] === 1101, 'selects=' + JSON.stringify(replayGot));
check('replayed game actually runs (fresh game animation)',
  distinctFrames(6000000, 500000) >= 3);
// Back out of the running game for the heap loop: PAUSE -> Cancel.
tapSelect(113, 152, 1103);
tapSelect(53, 152, 1102);
check('back on setup for the heap loop', waitForm(1300));

// Heap stability: repeat the full round trip; the free total at
// each fresh board must not trend down (form rebuilds free what
// they allocate).
const CYCLES = 4; // 4 cycles + the 2 boards above = 6 heap samples; 8 cycles pushed the merged test past the 180s timeout on wall waits
const freeByCycle = [heapAtBoard1, heapAtBoard2];
let loopErr = null;
for (let c = 0; c < CYCLES && !loopErr; c++) {
  if (!driveToBoard()) { loopErr = 'driveToBoard failed at cycle ' + (c + 1); break; }
  run(2000000);
  freeByCycle.push(heapFree());
  const e = playPauseCancel();
  if (e) loopErr = 'cycle ' + (c + 1) + ': ' + e;
}
check('heap round-trip loop completed', loopErr === null, loopErr || undefined);
const lastFree = freeByCycle[freeByCycle.length - 1];
check('dynamic heap does not drain across form rebuilds',
  lastFree >= heapAtBoard2 - 512,
  'free by cycle: ' + freeByCycle.join(', '));

// Heap health across the whole run.
check('MemHandleNew never returned NULL', handleNewNull === 0, 'calls=' + handleNewCalls + ' nulls=' + handleNewNull);
check('MemHandleResize never failed', resizeFails === 0, 'calls=' + resizeCalls + ' fails=' + resizeFails);
check('no error-log entries', palm.errorLog.length === 0, JSON.stringify(palm.errorLog.map(e => e.kind)));
check('no unimplemented traps', palm.trapLog.length === 0,
  JSON.stringify(palm.trapLog.map(t => trapName(t.trap))));
check('no CPU error / no early exit', !cpu.error && !palm.appExited);

// Native-load segment for the arena check (§4-103; see the note
// at the top): the §4-33 pin is that this app's polling loop
// performs more cumulative MemHandleNew calls than the old
// 16,384-cell arena could ever serve, with zero NULL returns --
// the heap's cell recycling under the app's real workload. At the
// shipped 15 ms pacing the main run above accumulates only ~860
// calls, so the count is measured here on a fresh instance whose
// virtual clock races (+20 ms per _now() call): every pacing wait
// resolves on the next poll, restoring the app's unthrottled
// iteration rate, while TimGetTicks still advances only by the
// waits' tick credits. The setup screen is the §4-35 probe's
// polling phase, driven exactly as in evt-pacing-test.js (e).
{
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  let vnow2 = 0;
  palm2.nowFn = () => (vnow2 += 20);
  let newCalls2 = 0, newNull2 = 0;
  const origNew2 = palm2.traps[0xA01E];
  palm2.traps[0xA01E] = (os) => { const r = origNew2(os); newCalls2++; if (cpu2.d[0] === 0) newNull2++; return r; };
  launchApp(cpu2, palm2, new Uint8Array(fs.readFileSync(T + '../bundleApp/AmidaDeGoColor.prc')),
    { systemBytes, installedApps: installed });
  const PEN2 = 0xFF0000;
  function run2(n) { let i = 0; while (i < n && !cpu2.halted && !palm2.appExited && !cpu2.error) { cpu2.step(); i++; } }
  function setPen2(x, y, down) { cpu2.mem[PEN2] = down ? 1 : 0; cpu2.w16(PEN2 + 2, x); cpu2.w16(PEN2 + 4, y); }
  function tap2(x, y, hold, after) { setPen2(x, y, true); run2(hold || 150000); setPen2(x, y, false); run2(after || 3000000); }
  // Chunked, condition-driven budgets: at the racing clock every
  // step is real app work, so oversized fixed budgets burn tens
  // of seconds after the target state is already reached.
  for (let i = 0; i < 100 && !palm2.alert; i++) run2(100000);
  for (let i = 0; i < 2 && palm2.alert; i++) {
    const b = palm2.alert.buttons[0];
    tap2(Math.floor(b.x + b.w / 2), Math.floor(b.y + b.h / 2), 150000, 500000);
    for (let j = 0; j < 20 && palm2.alert; j++) run2(100000);
  }
  for (let i = 0; i < 100 && !(palm2.activeForm && palm2.activeForm.id === 1200); i++) run2(100000);
  tap2(80, 151, 200000, 500000); // START
  for (let i = 0; i < 100 && !(palm2.activeForm && palm2.activeForm.id === 1300); i++) run2(100000);
  check('native-load segment reaches setup form 1300', !!(palm2.activeForm && palm2.activeForm.id === 1300),
    'form=' + (palm2.activeForm && palm2.activeForm.id));
  const before2 = newCalls2;
  // Stop once the count is comfortably past the arena size
  // (measured ~72,728 calls in the full 2M steps); the pin is
  // exceeding 16,384 cumulative allocations with zero NULLs,
  // not the exact count.
  let steps2 = 0;
  while (steps2 < 2000000 && newCalls2 - before2 <= 25000) { run2(100000); steps2 += 100000; }
  check('cumulative allocations exceed the old 16384-cell arena (native load)',
    newCalls2 - before2 > 20000, 'calls=' + (newCalls2 - before2) + ' in ' + steps2 + ' steps on the setup screen');
  check('MemHandleNew never returned NULL under native load', newNull2 === 0,
    'calls=' + newCalls2 + ' nulls=' + newNull2);
  check('native-load segment: no CPU error / no early exit', !cpu2.error && !palm2.appExited);
}

// §4-34 unit matrix: _copyRectFast must be pixel-identical to the
// historical per-pixel implementation (reference below) across
// depths, LUTs, transparency, clipping and overlap -- and fast.
// Targets are plain {base,rowBytes,w,h,depth,bmpP} records over
// heap memory, the same shape _windowTarget produces.
{
  function mkTarget(w, h, depth, fill) {
    const rowBytes = Math.ceil(w / (8 / depth)) * 2;
    const p = palm.heap.alloc(rowBytes * h + 64);
    if (!p) throw new Error('heap exhausted in unit matrix');
    for (let i = 0; i < rowBytes * h; i++) cpu.w8(p + i, fill(i));
    return { base: p, rowBytes, w, h, depth, bmpP: 0 };
  }
  function freeTarget(t) { palm.heap.free(t.base); }
  function refCopy(src, dst, r, dx, dy, lut, transp) {
    for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) {
      const X = dx + i, Y = dy + j;
      if (X < 0 || Y < 0 || X >= dst.w || Y >= dst.h) continue;
      const v = palm._getVal(src, r.x + i, r.y + j);
      if (transp >= 0 && v === transp) continue;
      palm._setVal(dst, X, Y, lut ? lut[v] : v);
    }
  }
  function bytes(t) { const a = []; for (let i = 0; i < t.rowBytes * t.h; i++) a.push(cpu.r8(t.base + i)); return a.join(','); }
  const inv = []; for (let i = 0; i < 256; i++) inv[i] = 255 - i;
  const cases = [
    ['8->8 plain', 8, 8, null, -1, { x: 3, y: 2, w: 40, h: 30 }, 10, 12],
    ['8->8 transp', 8, 8, null, 0x5A, { x: 0, y: 0, w: 50, h: 40 }, 0, 0],
    ['8->8 lut', 8, 8, inv, -1, { x: 5, y: 5, w: 33, h: 21 }, 100, 90],
    ['8->8 clip neg', 8, 8, null, -1, { x: 0, y: 0, w: 30, h: 30 }, -7, -11],
    ['8->8 clip over', 8, 8, null, -1, { x: 0, y: 0, w: 30, h: 30 }, 145, 130],
    ['8->8 src oob', 8, 8, null, -1, { x: 140, y: 130, w: 40, h: 40 }, 0, 0],
    ['2->2 plain', 2, 2, null, -1, { x: 1, y: 1, w: 37, h: 25 }, 3, 4],
    ['4->4 transp', 4, 4, null, 9, { x: 2, y: 0, w: 29, h: 31 }, 17, 9],
    ['1->1 transp', 1, 1, null, 1, { x: 0, y: 0, w: 61, h: 17 }, 5, 3],
    ['2->8 lut', 2, 8, [10, 60, 130, 250], -1, { x: 0, y: 0, w: 44, h: 19 }, 20, 30],
    ['8->2 lut', 8, 2, null, -1, { x: 9, y: 9, w: 26, h: 26 }, 40, 40],
  ];
  let matrixOk = true, matrixDetail = '';
  for (const [name, sd, dd, lut, transp, r, dx, dy] of cases) {
    const fillS = (i) => (i * 37 + 11) & 0xFF, fillD = (i) => (i * 91 + 7) & 0xFF;
    const s1 = mkTarget(160, 160, sd, fillS), d1 = mkTarget(160, 160, dd, fillD);
    const s2 = mkTarget(160, 160, sd, fillS), d2 = mkTarget(160, 160, dd, fillD);
    palm._copyRectFast(s1, d1, r, dx, dy, lut, transp);
    refCopy(s2, d2, r, dx, dy, lut, transp);
    const same = bytes(d1) === bytes(d2);
    freeTarget(s1); freeTarget(d1); freeTarget(s2); freeTarget(d2);
    if (!same) { matrixOk = false; matrixDetail = name; break; }
  }
  // overlap: same buffer, shifted copy (fast path must decline)
  {
    const fill = (i) => (i * 53 + 3) & 0xFF;
    const t1 = mkTarget(160, 160, 8, fill), t2 = mkTarget(160, 160, 8, fill);
    palm._copyRectFast(t1, t1, { x: 10, y: 10, w: 60, h: 50 }, 14, 13, null, -1);
    refCopy(t2, t2, { x: 10, y: 10, w: 60, h: 50 }, 14, 13, null, -1);
    const same = bytes(t1) === bytes(t2);
    freeTarget(t1); freeTarget(t2);
    if (!same) { matrixOk = false; matrixDetail = 'overlap'; }
  }
  check('_copyRectFast identical to per-pixel reference (11 cases + overlap)', matrixOk, matrixDetail);

  // Speed: the app's real batch shape -- full-board copies plus
  // thousands of 17x17 transparent sprite copies.
  const sB = mkTarget(160, 160, 8, (i) => (i * 37 + 11) & 0xFF), dB = mkTarget(160, 160, 8, () => 0);
  const t0 = Date.now();
  for (let k = 0; k < 300; k++) palm._copyRectFast(sB, dB, { x: 0, y: 0, w: 160, h: 140 }, 0, 0, null, -1);
  for (let k = 0; k < 20000; k++) palm._copyRectFast(sB, dB, { x: 3, y: 3, w: 17, h: 17 }, 40, 40, null, 0x5A);
  const batchMs = Date.now() - t0;
  check('copy batch (300 board + 20k sprite copies) under 2000 ms', batchMs < 2000, batchMs + 'ms');
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
