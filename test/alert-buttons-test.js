'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc');
/*
 * §4-52: FrmAlert / FrmCustomAlert buttons.
 *
 * User report 2026-11-27 19:13: To Do's "Select Item" alert showed
 * its title and message but NO button, so it could not be closed.
 * Root cause: _showAlert centered the button row with
 * cx = bx + (boxW - btnRowW) / 2 and never floored it; whenever
 * (boxW - btnRowW) was odd the button x was fractional (66.5 for
 * this alert), and every framebuffer write at a fractional
 * coordinate silently no-ops -- the button frame and label were
 * never drawn (the hit test still worked, invisibly). Alerts whose
 * parity came out even (Pyramid, BigClock, ...) showed buttons,
 * which is why the suite never caught it.
 *
 * Fix: alert buttons are laid out and drawn as the standard button
 * controls they are on hardware, with geometry measured on the ROM
 * reference. ToDo 573 (2026-12-25) re-measured on the Palm IIIc
 * color reference (Todo2 "Select Item", DiddleBug "Fill Screen
 * Confirmation"): bounds height 12, width = label width + 9 with
 * a 36px minimum ("Fill Screen" 40 -> 49), first button at
 * bounds.x + 5, 6px gaps, the rounded frame drawn 1px outside
 * the bounds via _drawButtonFrame, no bold frame for the default
 * button, pressed = whole frame area inverted. (The §4-52
 * PalmVx measurements -- height 13, label + 10 -- are superseded;
 * see test/todo573-alert-appearance-test.js for the full form.)
 *
 * Premise updated for internal 280 (§4-374, ToDo 258): with
 * MemLocalIDToGlobal returning the handle for a handle-kind
 * LocalID (as documented), Memo Pad can lock its AppInfo block
 * and reads the real sortOrder, so a fresh MemoDB starts
 * Alphabetic (sortOrder=1), not Manual. Part B therefore
 * switches to Manual explicitly before creating its records;
 * before §4-374 the AppInfo lock returned NULL, sortOrder was
 * unreadable/0, and the test silently relied on that bug.
 *
 * Coverage: single-button alert (To Do "Select Item", incl. the
 * pressed rendering and dismissal), two-button alert where the
 * SECOND button is the safe answer (Memo Pad "Alphabetic Sort"
 * Yes/No -- No must not sort; the Yes path is pinned by
 * dm-insertion-sort-test.js), and two-button return-index
 * semantics with an app-visible effect on both answers
 * (DiddleBug "Fill Screen" / "Cancel").
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const PEN = 0xFF0000, FB = 0xF00000;
const DIR = __dirname + '/../bundleApp/';
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot(file, steps, opts) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false; // modal assertions equate suspension with the alert wait (see menu-alert-test)
  launchApp(cpu, palm, fs.readFileSync(file), opts);
  const vrun0 = virtualRun(cpu, palm);
  const vrun = (n) => { try { vrun0(n); } catch (e) { s.fault = e; } };
  const s = {
    cpu, palm, fault: null,
    run: vrun,
    setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); },
    tap(x, y, s2 = 150000) { this.setPen(x, y, true); this.run(s2); this.setPen(x, y, false); this.run(s2); },
    tapAlertButton(j, s2 = 200000) { const b = palm.alert.buttons[j]; this.tap(b.x + (b.w >> 1), b.y + (b.h >> 1), s2); },
    // framebuffer ink at the default 8bpp depth: any non-background byte
    ink(x, y) { return cpu.mem[FB + y * 160 + x] !== 0; },
    // Depth-aware full-frame ink: pixels whose PALETTE luminance is
    // dark. ink()/inkCount() above read raw bytes (byte != 0), which
    // conflates palette indices with darkness and only means "ink"
    // at the depth it was calibrated for; the luminance count is
    // the same physical quantity at any depth.
    darkCount() {
      const t = palm._screenTarget();
      const depth = t.depth || 1;
      const pal = palm.screenPaletteRGB();
      const mem = cpu.mem, base = t.base, rowBytes = t.rowBytes;
      const ppb = 8 / depth, mask = (1 << depth) - 1;
      let n = 0;
      for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
        let v;
        if (depth === 8) v = mem[base + y * rowBytes + x];
        else if (depth === 1) v = (mem[base + y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
        else { const byte = mem[base + y * rowBytes + ((x * depth) >> 3)]; v = (byte >> (8 - depth - (x % ppb) * depth)) & mask; }
        const rgb = pal[v] || [0, 0, 0];
        if (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] < 128) n++;
      }
      return n;
    },
    inkCount(x0, y0, w, h) { let n = 0; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (this.ink(x, y)) n++; return n; },
    get alertGone() { return !palm.alert && (!cpu.suspended || (palm.timedWait && palm.timedWait.kind === 'evt')); },
  };
  s.run(steps);
  return s;
}

// ---------- A. To Do "Select Item": single button, the reported case ----------
{
  const s = boot(DIR + 'ToDo.prc', 20000000);
  check('todo boots', !s.fault && !s.palm.appExited);
  s.tap(54, 153, 300000); // Details... with no record selected
  s.run(1000000);
  const a = s.palm.alert;
  check('Select Item alert is up', !!a && a.id === 2002 && a.title === 'Select Item', a && a.title);
  if (a) {
    const b = a.buttons[0];
    check('one button, label OK', a.buttons.length === 1 && b.label === 'OK', JSON.stringify(a.buttons.map(x => x.label)));
    check('button coords are integers', Number.isInteger(b.x) && Number.isInteger(b.y), 'x=' + b.x + ' y=' + b.y);
    check('button size matches ROM measurement (36x12, ToDo 573)', b.w === 36 && b.h === 12, b.w + 'x' + b.h);
    check('frame top edge drawn', s.ink(b.x + 2, b.y - 1));
    check('frame left side drawn', s.ink(b.x - 1, b.y + 4));
    check('frame right side drawn', s.ink(b.x + b.w, b.y + 4));
    check('rounded corner stays empty', !s.ink(b.x - 1, b.y - 1));
    check('label ink inside the button', s.inkCount(b.x, b.y, b.w, b.h) > 15, 'ink=' + s.inkCount(b.x, b.y, b.w, b.h));
    // pressed rendering: pen down on the button inverts the frame area
    s.setPen(b.x + (b.w >> 1), b.y + (b.h >> 1), true); s.run(80000);
    check('pressed button area is filled', s.ink(b.x + 2, b.y + 2) && s.palm.alert && s.palm.alert.pressed === 0);
    s.setPen(b.x + (b.w >> 1), b.y + (b.h >> 1), false); s.run(400000);
    check('alert dismissed by the button tap', s.alertGone);
    check('back on the To Do list', s.palm.activeForm && s.palm.activeForm.id === 1000, 'form=' + (s.palm.activeForm && s.palm.activeForm.id));
    check('no errors', s.palm.errorLog.length === 0 && !s.fault, JSON.stringify(s.palm.errorLog));
  }
}

// ---------- B. Memo Pad "Alphabetic Sort": two buttons, No = index 1 ----------
{
  const s = boot(DIR + 'MemoPad.prc', 25000000, { systemBytes: fs.readFileSync(DIR + 'System.prc') });
  const tapCtl = (o, s2) => { if (o) s.tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s2); };
  const openPrefs = () => {
    const bar = s.palm._currentMenu();
    let pdIdx = -1, j = -1;
    bar.bar.pulldowns.forEach((pd, i) => { const k = pd.items.findIndex(it => it.text.replace(/\x85$/,'') === 'Preferences'); if (k >= 0) { pdIdx = i; j = k; } });
    s.palm.pressMenuButton(); s.run(200000);
    // internal 292 Memo2 has a single Options pulldown, which the
    // MENU button already opens; tapping its title would close it.
    if (s.palm.menuUI.open !== pdIdx) {
      const t = s.palm.menuUI.titleXs[pdIdx];
      s.tap(t.x + (t.w >> 1), 5);
    }
    const ui = s.palm.menuUI;
    s.tap(ui.pull.x + 12, ui.pull.y + 1 + j * 11 + 5);
    s.run(300000);
  };
  const sortTrigger = () => s.palm.activeForm.objects.find(o => o.type === 1 && o.id === 1404);
  // Sort popup -> item idx (0 = Manual, 1 = Alphabetic). §4-87:
  // MemoPad2's sort list is one row tall; scroll the pop-up's
  // arrow strip until the row shows, then tap it.
  const chooseSort = (idx) => {
    tapCtl(sortTrigger()); s.run(300000);
    let guard = 0;
    while (s.palm.dynPopup && (idx < s.palm.dynPopup.top || idx >= s.palm.dynPopup.top + s.palm.dynPopup.vis) && guard++ < 24) {
      const b = s.palm.dynPopup.box;
      if (idx >= s.palm.dynPopup.top + s.palm.dynPopup.vis) s.tap(b.x + b.w - 6, b.y + b.h - 6);
      else s.tap(b.x + b.w - 6, b.y + 5);
      s.run(300000);
    }
    if (s.palm.dynPopup) { const b = s.palm.dynPopup.box; s.tap(b.x + 10, b.y + 1 + (idx - s.palm.dynPopup.top) * 11 + 5); s.run(300000); }
  };
  // Fresh MemoDB starts Alphabetic (§4-374 premise, see header):
  // switch to Manual first (no confirmation alert) so the
  // records below keep their creation order until the
  // Alphabetic Sort alert under test.
  openPrefs();
  check('memo sort trigger starts Alphabetic', (sortTrigger() || {}).text === 'Alphabetic', (sortTrigger() || {}).text);
  chooseSort(0); // Manual
  tapCtl(s.palm.activeForm.objects.find(o => o.type === 1 && o.text === 'OK'), 400000); s.run(800000);
  check('Manual switch needs no confirmation alert', !s.palm.alert && s.palm.activeForm.id === 1000,
    'alert=' + (s.palm.alert && s.palm.alert.title) + ' form=' + (s.palm.activeForm && s.palm.activeForm.id));
  for (const title of ['banana', 'apple', 'cherry']) {
    tapCtl(s.palm.activeForm.objects.find(o => o.type === 1 && o.text === 'New'), 400000); s.run(500000);
    for (const ch of title) { s.palm.queueKey(ch.charCodeAt(0)); s.run(60000); }
    s.run(300000);
    tapCtl(s.palm.activeForm.objects.find(o => o.type === 1 && o.text === 'Done'), 400000); s.run(500000);
  }
  const memoDb = s.palm.databases.find(d => d.name === 'MemoDB');
  const recTexts = () => memoDb.records.map(r => { const bb = s.palm.heap.blockForCell(r.cell); let t = ''; if (bb) for (let i = 0; i < bb.size && s.cpu.mem[bb.addr + i]; i++) t += String.fromCharCode(s.cpu.mem[bb.addr + i]); return t; });
  check('memo records created', JSON.stringify(recTexts()) === JSON.stringify(['banana', 'apple', 'cherry']), JSON.stringify(recTexts()));
  openPrefs();
  chooseSort(1); // Alphabetic
  tapCtl(s.palm.activeForm.objects.find(o => o.type === 1 && o.text === 'OK'), 400000); s.run(800000);
  const a = s.palm.alert;
  check('Alphabetic Sort confirmation is up', !!a && a.title === 'Alphabetic Sort', a && a.title);
  if (a) {
    check('buttons are Yes/No from the resource', JSON.stringify(a.buttons.map(b => b.label)) === JSON.stringify(['Yes', 'No']), JSON.stringify(a.buttons.map(b => b.label)));
    const [b0, b1] = a.buttons;
    check('two-button layout: integers, 12 tall, 6px gap',
      Number.isInteger(b0.x) && Number.isInteger(b1.x) && b0.h === 12 && b1.h === 12 && b1.x === b0.x + b0.w + 6,
      JSON.stringify(a.buttons));
    check('both frames drawn', s.ink(b0.x + 2, b0.y - 1) && s.ink(b1.x + 2, b1.y - 1));
    s.tapAlertButton(1, 400000); // No
    s.run(1000000);
    check('No dismisses the alert', s.alertGone);
    check('No did NOT sort (DmInsertionSort uncalled)', (s.palm.callCounts.get(0xA2B4) || 0) === 0);
    check('records keep manual order', JSON.stringify(recTexts()) === JSON.stringify(['banana', 'apple', 'cherry']), JSON.stringify(recTexts()));
    check('no errors', s.palm.errorLog.length === 0 && !s.fault, JSON.stringify(s.palm.errorLog));
  }
}

// ---------- C. DiddleBug Fill: return index drives the app ----------
{
  const s = boot(DIR + '../testapp/real/DiddleBug.prc', 20000000);
  check('diddlebug boots', !s.fault && !s.palm.appExited);
  const openFillAlert = () => {
    s.palm.pressMenuButton(); s.run(200000);
    if (!s.palm.menuUI) return false;
    const t = s.palm.menuUI.titleXs[1]; // Edit
    s.tap(t.x + (t.w >> 1), 5);
    const items = s.palm.menuUI.bar.pulldowns[1].items.map(i => i.text);
    const idx = items.indexOf('Fill');
    if (idx < 0) return false;
    const ui = s.palm.menuUI;
    s.tap(ui.pull.x + 12, ui.pull.y + 1 + idx * 11 + 5);
    s.run(2000000);
    return !!s.palm.alert;
  };
  const fbInk = () => s.darkCount();
  check('fill confirmation opens', openFillAlert(), s.palm.alert && s.palm.alert.title);
  if (s.palm.alert) {
    const a = s.palm.alert;
    check('buttons are Fill Screen/Cancel from the resource',
      JSON.stringify(a.buttons.map(b => b.label)) === JSON.stringify(['Fill Screen', 'Cancel']),
      JSON.stringify(a.buttons.map(b => b.label)));
    const [b0, b1] = a.buttons;
    check('widths follow label+9 (min 36, ToDo 573)', b0.w === 49 && b1.w === 36 && b1.x === b0.x + b0.w + 6, JSON.stringify(a.buttons));
    // DiddleBug's fill paints its canvas with the current pattern.
    // fbInk is now depth-aware dark coverage (palette luminance).
    // Measured on the v130 build at depth 8: ~1509 dark unfilled
    // vs ~22309 filled, so the bounds below sit far from both. The
    // old byte-count bounds (<1500 / >2500) dated from §4-52, when
    // the broken supported-depths mask (0x0F) made DiddleBug drop
    // to 1bpp and the unfilled frame measured ~284; with the mask
    // corrected to 0x8B (§4-137) the app stays at 8bpp, the
    // unfilled frame's own dark UI pixels alone measure ~1509, and
    // the <1500 Cancel bound sat exactly on that value, flipping
    // either way with a few stray pixels.
    s.tapAlertButton(1); // Cancel
    s.run(2000000);
    check('Cancel dismisses and does NOT fill', s.alertGone && fbInk() < 5000, 'ink=' + fbInk());
    check('fill confirmation reopens', openFillAlert());
    if (s.palm.alert) {
      s.tapAlertButton(0); // Fill Screen
      s.run(3000000);
      check('Fill Screen dismisses and fills the screen', s.alertGone && fbInk() > 12000, 'ink=' + fbInk());
    }
    check('no errors', s.palm.errorLog.length === 0 && !s.fault, JSON.stringify(s.palm.errorLog));
  }
}

console.log(failures === 0 ? 'ALERT BUTTONS ALL PASS' : ('ALERT BUTTONS FAILURES: ' + failures));
process.exit(failures === 0 ? 0 : 1);
