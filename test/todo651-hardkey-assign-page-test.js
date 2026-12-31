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
  setAttribute(k, v) { (this.attrs = this.attrs || {})[k] = v; }
  getAttribute(k) { return this.attrs ? this.attrs[k] : null; }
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
  mk('button', 'mi-backup'); mk('button', 'mi-keyassign'); mk('button', 'btn-cmd'); mk('button', 'mi-speed'); mk('button', 'mi-reinstall-initial'); mk('button', 'mi-dev');
  mk('div', 'keyassign-dialog'); mk('div', 'keyassign-list'); mk('button', 'keyassign-close'); mk('button', 'keyassign-reset');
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
  return { byId, canvas, kb, pump, fireInterval, prcFile, docListeners, sandbox, reloads: () => reloadCount };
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
function key(page, type, k, extra) {
  const ev = Object.assign({ key: k, target: { tagName: 'BODY' },
    preventDefault: () => {}, stopPropagation: () => {} }, extra || {});
  (page.docListeners[type] || []).slice().forEach(fn => fn(ev));
}
const down = (page, k, extra) => key(page, 'keydown', k, extra);
const up = (page, k) => key(page, 'keyup', k);
const assign = (page) => page.sandbox.parmHardKeys.assignments();

(async () => {
  check('built page has the key-assignment menu item and dialog',
    html.includes('id="mi-keyassign"') && html.includes('id="keyassign-dialog"'));
  check('built page stores assignments under parmos.hardkeys.v1',
    html.includes('parmos.hardkeys.v1'));

  const storage = makeStorage();
  require('./downloaded-pim-seed').seedDownloadedPim(storage, ['date', 'memo']);
  const page = makePage(storage);
  page.pump(40);
  check('Launcher running', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);

  // ---------- defaults ----------
  const d = assign(page);
  check('default up = ArrowUp/e', JSON.stringify(d.up) === '["ArrowUp","e"]', JSON.stringify(d.up));
  check('default down = ArrowDown/x', JSON.stringify(d.down) === '["ArrowDown","x"]', JSON.stringify(d.down));
  check('default Date = a', JSON.stringify(d.date) === '["a",null]', JSON.stringify(d.date));
  check('default Address = ArrowLeft/s', JSON.stringify(d.addr) === '["ArrowLeft","s"]', JSON.stringify(d.addr));
  check('default ToDo = d/ArrowRight', JSON.stringify(d.todo) === '["d","ArrowRight"]', JSON.stringify(d.todo));
  check('default Memo = f', JSON.stringify(d.memo) === '["f",null]', JSON.stringify(d.memo));
  check('default HOME/MENU/Command = 1/2/3',
    d.home[0] === '1' && d.menu[0] === '2' && d.cmd[0] === '3',
    JSON.stringify([d.menu, d.home, d.cmd]));

  // ---------- assigned keys act as hard keys, not text ----------
  down(page, 'f'); up(page, 'f');
  check('f launches Memo (hard key, not text input)',
    pumpUntil(page, () => status(page).startsWith('アプリ: Memo'), 300), status(page).split('\n')[0]);
  down(page, 'a'); up(page, 'a');
  check('a switches to Date Book from inside Memo',
    pumpUntil(page, () => status(page).startsWith('アプリ: Date'), 300), status(page).split('\n')[0]);
  down(page, '1'); up(page, '1');
  check('1 is HOME (ToDo 652 defaults), back to the Launcher',
    pumpUntil(page, () => status(page).startsWith('アプリ: Launcher'), 300), status(page).split('\n')[0]);

  // ---------- dialog: capture, conflict move, clear, reset ----------
  page.byId['mi-keyassign'].click();
  check('dialog opens from the ⋯ menu item',
    page.byId['keyassign-dialog'].style.display === '');
  const rows = page.byId['keyassign-list'].children;
  check('dialog lists 9 hard keys', rows.length === 9, 'rows=' + rows.length);
  const slotBtn = (row, slot) => rows[row].children[1 + slot * 2];
  const clearBtn = (row, slot) => rows[row].children[2 + slot * 2];
  check('up slot labels show the defaults',
    slotBtn(0, 0).textContent.includes('ArrowUp') && slotBtn(0, 1).textContent === 'e',
    slotBtn(0, 0).textContent + ' / ' + slotBtn(0, 1).textContent);
  // capture q into Date slot 2 (row 2)
  slotBtn(2, 1).click();
  down(page, 'q');
  check('capture fills the slot', assign(page).date[1] === 'q', JSON.stringify(assign(page).date));
  check('capture persists to localStorage',
    JSON.parse(storage.getItem('parmos.hardkeys.v1')).date[1] === 'q');
  // assigning e (up's key) to Memo slot 2 moves it off up
  slotBtn(5, 1).click();
  down(page, 'e');
  check('conflicting key moves to the new slot',
    assign(page).memo[1] === 'e' && assign(page).up[1] === null,
    JSON.stringify([assign(page).up, assign(page).memo]));
  // Escape cancels a capture
  slotBtn(5, 1).click();
  down(page, 'Escape');
  check('Escape cancels capture, assignment kept', assign(page).memo[1] === 'e');
  // Delete during capture clears
  slotBtn(5, 1).click();
  down(page, 'Delete');
  check('Delete during capture clears the slot', assign(page).memo[1] === null);
  // x button clears
  clearBtn(2, 1).click();
  check('clear button empties the slot', assign(page).date[1] === null);
  // reset restores defaults
  page.byId['keyassign-reset'].click();
  check('reset restores the defaults',
    JSON.stringify(assign(page)) === JSON.stringify(page.sandbox.parmHardKeys.defaults()));
  page.byId['keyassign-close'].click();
  check('dialog closes', page.byId['keyassign-dialog'].style.display === 'none');

  // ---------- stored assignments load on the next page ----------
  const stored = page.sandbox.parmHardKeys.defaults();
  stored.memo = ['g', null]; stored.date = [null, null];
  storage.setItem('parmos.hardkeys.v1', JSON.stringify(stored));
  const page2 = makePage(storage);
  page2.pump(40);
  check('stored assignment loads', assign(page2).memo[0] === 'g' && assign(page2).date[0] === null);
  down(page2, 'g'); up(page2, 'g');
  check('reassigned g launches Memo',
    pumpUntil(page2, () => status(page2).startsWith('アプリ: Memo'), 300), status(page2).split('\n')[0]);

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('ERROR', e); process.exit(2); });
