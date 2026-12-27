'use strict';
/*
 * PARM OS 3.5 - menu-open keyDown semantics (ToDo 58).
 *
 * User report 2026-11-30: with a menu open in To Do / Date Book,
 * pressing the page up/down buttons left fragments of the menu (and
 * of the scrolled background) on screen after the menu closed.
 *
 * Measured on the reference emulator (real Palm OS 3.5, Palm Vx):
 *   - Date Book day view, Record menu open, page down: the menu is
 *     GONE and the day has advanced (the key reached the app).
 *     Page up returns to the original day, menu still gone.
 *   - Memo Pad edit view, menu open, letter key 'z': the menu is
 *     gone and the character reached the field.
 * So on hardware a keyDown first DISMISSES the menu (the saved
 * screen is restored) and is then handed to the application
 * unhandled -- except a command shortcut (commandKeyMask + an
 * item's command character), which fires the item instead.
 *
 * Parm used to return the key unhandled WITHOUT dismissing: the
 * app redrew over the still-drawn pull-down, and the eventual
 * close restored the by-then-stale saved copy over the app's new
 * state, leaving fragments of both on screen.
 *
 * This suite pins the hardware order on the reference Date Book and
 * Memo Pad binaries: menu + page key -> menu dismissed, frame
 * pixel-identical to the same key pressed with no menu open;
 * menu + letter key -> menu dismissed, frame back to the pre-menu
 * frame up to the app's own per-key redraw noise (a few dozen
 * pixels; a lingering menu overlay would cost >1500).
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, EV } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot(file, steps) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false; // pacing is not what this suite pins (see menu-alert-test)
  launchApp(cpu, palm, fs.readFileSync(file), {
    systemBytes: fs.readFileSync(__dirname + '/../bundleApp/System.prc'),
  });
  const vrun0 = virtualRun(cpu, palm);
  const vrun = (n) => { try { vrun0(n); } catch (e) { s.fault = e; } };
  const s = {
    cpu, palm, fault: null,
    run: vrun,
    setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); },
    tap(x, y, s2 = 150000) { this.setPen(x, y, true); this.run(s2); this.setPen(x, y, false); this.run(s2); },
    fb() { return Buffer.from(cpu.mem.slice(0xF00000, 0xF00000 + palm._fbSize())); },
    key(chr) { palm.queueKey(chr); this.run(600000); },
    cmdKey(chr) { // a Graffiti command-stroke character: commandKeyMask set
      palm.eventQueue.push(palm._makeEvent(EV.keyDown, { chr, modifiers: 0x0008 }));
      this.run(600000);
    },
  };
  s.run(steps);
  return s;
}
const DIR = __dirname + '/../bundleApp/';
const fbEq = (a, b) => a.equals(b);
const fbDiff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };

// ---------- Date Book: page keys with the Record menu open ----------
{
  const s = boot(DIR + 'Datebook.prc', 15000000);
  check('datebook boots to the day view', !s.fault && !s.palm.appExited && !!s.palm.activeForm,
    s.fault && String(s.fault));
  const S0 = s.fb();

  // Clean control: the same keys with no menu open.
  s.key(0x0C); // page down
  const D = s.fb();
  check('clean page down reaches the app (frame changes)', !fbEq(S0, D),
    'diff px ' + fbDiff(S0, D));
  s.key(0x0B); // page up
  check('clean page up restores the start frame exactly', fbEq(S0, s.fb()),
    'diff px ' + fbDiff(S0, s.fb()));

  // Menu open, then page down: hardware dismisses the menu first,
  // then the app scrolls -- the result must equal the clean D.
  s.palm.pressMenuButton(); s.run(300000);
  check('menu opens (MENU button)', !!s.palm.menuUI);
  const M = s.fb();
  check('menu-open frame differs from the day view', !fbEq(S0, M));
  s.key(0x0C);
  check('page down dismisses the menu', !s.palm.menuUI);
  check('menu + page down frame == clean page down frame', fbEq(D, s.fb()),
    'diff px ' + fbDiff(D, s.fb()));
  s.key(0x0B);
  check('page up after dismissal restores the start frame exactly', fbEq(S0, s.fb()),
    'diff px ' + fbDiff(S0, s.fb()));

  // A command key that matches NO item's shortcut also dismisses
  // and falls through (no alert, no menu event side effects). The
  // frame is compared with a tolerance: the app itself redraws a
  // few dozen pixels on every keyDown (caret/current-time marker
  // phase -- measured 45-70 px for a repeated clean key), while a
  // lingering menu overlay would cost >2000 px.
  s.palm.pressMenuButton(); s.run(300000);
  check('menu reopens', !!s.palm.menuUI);
  s.cmdKey(0x71); // Cmd+'q' -- no Date Book menu item uses 'q'
  check('unmatched command key dismisses the menu', !s.palm.menuUI);
  check('unmatched command key: no menu residue (diff within app redraw noise)',
    fbDiff(S0, s.fb()) < 300, 'diff px ' + fbDiff(S0, s.fb()));
  check('no errors logged', s.palm.errorLog.length === 0, JSON.stringify(s.palm.errorLog));
}

// ---------- Memo Pad edit view: a letter key with the menu open ----------
// (In the list view a letter key CREATES a memo -- genuine Memo Pad
// behaviour -- so the letter case is pinned on the edit form, where
// a letter is plain field input.)
{
  const s = boot(DIR + 'MemoPad.prc', 12000000);
  check('memo pad boots to the list form', !s.fault && !s.palm.appExited &&
    !!s.palm.activeForm && s.palm.activeForm.id === 1000);
  s.key(0x7A); // 'z' in the list view creates memo 1 and opens the edit form
  check('edit form opens (letter created a memo)', !!s.palm.activeForm &&
    s.palm.activeForm.id === 1100, s.palm.activeForm && ('form ' + s.palm.activeForm.id));
  const A = s.fb();
  s.palm.pressMenuButton(); s.run(300000);
  check('menu opens on the edit form (MENU button)', !!s.palm.menuUI);
  s.key(0x79); // 'y'
  check('letter key dismisses the menu', !s.palm.menuUI);
  // The letter reached the field: the frame moved on from the
  // pre-menu edit view by a typing-sized diff (measured ~45 px),
  // nowhere near a lingering menu overlay (>1500 px).
  const d = fbDiff(A, s.fb());
  check('letter reached the field, no menu residue', d > 0 && d < 300, 'diff px ' + d);
  check('no errors logged', s.palm.errorLog.length === 0, JSON.stringify(s.palm.errorLog));
}

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
