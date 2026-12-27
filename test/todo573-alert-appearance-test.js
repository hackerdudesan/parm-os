'use strict';
/*
 * ToDo 573 (user instruction 2026-12-25): the alert screen's
 * appearance differed from the reference emulator in every
 * comparison test; make it nearly identical (text and icon
 * rendering unchanged).
 *
 * Measured on the reference (CloudpilotEmu + the user's Palm
 * IIIc ROM, 2026-12-25): Todo2 "Select Item" (information,
 * 5 message lines, 1 button) and DiddleBug "Fill Screen
 * Confirmation" (confirmation, 2 lines, 2 buttons, help icon).
 * An alert is a modal form anchored to the screen bottom:
 * bounds x=2, w=156, bottom y=158, height 45 + 11/line, a
 * UIAlertFrame title band (12 rows, bold white centered title,
 * (i) help icon at the right end when the template has a
 * helpRscID), UIAlertFill body, the 2px dialog-frame outset
 * spanning the full width to y=159, message field at x=34
 * wrapping to the reference line breaks, buttons h=12,
 * w=max(36, label+9), first at bounds.x+5, 6px gaps, top at
 * bounds bottom-17.
 *
 * Before: a centered variable-width box with an inset double
 * border, title beside the icon, no title band, buttons
 * h=13 / label+10. After: frame+band pixels match the
 * reference except title glyphs (Todo2: 12px of 2240 in the
 * band rows; sides and bottom rows exact); the remaining
 * difference is Parm's font/icon, kept per the instruction.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm._setScreenMode(8, true);
  return { cpu, palm };
}
function rgbAt(palm, x, y) {
  const v = palm._getVal(palm._screenTarget(), x, y);
  return palm.screenPaletteRGB()[v];
}
const isPurple = (palm, x, y) => {
  const c = rgbAt(palm, x, y);
  return c && c[0] === 51 && c[1] === 0 && c[2] === 153; // UIAlertFrame
};
const isWhite = (palm, x, y) => {
  const c = rgbAt(palm, x, y);
  return c && c[0] === 255 && c[1] === 255 && c[2] === 255;
};

// ---- information, 5 lines, 1 button (Todo2 "Select Item") ----
{
  const { palm } = makeOs();
  palm._showAlert(2002, {
    type: 0, helpId: 0, title: 'Select Item',
    message: 'You must have a record selected to perform this command.  ' +
      'To select a record, tap on the description of the item.',
    buttons: ['OK'], defaultButton: 0,
  }, null);
  const a = palm.alert;
  check('info: reference line breaks (5 lines)', a.lines.length === 5 &&
    a.lines[0] === 'You must have a record' &&
    a.lines[4] === 'description of the item.', JSON.stringify(a.lines));
  check('info: box is the reference bounds (2,58,156,100)',
    a.box.x === 2 && a.box.y === 58 && a.box.w === 156 && a.box.h === 100,
    JSON.stringify(a.box));
  check('info: OK button bounds (7,141,36,12)',
    a.buttons.length === 1 && a.buttons[0].x === 7 && a.buttons[0].y === 141 &&
    a.buttons[0].w === 36 && a.buttons[0].h === 12, JSON.stringify(a.buttons));
  check('info: title band is UIAlertFrame purple across the width',
    isPurple(palm, 2, 58) && isPurple(palm, 80, 63) && isPurple(palm, 157, 69));
  check('info: frame outset rows (top y=56 inset, sides 2px, bottom y=159)',
    isWhite(palm, 0, 56) && isPurple(palm, 2, 56) && isPurple(palm, 157, 56) &&
    isWhite(palm, 158, 56) && isPurple(palm, 0, 100) && isPurple(palm, 1, 100) &&
    isPurple(palm, 158, 100) && isPurple(palm, 159, 100) &&
    isPurple(palm, 2, 159) && isPurple(palm, 157, 159) && isWhite(palm, 0, 159));
  check('info: body is UIAlertFill white', isWhite(palm, 80, 100) && isWhite(palm, 150, 135));
  check('info: no help icon without a help resource',
    palm._alertHelpRect() === null && isPurple(palm, 150, 60));
}

// ---- confirmation, 2 lines, 2 buttons, help icon (DiddleBug) ----
{
  const { palm } = makeOs();
  palm._showAlert(8304, {
    type: 1, helpId: 5806, title: 'Fill Screen Confirmation',
    message: 'Are you sure you want to fill the screen?',
    buttons: ['Fill Screen', 'Cancel'], defaultButton: 1,
  }, null);
  const a = palm.alert;
  check('confirm: reference line breaks (2 lines)',
    JSON.stringify(a.lines) === JSON.stringify(['Are you sure you want', 'to fill the screen?']),
    JSON.stringify(a.lines));
  check('confirm: box is the reference bounds (2,91,156,67)',
    a.box.x === 2 && a.box.y === 91 && a.box.w === 156 && a.box.h === 67,
    JSON.stringify(a.box));
  check('confirm: button bounds (7,141,49,12) and (62,141,36,12)',
    a.buttons[0].x === 7 && a.buttons[0].w === 49 && a.buttons[0].h === 12 &&
    a.buttons[1].x === 62 && a.buttons[1].w === 36 && a.buttons[1].y === 141,
    JSON.stringify(a.buttons));
  const hr = palm._alertHelpRect();
  check('confirm: help icon rect at the band right end (146,91,10,10)',
    hr && hr.x === 146 && hr.y === 91 && hr.w === 10 && hr.h === 10, JSON.stringify(hr));
  check('confirm: help icon disc is white on the band', isWhite(palm, 150, 91));
}

// ---- warning / error / short / overlong messages ----
{
  const { palm } = makeOs();
  palm._showAlert(1, { type: 2, helpId: 0, title: 'Warning',
    message: 'This is a warning message with two buttons.',
    buttons: ['OK', 'Cancel'], defaultButton: 1 }, null);
  check('warning: 3 lines, box (2,80,156,78), buttons at the bottom row',
    palm.alert.lines.length === 3 && palm.alert.box.y === 80 &&
    palm.alert.box.h === 78 && palm.alert.buttons[0].y === 141,
    JSON.stringify(palm.alert.box));
}
{
  const { palm } = makeOs();
  palm._showAlert(2, { type: 3, helpId: 0, title: 'Error',
    message: 'Something failed.', buttons: ['OK'], defaultButton: 0 }, null);
  check('error: 1 line, box (2,102,156,56)',
    palm.alert.box.y === 102 && palm.alert.box.h === 56, JSON.stringify(palm.alert.box));
}
{
  const { palm } = makeOs();
  const long = Array.from({ length: 30 }, (_, i) => 'line' + i).join('\n');
  palm._showAlert(3, { type: 0, helpId: 0, title: 'Long',
    message: long, buttons: ['OK'], defaultButton: 0 }, null);
  check('overlong: box stays on screen (10 lines shown, buttons reachable)',
    palm.alert.box.y === 3 && palm.alert.box.h === 155 &&
    palm.alert.buttons[0].y === 141, JSON.stringify(palm.alert.box));
}
{
  const { cpu, palm } = makeOs();
  palm._fatalStop('Fatal Error', ['Uncaught exception 0x3']);
  check('fatal stop: same alert form (band purple, halted)',
    cpu.halted && isPurple(palm, 80, 108) && isPurple(palm, 0, 130));
}

// ---- help icon tap: FrmHelp over the alert, back to the alert ----
// Real app path (DiddleBug Fill confirmation, help tSTR 5806);
// skipped when the third-party fixture is absent.
const diddle = path.join(__dirname, '..', 'testapp', 'real', 'DiddleBug.prc');
if (fs.existsSync(diddle)) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, fs.readFileSync(diddle), {
    systemBytes: fs.readFileSync(path.join(__dirname, '..', 'bundleApp', 'System.prc')),
  });
  const run = virtualRun(cpu, palm);
  run(20000000);
  const PEN = 0xFF0000;
  const tap = (x, y, n = 300000) => {
    cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(n);
    cpu.mem[PEN] = 0; run(n);
  };
  palm.pressMenuButton(); run(200000);
  const t = palm.menuUI.titleXs[1];
  tap(t.x + (t.w >> 1), 5);
  const items = palm.menuUI.bar.pulldowns[1].items.map(i => i.text);
  const ui = palm.menuUI;
  tap(ui.pull.x + 12, ui.pull.y + 1 + items.indexOf('Fill') * 11 + 5);
  run(2000000);
  check('diddlebug: Fill confirmation up with help icon',
    !!palm.alert && palm.alert.helpId === 5806 && !!palm._alertHelpRect(),
    palm.alert && ('helpId=' + palm.alert.helpId));
  if (palm.alert) {
    const hr = palm._alertHelpRect();
    tap(hr.x + 5, hr.y + 5, 200000);
    run(500000);
    check('diddlebug: (i) tap opens FrmHelp over the alert',
      !!palm.helpDlg && !!palm.alert && palm.alert.result === null);
    if (palm.helpDlg) {
      const b = palm.helpDlg.okBtn;
      tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 200000);
      run(500000);
      check('diddlebug: Done returns to the alert',
        !palm.helpDlg && !!palm.alert && palm.alert.result === null);
    }
    if (palm.alert) {
      const b = palm.alert.buttons[1]; // Cancel
      tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 200000);
      run(1000000);
      check('diddlebug: Cancel still dismisses after help',
        !palm.alert && !cpu.error, cpu.error || '');
    }
  }
} else {
  console.log('SKIP diddlebug help-icon flow (fixture absent)');
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
