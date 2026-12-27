'use strict';
/*
 * ToDo 226 page-level test: Safari home-screen notice.
 *
 * Safari's ITP storage cap can delete script-writable storage
 * after seven days of Safari use without interaction on the
 * site, while a home-screen web app is treated separately. The
 * page therefore shows a dismissible warning banner only in an
 * ordinary iPhone/iPad Safari tab. It stays hidden for other
 * browsers, desktop Safari, third-party iOS browsers, and the
 * standalone home-screen app. "あとで" snoozes it for seven days.
 *
 * Harness: built index.html in a vm with a generic DOM stub,
 * Map-backed localStorage, fake IndexedDB, and per-case
 * navigator/matchMedia values.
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

// ---------- structure of the built page ----------
check('standalone web-app meta tags are present',
  html.includes('<meta name="mobile-web-app-capable" content="yes">') &&
  html.includes('<meta name="apple-mobile-web-app-capable" content="yes">') &&
  html.includes('<meta name="apple-mobile-web-app-title" content="Parm OS">'));
check('notice banner starts hidden and carries the warning + instructions',
  /id="safari-home-notice"[^>]*hidden/.test(html) &&
  html.includes('Safariで使っている方へ') &&
  html.includes('7日間操作がないと保存データ') &&
  html.includes('アプリのデータ、追加した.prc、バックアップ') &&
  html.includes('共有ボタンから「ホーム画面に追加」') &&
  html.includes('追加したアイコンから開いてください') &&
  /id="safari-home-notice-close"[^>]*>あとで</.test(html));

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
    this.hidden = false;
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
    const origStop = ev.stopPropagation;
    ev.stopPropagation = () => { ev._stopped = true; if (origStop) origStop(); };
    ev.target = this;
    (this.listeners[t] || []).slice().forEach(fn => fn(ev));
    return ev;
  }
  click() { return this.fire('click'); }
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

function makeFakeIdb() {
  const stores = new Map();
  const newReq = () => ({ result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null });
  const complete = (r, value) => { Promise.resolve().then(() => { r.result = value; if (r.onsuccess) r.onsuccess(); }); };
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); },
    transaction: () => ({
      objectStore: (n) => ({
        getAll: () => { const r = newReq(); complete(r, [...stores.get(n).values()]); return r; },
        get: (key) => { const r = newReq(); complete(r, stores.get(n).get(key)); return r; },
        put: (rec) => { const r = newReq(); const k = rec.slot !== undefined ? rec.slot : rec.id; stores.get(n).set(k, rec); complete(r, k); return r; },
        delete: (key) => { const r = newReq(); stores.get(n).delete(key); complete(r, undefined); return r; },
      }),
    }),
  };
  return {
    open: () => {
      const r = newReq();
      Promise.resolve().then(() => {
        r.result = db;
        if ((!stores.has('slots') || !stores.has('apps')) && r.onupgradeneeded) r.onupgradeneeded();
        if (r.onsuccess) r.onsuccess();
      });
      return r;
    },
  };
}

function makeStorage(seed) {
  const map = new Map(Object.entries(seed || {}));
  return {
    getItem: (k) => map.has(k) ? map.get(k) : null,
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    key: (i) => [...map.keys()][i] || null,
    get length() { return map.size; },
    _map: map,
  };
}

function makePage(options) {
  const byId = {};
  const mk = (id) => {
    if (!byId[id]) {
      const tag = id === 'lcd' ? 'canvas' : (id.startsWith('btn-') || id.startsWith('mi-') ||
        id.startsWith('pim-') || id.startsWith('rocker-') || id.endsWith('-close') ||
        id === 'err-badge' ? 'button' : 'div');
      byId[id] = new El(tag, id);
    }
    return byId[id];
  };
  // The notice starts hidden in the markup; mirror that here so a
  // case that never touches it still reads as hidden.
  mk('safari-home-notice').hidden = true;
  const toggleables = [new El('div'), new El('div')];
  const device = new El('div');
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => mk(id),
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : (sel === '.device' ? [device] : []),
    addEventListener: () => {},
  };
  const intervals = [];
  let rafCb = null;
  const displayMode = options.displayMode || 'browser';
  const sandbox = {
    console,
    performance: (() => { let t = 0; return { now: () => (t += 1) }; })(),
    atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number,
    Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN,
    isFinite, undefined,
    document: documentStub,
    localStorage: options.storage,
    indexedDB: makeFakeIdb(),
    navigator: options.navigator,
    matchMedia: (query) => ({ matches: query === '(display-mode: ' + displayMode + ')' }),
    confirm: () => true,
    location: { reload: () => {} },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: () => 0,
    requestAnimationFrame: (fn) => { rafCb = fn; },
    addEventListener: () => {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  return { byId, notice: byId['safari-home-notice'], close: byId['safari-home-notice-close'] };
}

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) ' +
  'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
  'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) ' +
  'AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const MAC_SAFARI = IPAD_DESKTOP_SAFARI;

// Ordinary iPhone Safari tab: visible; dismissing hides it and
// snoozes it across a reload.
{
  const storage = makeStorage();
  const page = makePage({ storage, navigator: { userAgent: IPHONE_SAFARI, maxTouchPoints: 5, standalone: false } });
  check('iPhone Safari tab shows the notice', page.notice.hidden === false);
  page.close.click();
  check('あとで hides the notice', page.notice.hidden === true);
  const dismissedAt = Number(storage.getItem('parmos.safari-home-notice.v1') || 0);
  check('dismissal time is recorded', dismissedAt > 0 && Math.abs(Date.now() - dismissedAt) < 60000,
    String(dismissedAt));
  const reloaded = makePage({ storage, navigator: { userAgent: IPHONE_SAFARI, maxTouchPoints: 5, standalone: false } });
  check('notice stays snoozed on reload within seven days', reloaded.notice.hidden === true);
}

// A dismissal older than seven days no longer snoozes it.
{
  const storage = makeStorage({
    'parmos.safari-home-notice.v1': String(Date.now() - 8 * 24 * 60 * 60 * 1000),
  });
  const page = makePage({ storage, navigator: { userAgent: IPHONE_SAFARI, maxTouchPoints: 5, standalone: false } });
  check('notice returns after the seven-day snooze', page.notice.hidden === false);
}

// iPadOS desktop-class Safari UA (Macintosh + touch) is still an
// iPad Safari tab.
{
  const page = makePage({
    storage: makeStorage(),
    navigator: { userAgent: IPAD_DESKTOP_SAFARI, maxTouchPoints: 5, standalone: false },
  });
  check('iPad Safari (desktop UA) shows the notice', page.notice.hidden === false);
}

// Home-screen standalone launch: hidden, whether reported via
// navigator.standalone or the display-mode media query.
{
  const byNavigator = makePage({
    storage: makeStorage(),
    navigator: { userAgent: IPHONE_SAFARI, maxTouchPoints: 5, standalone: true },
  });
  check('standalone home-screen app hides the notice (navigator.standalone)',
    byNavigator.notice.hidden === true);
  const byDisplayMode = makePage({
    storage: makeStorage(),
    navigator: { userAgent: IPHONE_SAFARI, maxTouchPoints: 5, standalone: false },
    displayMode: 'standalone',
  });
  check('standalone home-screen app hides the notice (display-mode)',
    byDisplayMode.notice.hidden === true);
}

// Non-Safari and desktop cases stay hidden.
{
  const cases = [
    ['iPhone Chrome (CriOS) hides the notice', IPHONE_CHROME, 5],
    ['Android Chrome hides the notice', ANDROID_CHROME, 5],
    ['desktop macOS Safari hides the notice', MAC_SAFARI, 0],
  ];
  for (const [name, ua, maxTouchPoints] of cases) {
    const page = makePage({
      storage: makeStorage(),
      navigator: { userAgent: ua, maxTouchPoints, standalone: false },
    });
    check(name, page.notice.hidden === true);
  }
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
