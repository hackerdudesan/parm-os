'use strict';
// Virtual clock + fast-forward run loop for headless tests
// (2026-12-12, regression speedup).
//
// PalmOS timed waits (EvtGetEvent pacing, SysTaskDelay, sound)
// elapse in wall time through palm._now(). A test driving the
// app with fixed step budgets therefore spends most of its wall
// clock inside 15 ms pacing waits, and most of its CPU in
// suspended poll steps that only re-check the wait deadline.
//
// virtualRun(cpu, palm) installs a virtual clock through
// palm.nowFn and returns a run(n) with the usual step-budget
// semantics, except that a suspended timed wait is fast-
// forwarded: virtual time jumps to the wait deadline and the
// budget is charged the poll steps the wait would have consumed
// at the established virtual rate (10 ms per 16384 steps, the
// rate the older per-test virtual clocks use), instead of
// executing those polls and waiting out the real milliseconds.
// The app therefore observes the same sequence of events and
// nilEvents per budget as under the step-proportional virtual
// clock, at a fraction of the wall time.
//
// One poll step is executed before each fast-forward so pen /
// home edges are sampled and a wait that an arriving event
// would wake early still wakes early, exactly as on the wall
// clock; jumping straight to the deadline broke tap tracking
// (Amida PLAY/PAUSE never became usable).
//
// Not for tests that measure real speed, and not for page-side
// tests (those use the synthetic performance clock instead).
function virtualRun(cpu, palm, opts) {
  let vnow = opts && opts.base !== undefined ? opts.base : Date.now();
  palm.nowFn = () => vnow;
  const run = function (n) {
    let i = 0;
    while (i < n && !cpu.halted && !palm.appExited && !cpu.error) {
      const w = palm.timedWait;
      if (cpu.suspended && w && !w.done) {
        cpu.step(); i++;
        if (!cpu.suspended) continue;
        const need = Math.max(1, Math.ceil((w.deadline - vnow) / 10) * 16384);
        const charge = Math.min(need, n - i);
        vnow += (charge / 16384) * 10;
        i += charge;
        if (charge < need) break; // budget spent inside the wait
        cpu.step(); // resolve the wait
        continue;
      }
      cpu.step(); i++;
      if ((i & 16383) === 0) vnow += 10;
    }
    return i;
  };
  // Resolve a pending timed wait without running the app any
  // further (for direct callback / trap invocations).
  run.unpark = () => {
    if (palm.timedWait && !palm.timedWait.done) vnow = Math.max(vnow, palm.timedWait.deadline + 1);
    for (let g = 0; cpu.suspended && g < 100; g++) cpu.step();
  };
  run.advance = (ms) => { vnow += ms; };
  run.now = () => vnow;
  return run;
}
module.exports = { virtualRun };
