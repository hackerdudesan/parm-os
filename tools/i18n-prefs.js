'use strict';
/*
 * ToDo 599-27: regenerate a localized Preferences.prc on the
 * 599-25 scheme (language list read from the OS at panel open).
 *
 * The localized Prefs binaries were provided per language with
 * the old scheme baked in (FWDLANG/REVLANG tables and a fixed
 * language popup). Regeneration keeps every provided byte that
 * carries translation -- all four tFRM resources verbatim except
 * the two spots below, the icons, the category names and the
 * Licences text from the provided code resource -- and rebuilds
 * only the code resource from the current testapp/prefs.asm, so
 * the panel builds its language popup from 'Parm' feature 4
 * like the bundled Prefs. No new translation is made here; if a
 * provided string is missing the build fails instead of guessing.
 *
 * The two tFRM spots rewritten:
 *   - form 2000 object 6 (language list): the baked fallback
 *     items become the current LANG_TABLE names, and the list
 *     height grows to show them all (the provided forms carry
 *     a 3-row height from when three languages existed;
 *     ToDo 599-29). They are only the fallback shown if the
 *     OS list feature is absent; prefs.asm replaces the items
 *     and re-sizes the popup at panel open (599-25/599-29).
 *   - form 3000 objects 5/7 (version / build stamp labels):
 *     refreshed to the current build, like the bundled Prefs.
 * The Licences text is carried over as provided (the LLM
 * disclosure stays only in the language pack and the bundled
 * Prefs, per the user's 2026-12-27 decision).
 *
 * Usage:
 *   node tools/i18n-prefs.js build --locale deDE
 *   node tools/i18n-prefs.js all
 * Input and output default to i18n/out/<locale>/Preferences.prc
 * (read fully before writing, so in-place regeneration is safe).
 */
const fs = require('fs');
const path = require('path');
const { assembleWithSymbols } = require('../asm68k');
const { APP_BASE } = require('../prcloader');
const { wrapPrc, prefsVersionInfo } = require('../testapp/make-prc.js');
const { LANG_TABLE } = require('../parmos.js');
const ROOT = path.join(__dirname, '..');
const LOCALES = ['deDE', 'frFR', 'itIT', 'esES', 'jaJP'];

function parsePrc(bytes) {
  const b = Buffer.from(bytes);
  const name = b.toString('latin1', 0, 32).replace(/\0.*$/, '');
  const type = b.toString('latin1', 0x3C, 0x40);
  const creator = b.toString('latin1', 0x40, 0x44);
  const version = b.readUInt16BE(0x22);
  const n = b.readUInt16BE(0x4C);
  const resources = [];
  for (let i = 0; i < n; i++) {
    const o = 78 + i * 10;
    const rtype = b.toString('latin1', o, o + 4);
    const id = b.readUInt16BE(o + 4);
    const off = b.readUInt32BE(o + 6);
    const end = i + 1 < n ? b.readUInt32BE(78 + (i + 1) * 10 + 6) : b.length;
    resources.push({ type: rtype, id, data: Buffer.from(b.subarray(off, end)) });
  }
  return { name, type, creator, version, resources };
}

function resource(prc, type, id) {
  const r = prc.resources.find(q => q.type === type && q.id === id);
  if (!r) throw new Error('missing resource ' + type + '#' + id);
  return r.data;
}

// tFRM object directory: 68-byte header, then 6-byte entries
// (type, pad, offset). Object data runs to the next offset.
function formObjects(form) {
  const n = form.readUInt16BE(62);
  const objs = [];
  for (let i = 0; i < n; i++) {
    const e = 68 + 6 * i;
    const off = form.readUInt32BE(e + 2);
    const end = i + 1 < n ? form.readUInt32BE(68 + 6 * (i + 1) + 2) : form.length;
    objs.push({ type: form[e], data: Buffer.from(form.subarray(off, end)) });
  }
  return objs;
}

function assembleForm(formId, objs) {
  const n = objs.length;
  const headerLen = 68 + 6 * n;
  const offsets = [];
  let pos = headerLen;
  for (const o of objs) { offsets.push(pos); pos += o.data.length; if (pos & 1) pos++; }
  const out = Buffer.alloc(pos);
  out.writeUInt16BE(160, 14); out.writeUInt16BE(160, 16);
  out.writeUInt16BE(formId, 40);
  out.writeUInt16BE(1099, 56); // defaultButtonId (Done), as make-prc
  out.writeUInt16BE(n, 62);
  objs.forEach((o, i) => {
    const e = 68 + 6 * i;
    out[e] = o.type;
    out.writeUInt32BE(offsets[i], e + 2);
    o.data.copy(out, offsets[i]);
  });
  return out;
}

// Fixed header length before the trailing C string(s), per
// object type, mirroring testapp/make-prc.js prefsFormKit.
const OBJ_HEADER = { 9: 12, 1: 18, 8: 14, 2: 32 };

function objectStrings(obj) {
  const hl = OBJ_HEADER[obj.type];
  if (hl === undefined) throw new Error('no string layout for object type ' + obj.type);
  let tail = obj.data.subarray(hl);
  if (obj.type === 2) {
    const count = obj.data.readUInt16BE(16);
    tail = obj.data.subarray(hl + 4 * count);
  }
  const strs = [];
  let cur = [];
  for (const c of tail) {
    if (c === 0) { strs.push(Buffer.from(cur)); cur = []; }
    else cur.push(c);
  }
  if (cur.length) throw new Error('unterminated string in form object');
  // A trailing pad byte reads as one extra empty string; the
  // list count is authoritative, other objects hold one string.
  if (obj.type === 2) return strs.slice(0, obj.data.readUInt16BE(16));
  while (strs.length > 1 && strs[strs.length - 1].length === 0) strs.pop();
  return strs;
}

function replaceObjectStrings(obj, strings) {
  const hl = OBJ_HEADER[obj.type];
  if (hl === undefined) throw new Error('no string layout for object type ' + obj.type);
  const head = Buffer.from(obj.data.subarray(0, hl));
  const parts = [head];
  if (obj.type === 2) {
    head.writeUInt16BE(strings.length, 16);
    parts.push(Buffer.alloc(4 * strings.length));
  }
  for (const s of strings) {
    parts.push(Buffer.isBuffer(s) ? s : Buffer.from(s, 'latin1'));
    parts.push(Buffer.from([0]));
  }
  return { type: obj.type, data: Buffer.concat(parts) };
}

function dcBytes(buf) {
  const lines = [];
  for (let i = 0; i < buf.length; i += 16) {
    lines.push('        .dc.b   ' +
      [...buf.subarray(i, i + 16)].join(', '));
  }
  return lines.join('\n');
}

// Rebuild the code resource from the current prefs.asm with the
// provided category names and Licences text substituted in.
function buildLocalizedCode(provided) {
  const form1000 = formObjects(resource(provided, 'tFRM', 1000));
  const categories = objectStrings(form1000[1]);
  if (categories.length !== 4) {
    throw new Error('expected 4 category names, got ' + categories.length);
  }
  const code = resource(provided, 'code', 1);
  const licAt = code.indexOf(Buffer.from('Misaki Gothic', 'latin1'));
  if (licAt < 0 || code[code.length - 1] !== 0) {
    throw new Error('Licences text not found in provided code resource');
  }
  const licText = code.subarray(licAt);
  let src = fs.readFileSync(path.join(ROOT, 'testapp', 'prefs.asm'), 'utf8');
  categories.forEach((cat, i) => {
    const re = new RegExp('^CAT' + i + ':.*$', 'm');
    if (!re.test(src)) throw new Error('CAT' + i + ' not found in prefs.asm');
    src = src.replace(re, 'CAT' + i + ':\n' + dcBytes(Buffer.concat([cat, Buffer.from([0])])));
  });
  const licMark = src.indexOf('\nLIC_TEXT:');
  if (licMark < 0) throw new Error('LIC_TEXT not found in prefs.asm');
  src = src.slice(0, licMark + 1) + 'LIC_TEXT:\n' + dcBytes(licText) + '\n';
  const { bytes, symbols } = assembleWithSymbols(src);
  if (symbols.get('PilotMain') !== APP_BASE) {
    throw new Error('prefs.asm: PilotMain is not at the load base');
  }
  return { code: bytes.slice(APP_BASE), categories, licText };
}

function buildLocalizedPrefs(providedBytes, info) {
  const provided = parsePrc(providedBytes);
  if (provided.name !== 'Prefs' || provided.type !== 'appl' ||
      provided.creator !== 'pref') {
    throw new Error('not a Prefs PRC: ' + provided.name + '/' +
      provided.type + '/' + provided.creator);
  }
  const vi = info && info.version ? info : prefsVersionInfo();
  const { code } = buildLocalizedCode(provided);

  const form2000 = formObjects(resource(provided, 'tFRM', 2000));
  form2000[6] = replaceObjectStrings(form2000[6],
    LANG_TABLE.map(e => e.name));
  // List bounds height @8: one 11px row per fallback item,
  // capped at 12 rows so the popup (y=18) stays on screen.
  form2000[6].data.writeUInt16BE(
    Math.min(LANG_TABLE.length, 12) * 11, 8);
  const form3000 = formObjects(resource(provided, 'tFRM', 3000));
  form3000[5] = replaceObjectStrings(form3000[5], [vi.version]);
  form3000[7] = replaceObjectStrings(form3000[7], [vi.buildStamp]);

  const prc = wrapPrc('Prefs', 'pref', [
    { type: 'code', id: 0, data: resource(provided, 'code', 0) },
    { type: 'code', id: 1, data: code },
    { type: 'tFRM', id: 1000, data: resource(provided, 'tFRM', 1000) },
    { type: 'tFRM', id: 2000, data: assembleForm(2000, form2000) },
    { type: 'tFRM', id: 3000, data: assembleForm(3000, form3000) },
    { type: 'tFRM', id: 4000, data: resource(provided, 'tFRM', 4000) },
    { type: 'tAIB', id: 1000, data: resource(provided, 'tAIB', 1000) },
    { type: 'tAIB', id: 1001, data: resource(provided, 'tAIB', 1001) },
  ]);
  return { prc: Buffer.from(prc), info: vi };
}

function buildLocale(locale, inFile, outFile) {
  const dir = path.join(ROOT, 'i18n', 'out', locale);
  const src = inFile || path.join(dir, 'Preferences.prc');
  const dst = outFile || path.join(dir, 'Preferences.prc');
  const provided = fs.readFileSync(src);
  const { prc, info } = buildLocalizedPrefs(provided);
  fs.writeFileSync(dst, prc);
  return { locale, src, dst, before: provided.length, after: prc.length, info };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };
  try {
    if (args[0] === 'build' && opt('--locale')) {
      const r = buildLocale(opt('--locale'), opt('--in'), opt('--out'));
      console.log(r.locale + ': ' + r.before + ' -> ' + r.after +
        ' bytes, Prefs ' + r.info.version + ' (' + r.info.buildStamp + ')');
    } else if (args[0] === 'all') {
      for (const locale of LOCALES) {
        const r = buildLocale(locale);
        console.log(r.locale + ': ' + r.before + ' -> ' + r.after +
          ' bytes, Prefs ' + r.info.version + ' (' + r.info.buildStamp + ')');
      }
    } else {
      console.error('usage: i18n-prefs.js build --locale deDE [--in F] [--out F] | all');
      process.exit(2);
    }
  } catch (e) {
    console.error('i18n-prefs: ' + e.message);
    process.exit(1);
  }
}

module.exports = {
  LOCALES, parsePrc, resource, formObjects, objectStrings,
  buildLocalizedPrefs, buildLocale,
};
