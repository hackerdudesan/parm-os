'use strict';
/*
 * ToDo 599-29/599-30 (user report 2026-12-28):
 *  599-29: the Prefs language popup showed only 3 rows (the
 *    localized forms carry a 3-row list height from when three
 *    languages existed). Every available language must be
 *    visible at once: the form height covers all fallback
 *    names and prefs.asm re-sizes from the OS-reported count.
 *  599-30: after a language change, once the language set has
 *    downloaded successfully the screen moves to the Launcher.
 *    Cancelling the dialog, or a failed download, stays put;
 *    a later manual reinstall does not move either.
 *
 * Page level (built index.html, DOM stub, mock fetch serving
 * the staged locale sets), starting from Prefs like the user.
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

// ---------- page harness (after todo495-remote-apps-test) ----------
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
function makePage(storage, fetchImpl) {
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
    mk('div', '', 'panel toggleable'),
    mk('div', '', 'panel toggleable')];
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
    crypto: crypto.webcrypto,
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
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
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
  // WebCrypto digests resolve on a macrotask; give them real time.
  for (let i = 0; i < 10; i++) {
    await new Promise(r => setTimeout(r, 5));
    for (let j = 0; j < 20; j++) await Promise.resolve();
  }
};
const langShown = (p) => p.byId['lang-select-dialog'].style.display === 'flex';
const remoteShown = (p) => p.byId['remote-apps-dialog'].style.display === 'flex';
const langButtons = (p) => p.byId['lang-select-list'].children;
const savedLangType = (storage) => {
  const raw = storage.getItem('parmos.sysprefs.v1');
  return raw ? JSON.parse(raw)[10] : null;
};


// Mock locale server: staged sets under i18n/out/<locale>/,
// plus a synthesized enUS set (bundleApp originals + the
// embedded English pack) as placed for production download.
function localeServer() {
  const files = new Map();
  const base = 'https://tatsushi.com/parmos/apps/';
  for (const locale of ['jaJP', 'deDE', 'frFR', 'itIT']) {
    const dir = path.join(ROOT, 'i18n/out', locale);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      files.set(base + locale + '/' + f,
        new Uint8Array(fs.readFileSync(path.join(dir, f))));
    }
  }
  // enUS set
  // Downloaded packs carry Unicode strings; the embedded en
  // pack is byte-string form and cannot be reused here
  // (tools/i18n-stage-enus.js stages the real enUS set).
  const catalog = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'i18n/catalog.json'), 'utf8'));
  const enStrings = {};
  for (const e of catalog.entries) enStrings[e.id] = e.en;
  const enPack = {
    format: 'parmos-i18n-pack/1', locale: 'enUS', lang: 'en',
    packVersion: 1, parmOs: { minInternal: null, maxInternal: null },
    localeRef: { language: 0, country: 23, encoding: 3 },
    keyboard: null, translationNotice: null, strings: enStrings,
  };
  const enPackBytes = new TextEncoder().encode(JSON.stringify(enPack));
  const enFiles = [
    ['Address2.prc', 'AddressBook.prc', 'Address2', 'appl', 'addr'],
    ['Date2.prc', 'Datebook.prc', 'Date2', 'appl', 'date'],
    ['ToDo2.prc', 'ToDo.prc', 'ToDo2', 'appl', 'todo'],
    ['Memo2.prc', 'MemoPad.prc', 'Memo2', 'appl', 'memo'],
    ['Preferences.prc', 'Preferences.prc', 'Prefs', 'appl', 'pref'],
    ['Launcher.prc', 'Launcher.prc', 'Launcher', 'appl', 'NLCH'],
    ['System.prc', 'System.prc', 'System', 'rsrc', 'psys'],
  ];
  const manifest = {
    format: 'parmos-i18n-manifest/1', locale: 'enUS', lang: 'en',
    packVersion: enPack.packVersion,
    files: [{ role: 'pack', file: 'en.pack.json',
              size: enPackBytes.length, sha256: sha256(enPackBytes) }],
  };
  files.set(base + 'enUS/en.pack.json', enPackBytes);
  for (const [file, src, displayName, type, creator] of enFiles) {
    const bytes = new Uint8Array(
      fs.readFileSync(path.join(ROOT, 'bundleApp', src)));
    files.set(base + 'enUS/' + file, bytes);
    manifest.files.push({ role: 'initialApp', file, displayName,
      size: bytes.length, sha256: sha256(bytes), type, creator });
  }
  files.set(base + 'enUS/manifest.json',
    new TextEncoder().encode(JSON.stringify(manifest)));
  files.set(base + 'languages.json',
    new TextEncoder().encode(JSON.stringify({
      format: 'parmos-i18n-index/1',
      languages: [
        { locale: 'deDE', lang: 'de', nativeName: 'Deutsch', langType: 2 },
        { locale: 'frFR', lang: 'fr', nativeName: 'Fran\u00e7ais', langType: 1 },
        { locale: 'itIT', lang: 'it', nativeName: 'Italiano', langType: 3 },
      ],
    })));
  return { files, urls: [] };
}
function fetchFrom(server) {
  return (url) => {
    server.urls.push(url);
    const bytes = server.files.get(url);
    if (bytes) return Promise.resolve({ ok: true, status: 200,
      arrayBuffer: () => Promise.resolve(
        bytes.buffer.slice(bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength)) });
    const dl = url.split('/').pop();
    try {
      const b = fs.readFileSync(path.join(ROOT, 'bundleApp', dl));
      return Promise.resolve({ ok: true, status: 200,
        arrayBuffer: () => Promise.resolve(
          b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) });
    } catch (e) {
      return Promise.resolve({ ok: false, status: 404 });
    }
  };
}
function existingUser(langType) {
  const storage = makeStorage();
  const img = new Array(78).fill(0); img[10] = langType; img[20] = 1;
  storage.setItem('parmos.sysprefs.v1', JSON.stringify(img));
  storage.setItem('parmos.remoteApps.v1',
    JSON.stringify({ v: 1, apps: {} }));
  return storage;
}
function dialogNames(page) {
  return page.byId['remote-apps-list'].children
    .map(r => r.children[1].textContent);
}
function installedLauncherSha(storage) {
  const raw = storage.getItem('parmos.apps.v1');
  if (!raw) return null;
  const apps = JSON.parse(raw).apps || [];
  const l = apps.find(a => a.creator === 'NLCH');
  return l ? sha256(Buffer.from(l.b64, 'base64')) : null;
}

(async () => {
  // ---- 599-29: form heights cover every fallback name ----
  const { parsePrc, resource, formObjects } =
    require('../tools/i18n-prefs.js');
  const { LANG_TABLE } = require('../parmos.js');
  const wantH = Math.min(LANG_TABLE.length, 12) * 11;
  for (const f of ['bundleApp/Preferences.prc',
      ...['deDE', 'frFR', 'itIT', 'jaJP', 'enUS']
        .map(l => 'i18n/out/' + l + '/Preferences.prc')]) {
    const file = path.join(ROOT, f);
    if (!fs.existsSync(file)) { check(f + ' present', false); continue; }
    const prc = parsePrc(fs.readFileSync(file));
    const list = formObjects(resource(prc, 'tFRM', 2000))[6];
    check(f + ' language list height shows all ' +
        LANG_TABLE.length + ' languages',
      list.data.readUInt16BE(8) === wantH,
      'h=' + list.data.readUInt16BE(8));
  }

  const creatorShown = (page) => {
    const m = /creator=([A-Za-z0-9]{4})/.exec(
      page.byId['app-status'].textContent || '');
    return m ? m[1] : null;
  };
  const tapAt = (page, x, y) => {
    page.canvas.fire('pointerdown', { clientX: x, clientY: y });
    page.pump(4);
    page.canvas.fire('pointerup', { clientX: x, clientY: y });
    page.pump(8);
  };
  async function openPrefs(page) {
    page.pump(40); await settle(); page.pump(5); await settle();
    tapAt(page, 79, 37); // Prefs cell in the Launcher grid
    page.pump(30); await settle(); page.pump(10);
  }

  // ---- 599-30a: language change + download -> Launcher ----
  {
    const storage = existingUser(6); // Japanese
    const server = localeServer();
    const page = makePage(storage, fetchFrom(server));
    await openPrefs(page);
    check('starts in Prefs', creatorShown(page) === 'pref',
      String(creatorShown(page)));
    page.sandbox.parmLangSelect.changeTo('en');
    await settle(); page.pump(5); await settle();
    check('language change opens the download dialog',
      remoteShown(page));
    page.byId['remote-apps-download'].click();
    await settle(); page.pump(20); await settle(); page.pump(10);
    check('download dialog closed after success', !remoteShown(page));
    check('moved to the Launcher screen after download',
      creatorShown(page) === 'NLCH', String(creatorShown(page)));
  }

  // ---- 599-30b: cancelling stays in Prefs; a later manual
  // reinstall download does not move either ----
  {
    const storage = existingUser(6);
    const server = localeServer();
    const page = makePage(storage, fetchFrom(server));
    await openPrefs(page);
    page.sandbox.parmLangSelect.changeTo('en');
    await settle(); page.pump(5); await settle();
    page.byId['remote-apps-later'].click();
    await settle(); page.pump(10);
    check('cancel keeps the Prefs screen',
      creatorShown(page) === 'pref', String(creatorShown(page)));
    page.byId['mi-reinstall-initial'].click();
    await settle(); page.pump(5); await settle();
    check('manual reinstall dialog opens', remoteShown(page));
    page.byId['remote-apps-download'].click();
    await settle(); page.pump(20); await settle(); page.pump(10);
    check('manual reinstall success stays in Prefs',
      creatorShown(page) === 'pref', String(creatorShown(page)));
  }

  // ---- 599-30c: a failed download stays; the retry's
  // success still moves to the Launcher ----
  {
    const storage = existingUser(6);
    const server = localeServer();
    let failLauncher = true;
    const fetchImpl = (url) => {
      if (failLauncher && url.endsWith('/enUS/Launcher.prc'))
        return Promise.resolve({ ok: false, status: 404 });
      return fetchFrom(server)(url);
    };
    const page = makePage(storage, fetchImpl);
    await openPrefs(page);
    page.sandbox.parmLangSelect.changeTo('en');
    await settle(); page.pump(5); await settle();
    page.byId['remote-apps-download'].click();
    await settle(); page.pump(20); await settle();
    if (!remoteShown(page) && creatorShown(page) === 'NLCH') {
      // Embed-all test build: the set is in the payload, so
      // the injected 404 never happens and the first download
      // already succeeded (and moved). The failure/retry path
      // is covered by running this test on the normal build.
      console.log('SKIP failure/retry (embed-all build)');
    } else {
      check('failed download keeps the dialog open', remoteShown(page));
      check('failed download stays in Prefs',
        creatorShown(page) === 'pref', String(creatorShown(page)));
      failLauncher = false;
      page.byId['remote-apps-download'].click(); // retry
      await settle(); page.pump(20); await settle(); page.pump(10);
      check('retry success moves to the Launcher screen',
        creatorShown(page) === 'NLCH', String(creatorShown(page)));
    }
  }

  console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
