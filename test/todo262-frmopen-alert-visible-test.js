require('./fixture-guard').need('testapp/Rally1000.prc');
'use strict';
/*
 * ToDo 262: an alert raised from a frmOpen handler must stay
 * visible (Rally 1000 startup, user report 2026-12-18).
 *
 * Rally 1000's frmOpen handler reads its app preferences; on a
 * first run there are none, so before drawing anything it calls
 * FrmCustomAlert(2001, ...) -- the "FYI / Restarting game" alert
 * with a single Ok button -- and only draws the game after the
 * alert resolves.
 *
 * In Parm the handler parks inside the alert (call68k modal
 * parking), so _frmDispatchEvent saw the frmOpen event as
 * unhandled with the form still undrawn and ran its fallback
 * _drawForm(form) -- painting the form (title plus the '.'
 * button) straight over the alert box. The alert stayed live
 * underneath (tapping the invisible Ok button's location did
 * proceed), but on screen there was no alert and nothing to
 * tap, so the app looked stuck on a near-blank form.
 *
 * The dispatch's post-handler drawing (the frmOpen fallback
 * draw, the frmUpdate fallback redraw) must not run while the
 * handler is parked on a modal; the fallback instead fires
 * from the handler's completion hook if it eventually returns
 * unhandled without drawing, preserving the old behaviour for
 * handlers that rely on it.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const APP = fs.readFileSync(path.join(ROOT, 'testapp/Rally1000.prc'));
const PEN = 0xFF0000;

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const run = virtualRun(cpu, palm, { base: 0 });
launchApp(cpu, palm, APP, {
  systemBytes: SYS, installedApps: [APP], embeddedApps: [],
});
run(5000000);

const a = palm.alert;
check('startup alert is up (FrmCustomAlert 2001)',
  !!a && a.id === 2001 && a.title === 'FYI' &&
  a.lines.join(' ') === 'Restarting game' &&
  a.buttons.length === 1 && a.buttons[0].label === 'Ok',
  a ? JSON.stringify({ id: a.id, title: a.title, lines: a.lines }) : 'no alert');

if (a) {
  const t = palm._screenTarget();
  const ink = (x, y) => palm._getVal(t, x, y) !== 0;
  // The alert box frame must actually be on screen, not painted
  // over by the frmOpen fallback form draw.
  let topEdge = 0;
  for (let x = a.box.x; x < a.box.x + a.box.w; x++)
    if (ink(x, a.box.y)) topEdge++;
  check('alert box top edge is visible', topEdge > a.box.w / 2,
    'ink ' + topEdge + '/' + a.box.w);
  // ToDo 573: the alert is a modal form; its frame is the 2px
  // outset of the bounds, so the left edge lives at box.x - 2.
  let leftEdge = 0;
  for (let y = a.box.y; y < a.box.y + a.box.h; y++)
    if (ink(a.box.x - 2, y)) leftEdge++;
  check('alert box left edge is visible', leftEdge > a.box.h / 2,
    'ink ' + leftEdge + '/' + a.box.h);
  // Title/message ink inside the box.
  let innerInk = 0;
  for (let y = a.box.y + 3; y < a.box.y + a.box.h - 3; y++)
    for (let x = a.box.x + 3; x < a.box.x + a.box.w - 3; x++)
      if (ink(x, y)) innerInk++;
  check('alert title/message/button ink is visible', innerInk > 100,
    'inner ink ' + innerInk);

  // Tap the (now visible) Ok button: the app must proceed past
  // startup and draw its game screen.
  const b = a.buttons[0];
  const cx = b.x + (b.w >> 1), cy = b.y + (b.h >> 1);
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, cx); cpu.w16(PEN + 4, cy);
  run(500000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, cx); cpu.w16(PEN + 4, cy);
  run(500000); run(5000000);
  check('alert dismissed by Ok tap', palm.alert === null);
  let screenInk = 0;
  for (let y = 0; y < 160; y++)
    for (let x = 0; x < 160; x++)
      if (ink(x, y)) screenInk++;
  check('app proceeds and draws the game screen',
    !palm.appExited && !cpu.error && screenInk > 5000,
    'ink ' + screenInk + ' exited=' + palm.appExited +
    ' err=' + cpu.error);
}
check('no unimplemented traps / error log entries',
  palm.trapLog.length === 0 && palm.errorLog.length === 0,
  JSON.stringify(palm.trapLog).slice(0, 200));

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
