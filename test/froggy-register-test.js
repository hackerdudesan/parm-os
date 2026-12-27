'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/Froggy.prc');
/*
 * ToDo 52 (§4-175): Froggy's registration form (1000) in an
 * unregistered install must show the bold captions the app paints
 * itself ("UNREGISTERED", "Please register this game!", "v 2.0")
 * and only the [Preferences] and [Start] buttons. Two general-path
 * OS defects broke it:
 *
 * 1) CtlSetUsable / CtlSetEnabled read their Boolean argument as
 *    "either byte of the word slot". Froggy (a CodeWarrior build)
 *    pushes the value in the slot's HIGH byte with residue below
 *    (0x00AC / 0x0010 for false), so the either-byte reading turned
 *    its false into true and the Restart (1001) and Continue (1002)
 *    buttons it hides at frmOpen stayed usable and were drawn.
 *    The handlers now use the WinScreenMode-style disambiguation:
 *    a word <= 1 is the plain value, anything larger carries its
 *    value in the high byte.
 *
 * 2) _drawForm blanked the whole window before drawing a form's
 *    objects. The erase-before-draw is documented for MODAL forms
 *    only ("As of the 3.5 OS, for modal forms, [FrmDrawForm] will
 *    erase what is underneath before drawing" -- Palm OS
 *    Programming, 2nd ed.); Froggy's form is non-modal and its
 *    handler paints the captions with WinDrawChars BEFORE calling
 *    FrmDrawForm, so Parm's fill wiped them. _drawForm now erases
 *    only for modal forms. (The companion fix in FrmGotoForm --
 *    not clearing the drawn flag when there are no save-behind
 *    bits -- keeps the frmCloseEvent default erase working for
 *    plain forms; datebook-details-restore-test.js pins that.)
 *
 * Verified against the ROM reference (tools/compare): ink
 * 1605 -> 2779 vs ref 2773, whole-screen ink-mask mismatch 66 px
 * (the residual gray diff is the app drawing its logo in color on
 * a color device, where the Vx reference renders gray).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const systemBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')));
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let vnow = 0;
palm.nowFn = () => vnow;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../testapp/Froggy.prc'))), { systemBytes });

function run(n) { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; if ((i & 16383) === 0) vnow += 10; } }
function bandInk(x0, x1, y0, y1) { const t = palm._screenTarget(); let c = 0; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (palm._getVal(t, x, y) !== 0) c++; return c; }

// ---- boot through the logo animation to the registration form ----
let n = 0;
while (n < 8000000 && !cpu.halted && !palm.appExited && !cpu.error &&
       !(palm.activeForm && palm.activeForm.id === 1000 && (palm.callCounts.get(0xA11D) || 0) >= 1)) { cpu.step(); n++; }
run(3000000);
check('registration form (1000) is active', !!palm.activeForm && palm.activeForm.id === 1000,
  'form=' + (palm.activeForm && palm.activeForm.id));

const form = palm.activeForm;
const obj = (id) => form.objects.find(o => o.id === id);
check('Restart (1001) is not usable after the handler runs', !!obj(1001) && !(obj(1001).attr & 0x8000),
  'attr=0x' + (obj(1001) ? obj(1001).attr.toString(16) : '?'));
check('Continue (1002) is not usable after the handler runs', !!obj(1002) && !(obj(1002).attr & 0x8000),
  'attr=0x' + (obj(1002) ? obj(1002).attr.toString(16) : '?'));
check('Preferences (1003) stays usable', !!obj(1003) && !!(obj(1003).attr & 0x8000));
check('Start (1010) stays usable', !!obj(1010) && !!(obj(1010).attr & 0x8000));

// The captions the app paints by hand before FrmDrawForm must survive it.
check('"UNREGISTERED" caption is on screen', bandInk(40, 120, 0, 11) > 100, 'ink=' + bandInk(40, 120, 0, 11));
check('"Please register this game!" caption is on screen', bandInk(20, 140, 88, 100) > 100, 'ink=' + bandInk(20, 140, 88, 100));
check('"v 2.0" caption is on screen', bandInk(115, 150, 25, 40) > 10, 'ink=' + bandInk(115, 150, 25, 40));
// The hidden Continue button (72..112, 143..155) must leave no frame.
check('no Continue button is drawn', bandInk(72, 112, 143, 155) === 0, 'ink=' + bandInk(72, 112, 143, 155));

check('no CPU error', !cpu.error, String(cpu.error || ''));
check('no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('errorLog stayed empty', (palm.errorLog || []).length === 0, JSON.stringify(palm.errorLog || []));

console.log(fails === 0 ? 'FROGGY-REGISTER ALL PASS' : 'FROGGY-REGISTER FAILURES: ' + fails);
process.exit(fails === 0 ? 0 : 1);
