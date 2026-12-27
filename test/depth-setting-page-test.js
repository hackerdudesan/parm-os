'use strict';
/*
 * Page-level test for the screen depth setting (§4-82, user ToDo 9).
 *
 * The ⋯ menu's "画面色" item cycles the display depth -- color
 * (8bpp, the §4-31 default) -> monochrome (1bpp) -> grayscale
 * (4bpp) -> color -- persisting the choice in localStorage
 * (parmos.depth.v1). startApp applies it as the new PalmOS
 * instance's power-on depth, and switching reboots the OS like
 * Reset (§4-73): no page reload, straight back to the Launcher.
 *
 * Black-box like the other page tests: the depth is observed
 * through the rendered canvas. The page renderer maps 1bpp to
 * exactly two LCD colors, 4bpp to a ramp of tinted grays (every
 * pixel on the line between the two LCD tones, never blue), and
 * 8bpp to the raw Palm palette (the Launcher's icons contain
 * blue-dominant pixels). Depths are classified from those facts.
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

// ---------- DOM / browser stubs (mirrors the other page tests) ----------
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
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); const miDepth = mk('button', 'mi-depth'); mk('button', 'mi-install');
  miDepth.textContent = '画面色: カラー'; // the label the HTML markup gives it
  mk('button', 'mi-backup');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')]; mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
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
  const fireInterval = (ms) => { intervals.filter(i => i.ms === ms).forEach(i => i.fn()); };
  return { byId, canvas, kb, pump, fireInterval, prcFile, reloads: () => reloadCount };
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
function pumpUntil(page, pred, max) {
  for (let i = 0; i < (max || 400); i++) { if (pred()) return true; page.pump(1); }
  return pred();
}
function pim(page, id) {
  page.byId[id].fire('pointerdown');
  page.byId[id].fire('pointerup');
}
// Classify the rendered canvas: 'color' (8bpp palette, blue
// present), 'mono' (exactly the two 1bpp LCD tones), 'gray'
// (4bpp tinted ramp), 'none'.
function canvasClass(page) {
  const img = page.canvas._lastImage;
  if (!img) return 'none';
  const colors = new Set();
  let blueish = false;
  for (let i = 0; i < img.data.length; i += 4) {
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
    colors.add(r + ',' + g + ',' + b);
    if (b > r + 30) blueish = true;
  }
  if (blueish) return 'color';
  if (colors.size <= 2) return 'mono';
  return 'gray';
}
function inkIn(page, x0, y0, x1, y1) {
  const img = page.canvas._lastImage;
  if (!img) return 0;
  let ink = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * 160 + x) * 4;
    if (img.data[i] < 100 && img.data[i + 1] < 100 && img.data[i + 2] < 100) ink++;
  }
  return ink;
}

(async () => {
  // ---------- 1. the built page carries the setting ----------
  check('built page has the depth menu item', html.includes('id="mi-depth"') && html.includes('画面色'));
  check('built page stores the setting under parmos.depth.v1', html.includes('parmos.depth.v1'));

  // ---------- 2. default: color, no key written ----------
  const storage = makeStorage();
  require('./downloaded-pim-seed').seedDownloadedPim(storage, ['memo']); // ToDo 604
  const page1 = makePage(storage);
  page1.pump(40);
  const miDepth = page1.byId['mi-depth'];
  check('page 1: Launcher running', status(page1).startsWith('アプリ: Launcher'), status(page1).split('\n')[0]);
  check('default label is color', miDepth.textContent === '画面色: カラー', miDepth.textContent);
  check('default rendering is color (8bpp)', canvasClass(page1) === 'color', canvasClass(page1));
  check('no depth key written by a plain boot', storage.getItem('parmos.depth.v1') === null);

  // ---------- 3. switch to monochrome: persisted + clean reboot ----------
  miDepth.click();
  page1.pump(40);
  check('label switches to monochrome', miDepth.textContent === '画面色: 白黒 (1bpp)', miDepth.textContent);
  check('choice persisted as 1', storage.getItem('parmos.depth.v1') === '1', storage.getItem('parmos.depth.v1'));
  check('switch rebooted to the Launcher (no page reload)',
    status(page1).startsWith('アプリ: Launcher') && page1.reloads() === 0, status(page1).split('\n')[0]);
  check('rendering is monochrome (1bpp)', canvasClass(page1) === 'mono', canvasClass(page1));
  check('the Launcher grid is drawn at 1bpp', inkIn(page1, 0, 20, 152, 160) > 200, 'ink=' + inkIn(page1, 0, 20, 152, 160));

  // ---------- 4. a PIM app draws at 1bpp ----------
  pim(page1, 'pim-memo');
  check('Memo Pad launches at 1bpp', pumpUntil(page1, () => status(page1).startsWith('アプリ: Memo'), 300), status(page1).split('\n')[0]);
  page1.pump(20);
  check('Memo Pad renders at 1bpp', canvasClass(page1) === 'mono' && inkIn(page1, 0, 0, 160, 160) > 200,
    canvasClass(page1) + ' ink=' + inkIn(page1, 0, 0, 160, 160));
  page1.byId['btn-home'].fire('pointerdown'); // HOME is a pointer press, not a click
  page1.byId['btn-home'].fire('pointerup');
  check('HOME returns to the Launcher', pumpUntil(page1, () => status(page1).startsWith('アプリ: Launcher'), 300));

  // ---------- 5. cycle through grayscale and back to color ----------
  miDepth.click();
  page1.pump(40);
  check('label switches to grayscale', miDepth.textContent === '画面色: グレー (4bpp)', miDepth.textContent);
  check('choice persisted as 4', storage.getItem('parmos.depth.v1') === '4');
  check('rendering is grayscale (4bpp)', canvasClass(page1) === 'gray', canvasClass(page1));
  check('back on the Launcher at 4bpp', status(page1).startsWith('アプリ: Launcher'));
  miDepth.click();
  page1.pump(40);
  check('label cycles back to color', miDepth.textContent === '画面色: カラー', miDepth.textContent);
  check('choice persisted as 8', storage.getItem('parmos.depth.v1') === '8');
  check('rendering is color again', canvasClass(page1) === 'color', canvasClass(page1));

  // ---------- 6. the stored choice is the power-on depth ----------
  storage.setItem('parmos.depth.v1', '4');
  const page2 = makePage(storage);
  page2.pump(40);
  check('page 2 boots at the stored grayscale', page2.byId['mi-depth'].textContent === '画面色: グレー (4bpp)'
    && canvasClass(page2) === 'gray', page2.byId['mi-depth'].textContent + ' / ' + canvasClass(page2));
  storage.setItem('parmos.depth.v1', '1');
  const page3 = makePage(storage);
  page3.pump(40);
  check('page 3 boots at the stored monochrome', page3.byId['mi-depth'].textContent === '画面色: 白黒 (1bpp)'
    && canvasClass(page3) === 'mono', page3.byId['mi-depth'].textContent + ' / ' + canvasClass(page3));

  // ---------- 7. an invalid stored value falls back to color ----------
  storage.setItem('parmos.depth.v1', '99');
  const page4 = makePage(storage);
  page4.pump(40);
  check('invalid stored value falls back to color', page4.byId['mi-depth'].textContent === '画面色: カラー'
    && canvasClass(page4) === 'color', page4.byId['mi-depth'].textContent + ' / ' + canvasClass(page4));

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('ERROR', e); process.exit(2); });
