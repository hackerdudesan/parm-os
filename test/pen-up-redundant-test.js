'use strict';
/*
 * Page-level pin test for the redundant pen-up delivery (the Prefs
 * popup pen-up wedge fix). Loads the BUILT index.html into a vm
 * context with a DOM stub (same harness shape as prefs-page-test,
 * extended so window-level listeners are recorded and can be fired).
 *
 * Defect being pinned: template.html's penUp() is the sole producer
 * of the pen-up edge. When it was bound only to the canvas's
 * pointerup/pointercancel, a WebView dropping that release (gesture
 * takeover, capture lost with the release off-canvas) wedged the
 * emulated pen down forever: a popup trigger stayed inverted and
 * ctlSelect never fired, so the popup never opened (reproduced in
 * the /tmp/todo8-q4.js investigation, case V99: trigger fill
 * 571/663, dynPopup null, pen down).
 *
 * The fix registers penUp also on window (pointerup/pointercancel)
 * and on the canvas's lostpointercapture; penUp() early-returns
 * unless the pen is down, so duplicates are no-ops. Cases:
 *   (a) canvas pointerup withheld, then a window-level pointerup
 *       is delivered -> the Prefs category popup opens, pen is up.
 *   (b) no pointerup at all; the canvas fires lostpointercapture
 *       -> the popup opens, pen is up.
 *   (c) control: an ordinary canvas tap opens the popup, and an
 *       extra window pointerup afterwards changes nothing.
 *   (d) a window pointerup with no preceding pointerdown is a
 *       no-op (same for window pointercancel).
 *
 * The session font is preset to largeFont (fontID=2) in Prefs, the
 * condition of the original phone report.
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

// Probe hook injected into the harness's in-memory copy of the page
// script only (sources on disk untouched): exposes the OS/page input
// state the assertions need.
const ANCHOR = 'if (launcherBytes) startApp(launcherBytes); else refreshAppStatus();';
let src = scripts.join('\n');
if (src.split(ANCHOR).length !== 2) { console.error('FATAL: anchor not unique'); process.exit(2); }
src = src.replace(ANCHOR, ANCHOR + '\n' +
  'window.__probe = function () { try { return {' +
  ' fontID: palm ? palm.fontID : null,' +
  ' dyn: palm && palm.dynPopup ? { vis: palm.dynPopup.vis, hi: palm.dynPopup.hi, items: (palm.dynPopup.listObj.items || []).slice() } : null,' +
  ' penDown: palm ? palm.pen.down : null, penXY: palm ? [palm.pen.x, palm.pen.y] : null,' +
  ' pendCtl: palm && palm.pendingCtl ? palm.pendingCtl.id : null,' +
  ' eq: palm ? palm.eventQueue.length : null, penQ: penQueue.length,' +
  ' reg: cpu ? cpu.mem[0xFF0000] : null,' +
  ' form: palm && palm.activeForm ? palm.activeForm.id : null }; } catch (e) { return { err: String(e) }; } };' +
  'window.__setFont = function (v) { if (palm) palm.fontID = v; };');

// ---------- DOM / browser stubs (mirrors prefs-page-test) ----------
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
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')]; mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
  mk('input', 'prc-file');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const winListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : (sel === '.device' ? [new El('div')] : []),
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  const sandbox = {
    // Synthetic performance clock (2026-12-10, ToDo 183/185):
    // without one, cpu.run ignores the page's 25 ms frame budget
    // and every pump() runs the full 400,000-step ceiling, making
    // frames take hundreds of ms of wall time under parallel load
    // -- long-press/drag timing then misfires and seeded-app taps
    // miss. Advancing 1 ms per now() call runs a deterministic
    // 25 blocks x 512 steps per frame (the budget path a real
    // browser takes); assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(),
    atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn) => 0,
    requestAnimationFrame: (fn) => { rafCb = fn; },
    // Unlike the investigation harness (which dropped window
    // listeners), record them: the fix under test lives there.
    addEventListener: (t, fn) => { (winListeners[t] = winListeners[t] || []).push(fn); },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  const fireWindow = (t, ev) => {
    ev = ev || {};
    ev.preventDefault = ev.preventDefault || (() => {});
    ev.stopPropagation = ev.stopPropagation || (() => {});
    ev.target = canvas;
    (winListeners[t] || []).slice().forEach(fn => fn(ev));
  };
  return { byId, canvas, kb, pump, fireWindow, winListeners, probe: sandbox.__probe, setFont: sandbox.__setFont };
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

// Pointer-event dispatch through the canvas's own handlers.
function pDown(page, x, y) { page.canvas.fire('pointerdown', { clientX: x, clientY: y, pointerId: 1, pointerType: 'touch' }); }
function pUp(page, x, y) { page.canvas.fire('pointerup', { clientX: x, clientY: y, pointerId: 1, pointerType: 'touch' }); }
function wUp(page, x, y) { page.fireWindow('pointerup', { clientX: x, clientY: y, pointerId: 1, pointerType: 'touch' }); }
function wCancel(page, x, y) { page.fireWindow('pointercancel', { clientX: x, clientY: y, pointerId: 1, pointerType: 'touch' }); }

function darkAt(page, x, y) {
  const img = page.canvas._lastImage;
  if (!img) return null;
  const i = (y * img.width + x) * 4;
  return img.data[i] < 128;
}
function regionDarkCount(page, x0, x1, y0, y1) {
  let n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (darkAt(page, x, y)) n++;
  return n;
}
const langInk = (page) => regionDarkCount(page, 112, 158, 16, 22); // "Language" glyphs when the popup is open (~96 at fontID=2, ~4 at rest)
const trigFill = (page) => regionDarkCount(page, 109, 159, 0, 12);  // 663 max; ~92 rest, ~571 inverted/wedged, ~542 popup open

const TX = 130, TY = 6; // Prefs category trigger (bounds x109..159, y0..12)

function launchPrefs(page) {
  page.pump(40);
  for (let attempt = 0; attempt < 4; attempt++) {
    // Batch the tap's edges with NO frames between them: with frames
    // in between, the wall-clock time a frame takes under load lets
    // the emulated pen-down span cross the Launcher's ~0.5 s
    // long-press threshold, so the tap opens the long-press menu
    // instead of launching (the same hazard launcher-page-test's
    // dragScroll comment documents). The cell itself is unchanged:
    // (79, 37) is Prefs, entry 1 in display-name order
    // (ToDo 508/604: DALauncher, Prefs; PIM are download apps).
    pDown(page, 79, 37); pUp(page, 79, 37); page.pump(20);
    const st = page.probe();
    if (st.form === 1000) return st;
  }
  return page.probe();
}

function freshPrefsPage(label) {
  const page = makePage(makeStorage());
  const st0 = launchPrefs(page);
  check(label + ': Preferences launched (form 1000)', st0.form === 1000, 'form=' + st0.form);
  page.setFont(2); // the phone report's condition: session font = largeFont
  return page;
}

function popupOpen(st) {
  return !!st.dyn && st.dyn.items[0] === 'Formats' && st.dyn.items.indexOf('Language') >= 0;
}

// ---------- (a) canvas up withheld; window-level pointerup rescues ----------
{
  const page = freshPrefsPage('(a)');
  check('(a) window pointerup listener is registered by the page',
    (page.winListeners.pointerup || []).length >= 1,
    'count=' + ((page.winListeners.pointerup || []).length));
  pDown(page, TX, TY); page.pump(8);
  let st = page.probe();
  check('(a) wedge reproduced while the canvas release is withheld (pen down, no popup)',
    st.penDown === true && st.reg === 1 && st.dyn === null,
    'penDown=' + st.penDown + ' reg=' + st.reg + ' dyn=' + st.dyn);
  check('(a) wedged trigger is inverted like the phone screenshot (fill > 400)',
    trigFill(page) > 400, 'trigFill=' + trigFill(page));
  wUp(page, TX, TY); page.pump(10);
  st = page.probe();
  check('(a) window pointerup opens the category popup', popupOpen(st),
    'dyn=' + (st.dyn ? JSON.stringify(st.dyn.items) : 'null'));
  check('(a) Language row is rendered', langInk(page) > 40, 'langInk=' + langInk(page));
  check('(a) pen is up after the window delivery', st.penDown === false && st.reg === 0,
    'penDown=' + st.penDown + ' reg=' + st.reg);
}

// ---------- (b) no pointerup at all; lostpointercapture rescues ----------
{
  const page = freshPrefsPage('(b)');
  pDown(page, TX, TY); page.pump(8);
  let st = page.probe();
  check('(b) wedge reproduced before lostpointercapture (pen down, no popup)',
    st.penDown === true && st.dyn === null, 'penDown=' + st.penDown + ' dyn=' + st.dyn);
  page.canvas.fire('lostpointercapture', { pointerId: 1, pointerType: 'touch' });
  page.pump(10);
  st = page.probe();
  check('(b) lostpointercapture opens the category popup', popupOpen(st),
    'dyn=' + (st.dyn ? JSON.stringify(st.dyn.items) : 'null'));
  check('(b) Language row is rendered', langInk(page) > 40, 'langInk=' + langInk(page));
  check('(b) pen is up after lostpointercapture', st.penDown === false && st.reg === 0,
    'penDown=' + st.penDown + ' reg=' + st.reg);
}

// ---------- (c) control: ordinary canvas tap; extra window up is harmless ----------
{
  const page = freshPrefsPage('(c)');
  pDown(page, TX, TY); page.pump(4); pUp(page, TX, TY); page.pump(10);
  let st = page.probe();
  check('(c) ordinary canvas tap opens the category popup', popupOpen(st),
    'dyn=' + (st.dyn ? JSON.stringify(st.dyn.items) : 'null'));
  const itemsBefore = st.dyn ? st.dyn.items.join('|') : '';
  wUp(page, TX, TY); page.pump(6);
  st = page.probe();
  check('(c) extra window pointerup leaves the popup open (no double-select)',
    popupOpen(st) && st.dyn.items.join('|') === itemsBefore && st.form === 1000,
    'dyn=' + (st.dyn ? JSON.stringify(st.dyn.items) : 'null') + ' form=' + st.form);
  check('(c) extra window pointerup queues no pen edge', st.penQ === 0 && st.penDown === false,
    'penQ=' + st.penQ + ' penDown=' + st.penDown);
}

// ---------- (d) stray window pointerup/cancel with no press is a no-op ----------
{
  const page = freshPrefsPage('(d)');
  const restFill = trigFill(page);
  wUp(page, TX, TY); page.pump(6);
  let st = page.probe();
  check('(d) stray window pointerup opens nothing and queues nothing',
    st.dyn === null && st.penDown === false && st.reg === 0 && st.penQ === 0,
    'dyn=' + st.dyn + ' penDown=' + st.penDown + ' reg=' + st.reg + ' penQ=' + st.penQ);
  wCancel(page, TX, TY); page.pump(6);
  st = page.probe();
  check('(d) stray window pointercancel is likewise a no-op',
    st.dyn === null && st.penDown === false && st.reg === 0 && st.penQ === 0,
    'dyn=' + st.dyn + ' penDown=' + st.penDown + ' reg=' + st.reg + ' penQ=' + st.penQ);
  check('(d) trigger stays at rest (not inverted)', trigFill(page) === restFill,
    'trigFill=' + trigFill(page) + ' rest=' + restFill);
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
