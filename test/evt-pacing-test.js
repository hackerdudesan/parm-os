'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
// Parm OS EvtGetEvent pacing regression test (§4-103, 2026-11-29).
// User spec (ToDo 35, designed by the user 2026-11-29): "If an event
// is available when EvtGetEvent is called, return it immediately; if
// none, wait 15 ms and then return nilEvent." This REPLACES the
// §4-36 mechanism (nilEvent returns capped at 60/s of wall time,
// with a ⋯-menu ON/OFF switch persisted in localStorage
// parmos.evt60.v1): the rate limiter, its evtRateLimit/evtRateHz
// fields and the switch are gone.
//
// What is implemented (parmos.js, trap 0xA11D): the pen is sampled
// at entry (§4-102: availability checks always go through
// _penSample), a queued event is delivered at once, and a call with
// nothing to deliver takes an ordinary timed wait of
// palm.evtNoEventWaitMs (15 ms of wall time on palm._now(), the
// Date.now-based clock of §4-36), waking early the moment an event
// arrives (wakeOnEvent), and returns a nilEvent when the wait ends.
// While parked the machine is suspended like any idle wait, so the
// page keeps rendering and sampling input.
//
// The app's timeout argument: a positive timeout is the app's own
// pacing request and is honored as before (1 tick = 10 ms, single
// waits capped at one second), with the wait's tick credit matching
// the request -- apps that measure durations with TimGetTicks
// across EvtGetEvent waits observe honest time. (Capping such a
// wait at 15 ms was tried first and rejected: the Launcher's press
// loop polls EvtGetEvent(5 ticks) and reads a 50-tick hold as a
// long press, so nilEvent returns after ~2 credited ticks made a
// quick tap accumulate 50 ticks while the pen was still down and
// opened the long-press menu instead of launching -- caught by
// prefs-page-test.) The 15 ms wait applies to the calls carrying
// no duration request of their own: polls (timeout 0) and
// evtWaitForever (-1), which previously returned at once or never
// suspended for the timeout at all.
//
// Pinned here, all on a controllable virtual clock (no real time is
// burned and nothing can deadlock: the clock only moves when the
// test moves it, and waits resolve through the normal suspend poll):
//  (a) a queued real event is delivered immediately, with no wait.
//  (b) a no-event poll parks for exactly 15 ms and then delivers
//      nilEvent on the re-dispatch; a positive timeout is honored
//      (1 tick waits 10 ms; 5 ticks wait 50 ms and credit exactly
//      5 ticks to the cycle clock; 100 ticks wait the capped
//      1000 ms); evtWaitForever waits the plain 15 ms.
//  (c) back-to-back polls deliver nilEvents ~15 ms apart
//      (~66/s), steadily -- throttled by the wait itself, with no
//      memory of previous returns.
//  (d) an event queued mid-wait wakes the wait early and is
//      delivered without waiting out the 15 ms.
//  (e) AmidaDeGo Color (the polling app that motivated §4-36:
//      ~56,600 EvtGetEvent calls per 3M steps on its setup screen)
//      still progresses title -> setup -> game under the new
//      pacing, with nilEvent returns throttled to the waits.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const T = __dirname + '/../testapp/';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const WAIT = 15; // ms, palm.evtNoEventWaitMs

// ---------- (a)-(d): direct drive of the trap handler ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  let vnow = 10000;
  palm.nowFn = () => vnow;
  const STACK = 0x7F000, DST = 0x60000;
  function callEvt(timeout) {
    cpu.a[7] = STACK;
    cpu.w32(STACK, DST);
    cpu.w32(STACK + 4, timeout);
    cpu.pc = 0x2000; // arbitrary; a wait rewinds it onto the trap word
    palm.traps[0xA11D](palm);
  }
  const dstType = () => (cpu.r8(DST) << 8) | cpu.r8(DST + 1);
  const poll = () => cpu.step(); // suspended step -> suspendPoll -> _pollTimedWait
  // One full EvtGetEvent call: if it parks, advance the virtual
  // clock 1 ms at a time (polling the wait) until it resolves, then
  // re-dispatch. Returns with the event delivered at DST.
  function getEvent(timeout) {
    for (let guard = 0; guard < 1000; guard++) {
      callEvt(timeout);
      if (!cpu.suspended) return;
      while (cpu.suspended) { vnow += 1; poll(); }
    }
    throw new Error('getEvent did not complete');
  }

  check('pacing wait defaults to 15 ms', palm.evtNoEventWaitMs === WAIT);
  check('§4-36 rate limiter is gone', palm.evtRateLimit === undefined && palm.evtRateHz === undefined);

  // (a) A queued real event is delivered at once, no wait taken.
  palm._queueEvent(4, { chr: 0x61 }); // keyDown 'a'
  callEvt(0);
  check('(a) queued keyDown delivered immediately', !cpu.suspended && dstType() === 4 && palm.eventQueue.length === 0);

  // (b) No event: a poll parks for exactly the 15 ms wait.
  callEvt(0);
  check('(b) no-event poll parks on an evt timed wait', cpu.suspended && !!palm.timedWait && palm.timedWait.kind === 'evt');
  const dl = palm.timedWait ? palm.timedWait.deadline : 0;
  check('(b) park deadline is 15 ms out', dl - vnow === WAIT, 'deadline-start=' + (dl - vnow));
  vnow += 14; poll();
  check('(b) still parked 14 ms in', cpu.suspended);
  vnow += 1; poll(); // 15 ms total
  check('(b) wait resolves at 15 ms', !cpu.suspended && palm.timedWait && palm.timedWait.done);
  callEvt(0); // re-dispatch consumes the wait and delivers
  check('(b) re-dispatch delivers nilEvent', !cpu.suspended && dstType() === 0);

  // (b) A positive app timeout is honored as-is: 1 tick = 10 ms.
  callEvt(1);
  const dl1 = palm.timedWait ? palm.timedWait.deadline : 0;
  check('(b) 1-tick timeout waits its 10 ms', cpu.suspended && dl1 - vnow === 10, 'wait=' + (dl1 - vnow));
  while (cpu.suspended) { vnow += 1; poll(); }
  callEvt(1);
  check('(b) 1-tick call delivers nilEvent after its wait', !cpu.suspended && dstType() === 0);

  // (b) The Launcher's shape: a 5-tick press-loop poll waits the
  // full 50 ms and the cycle clock advances by exactly the 5
  // requested ticks, so a TimGetTicks duration measured across
  // the wait is honest (a 50-tick long-press threshold cannot be
  // reached early by repeated capped returns).
  const cycBefore = cpu.cycles;
  callEvt(5);
  const dl5 = palm.timedWait ? palm.timedWait.deadline : 0;
  check('(b) 5-tick timeout waits its 50 ms', cpu.suspended && dl5 - vnow === 50, 'wait=' + (dl5 - vnow));
  while (cpu.suspended) { vnow += 1; poll(); }
  callEvt(5);
  check('(b) 5-tick call delivers nilEvent after its wait', !cpu.suspended && dstType() === 0);
  // (This harness calls the trap handler directly, bypassing
  // _dispatchHle, so the ToDo 637 per-dispatch cycle charge does
  // not apply here; the wait credit itself is exactly 5 ticks.)
  check('(b) 5-tick wait credits exactly 5 ticks',
    cpu.cycles - cycBefore === 5 * 65536,
    'cycles delta=' + (cpu.cycles - cycBefore));

  // (b) A long timeout waits its (capped) hour: 100 ticks = the
  // one-second single-wait cap, as before §4-103.
  callEvt(100);
  const dl100 = palm.timedWait ? palm.timedWait.deadline : 0;
  check('(b) 100-tick timeout waits the capped 1000 ms', cpu.suspended && dl100 - vnow === 1000, 'wait=' + (dl100 - vnow));
  while (cpu.suspended) { vnow += 1; poll(); }
  callEvt(100);
  check('(b) 100-tick call delivers nilEvent after its wait', !cpu.suspended && dstType() === 0);

  // (b) evtWaitForever also takes the plain 15 ms wait.
  callEvt(-1);
  const dlF = palm.timedWait ? palm.timedWait.deadline : 0;
  check('(b) evtWaitForever waits 15 ms', cpu.suspended && dlF - vnow === WAIT, 'wait=' + (dlF - vnow));
  while (cpu.suspended) { vnow += 1; poll(); }
  callEvt(-1);
  check('(b) evtWaitForever call delivers nilEvent after 15 ms', !cpu.suspended && dstType() === 0);

  // (c) Back-to-back polls: nilEvents land ~15 ms apart, steadily.
  const times = [];
  for (let i = 0; i < 30; i++) { getEvent(0); if (dstType() === 0) times.push(vnow); }
  check('(c) 30 polls all delivered nilEvent', times.length === 30, 'deliveries=' + times.length);
  let minGap = Infinity, maxGap = 0;
  for (let i = 1; i < times.length; i++) { const g = times[i] - times[i - 1]; minGap = Math.min(minGap, g); maxGap = Math.max(maxGap, g); }
  check('(c) every nilEvent gap is ~15 ms', minGap >= WAIT - 1 && maxGap <= WAIT + 1,
    'minGap=' + minGap + ' maxGap=' + maxGap);
  const rate = (times.length - 1) / ((times[times.length - 1] - times[0]) / 1000);
  check('(c) poll rate is ~66/s', rate > 60 && rate < 72, 'rate=' + rate.toFixed(1) + '/s');

  // (d) An event queued mid-wait wakes the wait early.
  const start = vnow;
  callEvt(0);
  check('(d) poll parks', cpu.suspended && !!palm.timedWait);
  vnow += 5; poll();
  check('(d) still parked 5 ms in with no event', cpu.suspended);
  palm._queueEvent(4, { chr: 0x62 }); // keyDown 'b' arrives mid-wait
  poll();
  check('(d) queued event resolves the wait early', !cpu.suspended && palm.timedWait && palm.timedWait.done);
  callEvt(0); // re-dispatch delivers the event, not a nilEvent
  check('(d) early-woken call delivers the keyDown', !cpu.suspended && dstType() === 4);
  check('(d) delivery happened before the 15 ms mark', vnow - start === 5, 'elapsed=' + (vnow - start));
}

// ---------- (e): AmidaDeGo Color under the new pacing (virtual clock) ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  let vnow = 0;
  palm.nowFn = () => vnow;
  check('(e) pacing wait is 15 ms for the app run', palm.evtNoEventWaitMs === WAIT);
  // Record every nilEvent delivery's virtual time.
  const nilTimes = [];
  {
    const origEvt = palm.traps[0xA11D];
    palm.traps[0xA11D] = (os) => {
      const dst = os.a32(0);
      const r = origEvt(os);
      if (!cpu.suspended && ((cpu.r8(dst) << 8) | cpu.r8(dst + 1)) === 0) nilTimes.push(vnow);
      return r;
    };
  }
  const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
  const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
    'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
  const launcherBytes = new Uint8Array(fs.readFileSync(T + '../bundleApp/Launcher.prc'));
  const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + f)))];
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(T + '../bundleApp/AmidaDeGoColor.prc')),
    { systemBytes, installedApps: installed });
  const PEN = 0xFF0000;
  // Virtual time advances ~20 ms per 1024 steps while running, so a
  // pacing park (<= 15 ms) resolves within the same run chunk and
  // the app keeps progressing; other waits (the welcome alerts'
  // SysTaskDelay) elapse in virtual time too.
  function run(n) {
    let i = 0;
    while (i < n && !cpu.halted && !palm.appExited && !cpu.error) {
      cpu.step(); i++;
      if ((i & 1023) === 0) vnow += 20;
    }
  }
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y, hold, after) { setPen(x, y, true); run(hold || 150000); setPen(x, y, false); run(after || 3000000); }
  function scrNz() { const t = palm._screenTarget(); let n = 0; for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (palm._getVal(t, x, y) !== 0) n++; return n; }

  run(5000000);
  for (let i = 0; i < 2 && palm.alert; i++) {
    const b = palm.alert.buttons[0];
    tap(Math.floor(b.x + b.w / 2), Math.floor(b.y + b.h / 2), 150000, 4000000);
  }
  for (let i = 0; i < 30 && !(palm.activeForm && palm.activeForm.id === 1200); i++) run(1500000);
  check('(e) title form 1200 reached under the pacing', !!(palm.activeForm && palm.activeForm.id === 1200));

  // Measured window on the setup screen (the §4-35 probe's phase).
  tap(80, 151, 200000, 3000000); // START
  for (let i = 0; i < 30 && !(palm.activeForm && palm.activeForm.id === 1300); i++) run(1500000);
  check('(e) setup form 1300 reached under the pacing', !!(palm.activeForm && palm.activeForm.id === 1300),
    'form=' + (palm.activeForm && palm.activeForm.id));
  check('(e) setup screen renders under the pacing', scrNz() > 4000, 'nz=' + scrNz());
  const nilBefore = nilTimes.length, vBefore = vnow;
  run(3000000);
  const nilCount = nilTimes.length - nilBefore, vElapsed = vnow - vBefore;
  const rate = nilCount / (vElapsed / 1000);
  // Every nilEvent return is preceded by a wait of at least the
  // shortest app timeout (1 tick = 10 ms) and at most the 15 ms
  // pacing wait, so the sustained rate stays in the tens per second
  // -- versus ~1000/s of virtual time unthrottled (§4-35 probe).
  check('(e) nilEvent returns throttled to the waits (<= ~100/s)', rate <= 105, 'rate=' + rate.toFixed(1) + '/s over ' + (vElapsed / 1000).toFixed(1) + ' virtual s');
  check('(e) polling is throttled, not stopped', nilCount > 100, 'nilReturns=' + nilCount);
  let minGap = Infinity;
  for (let i = 1; i < nilTimes.length; i++) minGap = Math.min(minGap, nilTimes[i] - nilTimes[i - 1]);
  check('(e) no two nilEvent returns land closer than a shortest wait', minGap >= 9.5,
    'minGap=' + (minGap === Infinity ? 'n/a' : minGap.toFixed(2) + ' ms'));

  tap(79, 149, 200000, 3000000); // OK!
  for (let i = 0; i < 30 && !(palm.activeForm && palm.activeForm.id === 1000); i++) run(1500000);
  check('(e) game form 1000 reached under the pacing', !!(palm.activeForm && palm.activeForm.id === 1000),
    'form=' + (palm.activeForm && palm.activeForm.id));
  check('(e) game screen renders under the pacing', scrNz() > 3000, 'nz=' + scrNz());
  check('(e) no error-log entries under the pacing', palm.errorLog.length === 0,
    JSON.stringify(palm.errorLog.map(e => e.kind)));
  check('(e) no CPU error / no early exit', !cpu.error && !palm.appExited);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
