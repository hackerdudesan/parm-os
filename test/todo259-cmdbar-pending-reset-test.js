require('./fixture-guard').need('testapp/Quarto.prc');
'use strict';
/*
 * ToDo 259 (§4-379): a command-bar selection still in its
 * feedback phase at an app switch must not leak into the next
 * app.
 *
 * The internal-281 1M-input monkey run (§4-377) recorded 9
 * Quarto abnormal exits. Every one followed the same pattern:
 * a DA action in the previous app tapped DA Launcher's
 * command-bar button, leaving the bar in its ~0.5 s feedback
 * phase with pendingAction {kind:'notify', type:'JDAl'}; the
 * monkey then host-switched to Quarto before the feedback
 * expired. resetAppSession() deletes the outgoing forms, and
 * _deleteForm() on the active form closes overlays through
 * _closeOverlaysForTransition() -> _cmdBarClose(), which
 * dispatched the pending notify into the RESIDENT
 * pendingNotifications queue. It was therefore delivered at
 * Quarto's first EvtGetEvent, DA Launcher's list (form 9900)
 * opened over Quarto before its own form 1000 ever loaded,
 * and when HOME's appStopEvent finally ended the visit
 * Quarto's PilotMain returned a garbage non-zero code
 * (0x5A5A0001 / 0x00010001 / 0x00200004 ...), which the
 * monkey counted as an abnormal exit. Fresh Quarto HOME
 * exits return 0; Quarto itself is not at fault.
 *
 * _cmdBarClose's own contract already says a session reset
 * discards the pending command so it can never leak into the
 * next app, and the recreate (fallback) switch path does
 * discard it (only pendingNotifications already queued are
 * exported). The persistent reset path contradicted both:
 * form teardown dispatched it. Fix: resetAppSession drops
 * the command bar's pendingAction before form teardown, so
 * the overlay close during teardown has nothing to dispatch.
 * Notifications already in pendingNotifications before the
 * switch are resident state and still carry, as before.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, parsePrc, parseDbImage } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
const QUARTO = fs.readFileSync(path.join(ROOT, 'testapp/Quarto.prc'));
const DA = fs.readFileSync(path.join(ROOT, 'bundleApp/DALauncher.prc'));
const OPTS = {
  systemBytes: SYS, installedApps: [MEMO, QUARTO, DA],
  embeddedApps: [MEMO],
};
const DA_NOTIFY = 0x4A44616C; // 'JDAl', DA Launcher's cmd-bar button

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm._setScreenMode(8, true);
const run = virtualRun(cpu, palm, { base: 0 });
launchApp(cpu, palm, MEMO, OPTS);
run(12000000);
check('outgoing Memo session is up',
  !!palm.activeForm && !cpu.error,
  'form=' + (palm.activeForm && palm.activeForm.id));

// A deferred notification queued before the switch is resident
// state and must still carry (reset-app-session-live pins it).
palm.pendingNotifications =
  [{ type: 0x74657374, bytes: new Uint8Array(4) }];

// Command-bar feedback phase: DA button selected, command not
// yet executed (the state the monkey DA action leaves behind
// when the feedback strip has not expired yet).
palm._cmdBarFeedback('Launch DA', { kind: 'notify', type: DA_NOTIFY });
check('cmd-bar feedback holds the pending notify',
  !!palm.cmdBar && !!palm.cmdBar.pendingAction &&
  palm.cmdBar.pendingAction.type === DA_NOTIFY);

const resetOpts = {
  installedPrCs: OPTS.installedApps.map(b => parseDbImage(new Uint8Array(b))),
  nextPrc: parsePrc(new Uint8Array(QUARTO)),
  systemPrc: parsePrc(new Uint8Array(SYS)),
};
check('live switch is not blocked',
  palm.canResetAppSession(resetOpts).ok,
  JSON.stringify(palm.resetBlockers(resetOpts)));
const reset = palm.resetAppSession(resetOpts);
check('resetAppSession succeeds', reset.ok === true,
  JSON.stringify(reset.reasons));
check('pending cmd-bar notify did not leak into resident queue',
  palm.pendingNotifications.length === 1 &&
  palm.pendingNotifications[0].type === 0x74657374,
  'pending=' + JSON.stringify(palm.pendingNotifications.map(n => n.type)));
check('command bar is gone after reset', palm.cmdBar === null);

// The incoming app starts clean: Quarto's own form loads, no
// DA list (form 9900) opens over it, and HOME exits with 0.
palm._setScreenMode(8, true);
launchApp(cpu, palm, QUARTO, OPTS);
run(2500000);
check('Quarto form 1000 loads (no DA list over it)',
  !!palm.activeForm && palm.activeForm.id === 1000 && !cpu.error,
  'form=' + (palm.activeForm && palm.activeForm.id));
cpu.mem[0xFF0006] = 1; // HOME
run(700000);
cpu.mem[0xFF0006] = 0;
run(700000);
check('Quarto HOME exit code is 0',
  palm.appExited && palm.exitCode === 0,
  'exited=' + palm.appExited + ' code=0x' +
  (palm.exitCode >>> 0).toString(16));

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
