'use strict';
/*
 * ToDo 599-9: German on-screen keyboard layout (QWERTZ +
 * ä/ö/ü/ß), carried by the language pack.
 *
 *  1. Definition: i18n/keyboards.json deDE validates as a pack
 *     keyboard; malformed layouts (duplicate key, unencodable
 *     key, symbol for an unknown key, over-long row) are
 *     rejected by parmValidateLangPack. Embedded en/ja packs
 *     carry keyboard: null (built-in layout, unchanged).
 *  2. Page level (built index.html, DOM stub from the template
 *     inventory, mock deDE server): Japanese and English modes
 *     show the built-in QWERTY rows exactly; switching to
 *     German with the dummy pack (English fallback strings +
 *     the keyboards.json layout) switches the rows to QWERTZ
 *     with ä/ö/ü/ß, shift gives Ä/Ö/Ü and SS for ß, and the
 *     symbol layer is the pack's (€ on e, § on c, ~ on ß).
 *  3. Input: typing zyäöüßÄÖÜ + shift-ß (SS) + symbol-€ into a
 *     memo with the real keyboard buttons saves the Palm Latin
 *     bytes 7A 79 E4 F6 FC DF C4 D6 DC 53 53 80.
 *  4. Pack not fetched: switching to German while the server
 *     is unreachable keeps the built-in QWERTY layout (the
 *     change-failed dialog offers retry/revert; nothing is
 *     left half-switched).
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

const keyboards = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'i18n/keyboards.json'), 'utf8'));
const deKb = keyboards.keyboards.deDE;
check('keyboards.json carries a deDE definition',
  keyboards.format === 'parmos-i18n-keyboards/1' && !!deKb);
check('deDE rows are QWERTZ + ü / ASDF + öä / YXCV + ß',
  JSON.stringify(deKb.rows.map(r => r.join(''))) ===
  JSON.stringify(['qwertzuiopü', 'asdfghjklöä', 'yxcvbnmß']),
  deKb.rows.map(r => r.join('')).join(' / '));

// ---- 1: pack validation ----
const langpack = require(path.join(ROOT, 'i18n/langpack.js'));
function dePack(keyboard) {
  return {
    format: 'parmos-i18n-pack/1', locale: 'deDE', lang: 'de',
    packVersion: 1, parmOs: { minInternal: null, maxInternal: null },
    localeRef: { language: 2, country: 8, encoding: 3 },
    keyboard, translationNotice: null, strings: {},
  };
}
check('deDE keyboard definition validates in a pack',
  langpack.parmValidateLangPack(dePack(deKb), {}).ok);
for (const [name, kb] of [
  ['duplicate key', { rows: [['a', 'a']] }],
  ['unencodable key (Ž)', { rows: [['a', 'Ž']] }],
  ['symbol for unknown key', { rows: [['a']], symbols: { b: '%' } }],
  ['over-long row', { rows: ['abcdefghijklm'.split('')] }],
  ['multi-char key', { rows: [['ab']] }],
  ['unencodable symbol', { rows: [['a']], symbols: { a: 'Ž' } }],
]) {
  const v = langpack.parmValidateLangPack(dePack(kb), {});
  check('bad keyboard rejected: ' + name,
    !v.ok && v.errors.includes('bad-keyboard'), v.errors.join(','));
}
{
  const packs = require(path.join(ROOT, 'i18n/packs.js')).PARM_I18N_PACKS;
  check('embedded en/ja packs carry keyboard: null (built-in layout)',
    packs.packs.en.keyboard === null && packs.packs.ja.keyboard === null);
}

// ---- page harness (mirrors todo599-7) ----
const template = fs.readFileSync(path.join(ROOT, 'template.html'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map(m => m[1]);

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
    this.checked = false;
    this.disabled = false;
    this.attrs = {};
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c) => { classes.has(c) ? classes.delete(c) : classes.add(c); },
      contains: (c) => classes.has(c),
    };
    this._classes = classes;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attrs, k)
      ? this.attrs[k] : null;
  }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  removeEventListener() {}
  fire(t, ev) {
    ev = ev || {};
    ev.preventDefault = ev.preventDefault || (() => {});
    ev.stopPropagation = ev.stopPropagation || (() => {});
    ev.target = this;
    (this.listeners[t] || []).slice().forEach(fn => fn(ev));
  }
  click() { if (this.onclick) this.onclick(); this.fire('click'); }
  appendChild(c) { this.children.push(c); return c; }
  set innerHTML(v) { if (v === '') this.children = []; this._html = v; }
  get innerHTML() { return this._html || ''; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 160, height: 160 }; }
  setPointerCapture() {}
  getContext() {
    if (!this._ctx) {
      const self = this;
      this._ctx = {
        createImageData: (w, h) =>
          ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (img) => { self._lastImage = img; },
      };
    }
    return this._ctx;
  }
}
function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    key: (i) => [...map.keys()][i] || null,
    get length() { return map.size; },
    _map: map,
  };
}
function inventory() {
  const body = template.replace(/<script[\s\S]*?<\/script>/g, '');
  const els = [];
  for (const m of body.matchAll(/<(\w+)((?:[^>"']|"[^"]*")*)>/g)) {
    const attrs = m[2];
    const get = (name) => {
      const mm = attrs.match(new RegExp(name + '="([^"]*)"'));
      return mm ? mm[1] : null;
    };
    const id = get('id');
    const i18n = get('data-i18n');
    const aria = get('data-i18n-aria-label');
    const title = get('data-i18n-title');
    if (!id && !i18n && !aria && !title) continue;
    els.push({ tag: m[1], id, i18n, aria, title, cls: get('class') || '' });
  }
  return els;
}
function makePage(storage, fetchImpl) {
  const byId = {};
  const all = [];
  for (const spec of inventory()) {
    const e = new El(spec.tag, spec.id);
    if (spec.cls) spec.cls.split(/\s+/).forEach(c => c && e.classList.add(c));
    if (spec.i18n) e.setAttribute('data-i18n', spec.i18n);
    if (spec.aria) e.setAttribute('data-i18n-aria-label', spec.aria);
    if (spec.title) e.setAttribute('data-i18n-title', spec.title);
    all.push(e);
    if (spec.id && !byId[spec.id]) byId[spec.id] = e;
  }
  const intervals = [];
  let rafCb = null;
  const documentStub = {
    visibilityState: 'visible',
    documentElement: { lang: '' },
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => {
      if (sel === '.toggleable')
        return all.filter(e => e._classes.has('toggleable'));
      const m = sel.match(/^\[(data-i18n[-\w]*)\]$/);
      if (m) return all.filter(e => e.getAttribute(m[1]));
      return [];
    },
    addEventListener: () => {},
  };
  const sandbox = {
    console, performance, atob, btoa, JSON, Math, Date, Promise,
    Uint8Array, Array, Object, String, Number, Boolean, RegExp,
    Error, TypeError, Map, Set, Symbol, parseInt, parseFloat,
    isNaN, isFinite, undefined, URLSearchParams,
    TextEncoder, TextDecoder,
    crypto: crypto.webcrypto,
    document: documentStub,
    localStorage: storage,
    location: { search: '', reload: () => {} },
    fetch: fetchImpl,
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
  const pump = (n) => {
    for (let i = 0; i < n; i++) {
      const cb = rafCb; rafCb = null;
      if (!cb) break;
      cb();
    }
  };
  return { byId, pump, sandbox };
}
const settle = async () => {
  for (let i = 0; i < 10; i++) {
    await new Promise(r => setTimeout(r, 5));
    for (let j = 0; j < 20; j++) await Promise.resolve();
  }
};
// Mock deDE server: dummy pack = English fallback strings (none
// carried) + the keyboards.json layout.
function deFetch() {
  const pack = dePack(deKb);
  const packBytes = new TextEncoder().encode(JSON.stringify(pack));
  const manifest = {
    format: 'parmos-i18n-manifest/1', locale: 'deDE', lang: 'de',
    packVersion: 1,
    files: [{ role: 'pack', file: 'de.pack.json',
              size: packBytes.length, sha256: sha256(packBytes) }],
  };
  const base = 'https://tatsushi.com/parmos/apps/deDE/';
  const files = new Map([
    [base + 'manifest.json',
     new TextEncoder().encode(JSON.stringify(manifest))],
    [base + 'de.pack.json', packBytes],
  ]);
  return (url) => {
    const bytes = files.get(url);
    if (bytes) return Promise.resolve({ ok: true, status: 200,
      arrayBuffer: () => Promise.resolve(
        bytes.buffer.slice(bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength)) });
    return Promise.resolve({ ok: false, status: 404 });
  };
}
const kbRows = (page) => page.byId['kb'].children;
const rowLabels = (page, r) => kbRows(page)[r].children.map(b => b.textContent);
const letterRows = (page) => [1, 2, 3].map(r => rowLabels(page, r).join(''));
function clickKey(page, label) {
  for (const row of kbRows(page)) {
    const b = row.children.find(x => x.textContent === label);
    if (b) { b.click(); return true; }
  }
  return false;
}
const QWERTY = ['qwertyuiop', 'asdfghjkl', '⇧zxcvbnm⌫'];
const QWERTZ = ['qwertzuiopü', 'asdfghjklöä', '⇧yxcvbnmß⌫'];

(async () => {
  // Existing Japanese user, Memo seeded as downloaded.
  const storage = makeStorage();
  const img = new Array(78).fill(0); img[10] = 6; img[20] = 1;
  storage.setItem('parmos.sysprefs.v1', JSON.stringify(img));
  require('./downloaded-pim-seed').seedDownloadedPim(storage, ['memo']);
  const page = makePage(storage, deFetch());
  page.pump(40); await settle(); page.pump(5);

  check('Japanese mode: built-in QWERTY rows unchanged',
    JSON.stringify(letterRows(page)) === JSON.stringify(QWERTY),
    letterRows(page).join(' / '));
  check('Japanese mode: middle row keeps the Gboard inset',
    kbRows(page)[2].className === 'kb-row ind', kbRows(page)[2].className);

  page.sandbox.parmLangSelect.changeTo('en');
  await settle(); page.pump(5); await settle();
  check('English mode: built-in QWERTY rows unchanged',
    JSON.stringify(letterRows(page)) === JSON.stringify(QWERTY),
    letterRows(page).join(' / '));

  page.sandbox.parmLangSelect.changeTo('de');
  await settle(); page.pump(5); await settle();
  check('German mode (dummy pack): QWERTZ rows with ä/ö/ü/ß',
    JSON.stringify(letterRows(page)) === JSON.stringify(QWERTZ),
    letterRows(page).join(' / '));
  check('German mode: 11-key middle row drops the inset',
    kbRows(page)[2].className === 'kb-row', kbRows(page)[2].className);
  check('German mode: digit and bottom rows unchanged',
    rowLabels(page, 0).join('') === '1234567890' &&
    JSON.stringify(rowLabels(page, 4)) ===
      JSON.stringify(['?123', ',', 'SPACE', '.', '◀', '▶', '↵']),
    rowLabels(page, 4).join(' '));

  // Shift layer: Ä/Ö/Ü plain uppercase, ß -> SS, Z/Y swapped.
  check('shift key exists', clickKey(page, '⇧'));
  const shifted = letterRows(page);
  check('German shift: QWERTZ uppercase with Ä/Ö/Ü and SS for ß',
    JSON.stringify(shifted) === JSON.stringify(
      ['QWERTZUIOPÜ', 'ASDFGHJKLÖÄ', '⇧YXCVBNMSS⌫']),
    shifted.join(' / '));
  clickKey(page, '⇧'); // shift back off

  // Symbol layer from the pack.
  check('toggle to symbol mode', clickKey(page, '?123'));
  check('German symbol layer: € on e, § on c, ~ on ß',
    rowLabels(page, 1).join('') === '%\\€=[]<>{}|' &&
    rowLabels(page, 2).join('') === '@#$-&+():;' + "'" &&
    rowLabels(page, 3).join('') === '⇧*"§/_!?~⌫',
    [1, 2, 3].map(r => rowLabels(page, r).join('')).join(' / '));
  check('toggle back to alphabet mode', clickKey(page, 'ABC'));
  check('German alphabet rows restored',
    JSON.stringify(letterRows(page)) === JSON.stringify(QWERTZ));

  // ---- end to end: type into a memo with the real buttons ----
  const status = () => page.byId['app-status'].textContent;
  const pumpUntil = (pred, max) => {
    for (let i = 0; i < (max || 600); i++) {
      if (pred()) return true;
      page.pump(1);
    }
    return pred();
  };
  const tapAt = (x, y, settleN) => {
    page.byId['lcd'].fire('pointerdown', { clientX: x, clientY: y });
    page.pump(8);
    page.byId['lcd'].fire('pointerup', { clientX: x, clientY: y });
    page.pump(settleN || 30);
  };
  page.byId['pim-memo'].fire('pointerdown');
  page.byId['pim-memo'].fire('pointerup');
  check('Memo Pad launches via PIM button',
    pumpUntil(() => status().includes('Memo')), status().split('\n')[0]);
  page.pump(30);
  // Regression (found by this test): resetAppSession's dummy
  // PalmOS constructor used to reset the pack language to the
  // factory Japanese on every app switch, so the keyboard
  // reverted to QWERTY on the next rebuild (shift/symbol).
  check('pack language stays German across the app switch',
    page.sandbox.parmI18nGetLang() === 'de',
    page.sandbox.parmI18nGetLang());
  tapAt(14, 153, 40); // New
  tapAt(30, 30, 10);  // focus the field

  for (const label of ['z', 'y', 'ä', 'ö', 'ü', 'ß']) {
    check('type ' + label, clickKey(page, label));
    page.pump(4);
  }
  for (const label of ['Ä', 'Ö', 'Ü', 'SS']) {
    clickKey(page, '⇧');
    check('type shifted ' + label, clickKey(page, label));
    page.pump(4);
    check('shift auto-resets after ' + label,
      rowLabels(page, 1)[0] === 'q', rowLabels(page, 1)[0]);
  }
  clickKey(page, '?123'); page.pump(2);
  check('type symbol €', clickKey(page, '€'));
  page.pump(4);
  clickKey(page, 'ABC'); page.pump(6);

  tapAt(16, 153, 40); // Done
  page.byId['btn-home'].fire('pointerdown');
  page.byId['btn-home'].fire('pointerup');
  check('HOME returns to the Launcher',
    pumpUntil(() => status().includes('Launcher')),
    status().split('\n')[0]);

  const snap = JSON.parse(storage.getItem('parmos.dbs.v1'));
  const memoDb = snap.dbs.find(d => d.name === 'MemoDB');
  const rec = memoDb && memoDb.records.length
    ? Buffer.from(memoDb.records[0].data, 'base64') : null;
  const recBytes = rec ? [...rec.subarray(0, rec.indexOf(0))] : null;
  check('memo saved as Palm Latin bytes (zy ä ö ü ß Ä Ö Ü SS €)',
    JSON.stringify(recBytes) === JSON.stringify(
      [0x7A, 0x79, 0xE4, 0xF6, 0xFC, 0xDF,
       0xC4, 0xD6, 0xDC, 0x53, 0x53, 0x80]),
    recBytes && recBytes.map(b => b.toString(16)).join(' '));

  // Switching back to Japanese restores the built-in layout.
  page.sandbox.parmLangSelect.changeTo('ja');
  await settle(); page.pump(5); await settle();
  check('back in Japanese: built-in QWERTY rows restored',
    JSON.stringify(letterRows(page)) === JSON.stringify(QWERTY),
    letterRows(page).join(' / '));

  // ---- pack not fetched: layout stays built-in ----
  const storage2 = makeStorage();
  storage2.setItem('parmos.sysprefs.v1', JSON.stringify(img));
  const offline = () => Promise.reject(new Error('offline'));
  const page2 = makePage(storage2, offline);
  page2.pump(40); await settle(); page2.pump(5);
  page2.sandbox.parmLangSelect.changeTo('de');
  await settle(); page2.pump(5); await settle();
  check('German without pack: built-in QWERTY layout kept',
    JSON.stringify(letterRows(page2)) === JSON.stringify(QWERTY),
    letterRows(page2).join(' / '));
  check('German without pack: change-failed dialog is shown',
    page2.byId['lang-select-dialog'].style.display === 'flex',
    String(page2.byId['lang-select-dialog'].style.display));

  console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
