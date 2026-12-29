'use strict';
/*
 * Builds the verification .prc files: assembles the test apps at the app
 * load base and wraps the code in the documented Palm resource-database
 * container (78-byte header + 10-byte resource entries + resource data).
 *   test.prc - phase 2-0/2-1/2-2 app (PilotMain calls Mem/Str traps)
 *   form.prc - phase 2-3/2-4 app (event loop + form with buttons)
 * The tFRM resource uses the documented-structure dialect described in
 * parmos.js (_parseFormResource); it is NOT byte-identical PilRC output.
 */
const fs = require('fs');
const path = require('path');
const { assembleWithSymbols } = require('../asm68k');
const { APP_BASE } = require('../prcloader');

function assembleApp(file) {
  const src = fs.readFileSync(path.join(__dirname, file), 'utf8');
  const { bytes, symbols } = assembleWithSymbols(src);
  if (symbols.get('PilotMain') !== APP_BASE) throw new Error(file + ': PilotMain is not at the load base');
  const code = bytes.slice(APP_BASE);
  if (code.length < 100) throw new Error(file + ': assembled code suspiciously small: ' + code.length);
  return code;
}

function wrapPrc(name, creator, resources, type) {
  const headerLen = 78 + resources.length * 10;
  let total = headerLen;
  for (const r of resources) { r.offset = total; total += r.data.length; }
  const out = new Uint8Array(total);
  const w16 = (o, v) => { out[o] = (v >> 8) & 0xFF; out[o + 1] = v & 0xFF; };
  const w32 = (o, v) => { out[o] = (v >>> 24) & 0xFF; out[o + 1] = (v >> 16) & 0xFF; out[o + 2] = (v >> 8) & 0xFF; out[o + 3] = v & 0xFF; };
  for (let i = 0; i < name.length && i < 32; i++) out[i] = name.charCodeAt(i);
  w16(0x20, 1);            // flags: resource database
  w16(0x22, 1);            // version
  const dbType = type || 'appl';
  for (let i = 0; i < 4; i++) out[0x3C + i] = dbType.charCodeAt(i); // database type
  for (let i = 0; i < 4; i++) out[0x40 + i] = creator.charCodeAt(i);
  w16(0x4C, resources.length);
  resources.forEach((r, i) => {
    const o = 78 + i * 10;
    for (let j = 0; j < 4; j++) out[o + j] = r.type.charCodeAt(j);
    w16(o + 4, r.id);
    w32(o + 6, r.offset);
    out.set(r.data, r.offset);
  });
  return out;
}

// tFRM dialect builder (layout documented in parmos.js).
function buildFormResource() {
  const bytes = [];
  const w16 = (v) => { bytes.push((v >> 8) & 0xFF, v & 0xFF); };
  const text = (s) => { for (const c of s) bytes.push(c.charCodeAt(0)); bytes.push(0); if (bytes.length & 1) bytes.push(0); };
  const USABLE = 0x8000, ENABLED = 0x4000, VISIBLE = 0x2000;
  w16(0); w16(0); w16(160); w16(160);      // bounds
  w16(0); w16(0); w16(0); w16(1001);       // flags, helpID, menuID, defaultButtonID
  const objects = [
    { id: 0, type: 9, x: 0, y: 0, w: 160, h: 14, attr: USABLE | VISIBLE, text: 'FORM DEMO' },
    { id: 1003, type: 8, x: 8, y: 30, w: 60, h: 9, attr: USABLE | VISIBLE, font: 0, text: 'TAP COUNT:' },
    { id: 1001, type: 1, x: 8, y: 144, w: 70, h: 13, attr: USABLE | ENABLED | VISIBLE, style: 0, font: 0, text: 'COUNT' },
    { id: 1002, type: 1, x: 86, y: 144, w: 66, h: 13, attr: USABLE | ENABLED | VISIBLE, style: 0, font: 0, text: 'QUIT' },
  ];
  w16(objects.length);
  for (const o of objects) {
    w16(o.id); w16(o.type); w16(o.x); w16(o.y); w16(o.w); w16(o.h); w16(o.attr);
    if (o.type === 1) { bytes.push(o.style, o.font); text(o.text); }
    else if (o.type === 8) { bytes.push(o.font, 0); text(o.text); }
    else if (o.type === 9) { text(o.text); }
  }
  return new Uint8Array(bytes);
}

function buildTestPrc() {
  return wrapPrc('NeiroTest', 'NERO', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: assembleApp('testapp.asm') },
  ]);
}

function buildFormPrc() {
  return wrapPrc('NeiroForm', 'NERO', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: assembleApp('formapp.asm') },
    { type: 'tFRM', id: 1000, data: buildFormResource() },
  ]);
}

// tFRM dialect resource for the Field verification app: a dynamic-size
// underlined field (1001), a plain field (1003) and a QUIT button.
function buildFieldResource() {
  const bytes = [];
  const w16 = (v) => { bytes.push((v >> 8) & 0xFF, v & 0xFF); };
  const text = (s) => { for (const c of s) bytes.push(c.charCodeAt(0)); bytes.push(0); if (bytes.length & 1) bytes.push(0); };
  const USABLE = 0x8000, ENABLED = 0x4000, VISIBLE = 0x2000;
  w16(0); w16(0); w16(160); w16(160);      // bounds
  w16(0); w16(0); w16(0); w16(1002);       // flags, helpID, menuID, defaultButtonID
  const objects = [
    { id: 0, type: 9, x: 0, y: 0, w: 160, h: 14, attr: USABLE | VISIBLE, text: 'FIELD TEST' },
    // FieldAttrType bits (MSB-first): usable 0x8000, visible 0x4000,
    // editable 0x2000, dynamicSize 0x0400, underlined 0x00C0 (1=gray).
    { id: 1001, type: 0, x: 8, y: 30, w: 140, h: 11, attr: 0xE440 },
    { id: 1003, type: 0, x: 8, y: 120, w: 140, h: 11, attr: 0xE400 },
    { id: 1002, type: 1, x: 100, y: 144, w: 52, h: 13, attr: USABLE | ENABLED | VISIBLE, style: 0, font: 0, text: 'QUIT' },
  ];
  w16(objects.length);
  for (const o of objects) {
    w16(o.id); w16(o.type); w16(o.x); w16(o.y); w16(o.w); w16(o.h); w16(o.attr);
    if (o.type === 1) { bytes.push(o.style, o.font); text(o.text); }
    else if (o.type === 8) { bytes.push(o.font, 0); text(o.text); }
    else if (o.type === 9) { text(o.text); }
    // type 0 (field) consumes no extra bytes in the dialect layout
  }
  return new Uint8Array(bytes);
}

function buildFieldPrc() {
  return wrapPrc('NeiroField', 'NERO', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: assembleApp('fieldapp.asm') },
    { type: 'tFRM', id: 1000, data: buildFieldResource() },
  ]);
}

// The device Launcher app (creator 'NLCH'): lists installed 'appl'
// databases and launches the tapped one via SysAppLaunch. Installed by
// build.js as an embedded app; the page boots it as the only entry point.
// §4-212 (ToDo 142): it also carries a one-item menu bar
// (Launcher > about Launcher) and the matching information alert.
// §4-215 (ToDo 145): the Launcher's screen is a standard form like
// the PIM apps': a real-format tFRM 1000 (full-screen bounds, a
// title object "Launcher", menuRscId 1000 naming the MBAR) that
// launcher.asm loads with FrmGotoForm -> frmLoadEvent ->
// FrmInitForm / FrmSetActiveForm / FrmSetEventHandler, exactly the
// documented application structure (Palm OS SDK Reference, Document
// 3003-002, FrmGotoForm / FrmInitForm / FrmSetEventHandler). The
// icon grid itself is still drawn by the app under the form title,
// the way PIM apps draw their custom content inside their forms.
// The MBAR bytes use the layout parmos.js parseMbarData documents:
// a 28-byte menu-bar header (numMenus at +26), one 32-byte pull-down
// header, 8-byte item records {itemId, commandChar, 0, stringOffset},
// then the NUL-terminated title/item strings.
function buildLauncherMenuResource() {
  const title = 'Launcher';
  const item = 'about Launcher';
  const stringsAt = 28 + 32 + 8;
  const itemAt = stringsAt + title.length + 1;
  const out = new Uint8Array(itemAt + item.length + 1);
  const w16 = (o, v) => { out[o] = (v >> 8) & 0xFF; out[o + 1] = v & 0xFF; };
  const w32 = (o, v) => { out[o] = (v >>> 24) & 0xFF; out[o + 1] = (v >> 16) & 0xFF; out[o + 2] = (v >> 8) & 0xFF; out[o + 3] = v & 0xFF; };
  const cstr = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  w16(20, 0xFFFF);              // no pull-down currently open
  w16(26, 1);                   // numMenus
  w16(36, 6); w16(38, 14);      // pull-down bounds x/y
  w16(40, 80); w16(42, 11);     // pull-down bounds w/h
  w16(48, 1);                   // numItems
  w32(52, stringsAt);           // title string offset
  w32(56, 60);                  // item records offset
  w16(60, 1000);                // itemId
  out[62] = 0;                  // no command character
  w32(64, itemAt);              // item string offset
  cstr(stringsAt, title);
  cstr(itemAt, item);
  return out;
}

function buildLauncherAboutAlertResource() {
  const strings = ['about Launcher', 'Launcher 1.0 2026', 'OK'];
  const out = [];
  const w16 = (v) => { out.push((v >> 8) & 0xFF, v & 0xFF); };
  w16(0);                       // information alert
  w16(0);                       // helpRscID
  w16(1);                       // numButtons
  w16(0);                       // defaultButton
  for (const s of strings) {
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    out.push(0);
  }
  return new Uint8Array(out);
}

function buildLauncherFormResource() {
  const { titleObj, assemble } = prefsFormKit();
  return assemble(1000, [{ type: 9, bytes: titleObj('Launcher') }],
    { menuId: 1000, defaultButtonId: 0 });
}

function buildLauncherPrc() {
  return wrapPrc('Launcher', 'NLCH', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: assembleApp('launcher.asm') },
    { type: 'tFRM', id: 1000, data: buildLauncherFormResource() },
    { type: 'MBAR', id: 1000, data: buildLauncherMenuResource() },
    { type: 'Talt', id: 1000, data: buildLauncherAboutAlertResource() },
  ]);
}

// Text-rendering verification app: assembles texttest.asm with the
// __DEPTH__ token replaced by the target display depth (1 or 2), so
// the same battery can be run at both depths on both emulators.
// The Preferences app (§4-85, creator 'pref'): a built-in app like the
// Launcher, but its form uses the REAL tFRM resource format (the same
// layout the real apps carry and parmos.js _parseFormReal
// decodes), because the panel needs popup triggers, lists and popup
// links, which the dialect format does not express. Layout follows
// the real Formats panel: category popup top-right, bold right-aligned
// labels, triggers at x=74, Done at the bottom left. Attr values are
// the ones measured in the real apps' resources (labels 0x8000,
// popup triggers 0xC800, category trigger 0xC000, lists 0x0,
// buttons 0xC900).
// Object builders + form assembly shared by the Prefs app's four
// forms (1000 Formats, 2000 Language, 3000 System, 4000 Licences).
// The category popup lists all panels on all forms; prefs.asm
// switches forms on its popSelect.
function prefsFormKit() {
  const { PARM_FONTS } = require('../parmfont.js');
  const boldW = (s) => {
    const f = PARM_FONTS.bold;
    let w = 0;
    for (const ch of s) { const cw = f.widths[ch.charCodeAt(0) - f.firstChar]; if (cw > 0) w += cw; }
    return w;
  };
  const enc = () => {
    const b = [];
    return {
      w16(v) { b.push((v >> 8) & 0xFF, v & 0xFF); },
      w32(v) { b.push((v >>> 24) & 0xFF, (v >>> 16) & 0xFF, (v >>> 8) & 0xFF, v & 0xFF); },
      u8(v) { b.push(v & 0xFF); },
      zeros(n) { for (let i = 0; i < n; i++) b.push(0); },
      cstr(s) { for (const c of s) b.push(c.charCodeAt(0)); b.push(0); },
      done() { return b; },
    };
  };
  const titleObj = (text) => { const e = enc(); e.w16(0); e.w16(0); e.w16(160); e.w16(13); e.zeros(4); e.cstr(text); return e.done(); };
  const controlObj = (id, x, y, w, h, attr, style, font, text) => {
    const e = enc(); e.w16(id); e.w16(x); e.w16(y); e.w16(w); e.w16(h);
    e.w16(0); e.w16(0); e.w16(attr); e.u8(style); e.u8(font); e.u8(0); e.u8(0); e.cstr(text); return e.done();
  };
  const labelObj = (id, x, y, text, font) => {
    const e = enc(); e.w16(id); e.w16(x); e.w16(y); e.w16(0x8000); e.u8(font === undefined ? 1 : font); e.zeros(5); e.cstr(text); return e.done();
  };
  // FieldType (40 bytes, layout per parmos.js _parseFormReal: id @0,
  // bounds @2, attr @10, maxChars @28, font @38, optional inline text
  // @40 -- kept empty; the app sets the text with FldSetTextPtr).
  const fieldObj = (id, x, y, w, h, attr, maxChars) => {
    const e = enc(); e.w16(id); e.w16(x); e.w16(y); e.w16(w); e.w16(h);
    e.w16(attr); e.zeros(16); e.w16(maxChars); e.zeros(8); e.u8(0); e.u8(0); e.u8(0); return e.done();
  };
  // ScrollBarType (20 bytes: bounds @0, id @8, attr @10, then
  // value/min/max/pageSize, zeroed -- the app sets them at frmOpen
  // through SclSetScrollBar).
  const scrollBarObj = (id, x, y, w, h) => {
    const e = enc(); e.w16(x); e.w16(y); e.w16(w); e.w16(h);
    e.w16(id); e.w16(0xC000); e.w16(0); e.w16(0); e.w16(0); e.w16(0); return e.done();
  };
  const listObj = (id, x, y, w, items, visRows) => {
    const e = enc(); e.w16(id); e.w16(x); e.w16(y); e.w16(w); e.w16((visRows || items.length) * 11);
    e.w16(0); e.w16(0); e.w16(0); e.w16(items.length); e.zeros(4); e.u8(0); e.zeros(9);
    e.zeros(items.length * 4); for (const s of items) e.cstr(s); return e.done();
  };
  const linkObj = (ctl, lst) => { const e = enc(); e.w16(ctl); e.w16(lst); return e.done(); };
  const assemble = (formId, objs, opts) => {
    const n = objs.length;
    const headerLen = 68 + 6 * n;
    const offsets = [];
    let pos = headerLen;
    for (const o of objs) { offsets.push(pos); pos += o.bytes.length; if (pos & 1) pos++; }
    const out = new Uint8Array(pos);
    const W16 = (o, v) => { out[o] = (v >> 8) & 0xFF; out[o + 1] = v & 0xFF; };
    const W32 = (o, v) => { out[o] = (v >>> 24) & 0xFF; out[o + 1] = (v >>> 16) & 0xFF; out[o + 2] = (v >>> 8) & 0xFF; out[o + 3] = v & 0xFF; };
    W16(10, 0); W16(12, 0); W16(14, 160); W16(16, 160); // form bounds
    W16(40, formId);        // formId
    W16(56, opts && opts.defaultButtonId !== undefined ? opts.defaultButtonId : 1099); // defaultButtonId (Done)
    W16(60, opts && opts.menuId ? opts.menuId : 0); // menuRscId
    W16(62, n);             // numObjects
    objs.forEach((o, i) => {
      const e = 68 + 6 * i;
      out[e] = o.type; out[e + 1] = 0; W32(e + 2, offsets[i]);
      out.set(o.bytes, offsets[i]);
    });
    return out;
  };
  return { boldW, titleObj, controlObj, labelObj, listObj, linkObj, fieldObj, scrollBarObj, assemble };
}

const PREFS_CATEGORIES = ['Formats', 'Language', 'System', 'Licences'];

// ---- Parm OS version stamp (ToDo 81) --------------------------------
// version.json at the repo root is the single source of truth for
// the internal release number; the release procedure bumps it there
// and nowhere else. The build date/time is generated fresh on every
// build (never stored by hand): build.js and the make-prc main both
// go through syncPrefsBuild(), which bakes "0.1.<internal>" and the
// stamp into the Prefs System panel (tFRM 3000) and records them in
// testapp/prefs-version.json for the bundleApp/Preferences.prc they
// were baked into, so the on-disk PRC and the record never diverge.
function prefsBuildStamp(d) {
  const t = new Date(d.getTime() + 9 * 3600 * 1000); // JST = UTC+9
  const p2 = (n) => String(n).padStart(2, '0');
  return t.getUTCFullYear() + '-' + p2(t.getUTCMonth() + 1) + '-' + p2(t.getUTCDate()) +
    ' ' + p2(t.getUTCHours()) + ':' + p2(t.getUTCMinutes()) + ' JST';
}
function prefsVersionInfo() {
  const vj = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'version.json'), 'utf8'));
  return { internal: vj.internal, version: '0.1.' + vj.internal, buildStamp: prefsBuildStamp(new Date()) };
}

function buildPrefsFormResource() {
  const { boldW, titleObj, controlObj, labelObj, listObj, linkObj, assemble } = prefsFormKit();
  const ROWS = [
    { label: 'Date:', items: ['M/D/Y', 'D/M/Y', 'D.M.Y', 'D-M-Y', 'Y/M/D', 'Y.M.D', 'Y-M-D'] },
    { label: 'Long date:', items: ['Month D, Y', 'D Month, Y', 'D Month Y', 'Y Month D'] },
    { label: 'Time:', items: ['HH:MM am/pm', 'HH:MM', 'HH.MM am/pm', 'HH.MM', 'HH,MM'] },
    { label: 'Week starts:', items: ['Sunday', 'Monday'] },
    { label: 'Numbers:', items: ['1,000.00', '1.000,00', '1 000,00', "1'000.00", "1'000,00"] },
    { label: 'Units:', items: ['English', 'Metric'] },
  ];
  const objs = []; // {type, bytes} in directory order (= object index order)
  objs.push({ type: 9, bytes: titleObj('Preferences') });
  objs.push({ type: 2, bytes: listObj(1001, 109, 0, 51, PREFS_CATEGORIES) });
  objs.push({ type: 1, bytes: controlObj(1002, 109, 0, 51, 13, 0xC000, 3, 0, 'Formats') });
  objs.push({ type: 10, bytes: linkObj(1002, 1001) });
  ROWS.forEach((row, r) => {
    const y = 18 + 22 * r;
    objs.push({ type: 8, bytes: labelObj(1102 + 10 * r, 72 - boldW(row.label), y + 1, row.label) });
    objs.push({ type: 1, bytes: controlObj(1100 + 10 * r, 74, y, 82, 13, 0xC800, 3, 0, row.items[0]) });
    objs.push({ type: 2, bytes: listObj(1101 + 10 * r, 74, y, 82, row.items) });
    objs.push({ type: 10, bytes: linkObj(1100 + 10 * r, 1101 + 10 * r) });
  });
  objs.push({ type: 1, bytes: controlObj(1099, 1, 147, 35, 12, 0xC900, 0, 0, 'Done') });
  return assemble(1000, objs);
}

// The Language panel (form 2000, ToDo 8 phase 1 + ToDo 187): the
// language popup row. Since ToDo 599-25 the items are NOT baked
// here as the source of truth: prefs.asm replaces them at panel
// open from the OS-owned available-language list ('Parm'
// feature 4), and stores the picked entry's LanguageType through
// PrefSetPreference(prefLanguage). The resource items below are
// only the fallback shown if that feature is absent, so adding
// a language needs no Prefs rebuild. Below
// it the time-zone popup row: fixed UTC offsets from UTC-12:00 to
// UTC+14:00 in 30-minute steps (53 items, 11 visible rows; the
// popup scrolls), stored through PrefSetPreference(prefTimeZone)
// as minutes west of GMT. The factory / never-set value is
// UTC+00:00, so existing data does not move until the user picks
// a zone. Names stay ASCII so the picker reads correctly in every
// mode (Parm's own UI is not localized).
// Object indices mirror form 1000's head: title 0, category list 1,
// category trigger 2, category link 3, then language label 4,
// trigger 5, list 6, link 7, time-zone label 8, trigger 9, list 10,
// link 11; Done 12.
const PREFS_TZ_LABELS = [];
for (let east = -720; east <= 840; east += 30) {
  const sign = east < 0 ? '-' : '+';
  const a = Math.abs(east);
  PREFS_TZ_LABELS.push('UTC' + sign + String(Math.floor(a / 60)).padStart(2, '0') +
    ':' + String(a % 60).padStart(2, '0'));
}
function buildPrefsLangFormResource() {
  const { boldW, titleObj, controlObj, labelObj, listObj, linkObj, assemble } = prefsFormKit();
  const { LANG_TABLE } = require('../parmos.js');
  const names = LANG_TABLE.map(e => e.name);
  const objs = [];
  objs.push({ type: 9, bytes: titleObj('Preferences') });
  objs.push({ type: 2, bytes: listObj(1001, 109, 0, 51, PREFS_CATEGORIES) });
  objs.push({ type: 1, bytes: controlObj(1002, 109, 0, 51, 13, 0xC000, 3, 0, 'Language') });
  objs.push({ type: 10, bytes: linkObj(1002, 1001) });
  objs.push({ type: 8, bytes: labelObj(1202, 72 - boldW('Language:'), 19, 'Language:') });
  objs.push({ type: 1, bytes: controlObj(1200, 74, 18, 82, 13, 0xC800, 3, 0, names[0]) });
  // Height shows every fallback name at once (ToDo 599-29);
  // prefs.asm re-sizes from the OS-reported count at open.
  objs.push({ type: 2, bytes: listObj(1201, 74, 18, 82, names,
    Math.min(names.length, 12)) });
  objs.push({ type: 10, bytes: linkObj(1200, 1201) });
  objs.push({ type: 8, bytes: labelObj(1212, 72 - boldW('Time zone:'), 41, 'Time zone:') });
  objs.push({ type: 1, bytes: controlObj(1210, 74, 40, 82, 13, 0xC800, 3, 0, 'UTC+00:00') });
  objs.push({ type: 2, bytes: listObj(1211, 74, 40, 82, PREFS_TZ_LABELS, 11) });
  objs.push({ type: 10, bytes: linkObj(1210, 1211) });
  objs.push({ type: 1, bytes: controlObj(1099, 1, 147, 35, 12, 0xC900, 0, 0, 'Done') });
  return assemble(2000, objs);
}

// The System panel (form 3000; the ToDo 81 Version panel, renamed
// and extended by ToDo 91): two read-only rows showing the Parm OS
// version ("0.1.<internal>", from version.json) and the build
// date/time, both baked into the labels at PRC build time by
// buildPrefsPrc -- so the panel always names the very build it ships
// in -- plus two storage rows (total capacity / used) whose value
// labels are baked EMPTY: prefs.asm fills them at frmOpen from
// MemHeapSize / MemHeapFreeBytes on the storage heap, so they show
// the live store contents, not a build-time figure. The
// Application row (IndexedDB used) is also baked empty and filled
// by prefs.asm from the host page's 'Parm' feature 1; the storage
// figures are the LocalStorage 4 MiB model since ToDo 474:
// Storage = capacity, Used = capacity - free, Free = the live
// LocalStorage headroom apps also see; a usage bar under the rows
// and the separate Application (IndexedDB) frame are drawn by
// prefs.asm. Object indices mirror the other forms' head (title 0,
// category list 1, category trigger 2, category link 3), then
// label pairs 4/5 (Version), 6/7 (Build), 8/9 (Storage),
// 10/11 (Used), 12/13 (Free), 14/15 (Application); Done 16. The
// value column sits at x=66 so the full build stamp fits the
// 160-wide form; rows are 16 px apart.
function buildPrefsSystemFormResource(info) {
  const { boldW, titleObj, controlObj, labelObj, listObj, linkObj, assemble } = prefsFormKit();
  const objs = [];
  objs.push({ type: 9, bytes: titleObj('Preferences') });
  objs.push({ type: 2, bytes: listObj(1001, 109, 0, 51, PREFS_CATEGORIES) });
  objs.push({ type: 1, bytes: controlObj(1002, 109, 0, 51, 13, 0xC000, 3, 0, 'System') });
  objs.push({ type: 10, bytes: linkObj(1002, 1001) });
  objs.push({ type: 8, bytes: labelObj(1300, 64 - boldW('Version:'), 18, 'Version:') });
  objs.push({ type: 8, bytes: labelObj(1301, 66, 18, info.version, 0) });
  objs.push({ type: 8, bytes: labelObj(1302, 64 - boldW('Build:'), 34, 'Build:') });
  objs.push({ type: 8, bytes: labelObj(1303, 66, 34, info.buildStamp, 0) });
  objs.push({ type: 8, bytes: labelObj(1304, 64 - boldW('Storage:'), 50, 'Storage:') });
  objs.push({ type: 8, bytes: labelObj(1305, 66, 50, '', 0) });
  objs.push({ type: 8, bytes: labelObj(1306, 64 - boldW('Used:'), 66, 'Used:') });
  objs.push({ type: 8, bytes: labelObj(1307, 66, 66, '', 0) });
  // ToDo 474: Free sits with Storage/Used (all three are the
  // LocalStorage 4 MiB model now); the usage bar (frame 8,98,144,10
  // + fill) and the Application frame (4,116,152,24) are drawn by
  // prefs.asm at frmOpen/frmUpdate, not form objects.
  objs.push({ type: 8, bytes: labelObj(1312, 64 - boldW('Free:'), 82, 'Free:') });
  objs.push({ type: 8, bytes: labelObj(1313, 66, 82, '', 0) });
  objs.push({ type: 8, bytes: labelObj(1308, 64 - boldW('Application:'), 122, 'Application:') });
  objs.push({ type: 8, bytes: labelObj(1309, 66, 122, '', 0) });
  objs.push({ type: 1, bytes: controlObj(1099, 1, 147, 35, 12, 0xC900, 0, 0, 'Done') });
  return assemble(3000, objs);
}

// The Licences panel (form 4000, ToDo 82): a read-only multiline
// field (id 1400) with a scrollbar (id 1401); prefs.asm sets the
// credit text into the field at frmOpen (FldSetTextPtr) and keeps
// the bar in sync (FldGetScrollValues / SclSetScrollBar /
// FldScrollField on sclRepeat). Field attr 0xC800 = usable |
// visible | hasScrollBar (not editable, no underline, left
// justification). It was 0xC020 until internal 363: 0x0020 is
// not hasScrollBar (0x0800) but justification bits 5-4 = 2
// (right), which stayed invisible while justification was
// ignored and surfaced when ToDo 522 implemented it -- the
// credit text drew right-aligned. Object
// indices: title 0, category list 1, category trigger 2, category
// link 3, field 4, scrollbar 5, Done 6.
function buildPrefsLicencesFormResource() {
  const { titleObj, controlObj, listObj, linkObj, fieldObj, scrollBarObj, assemble } = prefsFormKit();
  const objs = [];
  objs.push({ type: 9, bytes: titleObj('Preferences') });
  objs.push({ type: 2, bytes: listObj(1001, 109, 0, 51, PREFS_CATEGORIES) });
  objs.push({ type: 1, bytes: controlObj(1002, 109, 0, 51, 13, 0xC000, 3, 0, 'Licences') });
  objs.push({ type: 10, bytes: linkObj(1002, 1001) });
  objs.push({ type: 0, bytes: fieldObj(1400, 2, 18, 144, 121, 0xC800, 0) });
  objs.push({ type: 13, bytes: scrollBarObj(1401, 148, 18, 10, 121) });
  objs.push({ type: 1, bytes: controlObj(1099, 1, 147, 35, 12, 0xC900, 0, 0, 'Done') });
  return assemble(4000, objs);
}

// 1bpp Palm bitmap (BitmapType, 16-byte header + raw rows) built from
// a pixel plotter: width/height/rowBytes/flags(=0: no color table, not
// compressed), pixelSize 0 (= 1bpp), version 0, nextDepthOffset 0
// (single-member family) -- the same shape the real apps' tAIB
// resources carry (e.g. Snakey's tAIB 1000: 32x32, rowBytes 4).
function buildBitmap1bpp(w, h, plot) {
  const rowBytes = (w + 7) >> 3;
  const px = new Uint8Array(w * h);
  plot((x, y) => { if (x >= 0 && x < w && y >= 0 && y < h) px[y * w + x] = 1; });
  const out = new Uint8Array(16 + rowBytes * h);
  const w16 = (o, v) => { out[o] = (v >> 8) & 0xFF; out[o + 1] = v & 0xFF; };
  w16(0, w); w16(2, h); w16(4, rowBytes); w16(6, 0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (px[y * w + x]) out[16 + y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return out;
}

// The Prefs app icon (ToDo 77): an original "sliders" motif -- three
// horizontal tracks with a knob on each, the classic preferences
// glyph. The large icon is the standard 32x32; its artwork stays in
// the top 21 rows, the band the Launcher's icon area shows (the rows
// below stay blank, like the real apps' icons). The small icon
// (tAIB 1001, 15x9) is the two-slider miniature the list view uses.
function buildPrefsIcon(id) {
  if (id === 1000) {
    return buildBitmap1bpp(32, 32, (set) => {
      const track = (y) => { for (let x = 4; x <= 27; x++) set(x, y); };
      const knob = (cx, cy) => { for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 2; x <= cx + 2; x++) set(x, y); };
      track(4); knob(10, 4);
      track(10); knob(20, 10);
      track(16); knob(13, 16);
    });
  }
  return buildBitmap1bpp(15, 9, (set) => {
    const track = (y) => { for (let x = 1; x <= 13; x++) set(x, y); };
    const knob = (cx, cy) => { for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) set(x, y); };
    track(2); knob(4, 2);
    track(6); knob(10, 6);
  });
}

function buildPrefsPrc(info) {
  const vi = info && info.version ? info : prefsVersionInfo();
  return wrapPrc('Prefs', 'pref', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: assembleApp('prefs.asm') },
    { type: 'tFRM', id: 1000, data: buildPrefsFormResource() },
    { type: 'tFRM', id: 2000, data: buildPrefsLangFormResource() },
    { type: 'tFRM', id: 3000, data: buildPrefsSystemFormResource(vi) },
    { type: 'tFRM', id: 4000, data: buildPrefsLicencesFormResource() },
    { type: 'tAIB', id: 1000, data: buildPrefsIcon(1000) },
    { type: 'tAIB', id: 1001, data: buildPrefsIcon(1001) },
  ]);
}

// Rebuild Preferences.prc with a FRESH build stamp and write the
// matching record (testapp/prefs-version.json) for it. Every
// build path (build.js, the make-prc main below) goes through here,
// so the System panel in the shipped build always shows that
// build's own stamp and the record file always describes the
// on-disk PRC.
function syncPrefsBuild() {
  const info = prefsVersionInfo();
  const prc = buildPrefsPrc(info);
  fs.writeFileSync(path.join(__dirname, '..', 'bundleApp', 'Preferences.prc'), prc);
  fs.writeFileSync(path.join(__dirname, 'prefs-version.json'), JSON.stringify(info, null, 2) + '\n');
  return { prc, info };
}

function buildTextPrc(depth) {
  const raw = fs.readFileSync(path.join(__dirname, 'texttest.asm'), 'utf8');
  const src = raw.split('__DEPTH__').join(String(depth));
  const { bytes, symbols } = assembleWithSymbols(src);
  if (symbols.get('PilotMain') !== APP_BASE) throw new Error('texttest.asm: PilotMain is not at the load base');
  const code = bytes.slice(APP_BASE);
  if (code.length < 100) throw new Error('texttest.asm: assembled code suspiciously small: ' + code.length);
  return wrapPrc('TextTest', 'TTXT', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: code },
  ]);
}

// Synthetic preference panel (ToDo 134): the form demo's code and
// form in a type 'panl' database, with a tAIN display name that
// differs from the database name so SysCreatePanelList's tAIN
// lookup is observable. Not embedded in the page; tests install it
// as an added panel.
function buildPanelPrc() {
  const tain = new Uint8Array([..."Test Panel"].map(c => c.charCodeAt(0)).concat([0]));
  return wrapPrc('TestPanelDB', 'TPNL', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: assembleApp('formapp.asm') },
    { type: 'tFRM', id: 1000, data: buildFormResource() },
    { type: 'tAIN', id: 1000, data: tain },
  ], 'panl');
}

function buildDbPrc() {
  const str = 'RESOURCE-OK';
  const tstr = new Uint8Array(str.length + 1);
  for (let i = 0; i < str.length; i++) tstr[i] = str.charCodeAt(i);
  return wrapPrc('NeiroDb', 'NERO', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: assembleApp('dbapp.asm') },
    { type: 'tSTR', id: 1000, data: tstr },
  ]);
}

// ClockHack (ToDo 436, settings form ToDo 476): a simple Hack app
// for Hack testing. Launching shows the settings form (tFRM 1000)
// and installs nothing by itself; the checkbox is the install /
// remove switch and the state display, Done exits. The patch body
// (clockhack-body.asm) is carried as a 'HACK' 1000 resource so it
// stays resident across app switches; it draws "HH:MM:SS" at the
// top-left once a second. Initial-download app since ToDo 648
// (internal 402, user correction 2026-12-29: download like Amida
// de Go, not embedded); still excluded from monkey targets.
// UI constants shared with the tests (tap targets, object ids).
const CLOCKHACK_UI = {
  formId: 1000,
  title: 'ClockHack',
  checkbox: { id: 1001, x: 8, y: 30, w: 140, h: 12, style: 2, text: 'Show clock' },
  done: { id: 1002, x: 1, y: 147, w: 35, h: 12, style: 0, text: 'Done' },
  about: { id: 1003, x: 44, y: 147, w: 40, h: 12, style: 0, text: 'About' }, // ToDo 477
};
function buildClockHackFormResource() {
  const { titleObj, controlObj, assemble } = prefsFormKit();
  const cb = CLOCKHACK_UI.checkbox, dn = CLOCKHACK_UI.done, ab = CLOCKHACK_UI.about;
  // Checkbox attr 0xC800 = usable | enabled | leftAnchor (no
  // frame, initially off); Done mirrors the Prefs Done button.
  const objs = [
    { type: 9, bytes: titleObj(CLOCKHACK_UI.title) },
    { type: 1, bytes: controlObj(cb.id, cb.x, cb.y, cb.w, cb.h, 0xC800, cb.style, 0, cb.text) },
    { type: 1, bytes: controlObj(dn.id, dn.x, dn.y, dn.w, dn.h, 0xC900, dn.style, 0, dn.text) },
    { type: 1, bytes: controlObj(ab.id, ab.x, ab.y, ab.w, ab.h, 0xC900, ab.style, 0, ab.text) },
  ];
  return assemble(CLOCKHACK_UI.formId, objs, { defaultButtonId: dn.id });
}
function buildClockHackAboutAlertResource() {
  // ToDo 477: About alert. Body is Shift_JIS bytes written raw
  // ('Hack Test' + yoo-apuri in SJIS), since cstr-style charCodeAt
  // would truncate Japanese code points.
  const out = [];
  const w16 = (v) => { out.push((v >> 8) & 0xFF, v & 0xFF); };
  w16(0); w16(0); w16(1); w16(0); // information, no help, 1 button, default 0
  const pushStr = (bytes) => { for (const b of bytes) out.push(b); out.push(0); };
  pushStr([0x43,0x6C,0x6F,0x63,0x6B,0x48,0x61,0x63,0x6B]); // ClockHack
  pushStr([0x48,0x61,0x63,0x6B,0x20,0x54,0x65,0x73,0x74,0x97,0x70,0x83,0x41,0x83,0x76,0x83,0x8A]); // Hack Test用アプリ (SJIS)
  pushStr([0x4F,0x4B]); // OK
  return new Uint8Array(out);
}
function buildClockHackPrc() {
  const body = assembleWithSymbols(
    fs.readFileSync(path.join(__dirname, 'clockhack-body.asm'), 'utf8'));
  if (body.symbols.get('HackEntry') !== 12)
    throw new Error('clockhack-body.asm: HackEntry is not at offset 12');
  const installer = assembleWithSymbols(
    fs.readFileSync(path.join(__dirname, 'clockhack.asm'), 'utf8'));
  if (installer.symbols.get('PilotMain') !== APP_BASE)
    throw new Error('clockhack.asm: PilotMain is not at the load base');
  return wrapPrc('ClockHack', 'CLKH', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: installer.bytes.slice(APP_BASE) },
    { type: 'tFRM', id: CLOCKHACK_UI.formId, data: buildClockHackFormResource() },
    { type: 'Talt', id: 1000, data: buildClockHackAboutAlertResource() },
    { type: 'HACK', id: 1000, data: body.bytes },
  ]);
}

if (require.main === module) {
  const t = buildTestPrc(), f = buildFormPrc(), d = buildDbPrc(), l = buildLauncherPrc();
  fs.writeFileSync(path.join(__dirname, 'test.prc'), t);
  fs.writeFileSync(path.join(__dirname, 'form.prc'), f);
  fs.writeFileSync(path.join(__dirname, 'db.prc'), d);
  fs.writeFileSync(path.join(__dirname, '..', 'bundleApp', 'Launcher.prc'), l);
  fs.writeFileSync(path.join(__dirname, 'TextTest1.prc'), buildTextPrc(1));
  fs.writeFileSync(path.join(__dirname, 'TextTest2.prc'), buildTextPrc(2));
  const { prc: p, info } = syncPrefsBuild();
  console.log('wrote test.prc', t.length, 'bytes; form.prc', f.length, 'bytes; db.prc', d.length, 'bytes; Launcher.prc', l.length, 'bytes; TextTest1/2.prc; Preferences.prc', p.length, 'bytes (Parm OS ' + info.version + ', built ' + info.buildStamp + ')');
}
module.exports = { buildTestPrc, buildFormPrc, buildDbPrc, buildFieldPrc, buildLauncherPrc, buildPrefsPrc, buildTextPrc, buildPanelPrc, buildClockHackPrc, CLOCKHACK_UI, wrapPrc, prefsVersionInfo, syncPrefsBuild };
