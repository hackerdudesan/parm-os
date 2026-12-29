'use strict';
/*
 * Parm OS 52-app compatibility sweep (2026-11-23).
 *
 * Runs the 52 purpose-built test apps in
 * ~/workspace/palm-test-apps/palmos_apps/ (each .prc + C source +
 * README, verified against a real Palm OS 4.0 ROM on POSE by another
 * AI; see PARMOS_TEST_RESULTS.md there) under PAGE conditions --
 * System.prc resource chain + the 10 embedded apps registered as
 * installedApps, exactly like template.html -- and checks, per app:
 *
 *   - boots and draws (framebuffer non-blank),
 *   - survives its basic operations (keys / taps / drags from the
 *     app's own source & README) with no CPU fault,
 *   - exits cleanly on HOME (appStopEvent),
 *   - calls ZERO unimplemented traps (non-hardware apps), and
 *   - shows the source-defined content (spot checks: framebuffer
 *     text search in the std font + form-object state predicates).
 *
 * Hardware-classified apps (19 VFS, 23 Serial, 24 Net, 26 Expansion,
 * 28 Ir, 37 TelBt, 50 USB) are exempt from the zero-unimplemented
 * rule for HARDWARE library traps only; they must still not fault,
 * must exit cleanly, and must not hit unimplemented COMMON traps
 * (StrPrintF & friends) -- those are listed and judged in the report.
 *
 * Usage: node test/apps52-sweep.js [--only 7,15,51] [--verbose]
 * Exit code 0 = every non-hardware app passes.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp, parsePrc } = require('../prcloader.js');
const { PARM_FONTS } = require('../parmfont.js');

const APPS_DIR = path.join(__dirname, '..', '..', 'palm-test-apps', 'palmos_apps');
const REAL = path.join(__dirname, '..', 'bundleApp');
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need(APPS_DIR,
  'testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, '..', 'bundleApp', 'Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];

const HW_APPS = new Set([19, 23, 24, 26, 28, 37, 50]);
// Traps that count as "hardware library" for the HW-app exemption:
// serial / netlib / ir / telbt / usb library dispatch + VFS + expansion.
const HW_TRAPS = new Set([0xA367 /* SerialDispatch */, 0xA82E /* NetLib dispatch */,
  0xA830, 0xA360 /* IrDispatch family is via lib traps; judged manually */]);

// ---------- framebuffer text search (std/bold font, on-pixel subset) ----------
function fontModel(name) {
  const src = PARM_FONTS[name || 'std'];
  const strip = Buffer.from(src.stripB64, 'base64');
  return { ...src, strip };
}
function glyphOn(f, ch) {
  let i = (ch >= f.firstChar && ch <= f.lastChar && f.widths[ch - f.firstChar] >= 0)
    ? ch - f.firstChar : -1;
  if (i < 0) { // missing glyph: '?' when defined, else the sentinel glyph
    i = (63 >= f.firstChar && 63 <= f.lastChar && f.widths[63 - f.firstChar] >= 0)
      ? 63 - f.firstChar : f.offsets.length - 2;
  }
  const x0 = f.offsets[i], w = f.offsets[i + 1] - x0;
  const pts = [];
  for (let row = 0; row < f.height; row++) {
    const rowBase = row * f.rowWords * 2;
    for (let col = 0; col < w; col++) {
      const bitpos = x0 + col;
      if (((f.strip[rowBase + (bitpos >> 3)] >> (7 - (bitpos & 7))) & 1) !== 0) pts.push([col, row]);
    }
  }
  return { pts, adv: f.widths[i] };
}
// Ink map of the screen at its CURRENT depth (SS4-31: power-on is 8bpp
// color now, and apps may switch depths themselves): a pixel counts as
// ink when its native value is nonzero (value 0 is the white background
// at every depth; text/foreground values are nonzero). Same meaning the
// old 1bpp bit test had, read through the OS layer's depth-aware getter.
function inkMap(palm) {
  const t = palm._screenTarget();
  const m = new Uint8Array(160 * 160);
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (palm._getVal(t, x, y) !== 0) m[y * 160 + x] = 1;
  return m;
}
function fbHasText(palm, text, fontName, ink) {
  if (!fontName) { // displays use std/bold/large interchangeably across apps
    const m = ink || inkMap(palm);
    return ['std', 'bold', 'large', 'largeBold'].some(n => fbHasText(palm, text, n, m));
  }
  const f = fontModel(fontName);
  const rel = [];
  let advTotal = 0;
  for (const chRaw of text) {
    const g = glyphOn(f, chRaw.charCodeAt(0));
    for (const [gx, gy] of g.pts) rel.push([advTotal + gx, gy]);
    advTotal += g.adv;
  }
  if (!rel.length) return false;
  const m = ink || inkMap(palm);
  const H = f.height;
  for (let y0 = 0; y0 + H <= 160; y0++) {
    for (let x0 = 0; x0 + advTotal <= 160; x0++) {
      let ok = true;
      for (const [dx, dy] of rel) {
        if (!m[(y0 + dy) * 160 + (x0 + dx)]) { ok = false; break; }
      }
      if (ok) return true;
    }
  }
  return false;
}

// ---------- run scaffolding ----------
const PEN = 0xFF0000, BTN = 0xFF0006;
function makeCtx(prcBytes, opts = {}) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, prcBytes, { systemBytes, installedApps: installed, cmd: opts.cmd || 0, cmdPBP: opts.cmdPBP || 0 });
  const ctx = { cpu, palm };
  ctx.run = (n) => {
    // ToDo 630: chunked cpu.run (the wasm core gains nothing
    // from a per-step JS loop). A callback sentinel breaks a
    // chunk via stopRequested; that is only a chunk boundary
    // here, exactly as the old step loop ran past it.
    let i = 0;
    while (i < n && !cpu.halted && !palm.appExited) {
      cpu.stopRequested = false;
      let ran;
      try { ran = cpu.run(Math.min(8192, n - i)); }
      catch (e) { if (!cpu.error) cpu.error = e.message; return false; }
      i += ran;
      if (ran === 0) break;
    }
    return !cpu.error;
  };
  ctx.setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  ctx.tap = (x, y, s) => { ctx.setPen(x, y, true); ctx.run(s || 400000); ctx.setPen(x, y, false); ctx.run(s || 400000); };
  ctx.drag = (x1, y1, x2, y2) => {
    ctx.setPen(x1, y1, true); ctx.run(200000);
    const steps = 8;
    for (let i = 1; i <= steps; i++) { ctx.setPen(Math.round(x1 + (x2 - x1) * i / steps), Math.round(y1 + (y2 - y1) * i / steps), true); ctx.run(200000); }
    ctx.setPen(x2, y2, false); ctx.run(400000);
  };
  ctx.key = (chr) => { palm.queueKey(typeof chr === 'string' ? chr.charCodeAt(0) : chr); ctx.run(600000); };
  ctx.keys = (s) => { for (const ch of s) ctx.key(ch); };
  ctx.home = () => { cpu.mem[BTN] = 1; ctx.run(800000); cpu.mem[BTN] = 0; ctx.run(800000); };
  ctx.pixels = () => { // ink pixels over the whole screen at its real depth
    const m = inkMap(palm);
    let px = 0;
    for (let i = 0; i < m.length; i++) px += m[i];
    return px;
  };
  ctx.objText = (formId, objId) => {
    const forms = formId ? [palm._formById(formId)] : [...palm.forms.values()];
    for (const f of forms) {
      const o = f && f.objects.find(o => o.id === objId);
      if (o) return o.type === 0 ? palm._fldText(o) : (o.text || '');
    }
    return null;
  };
  ctx.findObj = (objId) => {
    for (const f of palm.forms.values()) { const o = f.objects.find(o => o.id === objId); if (o) return { form: f, object: o }; }
    return null;
  };
  return ctx;
}

// ---------- per-app operations & spot checks ----------
// op: ['key','x'] ['keys','str'] ['tap',x,y] ['drag',x1,y1,x2,y2] ['home']
// check: ['text','...'] (FB std font) ['textb','...'] (bold) ['objtext',objId,'...']
//        ['fn', (ctx)=>true/false, 'label']
const APPS = {
  1: {},
  2: { ops: [['tap', 80, 80]] },
  3: { ops: [['keys', 'ddss']], checks: [['text', 'Score']] },
  4: { checks: [['text', 'DB:']] },
  5: { ops: [['keys', 'aa']] },
  6: { ops: [['key', 'm'], ['key', 'a'], ['key', 'm']] },
  7: { ops: [['keys', '12+3=']], checksAfter: [['text', '15']], ops2: [['keys', '8/2=']], checks2: [['text', '4']] },
  8: { ops: [['drag', 40, 80, 120, 120]] },
  9: { ops: [['key', 'r']], checks: [['text', '100%']] },
  10: { checks: [['text', 'Sound:']] },
  11: {},
  12: { checks: [['text', 'Status:']] },
  13: { ops: [['key', '1'], ['key', 'a']], checks: [['text', 'Alarm:']] },
  14: { checks: [['text', 'Font:']] },
  15: {
    checks: [['text', '1.500000e00'], ['text', '3.750000e00']],
    ops: [['key', 'n']], checksAfter: [['text', '6.283180e00']],
    ops2: [['key', 'n']], checks2: [['text', '3.333333e00']],
    ops3: [['key', 'n']], checks3: [['text', '5.250000e00']],
    ops4: [['key', 'n']], checks4: [['text', '3.000000e-01']],
  },
  16: { ops: [['key', 'a']] },
  17: {},
  18: {},
  19: {},
  20: { ops: [['key', 'b'], ['key', 'p']] },
  21: { ops: [['key', 's']] },
  22: { ops: [['key', 's']] },
  23: {},
  24: {},
  25: { checks: [['text', 'Ext:160x160']] },
  26: {},
  27: {},
  28: {},
  29: { ops: [['keys', 'AB']], checksAfter: [['text', '2/128']] },
  30: { checks: [['text', '100%']] },
  31: {},
  32: {},
  33: {},
  34: { ops: [['keys', 'rr']] },
  35: { ops: [['keys', 'rc']] },
  36: {
    ops: [['tap', 40, 64], ['tap', 40, 64]],
    checksAfter: [['objtext', 1002, '2'], ['fn', (ctx) => (ctx.objText(0, 1007) || '').startsWith('Presses: 2'), 'status label Presses: 2'],
      ['fn', (ctx) => /^Objects: \d+/.test(ctx.objText(0, 1006) || ''), 'objects label']],
  },
  37: {},
  38: {
    checks: [['text', 'Apple'], ['text', 'Banana'],
      ['fn', (ctx) => (ctx.objText(0, 1003) || '').startsWith('Sel:'), 'sel label present']],
    ops: [['tap', 20, 32 + 22 + 5]],
    checksAfter: [['fn', (ctx) => (ctx.objText(0, 1003) || '').includes('Cherry'), 'Sel:2 Cherry after list tap']],
  },
  39: { ops: [['tap', 30, 60]] },
  40: { ops: [['key', 'm']] },
  41: { ops: [['key', 0x0C]], checksAfter: [['fn', (ctx) => (ctx.objText(0, 1002) || '').startsWith('V:8 0-12 P:8'), 'V:8 0-12 P:8 after PageDown']] },
  42: {
    checks: [['fn', (ctx) => (ctx.objText(0, 1007) || '').startsWith('V:50'), 'slider label V:50']],
    ops: [['tap', 15, 99]],
    checksAfter: [['fn', (ctx) => (ctx.objText(0, 1008) || '').startsWith('C:1'), 'checkbox C:1 after tap']],
  },
  43: { ops: [['key', 'D'], ['fnop', (ctx) => {
    if (ctx.palm.selDay) { const L = ctx.palm._selDayLayout(); const r = L.cancel; if (r) ctx.tap(r.x + (r.w >> 1), r.y + (r.h >> 1)); }
  }]] },
  44: { ops: [['tap', 80, 40], ['keys', 'Hi']], checksAfter: [['fn', (ctx) => {
    const hit = ctx.findObj(1001) || ctx.findObj(1002) || ctx.findObj(1003);
    return !!hit; }, 'field exists']] },
  45: { ops: [['keys', 'cfl']] },
  46: { checks: [['text', '50%']] },
  47: { checks: [['text', 'N/A']] },
  48: { ops: [['key', 'n']] },
  49: { ops: [['key', 'b']], checksAfter: [['text', 'ON']] },
  50: {},
  51: {
    checks: [['text', 'code1 G='], ['text', 'NRes=']],
    ops: [['key', 'n'], ['key', 'c'], ['key', 'r']],
  },
  52: { ops: [['key', 'n']] },
};

function runOps(ctx, ops) {
  for (const op of ops || []) {
    if (op[0] === 'key') ctx.key(op[1]);
    else if (op[0] === 'keys') ctx.keys(op[1]);
    else if (op[0] === 'tap') ctx.tap(op[1], op[2]);
    else if (op[0] === 'drag') ctx.drag(op[1], op[2], op[3], op[4]);
    else if (op[0] === 'fnop') op[1](ctx);
    if (ctx.cpu.error) break;
  }
}
function runChecks(ctx, checks, results) {
  for (const c of checks || []) {
    if (c[0] === 'text') results.push({ label: 'FB text "' + c[1] + '"', ok: fbHasText(ctx.palm, c[1]) });
    else if (c[0] === 'textb') results.push({ label: 'FB bold "' + c[1] + '"', ok: fbHasText(ctx.palm, c[1], 'bold') });
    else if (c[0] === 'objtext') {
      let got = null;
      for (const f of ctx.palm.forms.values()) { const o = f.objects.find(o => o.id === c[1]); if (o) { got = o.type === 0 ? ctx.palm._fldText(o) : (o.text || ''); break; } }
      results.push({ label: 'obj ' + c[1] + ' text == "' + c[2] + '"', ok: got === c[2], got });
    } else if (c[0] === 'fn') {
      let ok = false; try { ok = !!c[1](ctx); } catch (e) { ok = false; }
      results.push({ label: c[2] || 'custom check', ok });
    }
  }
}

function sweepOne(num, dirName, verbose) {
  const dir = path.join(APPS_DIR, dirName);
  const prcFile = fs.readdirSync(dir).find(f => f.endsWith('.prc'));
  const bytes = new Uint8Array(fs.readFileSync(path.join(dir, prcFile)));
  const prc = parsePrc(bytes);
  const spec = APPS[num] || {};
  const ctx = makeCtx(bytes);
  const { cpu, palm } = ctx;
  ctx.run(20000000); // boot
  const checkResults = [];
  runChecks(ctx, spec.checks, checkResults);
  runOps(ctx, spec.ops);
  runChecks(ctx, spec.checksAfter, checkResults);
  if (spec.ops2) { runOps(ctx, spec.ops2); runChecks(ctx, spec.checks2, checkResults); }
  if (spec.ops3) { runOps(ctx, spec.ops3); runChecks(ctx, spec.checks3, checkResults); }
  if (spec.ops4) { runOps(ctx, spec.ops4); runChecks(ctx, spec.checks4, checkResults); }
  const fault = cpu.error || (cpu.halted && !palm.appExited ? 'halted' : null);
  const pixels = ctx.pixels(); // screen content while the app runs (HOME may blank it)
  ctx.home();
  const exited = palm.appExited;
  const unimpl = new Map();
  for (const t of palm.trapLog) unimpl.set(t.trap, t.name);
  const cpuErrs = palm.errorLog.filter(e => e.kind === 'cpu' || e.kind === 'callback');
  const failedChecks = checkResults.filter(c => !c.ok);
  const isHW = HW_APPS.has(num);
  let pass;
  if (fault || !exited || pixels === 0 || failedChecks.length) pass = false;
  else if (!isHW && unimpl.size) pass = false;
  else pass = true;
  const res = {
    num, name: prc.name, creator: prc.creator, hw: isHW, pass,
    fault, exited, pixels,
    unimpl: [...unimpl.entries()].map(([w, n]) => `${n}(0x${w.toString(16).toUpperCase()})`),
    cpuErrs: cpuErrs.map(e => e.detail),
    failedChecks: failedChecks.map(c => c.label + (c.got !== undefined ? ' got=' + JSON.stringify(c.got) : '')),
  };
  if (verbose) res.allChecks = checkResults;
  return res;
}

function main() {
  const args = process.argv.slice(2);
  const verbose = args.includes('--verbose');
  const onlyArg = args.find(a => a.startsWith('--only'));
  const only = onlyArg ? onlyArg.split('=')[1].split(',').map(Number) : null;
  const dirs = fs.readdirSync(APPS_DIR).filter(d => /^app\d+/.test(d)).sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0]));
  const results = [];
  for (const d of dirs) {
    const num = parseInt(d.match(/^app(\d+)/)[1], 10);
    if (only && !only.includes(num)) continue;
    let r;
    try { r = sweepOne(num, d, verbose); }
    catch (e) { r = { num, name: d, hw: HW_APPS.has(num), pass: false, fault: 'harness: ' + e.message, exited: false, pixels: 0, unimpl: [], cpuErrs: [], failedChecks: [] }; }
    results.push(r);
    console.log(`${r.pass ? 'PASS' : 'FAIL'} #${r.num} ${r.name}${r.hw ? ' [HW]' : ''} px=${r.pixels} exit=${r.exited}` +
      (r.fault ? ` FAULT=${r.fault}` : '') +
      (r.unimpl.length ? ` unimpl=[${r.unimpl.join(', ')}]` : '') +
      (r.cpuErrs.length ? ` cpuErr=[${r.cpuErrs.join('; ')}]` : '') +
      (r.failedChecks.length ? ` checks=[${r.failedChecks.join('; ')}]` : ''));
  }
  const nonHw = results.filter(r => !r.hw);
  const passed = nonHw.filter(r => r.pass).length;
  console.log(`\n== non-HW: ${passed}/${nonHw.length} pass; HW apps: ${results.filter(r => r.hw && r.pass).length}/${results.filter(r => r.hw).length} clean ==`);
  const allUnimpl = new Map();
  for (const r of results) for (const u of r.unimpl) allUnimpl.set(u, (allUnimpl.get(u) || 0) + 1);
  if (allUnimpl.size) {
    console.log('unimplemented traps by frequency:');
    for (const [u, n] of [...allUnimpl.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${u} x${n} apps`);
  }
  process.exit(nonHw.every(r => r.pass) ? 0 : 1);
}
main();
