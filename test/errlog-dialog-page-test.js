'use strict';
/*
 * Page-level test for the ToDo 107 error-log dialog.
 *
 * The ⚠ badge used to only reveal the details panels; it now
 * opens a modal dialog with the log text and Copy / Clear /
 * Cancel buttons (user spec 2026-12-06). Loads the BUILT
 * index.html's scripts into a vm context with a DOM stub and a
 * Map-backed localStorage (the errlog-page-test harness), then:
 *   1. Fresh boot: the dialog starts hidden; clicking the badge
 *      with an empty log opens it on the empty message; Cancel
 *      closes it.
 *   2. After an error-producing .prc records an entry, the badge
 *      opens the dialog on the formatted entry.
 *   3. Copy with navigator.clipboard: the clipboard receives the
 *      dialog text verbatim and the dialog reports the copy.
 *   4. Copy without the Clipboard API: the execCommand fallback
 *      reports success; with neither route available the dialog
 *      reports the failure instead of failing silently.
 *   5. Clear empties the log (badge hides, localStorage key is
 *      removed) and the dialog stays open on the empty message.
 *   6. Cancel closes the dialog without touching the log.
 */
const fs = require('fs');
const vm = require('vm');
const BASE = __dirname + '/../';
const html = fs.readFileSync(BASE + 'index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// ---------- DOM / browser stubs ----------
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
    this.parentNode = null;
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
  appendChild(c) { this.children.push(c); c.parentNode = this; return c; }
  removeChild(c) { this.children = this.children.filter(x => x !== c); c.parentNode = null; return c; }
  focus() {}
  select() {}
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

// nav: the navigator stub for this page instance (clipboard or not).
// execCmd: document.execCommand stub (function or undefined).
function makePage(storage, nav, execCmd) {
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  // ids/classes mirror template.html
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
  // the ToDo 107 dialog elements
  const errlogDialog = mk('div', 'errlog-dialog', 'modal-overlay');
  errlogDialog.style.display = 'none';
  mk('pre', 'errlog-text'); mk('p', 'errlog-msg');
  mk('button', 'errlog-copy'); mk('button', 'errlog-clear'); mk('button', 'errlog-cancel');
  const prcFile = mk('input', 'prc-file');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const body = new El('body');
  const documentStub = {
    visibilityState: 'visible',
    body,
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  if (execCmd) documentStub.execCommand = execCmd;
  const sandbox = {
    // Synthetic performance clock: without one, cpu.run ignores the
    // page's 25 ms frame budget and every pump() runs the full
    // 400,000-step ceiling. Advancing 1 ms per now() call runs a
    // deterministic 25 blocks x 512 steps per frame (the budget path
    // a real browser takes); assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(), atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    navigator: nav,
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
  const fireInterval = (ms) => { intervals.filter(i => i.ms === ms).forEach(i => i.fn()); };
  return { byId, canvas, kb, pump, fireInterval, prcFile, body };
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

// Same error-producing .prc as errlog-page-test: code 1 calls the
// unimplemented trap $A346 (SysReserved1, reserved -- deliberately
// left unimplemented; was SerialDispatch $A367 until ToDo 593)
// three times, then exits.
function buildErrTestPrc() {
  const code = new Uint8Array([0xA3, 0x46, 0xA3, 0x46, 0xA3, 0x46, 0x4E, 0x75]);
  const name = 'ErrTest', creator = 'ERRT';
  const headerLen = 78 + 10;
  const out = new Uint8Array(headerLen + code.length);
  const w16 = (o, v) => { out[o] = (v >> 8) & 0xFF; out[o + 1] = v & 0xFF; };
  const w32 = (o, v) => { out[o] = (v >>> 24) & 0xFF; out[o + 1] = (v >>> 16) & 0xFF; out[o + 2] = (v >>> 8) & 0xFF; out[o + 3] = v & 0xFF; };
  for (let i = 0; i < name.length; i++) out[i] = name.charCodeAt(i);
  w16(0x20, 1); w16(0x22, 1);
  out.set([0x61, 0x70, 0x70, 0x6C], 0x3C); // type 'appl'
  for (let i = 0; i < 4; i++) out[0x40 + i] = creator.charCodeAt(i);
  w16(0x4C, 1);
  out.set([0x63, 0x6F, 0x64, 0x65], 78); // 'code'
  w16(78 + 4, 1);
  w32(78 + 6, headerLen);
  out.set(code, headerLen);
  return out;
}

const tick = async () => { await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r)); };

(async () => {
  check('built page has the errlog dialog with Copy/Clear/Cancel',
    html.includes('id="errlog-dialog"') && html.includes('id="errlog-copy"') &&
    html.includes('id="errlog-clear"') && html.includes('id="errlog-cancel"'));

  const storage = makeStorage();
  const clipboardWrites = [];
  const navWithClipboard = { clipboard: { writeText: (t) => { clipboardWrites.push(t); return Promise.resolve(); } } };

  // ---------- 1: empty log -> dialog on the empty message ----------
  let page = makePage(storage, navWithClipboard, null);
  page.pump(30);
  check('dialog starts hidden', page.byId['errlog-dialog'].style.display === 'none',
    'display=' + page.byId['errlog-dialog'].style.display);
  page.byId['err-badge'].fire('click');
  check('badge click opens the dialog even with an empty log', page.byId['errlog-dialog'].style.display !== 'none',
    'display=' + page.byId['errlog-dialog'].style.display);
  check('empty log: dialog shows the empty message',
    page.byId['errlog-text'].textContent === 'エラーは記録されていません', page.byId['errlog-text'].textContent);
  page.byId['errlog-cancel'].fire('click');
  check('Cancel closes the dialog', page.byId['errlog-dialog'].style.display === 'none');

  // ---------- 2: record an entry, dialog shows it ----------
  const bytes = buildErrTestPrc();
  const fakeFile = { name: 'ErrTest.prc', size: bytes.length, arrayBuffer: () => Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) };
  page.prcFile.files = [fakeFile];
  page.prcFile.fire('change');
  await tick();
  page.pump(40);
  page.fireInterval(700);
  page.pump(5);
  const raw = storage.getItem('parmos.errlog.v1');
  const stored = raw ? JSON.parse(raw) : null;
  check('entry recorded (precondition)', !!stored && stored.entries.length === 1, raw ? raw.slice(0, 80) : 'none');
  page.byId['err-badge'].fire('click');
  check('badge click opens the dialog', page.byId['errlog-dialog'].style.display !== 'none');
  const dlgText = page.byId['errlog-text'].textContent;
  check('dialog shows the formatted entry (kind label + detail)',
    dlgText.includes('未実装トラップ') && !!stored && dlgText.includes(stored.entries[0].detail), dlgText.split('\n')[0]);
  check('dialog text matches the panel list text', dlgText === page.byId['err-log'].textContent);

  // ---------- 3: Copy via navigator.clipboard ----------
  page.byId['errlog-copy'].fire('click');
  await tick();
  check('Copy writes the log text to the clipboard', clipboardWrites.length === 1 && clipboardWrites[0] === dlgText,
    'writes=' + clipboardWrites.length);
  check('Copy reports success in the dialog', page.byId['errlog-msg'].textContent.includes('コピーしました'),
    page.byId['errlog-msg'].textContent);

  // ---------- 6 (early): Cancel leaves the log untouched ----------
  page.byId['errlog-cancel'].fire('click');
  check('Cancel closes the dialog (with entries)', page.byId['errlog-dialog'].style.display === 'none');
  check('Cancel does not clear the log', storage.getItem('parmos.errlog.v1') !== null &&
    page.byId['err-badge'].style.display !== 'none');

  // ---------- 4a: Copy fallback via execCommand ----------
  page = makePage(storage, {}, () => true);
  page.pump(30);
  page.byId['err-badge'].fire('click');
  check('fallback page: dialog opens on the entry', page.byId['errlog-text'].textContent.includes('未実装トラップ'),
    page.byId['errlog-text'].textContent.split('\n')[0]);
  page.byId['errlog-copy'].fire('click');
  await tick();
  check('Copy without the Clipboard API reports success via the fallback',
    page.byId['errlog-msg'].textContent.includes('コピーしました'), page.byId['errlog-msg'].textContent);
  check('fallback scratch textarea is removed afterwards', page.body.children.length === 0,
    'body children=' + page.body.children.length);

  // ---------- 4b: no clipboard route at all -> failure is reported ----------
  page = makePage(storage, {}, null);
  page.pump(30);
  page.byId['err-badge'].fire('click');
  page.byId['errlog-copy'].fire('click');
  await tick();
  check('Copy with no clipboard route reports the failure (never silent)',
    page.byId['errlog-msg'].textContent.includes('コピーできませんでした'), page.byId['errlog-msg'].textContent);

  // ---------- 5: Clear ----------
  page.byId['errlog-clear'].fire('click');
  page.pump(3);
  check('Clear: dialog back to the empty message',
    page.byId['errlog-text'].textContent === 'エラーは記録されていません', page.byId['errlog-text'].textContent);
  check('Clear: dialog stays open', page.byId['errlog-dialog'].style.display !== 'none');
  check('Clear: badge hidden', page.byId['err-badge'].style.display === 'none');
  check('Clear: localStorage key removed', storage.getItem('parmos.errlog.v1') === null);
  page.byId['errlog-cancel'].fire('click');
  check('Cancel closes the dialog after Clear', page.byId['errlog-dialog'].style.display === 'none');

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
