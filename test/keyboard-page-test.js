'use strict';
/*
 * Page-level test: the on-screen keyboard (§4-76, user spec
 * 2026-11-28, replacing the 2026-11-24 4-row layout), plus the
 * §4-74 page-text removals and the §4-75 rocker resize pins.
 *
 * §4-76: Gboard-style 5 rows with large keys --
 *   row 1: digits (always digits, also in symbol mode; there is NO
 *          separate numeric screen, the switch is an in-keyboard
 *          alphabet <-> symbol toggle),
 *   row 2: qwertyuiop, row 3: asdfghjkl (inset),
 *   row 4: ⇧ + zxcvbnm + ⌫,
 *   row 5: ?123/ABC toggle, ',', wide SPACE, '.',
 *          cursor ◀ ▶ (chr 28/29, the codes the page's physical
 *          keyboard handler maps ArrowLeft/ArrowRight to), ↵.
 *          (ToDo 80: the duplicate symbol key -- 記号/英字, a second
 *          toggle with the ?123 key's exact function -- is removed;
 *          ?123 is the only layer switch.)
 * Symbol mode puts the user's Gboard long-press symbols at the
 * letter positions (q=% w=\ e=| r== t=[ y=] u=< i=> o={ p=} a=@
 * s=# d=¥ f=- g=& h=- j=+ k=( l=) z=* x=" c=' v=: b=; n=! m=?).
 * BS/Enter/Space/Shift keep their key codes (8/10/32, one-shot
 * shift). The layout uses the full screen width (.device and
 * .panel are width:100%). The end-to-end part types a memo with
 * the actual keyboard buttons (including a symbol typed in symbol
 * mode) and reads the saved MemoDB record back.
 *
 * §4-74: the page H1 ("Parm OS 1.0") is gone, the header keeps the
 * single line 「Parm OS(IPクリーンを目指したPalmOS互換OS)」 (wording
 * changed from 「PalmOS API互換シミュレータ」 at the user's
 * instruction, 2026-12-06; softened the same day from 「IPクリーンな」
 * to 「IPクリーンを目指した」), and the two explanatory text blocks
 * (under the keyboard; the long note panel at the end) are removed.
 *
 * §4-75: the ▲▼ rocker is as wide as the PIM buttons (flex: 1 1 0),
 * 1.5x as tall (height: 68px), two separate buttons with a 5px gap.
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

// ---------- DOM / browser stubs (mirrors memo-restore-page-test) ----------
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
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install'); mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-reset-address');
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
    // Synthetic performance clock: without one, cpu.run ignores the
    // page's 25 ms frame budget and every pump() runs the full
    // 400,000-step ceiling. Advancing 1 ms per now() call runs a
    // deterministic 25 blocks x 512 steps per frame (the budget path
    // a real browser takes); assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(), atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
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

// ---------- driving helpers ----------
const status = (page) => page.byId['app-status'].textContent;
function pumpUntil(page, pred, max) {
  for (let i = 0; i < (max || 400); i++) { if (pred()) return true; page.pump(1); }
  return pred();
}
function tapAt(page, x, y, settle) {
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  page.pump(8);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  page.pump(settle || 30);
}
function pim(page, id) {
  page.byId[id].fire('pointerdown');
  page.byId[id].fire('pointerup');
}
const kbRows = (page) => page.kb.children;
const rowLabels = (page, r) => kbRows(page)[r].children.map(b => b.textContent);
function clickKey(page, label) {
  for (const row of kbRows(page)) {
    const b = row.children.find(x => x.textContent === label);
    if (b) { b.click(); return true; }
  }
  return false;
}

(async () => {
  // ---- stylesheet pins: §4-76 large keys + full width, §4-75 rocker, §4-74 texts ----
  check('§4-78: keyboard is full-bleed (no side margins: -26px breaks out of device+body padding)',
    /\.kb \{ margin: 12px -26px 0; \}/.test(html));
  check('§4-78: all rows share one fixed key height (26px, padding 0, font 16px) — total 5*26+4*5 = 150px = 2/3 of the §4-76 height',
    /\.kb-row button \{[^}]*height: 26px; padding: 0; font-size: 16px/.test(html) &&
    !/\.kb-row:last-child button \{[^}]*height/.test(html));
  check('wide3 class gives SPACE a 3-unit flex', /\.kb-row button\.wide3 \{ flex-grow: 3; \}/.test(html));
  check('device uses the full width', /\.device \{[^}]*width: 100%; max-width: 640px/.test(html));
  check('panels use the full width', /\.panel \{[^}]*width: 100%; max-width: 640px/.test(html));
  check('§4-75: rocker is PIM-button wide and 1.5x tall with a 5px gap',
    /\.rocker \{[^}]*flex: 1 1 0;[^}]*height: 68px/.test(html) && /\.rocker \{[^}]*gap: 5px/.test(html) &&
    /\.pim-row \{[^}]*align-items: flex-start/.test(html));
  check('§4-74: page H1 and both explanatory blocks are gone, one-line description remains',
    !html.includes('<h1>') && !html.includes('画面下のキーボードは') && !html.includes('ページを開くとランチャー') &&
    html.includes('Parm OS(IPクリーンを目指したPalmOS互換OS)'));

  const storage = makeStorage();
  require('./downloaded-pim-seed').seedDownloadedPim(storage, ['memo']); // ToDo 604
  const page = makePage(storage);
  page.pump(40);
  check('boot: Launcher running', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);

  // ---- layout structure (§4-76: 5 rows) ----
  check('keyboard has 5 rows', kbRows(page).length === 5, 'rows=' + kbRows(page).length);
  check('row 1 = digits (10 keys)', JSON.stringify(rowLabels(page, 0)) === JSON.stringify(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']), rowLabels(page, 0).join(' '));
  check('row 2 = QWERTY (10 keys)', JSON.stringify(rowLabels(page, 1)) === JSON.stringify(['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p']), rowLabels(page, 1).join(' '));
  check('row 3 = ASDF (9 keys)', JSON.stringify(rowLabels(page, 2)) === JSON.stringify(['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l']), rowLabels(page, 2).join(' '));
  check('row 4 = ⇧ + ZXCVBNM + ⌫ (9 keys)', JSON.stringify(rowLabels(page, 3)) === JSON.stringify(['⇧', 'z', 'x', 'c', 'v', 'b', 'n', 'm', '⌫']), rowLabels(page, 3).join(' '));
  check('row 5 = ?123, comma, SPACE, period, cursors, ↵ (7 keys; ToDo 80: symbol key removed)',
    JSON.stringify(rowLabels(page, 4)) === JSON.stringify(['?123', ',', 'SPACE', '.', '◀', '▶', '↵']), rowLabels(page, 4).join(' '));
  check('ToDo 80: no 記号/英字 key anywhere on the keyboard',
    !kbRows(page).some(r => r.children.some(b => ['記号', '英字'].includes(b.textContent))));
  const spaceBtn = kbRows(page)[4].children[2];
  check('SPACE is the wide key in row 5 (index 2 of 7, 3 units wide)', spaceBtn.textContent === 'SPACE' && spaceBtn.className === 'wide3', 'class=' + spaceBtn.className);
  check('no SHIFT/ENTER/BS text labels remain', !kbRows(page).some(r => r.children.some(b => ['SHIFT', 'ENTER', 'BS'].includes(b.textContent))));

  // ---- symbol mode (§4-76): Gboard long-press symbols at the letter positions ----
  check('toggle to symbol mode', clickKey(page, '?123'));
  check('symbol row 2 = Gboard long-press symbols of QWERTY',
    JSON.stringify(rowLabels(page, 1)) === JSON.stringify(['%', '\\', '|', '=', '[', ']', '<', '>', '{', '}']), rowLabels(page, 1).join(' '));
  check('symbol row 3 = Gboard long-press symbols of ASDF',
    JSON.stringify(rowLabels(page, 2)) === JSON.stringify(['@', '#', '¥', '-', '&', '-', '+', '(', ')']), rowLabels(page, 2).join(' '));
  check('symbol row 4 = ⇧ + Gboard long-press symbols of ZXCVBNM + ⌫',
    JSON.stringify(rowLabels(page, 3)) === JSON.stringify(['⇧', '*', '"', "'", ':', ';', '!', '?', '⌫']), rowLabels(page, 3).join(' '));
  check('digit row stays digits in symbol mode', JSON.stringify(rowLabels(page, 0)) === JSON.stringify(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']));
  check('toggle key now offers ABC (and still no 記号/英字 key in symbol mode)',
    rowLabels(page, 4)[0] === 'ABC' && !kbRows(page).some(r => r.children.some(b => ['記号', '英字'].includes(b.textContent))),
    rowLabels(page, 4).join(' '));
  check('toggle back to alphabet mode', clickKey(page, 'ABC'));
  check('alphabet layout restored', rowLabels(page, 1)[0] === 'q' && rowLabels(page, 4)[0] === '?123');

  // ---- end to end: type a memo with the real keyboard buttons ----
  pim(page, 'pim-memo');
  check('Memo Pad launches via PIM button', pumpUntil(page, () => status(page).includes('Memo'), 600), status(page).split('\n')[0]);
  page.pump(30);
  tapAt(page, 14, 153, 40);            // New
  tapAt(page, 30, 30, 10);             // focus the field

  check('⇧ key exists', clickKey(page, '⇧'));
  check('shift on: ⇧ highlighted', kbRows(page)[3].children[0].className === 'w15 on', 'class=' + kbRows(page)[3].children[0].className);
  check('shift on: labels uppercase', rowLabels(page, 1)[0] === 'Q' && rowLabels(page, 2)[0] === 'A' && rowLabels(page, 3)[1] === 'Z',
    rowLabels(page, 1)[0] + rowLabels(page, 2)[0] + rowLabels(page, 3)[1]);
  check('type shifted A', clickKey(page, 'A'));
  page.pump(6);
  check('shift auto-resets after one character', rowLabels(page, 1)[0] === 'q' && kbRows(page)[3].children[0].className === 'w15',
    'label=' + rowLabels(page, 1)[0] + ' class=' + kbRows(page)[3].children[0].className);
  clickKey(page, 'b'); page.pump(4);
  clickKey(page, 'SPACE'); page.pump(4);
  clickKey(page, '1'); page.pump(4);
  clickKey(page, '⌫'); page.pump(4);       // removes the '1' again
  clickKey(page, '↵'); page.pump(4);
  clickKey(page, ','); page.pump(4);
  clickKey(page, '.'); page.pump(4);
  clickKey(page, '?123'); page.pump(2);    // into symbol mode...
  clickKey(page, '%'); page.pump(4);       // ...type the symbol at the q position...
  clickKey(page, 'ABC'); page.pump(6);     // ...and back to alphabet mode

  tapAt(page, 16, 153, 40);            // Done
  page.byId['btn-home'].fire('pointerdown');
  page.byId['btn-home'].fire('pointerup');
  check('HOME returns to the Launcher', pumpUntil(page, () => status(page).startsWith('アプリ: Launcher'), 600), status(page).split('\n')[0]);

  const snap = JSON.parse(storage.getItem('parmos.dbs.v1'));
  const memoDb = snap.dbs.find(d => d.name === 'MemoDB');
  const recText = memoDb && memoDb.records.length ? Buffer.from(memoDb.records[0].data, 'base64').toString('latin1').split('\0')[0] : null;
  check('memo typed via the keyboard was saved (incl. the symbol-mode %)', recText === 'Ab \n,.%', JSON.stringify(recText));

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
