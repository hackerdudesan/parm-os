'use strict';
/*
 * Page-level test for the speed control's move to the ⋯ menu
 * (ToDo 102, user order 2026-12-06).
 *
 * The frame loop's step ceiling (ゆっくり 20000 / 標準 80000 /
 * 高速 400000 steps per frame) used to be a <select id="sel-speed">
 * in the details panel. It now lives in the main ⋯ menu as the
 * mi-speed item, mirroring the mi-depth item next to it: the label
 * shows the current speed and a click cycles 高速 -> ゆっくり ->
 * 標準 -> 高速. The semantics are the select's, unchanged:
 *   - no persistence (nothing is written to localStorage; every
 *     page load starts at 高速);
 *   - immediate effect (frame() reads selSpeed.value on every
 *     frame, so no reboot -- unlike the depth switch, clicking
 *     must NOT reset the OS: the running app stays up);
 *   - the details panel no longer carries the control at all.
 *
 * Harness mirrors depth-setting-page-test (built index.html in a
 * vm with a DOM stub). The speed state itself lives in the page
 * script's closure, so it is observed through the menu label --
 * the same surface the user reads.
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

// ---------- DOM / browser stubs (mirrors depth-setting-page-test) ----------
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

function makePage(storage) {
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth');
  const miSpeed = mk('button', 'mi-speed'); mk('button', 'mi-install');
  miSpeed.textContent = '速度: 高速'; // the label the HTML markup gives it
  mk('button', 'mi-backup');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')]; mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  // NOTE: no 'sel-speed' element is stubbed -- the page must not
  // look one up any more.
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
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
  let reloadCount = 0;
  const sandbox = {
    // Synthetic performance clock: without one, cpu.run ignores the
    // page's 25 ms frame budget and every pump() runs the full
    // 400,000-step ceiling. Advancing 1 ms per now() call runs a
    // deterministic 25 blocks x 512 steps per frame (the budget path
    // a real browser takes); assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(), atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
    confirm: () => true,
    location: { reload: () => { reloadCount++; } },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn) => 0,
    requestAnimationFrame: (fn) => { rafCb = fn; },
    addEventListener: () => {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  return { byId, canvas, kb, pump, prcFile, reloads: () => reloadCount };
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

const status = (page) => page.byId['app-status'].textContent;

(async () => {
  // ---------- 1. the built page carries the move ----------
  const menuAt = html.indexOf('id="more-menu"');
  const speedAt = html.indexOf('id="mi-speed"');
  check('built page has the speed item in the ⋯ menu, after 画面色 and before インストール',
    menuAt >= 0 && speedAt > menuAt &&
    speedAt > html.indexOf('id="mi-depth"') && speedAt < html.indexOf('id="mi-install"'));
  check('built page no longer contains the panel <select id="sel-speed">',
    !html.includes('id="sel-speed"'));
  check('frame() still reads the speed state on every frame (immediate effect)',
    /cpu\.run\(parseInt\(selSpeed\.value, 10\), FRAME_BUDGET_MS\)/.test(html));

  // ---------- 2. boot: default 高速, Launcher up ----------
  const storage = makeStorage();
  const page = makePage(storage);
  page.pump(40);
  const miSpeed = page.byId['mi-speed'];
  check('page boots to the Launcher', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  check('default speed label is 高速', miSpeed.textContent === '速度: 高速', miSpeed.textContent);

  // ---------- 3. the cycle, with no reboot and no persistence ----------
  miSpeed.click();
  page.pump(5);
  check('click 1: ゆっくり', miSpeed.textContent === '速度: ゆっくり', miSpeed.textContent);
  check('click 1: no reboot (Launcher still running, no reload)',
    status(page).startsWith('アプリ: Launcher') && page.reloads() === 0, status(page).split('\n')[0]);
  miSpeed.click();
  page.pump(5);
  check('click 2: 標準', miSpeed.textContent === '速度: 標準', miSpeed.textContent);
  miSpeed.click();
  page.pump(5);
  check('click 3: back to 高速', miSpeed.textContent === '速度: 高速', miSpeed.textContent);
  check('no speed key is ever written to localStorage (no persistence, as with the select)',
    ![...storage._map.keys()].some(k => /speed/i.test(k)),
    [...storage._map.keys()].join(','));

  // ---------- 4. a fresh page load starts at 高速 again ----------
  const page2 = makePage(makeStorage());
  page2.pump(40);
  check('fresh page load defaults to 高速', page2.byId['mi-speed'].textContent === '速度: 高速',
    page2.byId['mi-speed'].textContent);

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('ERROR', e); process.exit(2); });
