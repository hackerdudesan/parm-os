'use strict';
// Memo Pad list-tap speed regression (user report 2026-11-24:
// "tapping a memo in the list takes ~1 second to show its content").
//
// Root cause: Memo Pad's list form handler waits for the pen to be
// released by POLLING EvtGetPen in a loop. On hardware the pen state
// changes asynchronously while the loop runs, but in this emulator
// the host can only move the pen register between frames, so the
// synchronous spin could never observe the release: a single tap
// polled EvtGetPen 1,864,118 times and burned the whole 33,554,432
// step callback budget, after which the handler was aborted
// mid-flight. On a phone that burn is a ~1 s freeze on EVERY list
// tap, independent of the memo's length (measured identical for 50
// and 4000 chars -- the earlier "1 frame, unchanged" conclusion used
// 1-line memos and counted only top-level steps, which made the
// callback burn invisible).
//
// Fix: EvtGetPen detects the spin (state identical to the previous
// poll, no event delivered since, queue empty) and parks the
// machine on a timed wait ('pen'), like EvtGetEvent's waits: it
// wakes the moment _penSample queues the penUp/penMove edge, or
// after a 100 ms deadline so tick-timeout loops still progress.
//
// This test seeds a realistic 4000-char memo (donor snapshot with
// the record replaced), taps it, and asserts the open completes
// with a handful of EvtGetPen polls and a small total step count;
// it also checks the handler stays parked while the finger is held
// and completes on release, as on hardware.
//
// §4-251 (ToDo 173): guest steps were never the whole story --
// one tap also did ~165k host _px calls (four field redraws each
// erasing 153x121 per-pixel) and 10 full-text word-wrap passes
// inside a single guest step, where the frame budget cannot
// interrupt. Solid fills now write whole rows and the wrap is
// memoized, so case 1 also pins the host-work counts (_px calls
// and actual wrap computations), not just steps/polls.
//
// §4-258 (ToDo 173 again, user report 2026-12-10: a LONG tap on
// the list still took long to open): case 2 holds the pen perfectly
// still, but a real finger drifts. A 1px drift queues a penMove;
// the pen-poll wait woke on that queued event and the non-empty
// queue then disabled re-parking, so the handler fell into the
// synchronous spin (measured 33,554,944 steps / 1,864,138 polls /
// ~5.3 s in ONE frame on the dev VM). Case 3 holds with drift,
// driven frame-by-frame like the page (cpu.run step ceiling +
// 25 ms budget), and pins polls/steps per frame.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const memoBytes = new Uint8Array(fs.readFileSync(D + 'MemoPad.prc'));
const sysBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
let totalSteps = 0;
const origStep = CPU68K.prototype.step;
CPU68K.prototype.step = function () { totalSteps++; return origStep.call(this); };
function run(cpu, n) { let s = 0; while (s < n && !cpu.error) { cpu.step(); s++; } return s; }
function setPen(cpu, down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
// --- donor: one memo through the UI, exported as a snapshot
function makeDonorSnap() {
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  launchApp(cpu, palm, memoBytes, { systemBytes: sysBytes });
  run(cpu, 20000000);
  const ctl = (t) => palm.activeForm.objects.find(o => o.type === 1 && (o.text || '') === t);
  const tap = (x, y, s) => { setPen(cpu, true, x, y); run(cpu, s || 300000); setPen(cpu, false, x, y); run(cpu, s || 300000); };
  const nb = ctl('New'); tap(nb.bounds.x + 10, nb.bounds.y + 5, 400000); run(cpu, 1000000);
  const fld = palm.activeForm.objects.find(o => o.type === 0);
  tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000);
  for (const ch of 'Seed') { palm.queueKey(ch.charCodeAt(0)); run(cpu, 120000); }
  run(cpu, 500000);
  const dn = ctl('Done'); tap(dn.bounds.x + 10, dn.bounds.y + 5, 400000); run(cpu, 1500000);
  return palm.exportDataDbs();
}
const donorSnap = makeDonorSnap();
const sentence = 'Meeting notes: review the quarterly budget, confirm the schedule with the team, and send a summary to everyone involved. ';
let text = ''; while (text.length < 4000) { text += sentence; if (text.length % 500 < sentence.length) text += '\n'; }
text = text.slice(0, 4000);
function bootWithMemo() {
  const snap = JSON.parse(JSON.stringify(donorSnap));
  snap.dbs.find(d => d.name === 'MemoDB').records = [{ attr: 0, uniqueID: 1, data: Buffer.from(text + '\0', 'latin1').toString('base64') }];
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm.importDataDbs(snap);
  launchApp(cpu, palm, memoBytes, { systemBytes: sysBytes });
  run(cpu, 20000000);
  return { cpu, palm };
}
// --- case 1: a plain tap opens the 4000-char memo without the spin
{
  const { cpu, palm } = bootWithMemo();
  check('boots to the memo list', palm.activeForm && palm.activeForm.id === 1000);
  const tbl = palm.activeForm.objects.find(o => o.table);
  const polls0 = palm.callCounts.get(0xA11E) || 0;
  const steps0 = totalSteps;
  let pxCalls = 0, wrapComputes = 0;
  const origPx = PalmOS.prototype._px, origWrap = PalmOS.prototype._wrapFieldTextCompute;
  PalmOS.prototype._px = function (...a) { pxCalls++; return origPx.apply(this, a); };
  PalmOS.prototype._wrapFieldTextCompute = function (...a) { wrapComputes++; return origWrap.apply(this, a); };
  setPen(cpu, true, tbl.bounds.x + 40, tbl.bounds.y + 5);
  run(cpu, 5000);
  setPen(cpu, false, tbl.bounds.x + 40, tbl.bounds.y + 5);
  run(cpu, 120000);
  const polls = (palm.callCounts.get(0xA11E) || 0) - polls0;
  const steps = totalSteps - steps0;
  const f = palm.activeForm;
  const fld = f && f.objects.find(o => o.type === 0);
  check('tap opens the edit form (1100)', !!f && f.id === 1100, 'form=' + (f && f.id));
  check('full 4000-char memo is loaded', !!fld && palm._fldText(fld).length === 4000, 'len=' + (fld ? palm._fldText(fld).length : '-'));
  check('EvtGetPen polls stay a handful (no pen-release spin)', polls > 0 && polls < 100, 'polls=' + polls);
  check('tap phase burns far less than the 33.5M callback cap', steps < 1500000, 'steps=' + steps);
  PalmOS.prototype._px = origPx; PalmOS.prototype._wrapFieldTextCompute = origWrap;
  check('host _px calls stay row-fill scale (was ~165k per-pixel)', pxCalls < 100000, 'px=' + pxCalls);
  check('full-text wrap computes once, not per redraw (was 10)', wrapComputes <= 2, 'wraps=' + wrapComputes);
  check('no CPU error', !cpu.error, String(cpu.error || ''));
  check('no unimplemented traps', palm.trapLog.length === 0, 'count=' + palm.trapLog.length);
}
// --- case 2: while the finger is held, the handler waits (as on
// hardware); the memo opens when the pen is released
{
  const { cpu, palm } = bootWithMemo();
  const tbl = palm.activeForm.objects.find(o => o.table);
  setPen(cpu, true, tbl.bounds.x + 40, tbl.bounds.y + 5);
  run(cpu, 5000);
  const until = Date.now() + 250;
  while (Date.now() < until) run(cpu, 20000); // frames keep polling the parked wait
  check('memo does NOT open while the pen is held', palm.activeForm && palm.activeForm.id === 1000, 'form=' + (palm.activeForm && palm.activeForm.id));
  setPen(cpu, false, tbl.bounds.x + 40, tbl.bounds.y + 5);
  run(cpu, 120000);
  check('memo opens on release', palm.activeForm && palm.activeForm.id === 1100, 'form=' + (palm.activeForm && palm.activeForm.id));
  check('no CPU error (hold case)', !cpu.error, String(cpu.error || ''));
}
// --- case 3: a long press with finger drift (1px, then more) must
// stay parked like case 2, not fall into the synchronous spin
{
  const { cpu, palm } = bootWithMemo();
  const tbl = palm.activeForm.objects.find(o => o.table);
  const x = tbl.bounds.x + 40, y = tbl.bounds.y + 5;
  const polls0 = palm.callCounts.get(0xA11E) || 0;
  let maxFrameSteps = 0;
  const frame = () => {
    const s0 = totalSteps;
    cpu.run(400000, 25); // the page's per-frame ceiling + budget
    maxFrameSteps = Math.max(maxFrameSteps, totalSteps - s0);
  };
  const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  setPen(cpu, true, x, y); frame();
  for (let i = 0; i < 6; i++) {
    sleep(50);
    setPen(cpu, true, x + 1 + i, y); // drift while held
    frame();
  }
  check('memo does NOT open while held with drift', palm.activeForm && palm.activeForm.id === 1000, 'form=' + (palm.activeForm && palm.activeForm.id));
  setPen(cpu, false, x + 6, y); frame(); frame();
  const polls = (palm.callCounts.get(0xA11E) || 0) - polls0;
  check('memo opens on release after drift hold', palm.activeForm && palm.activeForm.id === 1100, 'form=' + (palm.activeForm && palm.activeForm.id));
  check('EvtGetPen polls stay a handful during drift hold (was 1,864,138)', polls > 0 && polls < 100, 'polls=' + polls);
  check('no frame burns the 33.5M callback cap (was 33,554,944 steps)', maxFrameSteps < 500000, 'maxFrameSteps=' + maxFrameSteps);
  check('no CPU error (drift hold case)', !cpu.error, String(cpu.error || ''));
}
console.log(fails === 0 ? 'MEMO-OPEN-SPEED ALL PASS' : ('MEMO-OPEN-SPEED FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
