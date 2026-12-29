#!/usr/bin/env node
// Localized PRC generation tool (ToDo 599-10, layer B).
//
// The initial apps (PIM 4 + Prefs + Launcher + System) carry their
// user-visible strings inside PRC resources. Per the 599 spec
// decisions, localized variants are pre-generated offline from a
// translation table kept in the repository, placed on the server
// per locale, and downloaded when the user picks that language.
// Generated PRCs are NOT committed (i18n/out/ is gitignored).
//
//   node tools/i18n-prc.js extract [--out i18n/app-strings.json]
//       Extract every translatable string from the seven source
//       PRCs in bundleApp/ into the translation table, preserving
//       existing translations already recorded in the table.
//   node tools/i18n-prc.js check
//       Verify the table still matches the source PRCs (same IDs,
//       same English originals; version/build stamps excepted),
//       IDs are unique, and every recorded translation encodes in
//       Palm Latin. Exit 1 on drift. Run by build.js. A source PRC
//       that is absent (the public tree excludes the initial-app
//       files, 97-2/599-18) skips only that app's source
//       comparison; the table-internal checks still run, and the
//       skip is reported, never silent.
//   node tools/i18n-prc.js generate --locale deDE [--out DIR]
//       [--translations FILE] [--dummy-prefix STR]
//       Generate the seven localized PRCs into DIR (default
//       i18n/out/<locale>/). Translations come from the table's
//       translations[<lang>] entries, optionally overridden by
//       FILE (JSON object id -> text). --dummy-prefix prepends a
//       marker to every translatable string (test use). A string
//       with no translation keeps the English original.
//   node tools/i18n-prc.js stats
//       Print extraction counts per app and resource type.
//
// Generation invariants (verified on every generate, and again by
// the dedicated test):
//   - database name / type / creator / version are preserved
//     (the whole 78-byte header is copied verbatim);
//   - resources with no translatable strings are byte-identical;
//   - inside a rebuilt resource, only the string bytes (and the
//     offsets that point at strings) change;
//   - a translation that cannot encode in Palm Latin (e.g. Ž,
//     outside the 599-8 repertoire) fails the generation.
//
// Resource formats handled: tAIN / taic (display name), tSTR
// (string), tSTL (string list), tAIS (app-info strings: category
// defaults and, for Address, field labels), Talt (alert template),
// MBAR (menu bar), tFRM (form objects: title / control / label /
// field text and list items). Layouts follow the parsers already
// in parmos.js (_parseFormReal, parseMbarData, parseTaltData),
// which were verified against these same resources.
'use strict';
const fs = require('fs');
const path = require('path');
const { parsePrc } = require('../prcloader.js');
const { PALM_LATIN_SPECIALS, unicodeToPalmLatinByte } =
  require('./latin1-repertoire.js');

const ROOT = path.join(__dirname, '..');
const TABLE_PATH = path.join(ROOT, 'i18n/app-strings.json');

// Source PRC (in bundleApp/) and the file name the localized
// variant is distributed under. PIM names keep the exact case of
// the placed download files (ToDo 610 lesson); Prefs / Launcher /
// System keep their bundle names (placement is 599-13).
const APPS = [
  { key: 'address', src: 'AddressBook.prc', out: 'Address2.prc' },
  { key: 'datebook', src: 'Datebook.prc', out: 'Date2.prc' },
  { key: 'todo', src: 'ToDo.prc', out: 'ToDo2.prc' },
  { key: 'memo', src: 'MemoPad.prc', out: 'Memo2.prc' },
  { key: 'prefs', src: 'Preferences.prc', out: 'Preferences.prc' },
  { key: 'launcher', src: 'Launcher.prc', out: 'Launcher.prc' },
  { key: 'system', src: 'System.prc', out: 'System.prc' },
];
const TARGET_TYPES = ['tAIN', 'taic', 'tSTR', 'tSTL', 'tAIS', 'Talt', 'MBAR', 'tFRM'];

// ---- Palm Latin <-> Unicode ----
const BYTE_TO_UNICODE = {};
for (const [ch, b] of Object.entries(PALM_LATIN_SPECIALS))
  BYTE_TO_UNICODE[b] = ch;
function decodePalmLatin(bytes) {
  let s = '';
  for (const b of bytes) {
    if (b < 0x80 || b >= 0xA0) s += String.fromCharCode(b);
    else if (BYTE_TO_UNICODE[b]) s += BYTE_TO_UNICODE[b];
    else throw new Error('undefined Palm Latin byte 0x' + b.toString(16));
  }
  return s;
}
function encodePalmLatin(text, id) {
  const out = [];
  for (const ch of text) {
    const b = unicodeToPalmLatinByte(ch);
    if (b < 0 || b === 0)
      throw new Error('unencodable character ' + JSON.stringify(ch) +
        ' in translation for ' + id);
    out.push(b);
  }
  return Uint8Array.from(out);
}

// ---- byte helpers ----
const u16 = (d, o) => ((d[o] << 8) | d[o + 1]) >>> 0;
const s16 = (d, o) => { const v = u16(d, o); return v > 0x7FFF ? v - 0x10000 : v; };
const u32 = (d, o) => (((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0);
function cstrBytes(d, o) {
  let e = o;
  while (e < d.length && d[e] !== 0) e++;
  return { bytes: d.subarray(o, e), end: e }; // end = NUL position
}
function concat(parts) {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const NUL = Uint8Array.of(0);

// A slot is one translatable (or classified untranslatable) string
// inside a resource, with enough structure to rebuild the resource
// around a replacement. extractResource returns {slots, rebuild}
// where rebuild(textsBySlotKey) returns the new resource bytes;
// slots carry {slot, en, kind, context...}.
function classify(en) {
  if (en === '') return { translatable: false, reason: 'empty' };
  if (en === '-') return { translatable: false, reason: 'separator' };
  if (/^\d+\.\d+\.\d+$/.test(en) ||
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(en))
    return { translatable: false, reason: 'version-stamp' };
  // UTC offsets stay as-is. Date-format pattern labels
  // (M/D/Y, Month D, Y, ...) ARE translatable: they are display
  // labels for a format enum (selection is by index), and the
  // German pack shows T.M.J / Monat T, J (599-12 screen check).
  if (/^UTC[+-]\d{2}:\d{2}$/.test(en))
    return { translatable: false, reason: 'format-pattern' };
  if (!/[A-Za-zÀ-ÿ]/.test(en))
    return { translatable: false, reason: 'no-letters' };
  return { translatable: true };
}

function slotOf(slot, bytes, kind, extra) {
  const en = decodePalmLatin(bytes);
  return { slot, en, kind, ...classify(en), ...(extra || {}) };
}

// tAIN / taic / tSTR: one NUL-terminated string, optional pad.
function extractWholeString(d, kind) {
  const { bytes, end } = cstrBytes(d, 0);
  const tail = d.subarray(end + 1);
  return {
    slots: [slotOf(kind === 'displayName' ? 'name' : 'text', bytes, kind,
      { maxWidthPx: kind === 'displayName' ? 60 : null })],
    rebuild(texts) {
      const key = kind === 'displayName' ? 'name' : 'text';
      if (!(key in texts)) return d;
      return concat([encodePalmLatin(texts[key], key), NUL, tail]);
    },
  };
}

// tSTL: empty prefix string, u16 count, then the strings.
function extractStringList(d) {
  const prefix = cstrBytes(d, 0);
  let p = prefix.end + 1;
  const count = u16(d, p); p += 2;
  const slots = [];
  const spans = [];
  for (let i = 0; i < count; i++) {
    const { bytes, end } = cstrBytes(d, p);
    slots.push(slotOf('item' + i, bytes, 'stringListItem', { maxWidthPx: null }));
    spans.push({ start: p, end });
    p = end + 1;
  }
  const tail = d.subarray(p);
  return {
    slots,
    rebuild(texts) {
      const parts = [d.subarray(0, spans.length ? spans[0].start : p)];
      spans.forEach((sp, i) => {
        const key = 'item' + i;
        parts.push(key in texts
          ? encodePalmLatin(texts[key], key)
          : d.subarray(sp.start, sp.end));
        parts.push(NUL);
      });
      parts.push(tail);
      return concat(parts);
    },
  };
}

// tAIS: NUL-separated strings with empty slots between (category
// defaults occupy the first slots; Address adds field labels
// after a run of empties). Empty slots are structural: their
// count and position are preserved exactly.
function extractAppInfoStrings(d) {
  const parts = [];
  let p = 0;
  while (p < d.length) {
    const { bytes, end } = cstrBytes(d, p);
    parts.push({ start: p, end, bytes });
    p = end + 1;
  }
  const slots = [];
  parts.forEach((part, i) => {
    if (part.bytes.length === 0) return;
    slots.push(slotOf('str' + i, part.bytes,
      i < 16 ? 'categoryDefault' : 'fieldLabel',
      { maxWidthPx: i < 16 ? 75 : null }));
  });
  return {
    slots,
    rebuild(texts) {
      const out = [];
      parts.forEach((part, i) => {
        const key = 'str' + i;
        out.push(key in texts
          ? encodePalmLatin(texts[key], key)
          : d.subarray(part.start, part.end));
        out.push(NUL);
      });
      // The final part may lack its NUL in the source (resource
      // size cut); concat above adds one, so trim back.
      let bytes = concat(out);
      if (d.length && d[d.length - 1] !== 0)
        bytes = bytes.subarray(0, bytes.length - 1);
      return bytes;
    },
  };
}

// Talt: 8-byte header, then title / message / button strings.
function extractAlert(d) {
  const numButtons = u16(d, 4);
  let p = 8;
  const spans = [];
  const names = ['title', 'message'];
  for (let i = 0; i < numButtons; i++) names.push('button' + i);
  const slots = names.map((name) => {
    const { bytes, end } = cstrBytes(d, p);
    spans.push({ start: p, end });
    p = end + 1;
    return slotOf(name, bytes,
      name === 'title' ? 'alertTitle'
        : name === 'message' ? 'alertMessage' : 'alertButton',
      { maxWidthPx: name === 'message' ? 140 : 120 });
  });
  const tail = d.subarray(p);
  return {
    slots,
    rebuild(texts) {
      const parts = [d.subarray(0, 8)];
      spans.forEach((sp, i) => {
        const key = names[i];
        parts.push(key in texts
          ? encodePalmLatin(texts[key], key)
          : d.subarray(sp.start, sp.end));
        parts.push(NUL);
      });
      parts.push(tail);
      return concat(parts);
    },
  };
}

// MBAR: header + pull-down structs + item records, then a blob of
// NUL-terminated strings (per menu: title, then item strings).
// Item records {u16 id, u8 cmd, u8 0, u32 stringOffset} are found
// with the same heuristic parseMbarData uses; blob strings no
// item references are menu titles. Rebuild rewrites the blob and
// patches every u32 in the pre-blob area that pointed at a blob
// string (item stringOffsets and pull-down title offsets).
function extractMenuBar(d) {
  const blobAt = (s) => {
    if (s <= 0 || s >= d.length) return null;
    const starts = new Map(); let p = s;
    while (p < d.length) {
      const st = p;
      while (p < d.length && d[p] !== 0) p++;
      if (p >= d.length) return null;
      if (p === st) {
        for (let q = p; q < d.length; q++) if (d[q] !== 0) return null;
        return starts;
      }
      starts.set(st, d.subarray(st, p)); p++;
    }
    return starts;
  };
  let best = null;
  for (let start = 28; start + 8 <= d.length; start += 2) {
    const items = []; let o = start;
    while (o + 8 <= d.length) {
      const id = u16(d, o), cmd = d[o + 2], z = d[o + 3], so = u32(d, o + 4);
      if (z !== 0 || so <= o || so >= d.length) break;
      items.push({ recOff: o, id, cmd, strOff: so });
      o += 8;
    }
    if (!items.length) continue;
    const blob = blobAt(o);
    if (!blob || !items.every(it => blob.has(it.strOff))) continue;
    if (!best || items.length > best.items.length)
      best = { items, blob, blobStart: o };
  }
  if (!best) throw new Error('unparseable MBAR resource');
  const itemByOff = new Map(best.items.map(it => [it.strOff, it]));
  const slots = [];
  const blobOrder = [...best.blob.keys()];
  let menu = -1, itemIdx = 0;
  const slotByOff = new Map();
  for (const off of blobOrder) {
    const bytes = best.blob.get(off);
    if (!itemByOff.has(off)) {
      menu++; itemIdx = 0;
      const s = slotOf('menu' + menu + '.title', bytes, 'menuTitle',
        { maxWidthPx: 80 });
      slots.push(s); slotByOff.set(off, s.slot);
    } else {
      const it = itemByOff.get(off);
      const s = slotOf('menu' + menu + '.item' + itemIdx, bytes, 'menuItem',
        { maxWidthPx: 140, itemId: it.id,
          commandKey: it.cmd ? String.fromCharCode(it.cmd) : null });
      slots.push(s); slotByOff.set(off, s.slot);
      itemIdx++;
    }
  }
  return {
    slots,
    rebuild(texts) {
      const head = Uint8Array.from(d.subarray(0, best.blobStart));
      const newOff = new Map();
      const blobParts = [];
      let pos = best.blobStart;
      for (const off of blobOrder) {
        const key = slotByOff.get(off);
        const bytes = key in texts
          ? encodePalmLatin(texts[key], key)
          : best.blob.get(off);
        newOff.set(off, pos);
        blobParts.push(bytes, NUL);
        pos += bytes.length + 1;
      }
      // Patch u32 offsets in the head that pointed at blob strings.
      for (let o = 0; o + 4 <= head.length; o += 2) {
        const v = u32(head, o);
        if (newOff.has(v)) {
          const nv = newOff.get(v);
          head[o] = (nv >>> 24) & 0xFF; head[o + 1] = (nv >>> 16) & 0xFF;
          head[o + 2] = (nv >>> 8) & 0xFF; head[o + 3] = nv & 0xFF;
        }
      }
      return concat([head, ...blobParts]);
    },
  };
}

// tFRM (real format): 68-byte header, 6-byte directory entries
// {u8 type, u8 reserved, u32 objectOffset}, objects tiling to the
// end. Text lives right after each object's fixed struct.
const FORM_TEXT_STRUCT = { 0: 40, 1: 20, 8: 14, 9: 12 }; // field/control/label/title
const FORM_KIND = { 0: 'fieldText', 1: 'control', 8: 'label', 9: 'formTitle' };
function extractForm(d) {
  const numObjects = u16(d, 62);
  if (!numObjects || 68 + 6 * numObjects > d.length)
    throw new Error('unparseable tFRM resource');
  const formW = s16(d, 14);
  const objects = [];
  for (let i = 0; i < numObjects; i++) {
    const e = 68 + 6 * i;
    objects.push({ index: i, type: d[e], off: u32(d, e + 2) });
  }
  objects.forEach((o, i) => {
    o.end = i + 1 < objects.length ? objects[i + 1].off : d.length;
  });
  const slots = [];
  for (const o of objects) {
    o.textSlots = []; // {key, start, end} within the object
    if (o.type in FORM_TEXT_STRUCT) {
      const structSize = FORM_TEXT_STRUCT[o.type];
      if (o.type === 1) {
        const attr = u16(d, o.off + 14), style = d[o.off + 16];
        if ((attr & 0x0040) || style === 6 || style === 7) continue;
      }
      const start = o.off + structSize;
      if (start >= o.end) continue;
      const { bytes, end } = cstrBytes(d, start);
      if (o.type === 0 && bytes.length === 0) continue; // empty field
      const key = 'obj' + o.index + '.text';
      const bounds = o.type === 8
        ? { x: s16(d, o.off + 2), y: s16(d, o.off + 4), w: null }
        : { x: s16(d, o.off + (o.type === 9 ? 0 : 2)),
            y: s16(d, o.off + (o.type === 9 ? 2 : 4)),
            w: s16(d, o.off + (o.type === 9 ? 4 : 6)) };
      const font = o.type === 1 ? d[o.off + 17]
        : o.type === 8 ? d[o.off + 8]
        : o.type === 0 ? d[o.off + 38] : null;
      slots.push(slotOf(key, bytes, FORM_KIND[o.type], {
        objectIndex: o.index,
        objectId: o.type === 9 ? null : u16(d, o.off),
        maxWidthPx: bounds.w !== null && bounds.w > 0
          ? bounds.w
          : Math.max(0, (formW || 160) - bounds.x),
        font,
      }));
      o.textSlots.push({ key, start, end });
    } else if (o.type === 2) { // list
      const n = u16(d, o.off + 16);
      let p = o.off + 32 + n * 4;
      for (let k = 0; k < n; k++) {
        const { bytes, end } = cstrBytes(d, p);
        const key = 'obj' + o.index + '.item' + k;
        slots.push(slotOf(key, bytes, 'listItem', {
          objectIndex: o.index, objectId: u16(d, o.off),
          maxWidthPx: s16(d, o.off + 6), font: d[o.off + 22],
        }));
        o.textSlots.push({ key, start: p, end });
        p = end + 1;
      }
    }
  }
  return {
    slots,
    rebuild(texts) {
      const dirEnd = 68 + 6 * numObjects;
      const head = Uint8Array.from(d.subarray(0, dirEnd));
      const parts = [head];
      let pos = dirEnd;
      for (const o of objects) {
        // Patch this object's directory offset.
        const e = 68 + 6 * o.index + 2;
        head[e] = (pos >>> 24) & 0xFF; head[e + 1] = (pos >>> 16) & 0xFF;
        head[e + 2] = (pos >>> 8) & 0xFF; head[e + 3] = pos & 0xFF;
        let bytes;
        if (!o.textSlots.length) {
          bytes = d.subarray(o.off, o.end);
        } else {
          const segs = [];
          let cur = o.off;
          for (const ts of o.textSlots) {
            segs.push(d.subarray(cur, ts.start));
            segs.push(ts.key in texts
              ? encodePalmLatin(texts[ts.key], ts.key)
              : d.subarray(ts.start, ts.end));
            segs.push(NUL);
            cur = ts.end + 1;
          }
          const tail = d.subarray(cur, o.end);
          // A lone zero tail is even-alignment padding; recompute
          // it. Anything else is structural and preserved.
          if (!(tail.length <= 1 && (tail.length === 0 || tail[0] === 0)))
            segs.push(tail);
          bytes = concat(segs);
          if (bytes.length % 2) bytes = concat([bytes, NUL]);
        }
        parts.push(bytes);
        pos += bytes.length;
      }
      return concat(parts);
    },
  };
}

function extractResource(type, d) {
  switch (type) {
    case 'tAIN': case 'taic': return extractWholeString(d, 'displayName');
    case 'tSTR': return extractWholeString(d, 'string');
    case 'tSTL': return extractStringList(d);
    case 'tAIS': return extractAppInfoStrings(d);
    case 'Talt': return extractAlert(d);
    case 'MBAR': return extractMenuBar(d);
    case 'tFRM': return extractForm(d);
    default: return null;
  }
}

// Extract all entries from the seven source PRCs.
// Returns {entries, perApp: Map key -> {prc, parsed, resources}}
function extractAll(opts) {
  const entries = [];
  const perApp = new Map();
  const missing = [];
  for (const app of APPS) {
    const srcPath = path.join(ROOT, 'bundleApp', app.src);
    if (opts && opts.skipMissing && !fs.existsSync(srcPath)) {
      missing.push(app);
      continue;
    }
    const bytes = new Uint8Array(fs.readFileSync(srcPath));
    const parsed = parsePrc(bytes);
    const resources = [];
    for (const res of parsed.resources) {
      if (!TARGET_TYPES.includes(res.type)) continue;
      const data = parsed.data(res);
      const ex = extractResource(res.type, data);
      resources.push({ res, data, ex });
      for (const s of ex.slots) {
        const { slot, en, kind, translatable, reason, ...ctx } = s;
        entries.push({
          id: 'app.' + app.key + '.' + res.type + '.' + res.id + '.' + slot,
          app: app.key,
          en,
          translatable,
          ...(reason ? { reason } : {}),
          context: {
            resourceType: res.type, resourceId: res.id, kind, ...ctx,
          },
          translations: {},
        });
      }
    }
    perApp.set(app.key, { app, bytes, parsed, resources });
  }
  return { entries, perApp, missing };
}

function loadTable() {
  return JSON.parse(fs.readFileSync(TABLE_PATH, 'utf8'));
}

// Code-embedded string slots (599-12 screen check): a few
// user-visible strings live in code resources, not in the
// translatable resource types. Prefs overwrites its panel
// trigger label from a code table (CAT0..CAT3 in prefs.asm),
// so translating the form resources alone left "Formats" on
// screen in German. Each declared slot is a NUL-terminated
// string that must occur exactly once in the named code
// resource; the translation (taken from the named table entry,
// so no separate translation is recorded) must fit the slot
// and is written in place, NUL-padded. Anything else in the
// code resource stays byte-identical.
const CODE_STRING_SLOTS = [
  { app: 'prefs', type: 'code', id: 1, en: 'Formats',
    fromId: 'app.prefs.tFRM.1000.obj2.text' },
  { app: 'prefs', type: 'code', id: 1, en: 'Language',
    fromId: 'app.prefs.tFRM.2000.obj2.text' },
  { app: 'prefs', type: 'code', id: 1, en: 'System',
    fromId: 'app.prefs.tFRM.3000.obj2.text' },
  { app: 'prefs', type: 'code', id: 1, en: 'Licences',
    fromId: 'app.prefs.tFRM.4000.obj2.text' },
];

function patchCodeStrings(appKey, parsed, outResources, textsById) {
  for (const slot of CODE_STRING_SLOTS) {
    if (slot.app !== appKey) continue;
    const text = textsById[slot.fromId];
    if (text === undefined || text === slot.en) continue;
    const idx = parsed.resources.findIndex(
      r => r.type === slot.type && r.id === slot.id);
    if (idx < 0)
      throw new Error(appKey + ': code slot resource ' +
        slot.type + ' ' + slot.id + ' not found');
    const data = Uint8Array.from(outResources[idx].data);
    const needle = encodePalmLatin(slot.en, slot.fromId);
    const hits = [];
    for (let i = 0; i + needle.length < data.length; i++) {
      if (data[i + needle.length] !== 0) continue;
      if (needle.every((b, k) => data[i + k] === b)) hits.push(i);
    }
    if (hits.length !== 1)
      throw new Error(appKey + ': code string ' +
        JSON.stringify(slot.en) + ' occurs ' + hits.length +
        ' times in ' + slot.type + ' ' + slot.id + ', want 1');
    const enc = encodePalmLatin(text, slot.fromId);
    if (enc.length > needle.length)
      throw new Error(appKey + ': translation ' +
        JSON.stringify(text) + ' (' + enc.length +
        ' bytes) does not fit code slot for ' +
        JSON.stringify(slot.en) + ' (' + needle.length + ' bytes)');
    data.fill(0, hits[0], hits[0] + needle.length);
    data.set(enc, hits[0]);
    outResources[idx] = { res: outResources[idx].res, data, changed: true };
  }
}

// Generate one localized PRC. textsById: id -> translated text
// (only translatable entries; missing = keep English).
function generatePrc(appKey, perApp, textsById) {
  const { app, bytes, parsed, resources } = perApp.get(appKey);
  const targetByRes = new Map(resources.map(r => [r.res, r]));
  const outResources = parsed.resources.map((res) => {
    const target = targetByRes.get(res);
    if (!target) return { res, data: parsed.data(res), changed: false };
    const texts = {};
    for (const s of target.ex.slots) {
      const id = 'app.' + app.key + '.' + res.type + '.' + res.id + '.' + s.slot;
      if (s.translatable && id in textsById) texts[s.slot] = textsById[id];
    }
    if (!Object.keys(texts).length)
      return { res, data: target.data, changed: false };
    return { res, data: target.ex.rebuild(texts), changed: true };
  });
  patchCodeStrings(appKey, parsed, outResources, textsById);
  // Header verbatim (name/type/creator/version preserved), entry
  // list in original order, resource data concatenated after it.
  const head = Uint8Array.from(bytes.subarray(0, 78));
  const dirSize = 78 + parsed.resources.length * 10;
  const dir = new Uint8Array(parsed.resources.length * 10);
  const parts = [head, dir];
  let pos = dirSize;
  outResources.forEach(({ res, data }, i) => {
    const o = i * 10;
    for (let k = 0; k < 4; k++) dir[o + k] = res.type.charCodeAt(k);
    dir[o + 4] = (res.id >>> 8) & 0xFF; dir[o + 5] = res.id & 0xFF;
    dir[o + 6] = (pos >>> 24) & 0xFF; dir[o + 7] = (pos >>> 16) & 0xFF;
    dir[o + 8] = (pos >>> 8) & 0xFF; dir[o + 9] = pos & 0xFF;
    parts.push(data);
    pos += data.length;
  });
  const out = concat(parts);
  verifyGenerated(app, parsed, out, outResources);
  return out;
}

// Structural verification of a generated PRC against its source:
// header fields, resource list, and byte-identity of every
// resource that carried no translated string.
function verifyGenerated(app, srcParsed, outBytes, outResources) {
  const out = parsePrc(outBytes);
  for (const field of ['name', 'type', 'creator', 'version', 'flags'])
    if (out[field] !== srcParsed[field])
      throw new Error(app.key + ': header ' + field + ' changed');
  if (out.resources.length !== srcParsed.resources.length)
    throw new Error(app.key + ': resource count changed');
  out.resources.forEach((res, i) => {
    const src = srcParsed.resources[i];
    if (res.type !== src.type || res.id !== src.id)
      throw new Error(app.key + ': resource list changed at ' + i);
    if (!outResources[i].changed) {
      const a = srcParsed.data(src), b = out.data(res);
      if (a.length !== b.length || a.some((v, k) => v !== b[k]))
        throw new Error(app.key + ': untouched resource ' +
          res.type + ' ' + res.id + ' is not byte-identical');
    }
  });
  return out;
}

function statsLines(entries) {
  const lines = [];
  let total = 0, translatable = 0;
  for (const app of APPS) {
    const mine = entries.filter(e => e.app === app.key);
    const byType = {};
    for (const e of mine) {
      const t = e.context.resourceType;
      byType[t] = byType[t] || { n: 0, tr: 0 };
      byType[t].n++; if (e.translatable) byType[t].tr++;
    }
    const tr = mine.filter(e => e.translatable).length;
    total += mine.length; translatable += tr;
    lines.push(app.key + ': ' + mine.length + ' entries, ' + tr +
      ' translatable (' +
      Object.entries(byType).map(([t, c]) => t + ' ' + c.tr + '/' + c.n).join(', ') +
      ')');
  }
  lines.push('total: ' + total + ' entries, ' + translatable + ' translatable');
  return lines;
}

function main(argv) {
  const cmd = argv[2];
  const arg = (name, dflt) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : dflt;
  };
  if (cmd === 'extract' || cmd === 'stats') {
    const { entries } = extractAll();
    if (cmd === 'stats') { console.log(statsLines(entries).join('\n')); return; }
    // Preserve translations already recorded in the table.
    let old = { entries: [] };
    try { old = loadTable(); } catch (e) { /* first extraction */ }
    const oldById = new Map(old.entries.map(e => [e.id, e]));
    for (const e of entries) {
      const prev = oldById.get(e.id);
      if (prev && prev.translations) e.translations = prev.translations;
    }
    const table = {
      format: 'parmos-i18n-app-strings/1',
      note: 'Layer B (initial-app PRC resources). English is the ' +
        'original. translations[<lang>] = {text, confirmed}. ' +
        'Regenerate with tools/i18n-prc.js extract; generated PRCs ' +
        'are not committed.',
      entries,
      // Table-level provenance recorded by the translation
      // pipeline (599-11) survives re-extraction.
      ...(old.translationProvenance
        ? { translationProvenance: old.translationProvenance } : {}),
    };
    const out = arg('--out', TABLE_PATH);
    fs.writeFileSync(out, JSON.stringify(table, null, 1) + '\n');
    console.log('wrote ' + out);
    console.log(statsLines(entries).join('\n'));
    return;
  }
  if (cmd === 'check') {
    const { entries, missing } = extractAll({ skipMissing: true });
    const missingKeys = new Set(missing.map(a => a.key));
    const table = loadTable();
    const problems = [];
    const seen = new Set();
    for (const e of table.entries) {
      if (seen.has(e.id)) problems.push('duplicate id ' + e.id);
      seen.add(e.id);
      for (const [lang, tr] of Object.entries(e.translations || {})) {
        try { encodePalmLatin(tr.text, e.id); }
        catch (err) { problems.push(lang + ' ' + err.message); }
      }
    }
    const freshById = new Map(entries.map(e => [e.id, e]));
    for (const e of table.entries) {
      if (missingKeys.has(e.app)) continue; // source absent: no drift check
      const fresh = freshById.get(e.id);
      if (!fresh) { problems.push('stale entry ' + e.id); continue; }
      // Version/build stamps change every build; structure only.
      if (e.reason !== 'version-stamp' && e.en !== fresh.en)
        problems.push('en drift ' + e.id + ': ' +
          JSON.stringify(e.en) + ' -> ' + JSON.stringify(fresh.en));
      if (e.translatable !== fresh.translatable)
        problems.push('translatable drift ' + e.id);
    }
    for (const e of entries)
      if (!seen.has(e.id)) problems.push('missing entry ' + e.id);
    if (problems.length) {
      console.error('app-strings check FAILED:\n' + problems.join('\n'));
      process.exit(1);
    }
    console.log('app-strings check OK (' + entries.length +
      ' entries checked' +
      (missing.length
        ? '; source absent, drift check skipped for ' +
          missing.map(a => a.key + ' (' + a.src + ')').join(', ')
        : '') + ')');
    return;
  }
  if (cmd === 'generate') {
    const locale = arg('--locale');
    if (!locale) { console.error('--locale required'); process.exit(2); }
    const lang = locale.slice(0, 2);
    const outDir = arg('--out', path.join(ROOT, 'i18n/out', locale));
    const { entries, perApp } = extractAll();
    const table = loadTable();
    const textsById = {};
    for (const e of table.entries) {
      const tr = e.translations && e.translations[lang];
      if (tr && tr.text !== undefined) textsById[e.id] = tr.text;
    }
    const overrideFile = arg('--translations');
    if (overrideFile)
      Object.assign(textsById,
        JSON.parse(fs.readFileSync(overrideFile, 'utf8')));
    const dummyPrefix = arg('--dummy-prefix');
    if (dummyPrefix !== undefined)
      for (const e of entries)
        if (e.translatable && !(e.id in textsById))
          textsById[e.id] = dummyPrefix + e.en;
    fs.mkdirSync(outDir, { recursive: true });
    for (const app of APPS) {
      const out = generatePrc(app.key, perApp, textsById);
      const dest = path.join(outDir, app.out);
      fs.writeFileSync(dest, out);
      console.log(dest + ' ' + out.length + ' bytes');
    }
    return;
  }
  console.error('usage: i18n-prc.js extract|check|stats|generate --locale deDE');
  process.exit(2);
}

if (require.main === module) main(process.argv);
module.exports = {
  APPS, extractAll, generatePrc, verifyGenerated,
  decodePalmLatin, encodePalmLatin, extractResource,
};
