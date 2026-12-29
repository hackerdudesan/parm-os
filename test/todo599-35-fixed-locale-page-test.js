'use strict';
/*
 * ToDo 599-35: per-language distribution builds
 * (PARM_LOCALE=<locale> node build.js, user instruction
 * 2026-12-28). One HTML file per language with that
 * language's initial-app set preinstalled, for saving and
 * running locally: first boot must go straight to the
 * Launcher in that language -- no language-selection
 * screen, no initial-app download dialog, no network.
 *
 * Builds all six locale files (enUS/jaJP/deDE/frFR/itIT/
 * esES; de/fr/it/es added by ToDo 599-38) into a temp
 * directory and
 * boots each in a DOM stub with empty storage and a fetch
 * that always fails (counted). Also checks the ordinary
 * index.html build is not fixed to a locale.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// ---------- page harness (after todo599-28) ----------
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
  setAttribute() {}
  getAttribute() { return null; }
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
function makePage(html, storage, fetchImpl) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(m => m[1]);
  const byId = {};
  const mk = (tag, id, cls) => {
    const e = new El(tag, id);
    if (cls) cls.split(' ').forEach(c => e.classList.add(c));
    if (id) byId[id] = e;
    return e;
  };
  const canvas = mk('canvas', 'lcd');
  mk('div', 'boot-screen');
  mk('button', 'btn-home'); mk('button', 'btn-menu');
  mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel');
  mk('button', 'mi-evt60'); mk('button', 'mi-depth');
  mk('button', 'mi-install'); mk('button', 'mi-wipe-pim');
  mk('button', 'mi-backup'); mk('button', 'mi-reset-address');
  mk('button', 'mi-reinstall-initial'); mk('button', 'mi-dev');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr');
  mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'),
    mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'),
    mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable')];
  mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
  mk('input', 'prc-file'); mk('input', 'import-file');
  mk('div', 'remote-apps-dialog').style.display = 'none';
  mk('h2', 'remote-apps-title'); mk('p', 'remote-apps-note');
  mk('div', 'remote-apps-list'); mk('p', 'remote-apps-msg');
  mk('button', 'remote-apps-download');
  mk('button', 'remote-apps-later');
  mk('button', 'remote-apps-decline');
  mk('div', 'lang-select-dialog').style.display = 'none';
  mk('h2', 'lang-select-title'); mk('p', 'lang-select-note');
  mk('div', 'lang-select-list'); mk('p', 'lang-select-msg');
  mk('button', 'lang-select-retry');
  mk('button', 'lang-select-close');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    documentElement: { lang: '' },
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: (t, fn) => {
      (docListeners[t] = docListeners[t] || []).push(fn);
    },
  };
  const sandbox = {
    console, performance, atob, btoa, JSON, Math, Date, Promise,
    Uint8Array, Array, Object, String, Number, Boolean, RegExp,
    Error, TypeError, Map, Set, Symbol, parseInt, parseFloat,
    isNaN, isFinite, undefined, URLSearchParams,
    TextEncoder, TextDecoder,
    crypto: require('crypto').webcrypto,
    document: documentStub,
    localStorage: storage,
    location: { search: '' },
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
  vm.runInContext(scripts.join('\n'), sandbox,
    { filename: 'fixed-locale.html' });
  const pump = (n) => {
    for (let i = 0; i < n; i++) {
      const cb = rafCb; rafCb = null;
      if (!cb) break;
      cb();
    }
  };
  return { byId, canvas, kb, pump, sandbox, intervals };
}
const settle = async () => {
  for (let i = 0; i < 10; i++) {
    await new Promise(r => setTimeout(r, 5));
    for (let j = 0; j < 20; j++) await Promise.resolve();
  }
};

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'parm599-35-'));
  const cases = [
    { locale: 'enUS', code: 'en', langType: 0, country: 23, tzWest: 300 },
    { locale: 'jaJP', code: 'ja', langType: 6, country: 13, tzWest: -540 },
    { locale: 'deDE', code: 'de', langType: 2, country: 8, tzWest: -60 },
    { locale: 'frFR', code: 'fr', langType: 1, country: 7, tzWest: -60 },
    { locale: 'itIT', code: 'it', langType: 3, country: 12, tzWest: -60 },
    { locale: 'esES', code: 'es', langType: 4, country: 19, tzWest: -60 },
  ];
  for (const c of cases) {
    const out = path.join(tmp, 'ParmOS-' + c.locale + '.html');
    execFileSync(process.execPath, [path.join(ROOT, 'build.js')], {
      cwd: ROOT,
      env: { ...process.env, PARM_LOCALE: c.locale, PARM_OUT: out },
      stdio: 'pipe',
    });
    const html = fs.readFileSync(out, 'utf8');
    check(c.locale + ' build produced a single HTML file',
      html.length > 1000000, html.length + ' chars');
    const storage = makeStorage();
    const fetches = [];
    const page = makePage(html, storage, (url) => {
      fetches.push(String(url));
      return Promise.reject(new Error('offline'));
    });
    page.pump(60); await settle(); page.pump(20); await settle();
    check(c.locale + ' page is fixed to its locale',
      page.sandbox.parmLangSelect.fixedLocale() === c.locale);
    check(c.locale + ' first boot shows no language selection',
      page.byId['lang-select-dialog'].style.display !== 'flex');
    check(c.locale + ' first boot shows no download dialog',
      page.byId['remote-apps-dialog'].style.display !== 'flex');
    check(c.locale + ' first boot needs no network',
      fetches.length === 0, fetches.join(','));
    const raw = storage.getItem('parmos.sysprefs.v1');
    const img = raw ? JSON.parse(raw) : null;
    check(c.locale + ' language decided and saved at first boot',
      !!img && img[10] === c.langType && img[2] === c.country,
      img ? 'langType=' + img[10] + ' country=' + img[2] : 'no sysprefs');
    const tz = img ? (((img[18] << 8) | img[19]) << 16) >> 16 : null;
    check(c.locale + ' time zone set from the locale',
      tz === c.tzWest, 'tzWest=' + tz);
    check(c.locale + ' offers only its own language',
      JSON.stringify(page.sandbox.parmLangSelect.availableLocales()) ===
        JSON.stringify([c.locale]),
      JSON.stringify(page.sandbox.parmLangSelect.availableLocales()));
    check(c.locale + ' boots to the Launcher',
      /Launcher/.test(page.byId['app-status'].textContent || ''),
      (page.byId['app-status'].textContent || '').split('\n')[0]);
    check(c.locale + ' Launcher drew a frame',
      !!page.canvas._lastImage);
    // ToDo 599-38 (user instruction 2026-12-28): no network
    // download at boot or on a language change either. A
    // change to another language must not fetch anything
    // and must revert to the bundled language.
    const other = c.code === 'en' ? 'de' : 'en';
    page.sandbox.parmLangSelect.changeTo(other);
    await settle(); page.pump(20); await settle();
    check(c.locale + ' language change needs no network',
      fetches.length === 0, fetches.join(','));
    const raw2 = storage.getItem('parmos.sysprefs.v1');
    const img2 = raw2 ? JSON.parse(raw2) : null;
    check(c.locale + ' language change reverts to bundled language',
      !!img2 && img2[10] === c.langType,
      img2 ? 'langType=' + img2[10] : 'no sysprefs');
    check(c.locale + ' no download dialog after language change',
      page.byId['remote-apps-dialog'].style.display !== 'flex');
  }

  // The ordinary build is not fixed to a locale.
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const storage = makeStorage();
  const page = makePage(indexHtml, storage, () =>
    Promise.reject(new Error('offline')));
  page.pump(60); await settle(); page.pump(20); await settle();
  check('ordinary build has no fixed locale',
    page.sandbox.parmLangSelect.fixedLocale() === null);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
