'use strict';
/*
 * ToDo 230 (§4-325): Phone Lookup up/down buttons + host IME.
 *
 * User report (2026-12-14): the Phone Lookup screen does not scroll
 * with the hardware up/down buttons, and the host IME starts while
 * it is up. Standing instruction: table/list-like screens must be
 * scrollable with the up/down buttons.
 *
 * Cause: _pollPhoneLookup only watched the pen; chrPageUp (0x0B) /
 * chrPageDown (0x0C) keyDown events stayed queued and were delivered
 * to the app behind the dialog after it closed. And textInputActive()
 * only looked at the underlying form's focused editable field, so
 * the page kept (or raised) the phone IME bridge over a modal list
 * that has no text field.
 *
 * Fix: the OS-drawn scrollable modals (Phone Lookup, the modal
 * popup list, FrmHelp) consume page up/down keys in their pollers
 * and scroll a page; text keys typed during Phone Lookup are
 * drained like the other field-less modals; textInputActive()
 * reports false while a field-less OS modal is up.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../testapp/';
const PEN = 0xFF0000;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + '../bundleApp/MemoPad.prc')),
    { systemBytes: fs.readFileSync(D + '../bundleApp/System.prc') });
  const run = virtualRun(cpu, palm, { base: 0 });
  run(5000000);
  cpu.w8(PEN, 0); // pen up
  // The dialogs below are opened directly, as the trap handler
  // would from app code; clear the EvtGetEvent pacing wait the
  // idle app is parked in (its poller runs ahead of the modal
  // pollers and would wake the CPU out from under the dialog).
  palm.timedWait = null; cpu.suspended = false;
  // Drive the suspended CPU's poller the way the page frame loop
  // does (virtualRun also fast-forwards any EvtGetEvent timed wait
  // the app was parked in, which otherwise polls ahead of the
  // dialog -- the category-edit test drives keys the same way).
  const step = () => run(50000);
  return { cpu, palm, run, step };
}

// ---- Phone Lookup: page keys scroll, text keys drained, no IME ----
{
  const { cpu, palm, step } = boot();
  const entries = Array.from({ length: 30 }, (_, i) => ({
    display: 'Name' + String(i).padStart(2, '0'), phone: '090-0000-' + i, sortKey: 'Name' + i,
  }));
  // Simulate the editing field the dialog was opened from.
  palm.activeForm.focusObj = { type: 0, attr: 0xE000, ptr: 0 }; // usable+visible+editable
  ok(palm.textInputActive(), 'field focus: text input active before dialog');
  palm._showPhoneLookup({ object: {}, form: palm.activeForm }, '', [0, 0], entries);
  ok(!!palm.phoneLookup && palm.phoneLookup.top === 0 && palm.phoneLookup.sel === 0,
    'Phone Lookup up, top/sel at 0');
  ok(!palm.textInputActive(), 'Phone Lookup up: host IME must stay down (no text field)');

  palm.queueKey(0x0C); step(); // hardware down button
  ok(palm.phoneLookup.top === 10, 'page down scrolls a page (top=' + palm.phoneLookup.top + ')');
  ok(palm.phoneLookup.sel >= palm.phoneLookup.top
    && palm.phoneLookup.sel < palm.phoneLookup.top + 11,
    'selection stays visible after page down (sel=' + palm.phoneLookup.sel + ')');
  palm.queueKey(0x0C); step();
  ok(palm.phoneLookup.top === 19, 'page down again clamps at the end (top=' + palm.phoneLookup.top + ')');
  palm.queueKey(0x0C); step();
  ok(palm.phoneLookup.top === 19, 'page down at the end is a no-op');
  palm.queueKey(0x0B); step(); // hardware up button
  ok(palm.phoneLookup.top === 9, 'page up scrolls back a page (top=' + palm.phoneLookup.top + ')');
  ok(palm.eventQueue.length === 0, 'page keys are consumed, not queued for the app behind');

  palm.queueKey('x'.charCodeAt(0)); step();
  ok(palm.eventQueue.length === 0 && palm.phoneLookup.top === 9,
    'text key during Phone Lookup is drained, not delivered after close');

  palm._dismissPhoneLookup(); cpu.suspended = false;
  ok(palm.textInputActive(), 'dialog closed: text input active again (IME returns to the field)');
}

// ---- Modal popup list: page keys scroll ----
{
  const { cpu, palm, step } = boot();
  const items = Array.from({ length: 30 }, (_, i) => 'Item ' + i);
  palm.popList = {
    listObj: null, form: palm.activeForm, owner: 'lst', items,
    sel: 0, top: 0, vis: 10, hi: 0, font: null, rowH: 11,
    box: { x: 10, y: 10, w: 100, h: 112 },
    result: null, saved: palm._saveScreenCopy(), phase: 'waitDown',
  };
  cpu.suspended = true;
  palm.queueKey(0x0C); step();
  ok(palm.popList.top === 9, 'popup list page down scrolls (top=' + palm.popList.top + ')');
  ok(palm.popList.hi >= palm.popList.top && palm.popList.hi < palm.popList.top + 10,
    'popup highlight stays visible (hi=' + palm.popList.hi + ')');
  palm.queueKey(0x0B); step();
  ok(palm.popList.top === 0, 'popup list page up scrolls back (top=' + palm.popList.top + ')');
  ok(palm.eventQueue.length === 0, 'popup page keys consumed');
  palm._dismissPopList(); cpu.suspended = false;
}

// ---- FrmHelp: page keys scroll the text ----
{
  const { cpu, palm, step } = boot();
  const text = Array.from({ length: 40 }, (_, i) => 'line ' + i).join('\n');
  palm._showHelp(1000, text, false);
  ok(!!palm.helpDlg && palm.helpDlg.scroll && palm.helpDlg.top === 0,
    'help dialog up with scrollable text');
  palm.queueKey(0x0C); step();
  ok(palm.helpDlg.top === palm.helpDlg.visLines,
    'help page down scrolls a page (top=' + palm.helpDlg.top + ')');
  palm.queueKey(0x0B); step();
  ok(palm.helpDlg.top === 0, 'help page up scrolls back (top=' + palm.helpDlg.top + ')');
  ok(palm.eventQueue.length === 0, 'help page keys consumed');
  palm._dismissHelp(); cpu.suspended = false;
}

// ---- Form popup list (dynPopup): page keys scroll ----
{
  const { palm } = boot();
  const items = Array.from({ length: 30 }, (_, i) => 'Zone ' + i);
  palm.dynPopup = {
    listObj: { items, font: 0 }, triggerObj: null, form: palm.activeForm,
    box: { x: 10, y: 10, w: 100, h: 112 }, vis: 10, top: 0, hi: 0, prior: 0,
    saved: null,
  };
  const key = (chr) => palm._dynPopupEvent(palm.activeForm, { eType: 4, word8: chr });
  ok(key(0x0C) === true && palm.dynPopup.top === 9,
    'dynPopup page down scrolls and consumes (top=' + palm.dynPopup.top + ')');
  ok(palm.dynPopup.hi >= palm.dynPopup.top && palm.dynPopup.hi < palm.dynPopup.top + 10,
    'dynPopup highlight stays visible (hi=' + palm.dynPopup.hi + ')');
  ok(key(0x0B) === true && palm.dynPopup.top === 0,
    'dynPopup page up scrolls back (top=' + palm.dynPopup.top + ')');
  palm.activeForm.focusObj = { type: 0, attr: 0xE000, ptr: 0 }; // usable+visible+editable
  ok(!palm.textInputActive(), 'dynPopup up: host IME stays down');
  palm.dynPopup = null;
  ok(palm.textInputActive(), 'dynPopup closed: text input active again');
}

// ---- SelectTime hour list: page keys scroll ----
{
  const { cpu, palm, step } = boot();
  const scratch = palm.heap.alloc(16);
  cpu.w16(scratch, (7 << 8) | 0); cpu.w16(scratch + 2, (8 << 8) | 0);
  palm._showSelectTime({ startP: scratch, endP: scratch + 2, untimed: false, title: 'Set Time', startOfDay: 8 });
  palm.selTime.hourTop = 0;
  palm.queueKey(0x0C); step();
  ok(palm.selTime.hourTop === 11, 'SelectTime page down scrolls hour list (hourTop=' + palm.selTime.hourTop + ')');
  palm.queueKey(0x0B); step();
  ok(palm.selTime.hourTop === 0, 'SelectTime page up scrolls back (hourTop=' + palm.selTime.hourTop + ')');
  ok(palm.eventQueue.length === 0, 'SelectTime page keys consumed');
  palm._dismissSelectTime(); cpu.suspended = false;
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
