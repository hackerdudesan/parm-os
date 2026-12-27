'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * PARM OS 3.5 - menu & modal alert integration tests (2026-11-21).
 * Menus open via the page's MENU button (palm.pressMenuButton(), the
 * silk-button equivalent) and, since §4-95, via a tap on the form's
 * title; controls near the top of a form outside the title box stay
 * tappable. Pull-down selection and alert
 * button taps go through the memory-mapped pen registers:
 *   Pyramid   : menu Options > New Game -> confirmation alert -> cards deal
 *   DiddleBug : menu Edit > Fill -> confirmation alert -> screen fills
 *   BigClock  : menu Info > About -> About alert -> dismiss
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const { saveFbPng } = require('./dump-png.js');

const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot(file, steps) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  // Pacing vs. suspension: an idle app parks between EvtGetEvent
  // polls (§4-36's rate limit; since §4-103 a fixed 15 ms no-event
  // wait, with no OFF switch), so cpu.suspended alone no longer
  // implies "still blocked inside the alert/menu modal". The
  // dismissal checks below therefore count "suspended only on an
  // 'evt' timed wait" as resumed, as the diddlebug/bigclock checks
  // already did. The suite pins menu/alert behavior, not pacing
  // (the pacing itself is pinned by test/evt-pacing-test.js).
  launchApp(cpu, palm, fs.readFileSync(file));
  const vrun0 = virtualRun(cpu, palm);
  const vrun = (n) => { try { vrun0(n); } catch (e) { s.fault = e; } };
  const s = {
    cpu, palm, fault: null,
    run: vrun,
    setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); },
    tap(x, y, s2 = 150000) { this.setPen(x, y, true); this.run(s2); this.setPen(x, y, false); this.run(s2); },
    // Press the page's MENU button (opens/closes the menu bar).
    openMenu() { palm.pressMenuButton(); this.run(200000); },
    px() { let n = 0; for (let i = 0; i < 3200; i++) { let b = cpu.mem[0xF00000 + i]; while (b) { n += b & 1; b >>= 1; } } return n; },
    // Depth-aware dark coverage: pixels whose PALETTE luminance is
    // dark, over the full 160x160 frame. px() above counts raw bits
    // in the first 3200 framebuffer bytes, which is only a fill
    // measure at 1bpp. Since §4-137 corrected the supported-depths
    // mask to 0x8B, DiddleBug stays at depth 8 (on the old 0x0F mask
    // it dropped to depth 1 after the query) and the bit count
    // degenerated into counting palette-index bits in the top 20
    // rows (~10039 for a COMPLETE fill). Luminance coverage is the
    // same physical quantity at any depth: measured pre-fill
    // ~1500/25600 dark, post-fill 22300/25600 (87.1%), identical on
    // the v129 and v130 builds -- the fill itself never regressed.
    darkPx() {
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
    // Tap the pull-down title at index i of the currently open menu.
    tapTitle(i) {
      const ui = palm.menuUI, t = ui.titleXs[i];
      this.tap(t.x + (t.w >> 1), 5);
    },
    // Tap item j of the currently open pull-down.
    tapItem(j) {
      const ui = palm.menuUI;
      this.tap(ui.pull.x + 12, ui.pull.y + 1 + j * 11 + 5);
    },
    tapAlertButton(j) {
      const b = palm.alert.buttons[j];
      this.tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 60000);
    },
  };
  s.run(steps);
  return s;
}
const DIR = __dirname + '/../bundleApp/';

// ---------- Pyramid: menu-driven New Game + confirmation alert ----------
{
  const s = boot(DIR + '../testapp/real/Pyramid.prc', 25000000);
  check('pyramid boots to event loop', !s.fault && !s.palm.appExited);
  const pxTitle = s.darkPx(); // ToDo 472: frame colour purple changes raw index-bit counts; dark coverage is depth/colour-stable
  // §4-47: the deal already happens at launch (the frmOpen
  // FrmDrawForm is a hardware no-op on a drawn form, so the cards
  // the app paints during startup survive). This check used to
  // assert the opposite -- an empty table until New Game -- which
  // was the bug itself.
  check('pyramid cards already dealt at launch (§4-47)', pxTitle > 10000, 'px ' + pxTitle);
  // §4-95 (ToDo 20): the title tap now opens the menu -- the
  // 2026-11-21 "never via screen taps" rule survives only outside
  // the title box: the Undo button at the top right keeps its taps.
  s.tap(20, 5);
  check('pyramid title tap opens the menu (§4-95)', !!s.palm.menuUI);
  s.tap(20, 5);
  check('pyramid second title tap closes the menu', !s.palm.menuUI);
  s.tap(141, 6); // "Undo" control, outside the title box
  check('pyramid top control outside the title stays live (no menu)', !s.palm.menuUI);
  s.openMenu();
  check('pyramid menu opens from MENU button', !!s.palm.menuUI,
    s.palm.menuUI && s.palm.menuUI.bar.pulldowns.map(p => p.title).join('/'));
  s.tapItem(0); // Options > New Game
  s.run(2000000);
  check('pyramid New Game asks for confirmation (alert up, CPU suspended)',
    !!s.cpu.suspended && !!s.palm.alert, s.palm.alert && s.palm.alert.title);
  if (s.palm.alert) {
    s.tapAlertButton(0); // Ok
    s.run(3000000);
    check('pyramid alert dismissed, CPU resumed', !s.palm.alert && (!s.cpu.suspended || (s.palm.timedWait && s.palm.timedWait.kind === 'evt')));
    check('pyramid cards dealt after New Game', s.darkPx() > 10000, 'px ' + pxTitle + ' -> ' + s.darkPx());
    saveFbPng(s.cpu, __dirname + '/shots/pyramid-newgame.png', 2);
  }
}

// ---------- DiddleBug: Edit > Fill -> alert -> screen fills ----------
{
  const s = boot(DIR + '../testapp/real/DiddleBug.prc', 20000000);
  check('diddlebug boots to event loop', !s.fault && !s.palm.appExited);
  s.openMenu();
  check('diddlebug menu opens', !!s.palm.menuUI,
    s.palm.menuUI && s.palm.menuUI.bar.pulldowns.map(p => p.title).join('/'));
  if (s.palm.menuUI) {
    s.tapTitle(1); // Edit
    const items = s.palm.menuUI.bar.pulldowns[1].items.map(i => i.text);
    const fillIdx = items.indexOf('Fill');
    check('diddlebug Edit pull-down shown', fillIdx >= 0, items.join('/'));
    if (fillIdx >= 0) {
      s.tapItem(fillIdx);
      s.run(2000000);
      check('diddlebug Fill asks for confirmation (alert up, CPU suspended)',
        !!s.cpu.suspended && !!s.palm.alert, s.palm.alert && s.palm.alert.title);
      if (s.palm.alert) {
        s.tapAlertButton(0); // "Fill Screen"
        s.run(3000000);
        // "Resumed" = out of the modal alert; idling in an EvtGetEvent
        // timed wait (Snakey pacing work) is the app's normal loop.
        check('diddlebug alert dismissed, CPU resumed', !s.palm.alert && (!s.cpu.suspended || (s.palm.timedWait && s.palm.timedWait.kind === 'evt')));
        check('diddlebug screen filled after Fill confirmed', s.darkPx() > 12000, 'dark=' + s.darkPx() + '/25600');
        saveFbPng(s.cpu, __dirname + '/shots/diddlebug-fill.png', 2);
      }
    }
  }
}

// ---------- BigClock: Info > About -> alert -> dismiss ----------
{
  const s = boot(DIR + '../testapp/real/BigClock.prc', 12000000);
  check('bigclock boots to event loop', !s.fault && !s.palm.appExited);
  s.openMenu();
  check('bigclock menu opens', !!s.palm.menuUI,
    s.palm.menuUI && s.palm.menuUI.bar.pulldowns.map(p => p.title).join('/'));
  if (s.palm.menuUI) {
    s.tapTitle(2); // Info
    const items = s.palm.menuUI.bar.pulldowns[2].items.map(i => i.text);
    const aboutIdx = items.indexOf('About');
    check('bigclock Info pull-down shown', aboutIdx >= 0, items.join('/'));
    if (aboutIdx >= 0) {
      s.tapItem(aboutIdx);
      s.run(2000000);
      check('bigclock About alert up (CPU suspended)',
        !!s.cpu.suspended && !!s.palm.alert, s.palm.alert && s.palm.alert.title);
      if (s.palm.alert) {
        saveFbPng(s.cpu, __dirname + '/shots/bigclock-about-alert.png', 2);
        s.tapAlertButton(0); // OK
        s.run(2000000);
        check('bigclock alert dismissed, CPU resumed', !s.palm.alert && (!s.cpu.suspended || (s.palm.timedWait && s.palm.timedWait.kind === 'evt')));
      }
    }
  }
}

// (The Space Trader scenario that used to live here was removed
// 2026-11-28 with the app itself: ToDo 15 was deleted by the user
// and SpaceTrader.prc was removed from the fixtures, §4-84.)

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
