'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * ToDo 233: host IME raised over Date Book's Event Details dialog.
 *
 * User report (2026-12-14, screenshot): the Event Details screen
 * takes no text input, yet the phone IME is up over it. Asked to
 * fix it and, once the cause is known, to look for and fix the
 * same class of error elsewhere.
 *
 * Cause: the Details form (1300, FrmPopupForm) DOES contain a
 * field -- 1308, the alarm advance-minutes field -- and the app
 * leaves it focused. While the Alarm checkbox is off the field is
 * not usable (attr 0x3262: editable + singleLine + numeric, but
 * the usable bit 0x8000 is clear) and nothing of it is drawn.
 * textInputActive() only tested the editable bit (0x2000), so the
 * page raised the IME bridge over a field the user cannot see.
 * Checking Alarm makes the field usable (attr 0xB262) and drawn,
 * and then text input really is possible.
 *
 * Fix (general path): textInputActive() requires the focused
 * field to be editable AND usable AND not FrmHideObject-hidden.
 * The same "field-less" test in _drainModalTextKeys now uses the
 * same definition, so a FrmDoDialog whose only field is hidden /
 * non-usable / non-editable drains text keys instead of leaking
 * them to the form underneath after it closes.
 */
require('./fixture-guard').need('bundleApp/Datebook.prc', 'bundleApp/System.prc');
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const PEN = 0xFF0000;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

// ---- Real app: Date Book Event Details, alarm off/on ----
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')),
    { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
  const run = virtualRun(cpu, palm);
  const setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, s) => { setPen(x, y, true); run(s || 300000); setPen(x, y, false); run(s || 300000); };
  const tapObj = (fid, oid) => {
    const o = palm._formById(fid).objects.find(q => q.id === oid);
    tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), 400000);
    run(1000000);
  };
  run(5000000);
  tap(55, 153, 400000); run(2000000); // New
  if (palm.selTime) { tap(25, 146, 400000); run(1500000); }
  for (const ch of 'Test') { palm.queueKey(ch.charCodeAt(0)); run(120000); }
  run(500000);
  tap(80, 23, 400000); run(800000); // commit / select the row
  ok(palm.textInputActive(), 'day view editing: text input active');

  tapObj(1000, 1016); // Details
  const f = palm.activeForm;
  ok(f && f.id === 1300, 'Event Details open (form 1300)', f && f.id);
  const fld = f.objects.find(o => o.id === 1308);
  ok(f.focusObj === fld && !(fld.attr & 0x8000) && (fld.attr & 0x2000),
    'alarm-minutes field focused but not usable (attr 0x' + fld.attr.toString(16) + ')');
  ok(!palm.textInputActive(),
    'Event Details, alarm off: host IME must stay down (no visible field)');

  tapObj(1300, 1307); // Alarm checkbox on: minutes field appears
  ok(!!(fld.attr & 0x8000), 'alarm on: minutes field usable (attr 0x' + fld.attr.toString(16) + ')');
  ok(palm.textInputActive(),
    'Event Details, alarm on: minutes field is editable, IME may rise');

  tapObj(1300, 1307); // Alarm off again
  ok(!palm.textInputActive(), 'alarm off again: host IME goes back down');
}

// ---- General path: focused-field visibility variants ----
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')),
    { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
  virtualRun(cpu, palm)(5000000);
  const form = palm.activeForm;
  const setFocus = (attr, hidden) => {
    form.focusObj = { type: 0, attr, hidden: !!hidden, ptr: 0, bounds: { x: 0, y: 0, w: 40, h: 11 } };
  };
  setFocus(0xE000); ok(palm.textInputActive(), 'usable+visible+editable field: IME up');
  setFocus(0xA000); ok(palm.textInputActive(), 'usable+editable, visible bit clear (FldNewField shape): IME up');
  setFocus(0x6000); ok(!palm.textInputActive(), 'visible+editable but not usable: IME down');
  setFocus(0x2000); ok(!palm.textInputActive(), 'editable only (hidden alarm field shape): IME down');
  setFocus(0xE000, true); ok(!palm.textInputActive(), 'FrmHideObject-hidden editable field: IME down');
  setFocus(0xC000); ok(!palm.textInputActive(), 'usable+visible, not editable: IME down');
  form.focusObj = null;
  ok(!palm.textInputActive(), 'no focus: IME down');

  // FrmDoDialog whose only field is hidden/non-usable is field-less
  // for key draining: text keys must not leak to the form behind it.
  palm.doDialog = {
    form: { objects: [{ type: 0, attr: 0x3262, hidden: false }] },
    result: null,
  };
  palm.queueKey('x'.charCodeAt(0));
  palm._drainModalTextKeys();
  ok(palm.eventQueue.length === 0,
    'doDialog with only a non-usable field: text key drained');
  palm.doDialog = {
    form: { objects: [{ type: 0, attr: 0xE000, hidden: false }] },
    result: null,
  };
  palm.queueKey('x'.charCodeAt(0));
  palm._drainModalTextKeys();
  ok(palm.eventQueue.length === 1,
    'doDialog with a usable editable field: key kept (existing behaviour)');
  palm.doDialog = null;

  // Same class elsewhere: a hidden focused field must not sprout
  // command-bar edit buttons or answer the system edit menu.
  palm.clipboard = new Map([[0, [0x41]]]);
  setFocus(0x3262);
  form.focusObj.selFirst = 0; form.focusObj.selLast = 1;
  form.focusObj.fieldUndoText = 'x';
  palm.cmdBar = null;
  palm._cmdBarFieldButtons(form, false);
  ok(!palm.cmdBar || palm.cmdBar.buttons.every(b => !b),
    'hidden focused field: no command-bar edit buttons');
  ok(palm._systemEditMenu(form, 10003) === false,
    'hidden focused field: system Paste does not run');
  setFocus(0xE000);
  form.focusObj.selFirst = 0; form.focusObj.selLast = 1;
  palm.cmdBar = null;
  palm._cmdBarFieldButtons(form, false);
  ok(palm.cmdBar && palm.cmdBar.buttons.some(b => b && b.name === '\x93\x5c\x82\xe8\x95t\x82\xaf'),
    'shown editable field: Paste button still offered');
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
