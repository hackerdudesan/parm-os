'use strict';
/*
 * ToDo 174 (previous-screen residue), §4-252: OS overlays that
 * save the pixels they cover (menu, dynamic popup list, command
 * bar) must not survive a form transition. Their saved copies
 * describe the outgoing form's screen; when the app moved to
 * another form with an overlay still up (FrmGotoForm /
 * FrmCloseAllForms from a key/nil handler, FrmReturnToForm,
 * FrmDoDialog end, deleting the active form), the overlay state
 * stayed alive over the new form and closing it later restored
 * the previous screen verbatim over the new one -- measured
 * headlessly on Memo Pad: menu + FrmCloseAllForms + repaint +
 * menu close resurrected all 25,600 pixels of the old screen,
 * and a dynamic popup resurrected its 1,352-pixel rectangle.
 * The app-switch path was already covered (resetAppSession
 * clears the framebuffer and the session overlay state, pinned
 * in reset-app-session-live-test.js); this pins the in-app
 * form-transition paths. A display-depth change likewise drops
 * the overlays, whose saved copies are packed at the old depth.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const FB = 0xF00000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  launchApp(cpu, palm,
    fs.readFileSync(__dirname + '/../bundleApp/MemoPad.prc'), {
      systemBytes:
        fs.readFileSync(__dirname + '/../bundleApp/System.prc'),
    });
  const s = {
    cpu, palm,
    run: vrun,
    trap(t, args) {
      cpu.a[7] = 0x60000;
      for (let i = 0; i < 32; i++) cpu.w8(0x60000 + i, 0);
      (args || []).forEach((a, i) => {
        if (a.s === 2) cpu.w16(0x60000 + i * 2, a.v);
        else cpu.w32(0x60000 + i * 4, a.v);
      });
      palm.traps[t](palm);
    },
    paint(v) { cpu.mem.fill(v, FB, FB + 160 * 160); },
    diffFrom(v) {
      let n = 0;
      for (let i = 0; i < 160 * 160; i++)
        if (cpu.mem[FB + i] !== v) n++;
      return n;
    },
  };
  s.run(12000000);
  return s;
}

// ---- menu open -> FrmGotoForm: menu state must not carry over ----
{
  const s = boot();
  s.palm.pressMenuButton(); s.run(1000000);
  check('menu opens on Memo list form', !!s.palm.menuUI);
  s.trap(0xA19B, [{ v: 1000, s: 2 }]); // FrmGotoForm(1000)
  s.run(3000000);
  check('FrmGotoForm closes the menu overlay', !s.palm.menuUI);
  check('incoming form is up after goto',
    !!s.palm.activeForm && s.palm.activeForm.id === 1000);
  // MENU again must OPEN a fresh menu, not close a stale one
  // (which restored the pre-goto screen over the new form).
  s.palm.pressMenuButton(); s.run(1000000);
  check('MENU after goto opens a fresh menu', !!s.palm.menuUI);
}

// ---- menu open -> FrmCloseAllForms: no whole-screen resurrection ----
{
  const s = boot();
  s.palm.pressMenuButton(); s.run(1000000);
  check('menu opens (close-all scenario)', !!s.palm.menuUI);
  s.trap(0xA1A1, []); // FrmCloseAllForms
  check('FrmCloseAllForms closes the menu overlay', !s.palm.menuUI);
  s.paint(0x77); // the next form paints its screen
  s.palm.pressMenuButton(); s.run(200000);
  check('no previous screen resurrects after close-all',
    s.diffFrom(0x77) === 0, 'diff=' + s.diffFrom(0x77));
}

// ---- dynamic popup open -> FrmCloseAllForms ----
{
  const s = boot();
  const f = s.palm.activeForm;
  s.palm._openDynPopup(f,
    { bounds: { x: 100, y: 20, w: 50, h: 22 },
      items: ['One', 'Two'], selection: 0, topItem: 0, font: 0 },
    { id: 9999, ptr: 0, text: 'One' });
  check('dynamic popup opens', !!s.palm.dynPopup);
  s.trap(0xA1A1, []); // FrmCloseAllForms
  check('FrmCloseAllForms closes the dynamic popup', !s.palm.dynPopup);
  s.paint(0x77);
  s.palm._closeDynPopup(false); // must be a no-op now
  check('no popup rectangle resurrects after close-all',
    s.diffFrom(0x77) === 0, 'diff=' + s.diffFrom(0x77));
}

// ---- command bar open -> FrmCloseAllForms ----
{
  const s = boot();
  s.palm.pressCommandButton(); s.run(1000000);
  check('command bar opens', !!s.palm.cmdBar);
  s.trap(0xA1A1, []); // FrmCloseAllForms
  check('FrmCloseAllForms closes the command bar', !s.palm.cmdBar);
}

// ---- deleting the active form with a popup up ----
{
  const s = boot();
  const f = s.palm.activeForm;
  s.palm._openDynPopup(f,
    { bounds: { x: 100, y: 20, w: 50, h: 22 },
      items: ['One', 'Two'], selection: 0, topItem: 0, font: 0 },
    { id: 9999, ptr: 0, text: 'One' });
  s.palm._deleteForm(f, true);
  check('deleting the active form closes its popup', !s.palm.dynPopup);
  check('no popup pixels remain after form delete',
    s.diffFrom(0) === 0, 'ink=' + s.diffFrom(0));
}

// ---- display-depth change drops overlays (saved copies are
// packed at the old depth and must never be restored) ----
{
  const s = boot();
  s.palm.pressMenuButton(); s.run(1000000);
  check('menu opens (depth scenario)', !!s.palm.menuUI);
  s.palm._setScreenMode(1, false);
  check('depth change drops the menu overlay', !s.palm.menuUI);
  check('depth change leaves a blank screen', s.diffFrom(0) === 0);
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
