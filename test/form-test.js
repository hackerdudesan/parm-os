'use strict';
/* Phase 2-3/2-4 end-to-end test: launch the form app, let it draw its
 * form, tap the COUNT button twice via the pen registers, verify the
 * counter and the drawn number, then quit via the QUIT button (which
 * posts appStopEvent). A second launch verifies the HOME-button path. */
const assert = require('assert');
const path = require('path');
const { CPU68K, FB_ADDR } = require('../cpu68k');
const { PalmOS } = require('../parmos');
const { launchApp } = require('../prcloader');
const { buildFormPrc } = require('../testapp/make-prc');
const { saveFbPng } = require('./dump-png');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok -', name); }
  catch (e) { console.error('FAIL -', name); console.error(e); process.exitCode = 1; }
}

const PEN = 0xFF0000, BTN = 0xFF0006, COUNTER = 0x52040;
const prcBytes = buildFormPrc();

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  // Depth-explicit (SS4-31): fbPixels below and saveFbPng model the
  // screen as 1bpp (3200 bytes), which was the power-on mode when
  // this test was written. The device default is 8bpp color now, so
  // pin 1bpp here; the subject is the event/control flow, not depth.
  palm._setScreenMode(1, false);
  launchApp(cpu, palm, prcBytes);
  return { cpu, palm };
}
function runUntil(cpu, pred, max = 500000) {
  let n = 0;
  while (!pred() && n < max && !cpu.error) { cpu.step(); n++; }
  return n;
}
function fbPixels(cpu) {
  let n = 0;
  for (let i = 0; i < 3200; i++) { let b = cpu.mem[FB_ADDR + i]; while (b) { n += b & 1; b >>= 1; } }
  return n;
}
function tap(cpu, x, y) {
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  runUntil(cpu, () => false, 30000);
  cpu.mem[PEN] = 0;
  runUntil(cpu, () => false, 30000);
}

const { cpu, palm } = boot();

test('form app boots, form becomes active and is drawn', () => {
  runUntil(cpu, () => palm.activeForm && palm.activeForm.drawn);
  assert.strictEqual(cpu.error, null);
  assert.ok(palm.activeForm, 'no active form');
  assert.strictEqual(palm.activeForm.id, 1000);
  assert.strictEqual(palm.activeForm.objects.length, 4);
  assert.ok(fbPixels(cpu) > 300, 'framebuffer nearly empty: ' + fbPixels(cpu));
  saveFbPng(cpu, path.join(__dirname, 'shots', '6-form.png'));
});

test('COUNT button highlights while the pen is held down', () => {
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, 43); cpu.w16(PEN + 4, 150);
  runUntil(cpu, () => palm.pendingCtl !== null, 100000);
  assert.ok(palm.pendingCtl, 'pen down was not tracked');
  assert.strictEqual(palm.pendingCtl.id, 1001);
  assert.strictEqual(palm.pendingCtl.state, 1);
});

test('releasing on COUNT increments the counter (ctlSelectEvent)', () => {
  cpu.mem[PEN] = 0;
  runUntil(cpu, () => cpu.r16(COUNTER) === 1, 100000);
  assert.strictEqual(cpu.r16(COUNTER), 1);
  assert.strictEqual(palm.pendingCtl, null);
});

test('second tap increments again and the number is drawn', () => {
  const before = fbPixels(cpu);
  tap(cpu, 43, 150);
  assert.strictEqual(cpu.r16(COUNTER), 2);
  assert.notStrictEqual(fbPixels(cpu), before); // digit area changed
});

test('tapping outside any control does nothing', () => {
  tap(cpu, 80, 80);
  assert.strictEqual(cpu.r16(COUNTER), 2);
  assert.strictEqual(palm.appExited, false);
});

test('QUIT button posts appStopEvent and the app exits with code 0', () => {
  tap(cpu, 119, 150);
  runUntil(cpu, () => palm.appExited, 200000);
  assert.strictEqual(palm.appExited, true);
  assert.strictEqual(palm.exitCode, 0);
  assert.strictEqual(cpu.error, null);
});

test('event flow used the real traps (EvtGetEvent/FrmDispatchEvent/ctlSelect path)', () => {
  assert.ok(palm.callCounts.get(0xA11D) > 10);       // EvtGetEvent
  assert.ok(palm.callCounts.get(0xA1A0) >= 5);       // FrmDispatchEvent
  assert.ok(palm.callCounts.get(0xA171) >= 1);       // FrmDrawForm
  assert.strictEqual(palm.lastEventName, 'appStopEvent');
});

test('HOME button also stops a freshly launched app', () => {
  const s = boot();
  runUntil(s.cpu, () => s.palm.activeForm && s.palm.activeForm.drawn);
  s.cpu.mem[BTN] = 1;
  runUntil(s.cpu, () => s.palm.appExited, 200000);
  s.cpu.mem[BTN] = 0;
  assert.strictEqual(s.palm.appExited, true);
  assert.strictEqual(s.palm.exitCode, 0);
});

console.log(`\n${passed} tests passed`);
