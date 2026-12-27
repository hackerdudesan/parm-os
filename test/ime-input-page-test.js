'use strict';
/*
 * Page-level test: the phone IME bridge (ToDo 8 phase 3, user
 * order 2026-12-05). While Parm is in text-input mode (an editable
 * Palm field holds the focus), the page focuses the near-invisible
 * #ime-input so the phone's own software keyboard can type into
 * Parm; committed text is forwarded through the on-screen
 * keyboard's queueKey path, Japanese as the SJIS byte stream.
 *
 * Pins:
 *  - with no field focused (Launcher, Memo Pad list), the bridge
 *    input is NOT the focused element;
 *  - tapping into the Memo Pad edit field focuses it (the poll in
 *    the frame loop sees palm.textInputActive());
 *  - an ASCII commit (input event, not composing) lands in the
 *    field, and the input returns to its sentinel value;
 *  - composition in progress is NOT forwarded (the reading stays
 *    in the input, unconsumed), and the compositionend commit
 *    lands as SJIS bytes with the caret after them;
 *  - Backspace (deleteContentBackward) deletes one whole
 *    character -- a full SJIS pair, never a dangling lead byte;
 *  - Enter on the bridge input inserts a newline, as the
 *    on-screen keyboard's ↵ does;
 *  - leaving the field (Done -> list) blurs the bridge input;
 *  - the page stays put while the IME is up (fix iteration, user
 *    report 2026-12-05: the page scrolled and the screen slid
 *    out of view when the IME opened): the document is locked
 *    by CSS (html/body overflow hidden) and all content scrolls
 *    inside #page-scroll; #ime-input sits OUTSIDE that container,
 *    anchored over the top of the emulator screen -- the region
 *    that stays visible when the visual viewport shrinks from
 *    the bottom as the keyboard opens; a window scroll observed
 *    while the bridge wants the IME (simulated browser pan, on
 *    the scroll event or a visualViewport resize) is put back
 *    to 0, and outside text-input mode the guard does nothing.
 * The final authority is the saved MemoDB record, read back from
 * localStorage exactly as in keyboard-page-test.
 *
 * What this cannot prove (headless stub DOM): the real browser's
 * pan behaviour when a real IME opens on the phone -- the stub
 * pins the structure (locked document, input placement, guard
 * reaction to a simulated pan), not Chrome/WebView itself. That
 * the IME rises at all was phone-confirmed 2026-12-05.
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

// The bridge input's rect, parsed from its CSS rule in the built
// page: the stub DOM has no layout, so the element's stub rect is
// made to mirror the CSS placement and the checks below can pin
// where the input sits on the screen.
const imeCss = (html.match(/#ime-input \{([^}]*)\}/) || [])[1] || '';
const cssNum = (re) => { const m = imeCss.match(re); return m ? parseInt(m[1], 10) : NaN; };
const IME_RECT = (() => {
  const top = cssNum(/top: (\d+)px/);
  const w = cssNum(/width: (\d+)px/);
  const h = cssNum(/height: (\d+)px/);
  return {
    left: 140, top: isNaN(top) ? -1 : top,
    width: isNaN(w) ? 0 : w, height: isNaN(h) ? 0 : h,
    right: 140 + (isNaN(w) ? 0 : w),
    bottom: (isNaN(top) ? -1 : top) + (isNaN(h) ? 0 : h),
  };
})();

// ---------- DOM / browser stubs (mirrors keyboard-page-test) ----------
let ACTIVE_EL = null; // the stub document's activeElement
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
  focus() { ACTIVE_EL = this; }
  blur() { if (ACTIVE_EL === this) ACTIVE_EL = null; }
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
  ACTIVE_EL = null;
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
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')]; mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
  const prcFile = mk('input', 'prc-file');
  const imeInput = mk('input', 'ime-input');
  imeInput.getBoundingClientRect = () => IME_RECT; // mirrors the CSS placement (see above)
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  // Window scroll / visual-viewport model: the page's scroll
  // guard listens for window 'scroll' and visualViewport
  // 'resize'; the test drives both, and scrollY directly, to
  // simulate a browser that pans the page when the IME opens.
  const winListeners = {};
  const vvListeners = {};
  let scrollYVal = 0;
  const visualViewportStub = {
    width: 400, height: 800, offsetTop: 0, scale: 1,
    addEventListener: (t, fn) => { (vvListeners[t] = vvListeners[t] || []).push(fn); },
  };
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  Object.defineProperty(documentStub, 'activeElement', { get: () => ACTIVE_EL });
  const sandbox = {
    // Synthetic performance clock: without one, cpu.run ignores the
    // page's 25 ms frame budget and every pump() runs the full
    // 400,000-step ceiling. Advancing 1 ms per now() call runs a
    // deterministic 25 blocks x 512 steps per frame (the budget path
    // a real browser takes); assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(), atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    TextDecoder, TextEncoder,
    document: documentStub,
    localStorage: storage,
    confirm: () => true,
    location: { reload: () => {} },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn) => 0,
    requestAnimationFrame: (fn) => { rafCb = fn; },
    visualViewport: visualViewportStub,
    scrollTo: (x, y) => { scrollYVal = y; },
    addEventListener: (t, fn) => { (winListeners[t] = winListeners[t] || []).push(fn); },
  };
  Object.defineProperty(sandbox, 'scrollY', { get: () => scrollYVal });
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  return { byId, canvas, kb, pump, imeInput,
    fireWindow: (t) => { (winListeners[t] || []).slice().forEach(fn => fn({})); },
    fireVV: (t) => { (vvListeners[t] || []).slice().forEach(fn => fn({})); },
    getScrollY: () => scrollYVal,
    setScrollY: (v) => { scrollYVal = v; } };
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
const SENTINEL = '\u200B';

(async () => {
  // ---- static pins: the bridge input exists and stays negligible ----
  check('template carries the #ime-input element', html.includes('id="ime-input"'));
  check('#ime-input is rendered but negligible (opacity .05, pointer-events none)',
    /#ime-input \{[^}]*opacity: \.05; pointer-events: none/.test(html));
  // ToDo 232 (user report 2026-12-14): opacity alone left the
  // browser's native focus outline painting a faint rounded
  // frame over the Memo edit screen. The bridge input must
  // paint nothing at all while staying rendered/focusable.
  check('#ime-input paints no native frame (appearance/outline/shadow/caret stripped)',
    /#ime-input \{[^}]*appearance: none; -webkit-appearance: none; outline: none;/.test(html) &&
    /#ime-input \{[^}]*box-shadow: none; caret-color: transparent/.test(html));
  // ---- static pins: the page is pinned (fix iteration) ----
  check('document locked: html overflow hidden', /html \{[^}]*overflow: hidden/.test(html));
  check('document locked: body is full-height with overflow hidden',
    /body \{[^}]*height: 100%; overflow: hidden/.test(html));
  check('content scrolls inside #page-scroll instead (overflow-y auto)',
    /#page-scroll \{[^}]*overflow-y: auto/.test(html));
  check('#ime-input is anchored to the top of the viewport (no bottom anchor)',
    /#ime-input \{[^}]*top: \d+px/.test(html) && !/#ime-input \{[^}]*bottom:/.test(html));
  check('#ime-input sits outside #page-scroll (wrapper opens before the device, closes before the input)',
    html.indexOf('id="page-scroll"') > -1 &&
    html.indexOf('id="page-scroll"') < html.indexOf('class="device"') &&
    html.slice(html.indexOf('id="prc-file"'), html.indexOf('id="ime-input"')).includes('</div>'));
  check('bridge input rect stays in the always-visible top region of the screen',
    IME_RECT.top >= 0 && IME_RECT.bottom > IME_RECT.top && IME_RECT.bottom <= 360,
    'top=' + IME_RECT.top + ' bottom=' + IME_RECT.bottom);

  const storage = makeStorage();
  require('./downloaded-pim-seed').seedDownloadedPim(storage, ['memo', 'addr']); // ToDo 604
  const page = makePage(storage);
  const ime = page.imeInput;
  page.pump(40);
  check('boot: Launcher running', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  check('no field focused: bridge input holds only the sentinel', ime.value === SENTINEL, JSON.stringify(ime.value));
  check('no field focused: bridge input is NOT focused', ACTIVE_EL !== ime);

  // ---- Memo Pad list: still no text-input mode ----
  pim(page, 'pim-memo');
  check('Memo Pad launches via PIM button', pumpUntil(page, () => status(page).includes('Memo'), 600), status(page).split('\n')[0]);
  page.pump(30);
  check('Memo list (no field): bridge input is NOT focused', ACTIVE_EL !== ime);

  // ---- into the edit form and its field: text-input mode begins ----
  tapAt(page, 14, 153, 40);            // New
  tapAt(page, 30, 30, 10);             // focus the field
  page.pump(10);
  check('field focused: bridge input IS focused (IME wanted)', ACTIVE_EL === ime);
  check('field focused: window scroll is 0', page.getScrollY() === 0, 'scrollY=' + page.getScrollY());
  // The stub canvas rect is the screen at (0,0,160x160); the
  // bridge input must overlap that region and end well above
  // where an open keyboard's top edge lands (~460 on an 800px
  // viewport), so a real browser has nothing to pan into view.
  check('bridge input rect overlaps the screen and stays above the keyboard zone',
    ime.getBoundingClientRect().top < 160 && ime.getBoundingClientRect().bottom <= 460,
    JSON.stringify(ime.getBoundingClientRect()));
  // A browser that pans anyway (WebView quirk) is put back
  // while the bridge wants the IME: simulate the pan, then fire
  // the events the keyboard opening produces.
  page.setScrollY(140);
  page.fireWindow('scroll');
  check('pan while IME is wanted: scroll event restores scrollY to 0', page.getScrollY() === 0, 'scrollY=' + page.getScrollY());
  page.setScrollY(90);
  page.fireVV('resize');
  check('pan while IME is wanted: visualViewport resize restores scrollY to 0', page.getScrollY() === 0, 'scrollY=' + page.getScrollY());

  // ---- ASCII commit through the input event ----
  ime.value = SENTINEL + 'Ab';
  ime.fire('input', { inputType: 'insertText', isComposing: false });
  page.pump(20);
  check('ASCII commit consumed: input back to the sentinel', ime.value === SENTINEL, JSON.stringify(ime.value));
  check('still editing: bridge input stays focused', ACTIVE_EL === ime);

  // ---- composition in progress must NOT leak ----
  ime.fire('compositionstart', {});
  ime.value = SENTINEL + 'にほんご'; // the uncommitted reading
  ime.fire('input', { inputType: 'insertCompositionText', isComposing: true });
  page.pump(20);
  check('composing text is NOT consumed by the bridge', ime.value === SENTINEL + 'にほんご', JSON.stringify(ime.value));

  // ---- the composition commit lands as SJIS ----
  ime.fire('compositionend', { data: '日本語' });
  page.pump(20);
  check('composition commit consumed: input back to the sentinel', ime.value === SENTINEL, JSON.stringify(ime.value));

  // ---- caret sits after the committed text: '!' appends ----
  ime.value = SENTINEL + '!';
  ime.fire('input', { inputType: 'insertText', isComposing: false });
  page.pump(20);

  // ---- Backspace deletes whole characters ----
  ime.value = '';
  ime.fire('input', { inputType: 'deleteContentBackward', isComposing: false });
  page.pump(20);
  check('backspace consumed: input back to the sentinel', ime.value === SENTINEL, JSON.stringify(ime.value));
  ime.value = '';
  ime.fire('input', { inputType: 'deleteContentBackward', isComposing: false });
  page.pump(20);

  // ---- Enter from the bridge input, then one more char ----
  ime.fire('keydown', { key: 'Enter' });
  page.pump(20);
  ime.value = SENTINEL + 'X';
  ime.fire('input', { inputType: 'insertText', isComposing: false });
  page.pump(20);

  // ---- leaving the field ends text-input mode ----
  tapAt(page, 16, 153, 40);            // Done -> back to the list
  page.pump(20);
  check('after Done (list, no field): bridge input is blurred', ACTIVE_EL !== ime);
  page.setScrollY(60);
  page.fireWindow('scroll');
  check('outside text-input mode the scroll guard leaves scrolling alone', page.getScrollY() === 60, 'scrollY=' + page.getScrollY());
  page.setScrollY(0);

  // ---- category popup over an editing field drops the IME ----
  // ToDo 231 (user report 2026-12-14): typing in Address2's Look Up
  // field, then opening the category popup, left the host IME up
  // over the popup. textInputActive() already reports false while
  // the popup list is up (ToDo 230), so the page must blur the
  // bridge input -- and keep it blurred even if the browser puts
  // the focus back (the tap that opened the popup refocuses the
  // bridge through imePenTap, and a blur issued mid-composition
  // can be undone by the browser), not only on the one frame the
  // want-state flips.
  pim(page, 'pim-addr');
  check('Address2 launches via PIM button', pumpUntil(page, () => status(page).includes('Address'), 600), status(page).split('\n')[0]);
  page.pump(30);
  tapAt(page, 60, 153, 20);            // Look Up field: text-input mode
  page.pump(10);
  check('Look Up field focused: bridge input IS focused', ACTIVE_EL === ime);
  tapAt(page, 147, 6, 30);             // category trigger -> popup list
  page.pump(10);
  check('category popup up: bridge input is blurred (host IME down)', ACTIVE_EL !== ime);
  ime.focus();                          // browser puts the focus back
  page.pump(5);
  check('category popup up: refocused bridge input is blurred again', ACTIVE_EL !== ime);
  page.canvas.fire('pointerdown', { clientX: 100, clientY: 40 }); // tap on the popup
  page.pump(5);
  check('tap on category popup does not re-raise the IME', ACTIVE_EL !== ime);
  page.canvas.fire('pointerup', { clientX: 100, clientY: 40 });   // pick Personal
  page.pump(80);
  // Address2 clears the field focus on a category change, so the
  // IME correctly stays down until the field is tapped again.
  check('category picked: bridge input stays blurred (focus cleared)', ACTIVE_EL !== ime, status(page).split('\n')[0]);
  tapAt(page, 60, 153, 20);            // Look Up field again
  page.pump(10);
  check('field tapped again: bridge input focused again', ACTIVE_EL === ime);

  page.byId['btn-home'].fire('pointerdown');
  page.byId['btn-home'].fire('pointerup');
  check('HOME returns to the Launcher', pumpUntil(page, () => status(page).startsWith('アプリ: Launcher'), 600), status(page).split('\n')[0]);
  page.pump(10); // let the frame loop's IME sync see the Launcher
  check('at the Launcher: bridge input is NOT focused', ACTIVE_EL !== ime);

  // ---- the saved record is the final authority ----
  // Expected: 'Ab' + 日本 (SJIS 93FA 967B) + '\n' + 'X'.
  // The '!' was backspaced away, and the second Backspace removed
  // 語 as one whole SJIS pair (otherwise a dangling 0x8C lead byte
  // or a missing 0xEA trail would show up here). The committed
  // reading にほんご appears nowhere: composition never leaked.
  const snap = JSON.parse(storage.getItem('parmos.dbs.v1'));
  const memoDb = snap.dbs.find(d => d.name === 'MemoDB');
  const recText = memoDb && memoDb.records.length ? Buffer.from(memoDb.records[0].data, 'base64').toString('latin1').split('\0')[0] : null;
  const expected = 'Ab' + '\x93\xFA\x96\x7B' + '\n' + 'X';
  check('memo holds exactly the committed text (SJIS 日本 + newline + X)', recText === expected,
    JSON.stringify(recText) + ' vs ' + JSON.stringify(expected));

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})();
