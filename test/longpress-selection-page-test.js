'use strict';
/*
 * §4-114 (ToDo 38): a long press on the emulator screen must not
 * put the browser into text-selection mode (user report 2026-12-01:
 * long-pressing the Parm screen on the phone selected page text /
 * showed the touch callout).
 *
 * Design under test (template.html):
 *   - CSS: .device and the canvas carry
 *     user-select: none / -webkit-user-select: none /
 *     -webkit-touch-callout: none. The scope is the device surface
 *     only (screen, button rows, PIM row, on-screen keyboard): the
 *     panels below it (log <pre>s, the speed <select>, buttons)
 *     must stay selectable / operable, so no other rule may set
 *     user-select: none.
 *   - Script: a contextmenu listener on the .device element calls
 *     preventDefault (the long-press context menu on
 *     Android/desktop is not covered by the CSS alone).
 *
 * The stub DOM has no CSS engine, so the stylesheet side is pinned
 * on the BUILT page's style rules (the exact text the browser
 * applies), and the script side is pinned behaviourally: the stub
 * answers querySelectorAll('.device') with a stub element, and the
 * test checks that a contextmenu listener is registered on it and
 * that firing it prevents the default.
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

// ---------- stylesheet pins (on the built page) ----------
const styleText = ((html.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '')
  .replace(/\/\*[\s\S]*?\*\//g, ''); // strip comments so selectors parse cleanly
const rules = [];
for (const chunk of styleText.split('}')) {
  const i = chunk.indexOf('{');
  if (i < 0) continue;
  const sel = chunk.slice(0, i).trim();
  const body = chunk.slice(i + 1);
  if (sel) rules.push({ sel, body });
}
const ruleFor = (sel) => rules.find(r => r.sel === sel);
const DECL = ['user-select: none', '-webkit-user-select: none', '-webkit-touch-callout: none'];

for (const sel of ['.device', 'canvas']) {
  const r = ruleFor(sel);
  check(`stylesheet: ${sel} rule exists`, !!r);
  for (const d of DECL) {
    check(`stylesheet: ${sel} declares ${d}`, !!r && r.body.includes(d));
  }
}
const noneRules = rules.filter(r => /user-select:\s*none/.test(r.body)).map(r => r.sel);
check('user-select: none is scoped to .device and canvas only (panels stay selectable)',
  noneRules.length > 0 && noneRules.every(s => s === '.device' || s === 'canvas'),
  'rules=' + JSON.stringify(noneRules));

// ---------- DOM stub (mirrors launcher-page-test) ----------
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
  fire(t, ev) { ev = ev || {}; ev.preventDefault = ev.preventDefault || (() => {}); ev.stopPropagation = ev.stopPropagation || (() => {}); ev.target = this; (this.listeners[t] || []).slice().forEach(fn => fn(ev)); return ev; }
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
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install'); mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-reset-address');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')];
  mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
  const prcFile = mk('input', 'prc-file');
  const deviceEl = new El('div'); deviceEl.classList.add('device');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : sel === '.device' ? [deviceEl] : [],
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  const sandbox = {
    // Synthetic performance clock: without one, cpu.run ignores the
    // page's 25 ms frame budget and every pump() runs the full
    // 400,000-step ceiling. Advancing 1 ms per now() call runs a
    // deterministic 25 blocks x 512 steps per frame (the budget path
    // a real browser takes); assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(), atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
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
  return { byId, canvas, kb, pump, prcFile, deviceEl };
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

(async () => {
  const page = makePage(makeStorage());
  page.pump(40);
  check('page boots with the device element present (Launcher auto-starts)',
    page.byId['app-status'].textContent.startsWith('アプリ: Launcher'),
    page.byId['app-status'].textContent.split('\n')[0]);
  const cm = page.deviceEl.listeners['contextmenu'] || [];
  check('a contextmenu listener is registered on the .device element', cm.length >= 1,
    'listeners=' + cm.length);
  let prevented = false;
  page.deviceEl.fire('contextmenu', { preventDefault: () => { prevented = true; } });
  check('firing contextmenu on .device prevents the default (no long-press menu)', prevented);
  const canvasCm = page.canvas.listeners['contextmenu'] || [];
  check('contextmenu suppression is scoped to .device (not duplicated on the canvas)',
    canvasCm.length === 0, 'canvas listeners=' + canvasCm.length);

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
