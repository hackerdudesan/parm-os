'use strict';
/*
 * Snakey start key + hard-key state latch (ToDo 103, user report
 * 2026-12-06: a key pressed on Snakey's start screen to begin the
 * game also leaked into the game itself; on a real unit the press
 * is consumed by the start screen only).
 *
 * Investigation (probes, 2026-12-06): the keyDown EVENT path is
 * exact -- the trace of a rocker start shows one keyDown delivered
 * to the title form (1400), then frmClose / frmLoad / winEnter /
 * frmOpen for the game form (1000), and Snakey's pause is driven
 * by that event, its steering by KeyCurrentState deltas against a
 * baseline the game latches when it opens. The defect was in the
 * STATE latch: setKeyState's down edge deleted the pulse expiry
 * and then called queueKey, which re-armed a ~120 ms expiry -- so
 * a button the user was still holding read as released after
 * ~120 ms of wall time. On hardware the state bit follows the
 * physical button for the whole hold; with the bit dropping out
 * mid-press, the state an app latches across the form switch no
 * longer matches the button, and a held start/steering key is
 * misread around the switch.
 *
 * Fix (general path, parmos.js): queueKey takes opts.pulse; the
 * setKeyState down edge queues its event with pulse suppressed and
 * owns the bit until the matching release. A plain queueKey press
 * (keyboard / Graffiti path) still pulses for ~120 ms, as before.
 * The page additionally delivers a dropped button release at the
 * window level (template.html, mirroring the pen's redundant
 * penUp), since a held bit no longer has a timed rescue.
 *
 * Pins:
 *  - a setKeyState hold keeps its bit past 120 ms of wall time
 *    and clears on release; a queueKey pulse still expires;
 *  - a rocker-down start delivers exactly one keyDown, opens the
 *    game form, and the snake runs straight up (no pause);
 *  - a held Memo (turn-right) start does not turn the snake;
 *  - a letter start runs straight up;
 *  - steering still works in game (a state-only Memo press turns
 *    right) and the page-down event still pauses.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  let vnow = 0; palm.nowFn = () => vnow;
  const run = (n) => { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { try { cpu.step(); } catch (e) { cpu.error = e.message; break; } i++; if ((i & 8191) === 0) vnow += 5; } };
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Snakey.prc')), {
    systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')),
  });
  run(6000000);
  return { cpu, palm, run };
}
function snap(palm) {
  const s = palm._screenTarget(); const out = new Uint8Array(160 * 160);
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) out[y * 160 + x] = palm._getVal(s, x, y) ? 1 : 0;
  return out;
}
function headCentroid(a, b) {
  let sx = 0, sy = 0, n = 0;
  for (let y = 10; y < 138; y++) for (let x = 6; x < 154; x++) {
    const i = y * 160 + x;
    if (!a[i] && b[i]) { sx += x; sy += y; n++; }
  }
  return n ? [Math.round(sx / n), Math.round(sy / n)] : null;
}
function track(palm, run, cpu, samples) {
  let prev = snap(palm); const pts = [];
  for (let k = 0; k < samples; k++) {
    run(240000);
    const cur = snap(palm);
    const c = headCentroid(prev, cur);
    if (c) pts.push(c);
    prev = cur;
    if (cpu.error || palm.appExited) break;
  }
  return pts;
}
// Ink in the left half of the PAUSED box band (the snake's column
// at x~82 stays out of it, so this sees the box, not the snake).
function pausedInk(palm) {
  const s = palm._screenTarget(); let n = 0;
  for (let y = 66; y < 96; y++) for (let x = 36; x < 74; x++) if (palm._getVal(s, x, y)) n++;
  return n;
}
const straightUp = (pts) => pts.length >= 3 && pts.every(p => Math.abs(p[0] - 82) <= 2) &&
  pts.every((p, i) => i === 0 || p[1] < pts[i - 1][1]);

(async () => {
  // ---------- the latch itself ----------
  {
    const cpu = new CPU68K();
    const palm = new PalmOS(cpu);
    palm.setKeyState(0x0207, true);
    check('hold: bit set on the down edge', (palm._keyState() & 0x0040) !== 0);
    await sleep(280); // well past the old ~120 ms pulse expiry
    check('hold: bit still set after 280 ms held (no timed expiry)', (palm._keyState() & 0x0040) !== 0,
      'state=0x' + palm._keyState().toString(16));
    palm.setKeyState(0x0207, false);
    check('hold: bit clears on release', (palm._keyState() & 0x0040) === 0);
    palm.queueKey(0x0205);
    check('pulse: queueKey still sets the bit', (palm._keyState() & 0x0010) !== 0);
    await sleep(280);
    check('pulse: queueKey bit expires (~120 ms tap)', (palm._keyState() & 0x0010) === 0,
      'state=0x' + palm._keyState().toString(16));
  }

  // ---------- rocker-down start: one event, no pause ----------
  {
    const { cpu, palm, run } = boot();
    let keyDowns = 0;
    const origWrite = palm._writeEvent.bind(palm);
    palm._writeEvent = (dst, b) => { if (((b[0] << 8) | b[1]) === 4) keyDowns++; return origWrite(dst, b); };
    palm.setKeyState(0x0C, true);
    run(300000);
    palm.setKeyState(0x0C, false);
    run(300000);
    check('rocker start: game form open', !!palm.activeForm && palm.activeForm.id === 1000,
      palm.activeForm && ('form ' + palm.activeForm.id));
    check('rocker start: exactly one keyDown delivered', keyDowns === 1, 'count=' + keyDowns);
    check('rocker start: not paused', pausedInk(palm) === 0, 'ink=' + pausedInk(palm));
    const pts = track(palm, run, cpu, 4);
    check('rocker start: snake runs straight up', straightUp(pts), JSON.stringify(pts));
  }

  // ---------- held Memo start: no turn ----------
  {
    const { cpu, palm, run } = boot();
    palm.setKeyState(0x0207, true);
    run(800000);
    palm.setKeyState(0x0207, false);
    run(200000);
    check('memo start: game form open', !!palm.activeForm && palm.activeForm.id === 1000);
    const pts = track(palm, run, cpu, 4);
    check('memo start: snake runs straight up (start key not re-read as a turn)',
      straightUp(pts), JSON.stringify(pts));
  }

  // ---------- letter start ----------
  {
    const { cpu, palm, run } = boot();
    palm.queueKey(0x61);
    run(600000);
    check('letter start: game form open', !!palm.activeForm && palm.activeForm.id === 1000);
    const pts = track(palm, run, cpu, 4);
    check('letter start: snake runs straight up', straightUp(pts), JSON.stringify(pts));
  }

  // ---------- in-game behaviour unchanged ----------
  {
    const { cpu, palm, run } = boot();
    palm.queueKey(0x61); run(600000);
    track(palm, run, cpu, 2);
    palm.setKeyState(0x0207, true);
    palm.eventQueue.length = 0; // state only, no event
    run(120000);
    palm.setKeyState(0x0207, false);
    const pts = track(palm, run, cpu, 3);
    check('in-game: a state-only Memo press still turns the snake right',
      pts.length >= 2 && pts[pts.length - 1][0] > 84, JSON.stringify(pts));
    palm.queueKey(0x0C);
    run(400000);
    check('in-game: the page-down event still pauses', pausedInk(palm) > 0, 'ink=' + pausedInk(palm));
  }

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('ERROR', e); process.exit(2); });
