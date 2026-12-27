'use strict';
/*
 * Page-level test: the frame loop's per-frame time budget (§4-35,
 * user report 2026-11-25: in AmidaDeGo Color, seconds pass around a
 * button press).
 *
 * The frame loop used to run a fixed step count (speed setting, up
 * to 400,000) per animation frame. For a continuously-redrawing app
 * that is seconds of synchronous JS per frame on a phone, and pen
 * input is only sampled between frames, so a tap registered seconds
 * late. frame() now also passes a 25 ms budget to cpu.run: the run
 * stops at a step-block boundary once the budget is spent (at least
 * one block always runs, so progress is guaranteed), while the step
 * count remains a ceiling (the speed setting keeps its meaning).
 *
 * cpu.run only honors the budget when a performance clock exists.
 * This test pins all three clock regimes with the page harness:
 *   - clock ADVANCING (+10 ms per now() call, deterministic): one
 *     frame executes only a few step blocks (cycles far below the
 *     400,000-step frame's 1,600,000), yet the machine keeps making
 *     progress and a tap on a Launcher icon still launches its app
 *     within a bounded number of frames.
 *   - clock FROZEN (now() always 0): the budget never trips, the
 *     full step ceiling runs -- the speed setting still binds.
 *   - clock ABSENT (no performance global, the regime every other
 *     page test runs in): the full step count runs exactly as
 *     before, so the existing page tests stay deterministic.
 * cycles are read from the page's regs readout (cycles += 4 per
 * step; showRegs refreshes on frame 0, 3, 6, ...).
 */
const fs = require('fs');
const vm = require('vm');
const BASE = __dirname + '/../';
const html = fs.readFileSync(BASE + 'index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// ---------- DOM / browser stubs (mirrors keyboard-page-test) ----------
class El {
  constructor(tag, id) {
    this.tagName = (tag || 'div').toUpperCase();
    this.id = id || '';
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.textContent = '';
    this.className = '';
    this.value = '';
    this.files = null;
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c) => { classes.has(c) ? classes.delete(c) : classes.add(c); },
      contains: (c) => classes.has(c),
    };
  }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  removeEventListener() {}
  fire(t, ev) { ev = ev || {}; ev.preventDefault = ev.preventDefault || (() => {}); ev.stopPropagation = ev.stopPropagation || (() => {}); ev.target = this; (this.listeners[t] || []).slice().forEach(fn => fn(ev)); }
  click() { this.fire('click'); }
  appendChild(c) { this.children.push(c); return c; }
  set innerHTML(v) { if (v === '') this.children = []; this._html = v; }
  get innerHTML() { return this._html || ''; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 160, height: 160 }; }
  setPointerCapture() {}
  getContext() {
    if (!this._ctx) {
      const self = this;
      this._ctx = {
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (img) => { self._lastImage = img; },
      };
    }
    return this._ctx;
  }
}

function makePage(storage, clockMode) {
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-depth'); mk('button', 'mi-install'); mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-reset-address');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')]; mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
  const prcFile = mk('input', 'prc-file');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  const sandbox = {
    console, atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
    confirm: () => true,
    location: { reload: () => {} },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn) => 0,
    requestAnimationFrame: (fn) => { rafCb = fn; },
    addEventListener: () => {},
  };
  if (clockMode === 'advancing') { let t = 0; sandbox.performance = { now: () => (t += 10) }; }
  if (clockMode === 'frozen') { sandbox.performance = { now: () => 0 }; }
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  return { byId, canvas, kb, pump };
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map,
  };
}

const cycles = (page) => { const m = /cycles=(\d+)/.exec(page.byId['regs'].textContent); return m ? parseInt(m[1], 10) : -1; };
const status = (page) => page.byId['app-status'].textContent;
// showRegs refreshes on frames 0, 3, 6, ...: pump 3 frames to land
// on a refresh boundary, then read the accumulated cycles.
function cyclesAfter(page, frames) { page.pump(frames); return cycles(page); }

(async () => {
  // ---- template wiring: frame() passes the budget to cpu.run ----
  check('frame loop passes FRAME_BUDGET_MS to cpu.run',
    /cpu\.run\(parseInt\(selSpeed\.value, 10\), FRAME_BUDGET_MS\)/.test(html));
  check('budget constant is 25 ms', /var FRAME_BUDGET_MS = 25;/.test(html));

  // ---- absent clock: legacy full-step frames (determinism) ----
  // §4-36 premise update: these checks used to assert an absolute
  // cycles >= 1,600,000 (every one of the frame's 400,000 steps
  // executed app code). The EvtGetEvent pacing parks the idle
  // Launcher mid-frame BY DESIGN (§4-36's 60/s cap; since §4-103 a
  // fixed 15 ms no-event wait) -- parked polls consume frame
  // steps without advancing cycles, and how much app code runs
  // before the first park depends on real time, so the absolute
  // count varies with machine load (measured 0.80M-0.93M). The
  // assertion is therefore RELATIVE, within one run: an unsliced
  // frame's cycles dwarf the advancing-clock slice (<100k) by an
  // order of magnitude under any load.
  let unslicedCycles = 0;
  {
    const page = makePage(makeStorage(), 'absent');
    unslicedCycles = cyclesAfter(page, 1);
    check('absent clock: frame not budget-sliced (cycles dwarf the sliced regime)',
      unslicedCycles >= 400000, 'cycles=' + unslicedCycles);
  }

  // ---- frozen clock: budget never trips, step ceiling binds ----
  {
    const page = makePage(makeStorage(), 'frozen');
    const c = cyclesAfter(page, 1);
    check('frozen clock: step ceiling still binds (frame not budget-sliced)',
      c >= 400000, 'cycles=' + c);
  }

  // ---- advancing clock: budget caps the frame, progress continues ----
  {
    const page = makePage(makeStorage(), 'advancing');
    const c1 = cyclesAfter(page, 1);
    check('advancing clock: frame is time-sliced (cycles far below the unsliced frame)',
      c1 > 0 && c1 < 100000 && unslicedCycles > 4 * c1,
      'cycles=' + c1 + ' unsliced=' + unslicedCycles);
    // Liveness, not rate (§4-36, pacing changed in §4-103): with
    // the EvtGetEvent no-event wait the app is
    // parked for part of the pumped frames (15 real ms per wait
    // vs ~1-3 ms per pumped frame), so cycles grow in
    // bursts at a load-dependent rate. Pump until the growth is
    // unmistakable, with a generous frame bound.
    let cN = c1, pumped = 0;
    while (cN < c1 + 20000 && pumped < 600) { page.pump(3); pumped += 3; cN = cycles(page); }
    check('advancing clock: app keeps making progress across frames',
      cN >= c1 + 20000, 'cycles@1=' + c1 + ' cycles@N=' + cN + ' pumped=' + pumped);
    check('Launcher is up under budgeted frames', status(page).startsWith('アプリ: Launcher'),
      status(page).split('\n')[0]);
    // A tap is consumed at a frame boundary: with ~1.5k-step frames
    // it must launch the tapped app within a bounded frame count
    // (pre-budget, the same tap waited for a full 400,000-step frame
    // -- seconds on a phone -- before even registering).
    page.canvas.fire('pointerdown', { clientX: 26, clientY: 37 });
    page.pump(3);
    page.canvas.fire('pointerup', { clientX: 26, clientY: 37 });
    let frames = 0;
    while (status(page).startsWith('アプリ: Launcher') && frames < 120) { page.pump(1); frames++; }
    check('tap on a Launcher icon launches its app within 120 budgeted frames',
      !status(page).startsWith('アプリ: Launcher'), 'frames=' + frames + ' status=' + status(page).split('\n')[0]);
  }

  // ---- §4-103: the §4-36 rate-limit switch is gone ----
  // ToDo 35 (user spec 2026-11-29) replaced the §4-36 60/s rate
  // limit and its ⋯-menu switch with a fixed 15 ms no-event wait in
  // EvtGetEvent (see evt-pacing-test.js for the OS-level semantics).
  // The menu no longer carries the switch, startApp no longer
  // applies an evtRateLimit flag, and nothing reads parmos.evt60.v1
  // as a setting (the key remains in the backup scope only, so old
  // snapshots restore exactly what they captured).
  check('no evt60 switch or rate-limit wiring in the page (§4-103)',
    !/mi-evt60/.test(html) && !/evtRateLimit/.test(html) && !/60回\/秒制限/.test(html));
  {
    const page = makePage(makeStorage(), 'absent');
    check('⋯ menu has no mi-evt60 item (§4-103)', !page.byId['mi-evt60']);
  }

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
