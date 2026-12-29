'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * ToDo 434/435/437 size batch (2026-12-20):
 *  434 script comments stripped from the final build only
 *      (string/template/regex literals verbatim, HTML/CSS
 *      comments stay, no whitespace compression);
 *  435 font.js (firmware 5x7 font) no longer embedded;
 *  437 Japanese font + bundled apps gzip-packed, unpacked
 *      behind the "Parm OS booting...." screen
 *      (DecompressionStream, synchronous inflate fallback).
 */
const fs = require('fs');
const zlib = require('zlib');
const vm = require('vm');
const BASE = __dirname + '/../';
const { stripJsComments } = require(BASE + 'tools/strip-js-comments.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// ---- 434: tokenizer ----
check('line comment removed, string kept',
  stripJsComments('const a = "//x"; // gone\nconst b = 1;') ===
  'const a = "//x";  \nconst b = 1;');
check('block comment in regex kept',
  stripJsComments('const r = /\\/\\*x\\//g; /* gone */') ===
  'const r = /\\/\\*x\\//g;  ');
check('division is not a regex/comment',
  stripJsComments('let q = a / b / c; // gone') === 'let q = a / b / c;  ');
check('regex after return kept',
  stripJsComments('return /re/.test(s); /* gone */') === 'return /re/.test(s);  ');
check('template literal kept, interpolation comment removed',
  stripJsComments('const t = `a${1 /* c */ + 2}b // not comment`;') ===
  'const t = `a${1   + 2}b // not comment`;');
check('multi-line block comment keeps a newline (ASI safety)',
  stripJsComments('let x = 1; /* a\nb */ let y = 2;') ===
  'let x = 1; \n let y = 2;');
for (const f of ['cpu68k.js', 'parmfont.js', 'parmos.js', 'prcloader.js']) {
  const src = fs.readFileSync(BASE + f, 'utf8');
  const stripped = stripJsComments(src);
  let ok = true;
  try { new vm.Script(stripped, { filename: f }); } catch (e) { ok = false; }
  check(f + ' stripped compiles and is smaller', ok && stripped.length < src.length,
    src.length + ' -> ' + stripped.length);
  check(f + ' stripping is idempotent', stripJsComments(stripped) === stripped);
}

// ---- built page ----
const html = fs.readFileSync(BASE + 'index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
check('boot screen present', html.includes('id="boot-screen" data-i18n="host.boot.starting">Parm OS booting....'));
check('435: firmware font not embedded',
  !html.includes('buildFont') && !html.includes('__FONT__'));
check('434: known script comments absent from build',
  !html.includes('clean-room Motorola 68000 CPU interpreter') &&
  !html.includes('No firmware runtime mode'));
check('434: HTML comments stay (user decision)',
  html.includes('<!-- ToDo 226:'));
let compileOk = true;
try {
  for (const s of scripts) new vm.Script(s);
  new vm.Script(scripts.join('\n'));
} catch (e) { compileOk = false; }
check('all script blocks compile, alone and together', compileOk,
  scripts.length + ' blocks');

// ---- 437: payloads round-trip ----
function payloadFrom(scriptText, varName) {
  const m = scriptText.match(new RegExp(varName + ' = "([A-Za-z0-9+/=]+)"'));
  if (!m) return null;
  const raw = zlib.gunzipSync(Buffer.from(m[1], 'base64'));
  const nl = raw.indexOf(10);
  return { meta: JSON.parse(raw.slice(0, nl).toString('utf8')), body: raw.slice(nl + 1), b64len: m[1].length };
}
const joined = scripts.join('\n');
const fontPayload = payloadFrom(joined, 'JP_FONT_GZ_B64');
check('jpfont payload present', !!fontPayload);
if (fontPayload) {
  const { JP_FONT_DATA } = require(BASE + 'jpfont.js');
  let off = 0, allSame = true;
  for (const set of fontPayload.meta.sets) {
    const orig = Buffer.from(JP_FONT_DATA[set[0]].glyphsB64, 'base64');
    const got = fontPayload.body.slice(off, off + set[5]);
    if (!orig.equals(got)) allSame = false;
    off += set[5];
  }
  check('jpfont glyph bytes identical after gzip round-trip', allSame && off === fontPayload.body.length);
  check('jpfont payload smaller than jpfont.js',
    fontPayload.b64len < fs.statSync(BASE + 'jpfont.js').size,
    fontPayload.b64len + ' bytes');
}
const appsPayload = payloadFrom(joined, 'EMBEDDED_APPS_GZ_B64');
check('apps payload present', !!appsPayload);
if (appsPayload) {
  // ToDo 495/604/648: eight initial apps in the download catalog
  // (no bytes); four apps remain embedded.
  check('4 bundled apps in payload', appsPayload.meta.apps.length === 4,
    appsPayload.meta.apps.map((a) => a[0]).join(', '));
  check('8 initial apps in catalog metadata',
    Array.isArray(appsPayload.meta.remote) &&
    appsPayload.meta.remote.length === 8,
    JSON.stringify(appsPayload.meta.remote));
  let off = 0, total = 0;
  for (const app of appsPayload.meta.apps) { off += app[1]; total += app[1]; }
  check('apps payload body length matches metadata', off === appsPayload.body.length);
  check('apps payload smaller than base64 JSON form',
    appsPayload.b64len < Math.ceil(total / 3) * 4, appsPayload.b64len + ' bytes');
}

// ---- 437: synchronous inflate fallback matches zlib ----
const inflateSrc = (() => {
  const tpl = fs.readFileSync(BASE + 'template.html', 'utf8');
  const start = tpl.indexOf('function inflateGzip');
  const end = tpl.indexOf('function hasDecompressionStream');
  return tpl.slice(start, end);
})();
const inflateGzip = new Function(inflateSrc + '; return inflateGzip;')();
for (const [label, data] of [
  ['empty', Buffer.alloc(0)],
  ['small text', Buffer.from('Parm OS booting....\n'.repeat(50))],
  ['random-ish', Buffer.from(Array.from({ length: 100000 }, (_, i) => (i * 2654435761 >>> 13) & 0xFF))],
  ['jpfont glyphs', Buffer.from(require(BASE + 'jpfont.js').JP_FONT_DATA.shinonome.glyphsB64, 'base64')],
]) {
  const gz = zlib.gzipSync(data, { level: 9 });
  const got = Buffer.from(inflateGzip(new Uint8Array(gz)));
  check('inflate fallback round-trip: ' + label, got.equals(data), data.length + ' bytes');
}
let threw = false;
try { inflateGzip(new Uint8Array([1, 2, 3])); } catch (e) { threw = true; }
check('inflate fallback rejects non-gzip input', threw);

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
