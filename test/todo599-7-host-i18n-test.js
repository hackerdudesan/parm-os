'use strict';
/*
 * ToDo 599-7: host-side UI follows the Parm OS language setting.
 *
 *  1. Catalog completeness: tools/i18n-catalog.js check passes
 *     (every host string candidate classified, every catalog ID
 *     referenced, packs fresh), and every host.* entry renders
 *     in en/ja with its placeholders filled.
 *  2. Page level (built index.html, DOM stub built from the
 *     template's own id/data-i18n inventory): in Japanese mode
 *     every static host label matches the catalog ja text; after
 *     a language change to English the same elements match en,
 *     including an open confirm dialog and an open initial-app
 *     download-failure message (live messages, ToDo 599-7).
 *  3. Error log: a recorded catalog-template detail (and the
 *     errthrow kind label) renders in the current language and
 *     follows the change; plain-string details stay verbatim.
 *  4. German mode without German strings (599-12) falls back to
 *     English host text, except strings a downloaded pack
 *     actually carries.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ---- 1: catalog completeness + placeholder rendering ----
{
  let out = '';
  try {
    out = execFileSync('node', ['tools/i18n-catalog.js', 'check'],
      { cwd: ROOT, encoding: 'utf8' });
  } catch (e) { out = String(e.stdout || '') + String(e.stderr || ''); }
  check('i18n catalog check passes (host strings all catalogued)',
    /^check OK:/m.test(out), out.trim().split('\n')[0]);

  const catalog = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'i18n/catalog.json'), 'utf8'));
  const host = catalog.entries.filter(e => e.id.startsWith('host.'));
  let bad = [];
  for (const e of host) {
    for (const lang of ['en', 'ja']) {
      const names = [...e[lang].matchAll(/\{(\w+)\}/g)].map(m => m[1]);
      let text = e[lang];
      for (const n of names) text = text.split('{' + n + '}').join('X');
      if (/\{\w+\}/.test(text)) bad.push(e.id + '/' + lang);
      // en/ja must agree on the placeholder set.
      const other = lang === 'en' ? 'ja' : 'en';
      const otherNames = [...e[other].matchAll(/\{(\w+)\}/g)]
        .map(m => m[1]).sort().join(',');
      if (names.slice().sort().join(',') !== otherNames)
        bad.push(e.id + ' placeholder mismatch');
    }
  }
  check('every host.* entry fills its placeholders in en and ja',
    bad.length === 0, bad.join(' '));
  check('host catalog is non-trivial', host.length > 150,
    host.length + ' entries');
}

// ---- page harness: stub built from template.html inventory ----
const template = fs.readFileSync(path.join(ROOT, 'template.html'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map(m => m[1]);
const catalog = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'i18n/catalog.json'), 'utf8'));
const byIdEntry = {};
for (const e of catalog.entries) byIdEntry[e.id] = e;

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
// Inventory: every element carrying an id or data-i18n* in the
// static HTML, so the test covers the whole host surface.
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
    els.push({ tag: m[1], id, i18n, aria, title,
               cls: get('class') || '' });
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
    e._spec = spec;
    all.push(e);
    if (spec.id && !byId[spec.id]) byId[spec.id] = e;
  }
  // Elements the page wiring expects but that carry no id in a
  // few legacy spots are all in the inventory; canvas included.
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
  return { byId, all, pump, sandbox, intervals };
}
const settle = async () => {
  for (let i = 0; i < 10; i++) {
    await new Promise(r => setTimeout(r, 5));
    for (let j = 0; j < 20; j++) await Promise.resolve();
  }
};
// Static labels whose text is state-dependent and redrawn from
// live state instead of the bare catalog entry.
const DYNAMIC_IDS = new Set([
  'mi-depth', 'mi-speed', 'mi-panel', 'btn-run',
  'err-log', 'errlog-text', 'remote-apps-title', 'remote-apps-note',
  'remote-apps-download', 'remote-apps-later', 'lang-select-note',
  'boot-screen', 'app-status',
]);
function staticMismatches(page, lang) {
  const bad = [];
  for (const e of page.all) {
    const spec = e._spec;
    if (spec.i18n && !(spec.id && DYNAMIC_IDS.has(spec.id))) {
      const want = byIdEntry[spec.i18n] && byIdEntry[spec.i18n][lang];
      if (want !== undefined && e.textContent !== want)
        bad.push((spec.id || spec.i18n) + ': ' +
          JSON.stringify(e.textContent) + ' != ' + JSON.stringify(want));
    }
    if (spec.aria) {
      const want = byIdEntry[spec.aria] && byIdEntry[spec.aria][lang];
      if (want !== undefined && e.getAttribute('aria-label') !== want)
        bad.push((spec.id || spec.aria) + ' aria-label');
    }
    if (spec.title) {
      const want = byIdEntry[spec.title] && byIdEntry[spec.title][lang];
      if (want !== undefined && e.getAttribute('title') !== want)
        bad.push((spec.id || spec.title) + ' title');
    }
  }
  return bad;
}
// Mock deDE server (pack carries one German string only).
function deFetch() {
  const pack = {
    format: 'parmos-i18n-pack/1', locale: 'deDE', lang: 'de',
    packVersion: 1, parmOs: { minInternal: null, maxInternal: null },
    localeRef: { language: 2, country: 8, encoding: 3 },
    keyboard: null, translationNotice: null,
    strings: { 'host.menu.install': 'Installieren' },
  };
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

(async () => {
  // Existing Japanese user with a seeded error log.
  const storage = makeStorage();
  const img = new Array(78).fill(0); img[10] = 6; img[20] = 1;
  storage.setItem('parmos.sysprefs.v1', JSON.stringify(img));
  storage.setItem('parmos.errlog.v1', JSON.stringify({ v: 1, entries: [
    { t: 1700000000000, last: 1700000000000, kind: 'os', app: '',
      creator: '', count: 1,
      detail: { id: 'os.errorLog.dbInstallNoSpace',
                params: { name: 'MemoDB' } } },
    { t: 1700000001000, last: 1700000001000, kind: 'errthrow',
      app: 'Date2', creator: 'date', count: 2,
      detail: 'ErrThrow 0x1234' },
  ] }));
  const page = makePage(storage, deFetch());
  page.pump(40); await settle(); page.pump(5);

  let bad = staticMismatches(page, 'ja');
  check('Japanese mode: every static host label matches catalog ja',
    bad.length === 0, bad.slice(0, 5).join(' | '));
  check('document lang follows (ja)',
    page.sandbox.document.documentElement.lang === 'ja',
    page.sandbox.document.documentElement.lang);
  const errJa = page.byId['err-log'].textContent;
  check('error log template detail renders in Japanese',
    errJa.includes('データベースをインストールできませんでした（容量不足）: MemoDB'),
    errJa.split('\n').join(' / '));
  check('errthrow kind label renders (not the raw kind)',
    errJa.includes('[ErrThrow]') && errJa.includes('ErrThrow 0x1234'),
    errJa.split('\n').join(' / '));

  // Open the soft-reset confirmation, then switch language:
  // the open dialog must follow without reopening.
  page.byId['mi-reset'].click();
  const confirmJa = page.byId['confirm-msg'].textContent;
  check('confirm dialog opens in Japanese',
    confirmJa === byIdEntry['host.reset.softConfirm'].ja, confirmJa);
  page.sandbox.parmLangSelect.changeTo('en');
  await settle(); page.pump(5); await settle();
  bad = staticMismatches(page, 'en');
  check('English mode: every static host label matches catalog en',
    bad.length === 0, bad.slice(0, 5).join(' | '));
  check('open confirm dialog follows the language change',
    page.byId['confirm-msg'].textContent ===
      byIdEntry['host.reset.softConfirm'].en,
    page.byId['confirm-msg'].textContent);
  check('confirm buttons follow',
    page.byId['confirm-ok'].textContent ===
      byIdEntry['host.confirm.run'].en &&
    page.byId['confirm-cancel'].textContent ===
      byIdEntry['host.confirm.cancel'].en);
  const errEn = page.byId['err-log'].textContent;
  check('error log template detail re-renders in English',
    errEn.includes('Could not install database (out of space): MemoDB'),
    errEn.split('\n').join(' / '));
  check('plain-string error detail stays verbatim',
    errEn.includes('ErrThrow 0x1234'));
  page.byId['confirm-cancel'].click();

  // Initial-app download failure message is a live message:
  // fail in English, then switch to Japanese. Since 599-28 the
  // language change reopens the dialog with the new language's
  // initial-app set, so the old set's failure message is
  // cleared and the Japanese set is offered instead (599-31);
  // live-message language following itself is covered by the
  // confirm dialog above.
  // (The reinstall dialog is already open from the change.)
  const dlBtn = page.byId['remote-apps-download'];
  dlBtn.click();
  // The degraded English catalog also installs the embedded
  // Launcher/Prefs (599-28), which takes longer than one
  // settle; wait until the message leaves "Downloading…".
  for (let i = 0; i < 40; i++) {
    await settle(); page.pump(5);
    const m = page.byId['remote-apps-msg'].textContent;
    if (m && !m.includes('Downloading')) break;
  }
  const msgEn = page.byId['remote-apps-msg'].textContent;
  check('download failure message shows in English with items',
    msgEn.includes('(') && !msgEn.includes('（'), msgEn);
  page.sandbox.parmLangSelect.changeTo('ja');
  await settle(); page.pump(5); await settle();
  const msgJa = page.byId['remote-apps-msg'].textContent;
  check('language change reopens dialog for the Japanese set, ' +
        'old failure message cleared (599-28)',
    msgJa === '' &&
    page.byId['remote-apps-dialog'].style.display === 'flex',
    JSON.stringify(msgJa));
  bad = staticMismatches(page, 'ja');
  check('back in Japanese: static labels match ja again',
    bad.length === 0, bad.slice(0, 5).join(' | '));

  // German: pack string wins, everything else English fallback.
  page.sandbox.parmLangSelect.changeTo('de');
  for (let i = 0; i < 40; i++) {
    await settle(); page.pump(5);
    if (page.byId['mi-install'].textContent === 'Installieren')
      break;
  }
  check('German mode: downloaded pack string is used',
    page.byId['mi-install'].textContent === 'Installieren',
    page.byId['mi-install'].textContent);
  check('German mode: missing strings fall back to English',
    page.byId['mi-backup'].textContent ===
      byIdEntry['host.menu.backup'].en,
    page.byId['mi-backup'].textContent);
  check('document lang follows (de)',
    page.sandbox.document.documentElement.lang === 'de',
    page.sandbox.document.documentElement.lang);

  console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
