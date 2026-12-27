'use strict';
/* build.js — produce index.html (firmware is a test fixture only) */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const vm = require('vm');
// The Latin system fonts' source of truth is the editable BDF text
// under fonts/ (parmfont-900*.bdf, 0/1-row format); parmfont.js is a
// build product, regenerated from them here on every build — the
// text sources are the source of truth, not binaries.
const { buildFonts } = require('./tools/build-fonts.js');
buildFonts();
// ToDo 434 (user instruction 2026-12-20): script comments are
// stripped from the final build only; sources keep theirs. No
// whitespace compression (user decision, same day).
const { stripJsComments } = require('./tools/strip-js-comments.js');

const dir = __dirname;
const byteLen = (s) => Buffer.byteLength(s, 'utf8');

const cpuJs = fs.readFileSync(path.join(dir, 'cpu68k.js'), 'utf8');
// ToDo 435: font.js (the firmware 5x7 font) is no longer embedded;
// the file stays for the firmware test fixture only.
const parmFontJs = fs.readFileSync(path.join(dir, 'parmfont.js'), 'utf8');
const jpFontJs = fs.readFileSync(path.join(dir, 'jpfont.js'), 'utf8');
const palmJs = fs.readFileSync(path.join(dir, 'parmos.js'), 'utf8');
const prcJs = fs.readFileSync(path.join(dir, 'prcloader.js'), 'utf8');
const { syncPrefsBuild } = require('./testapp/make-prc.js');
// ToDo 387: the old __SAMPLEPRC_B64__ placeholder no longer
// exists in template.html; its generation was dead work.
// The Prefs app carries the Parm OS version + build date/time in
// its Version panel (ToDo 81): regenerate Preferences.prc with THIS
// build's stamp (and its prefs-version.json record) before the
// embed loop reads it, so the shipped panel always names the very
// build it ships in.
const prefsSync = syncPrefsBuild();
console.log('prefs build: Parm OS ' + prefsSync.info.version + ' (built ' + prefsSync.info.buildStamp + '), Preferences.prc ' + prefsSync.prc.length + ' bytes');
// Bundled apps (user instructions 2026-12-21): every .prc/.pdb
// in bundleApp/ is included at build time by directory scan
// (tools/bundle-apps.js), never by individual enumeration. The
// eleven pre-scan apps keep their historical registration order
// and later additions append in file-name order (the 「両立案」
// decision; a bundled .pdb is installed on the device at boot).
// System.prc is discovered by the same scan and routed to the
// system-resources embedding below; the rest form the
// embedded-apps payload. The embedded System.prc contains only
// the resources actually used (§4-96); NotIncludedResources.json
// lists the ones not included ("<type> <id>" -> {name, buttons,
// default, labels}) so the OS layer can log requests for them
// and show a placeholder for alerts not included (REMOVED_SYS_RES).
const { collectBundleApps } = require('./tools/bundle-apps.js');
const bundle = collectBundleApps(path.join(dir, 'bundleApp'));
const systemPrcB64 = bundle.system.bytes.toString('base64');
console.log('system resources: ' + bundle.system.bytes.length + ' bytes (bundleApp/System.prc)');
const removedSysResPath = path.join(dir, 'testapp/real/NotIncludedResources.json');
const removedSysRes = fs.existsSync(removedSysResPath) ? JSON.parse(fs.readFileSync(removedSysResPath, 'utf8')) : {};
console.log('removed system resources: ' + Object.keys(removedSysRes).length + ' entries');
const appsList = bundle.entries;
for (const a of appsList) {
  console.log('embedded ' + a.kind + ': ' + a.displayName + ' (bundleApp/' + a.file + ', ' + a.bytes.length + ' bytes)');
}
for (const a of bundle.remote) {
  // ToDo 97-2: the catalog comes from tools/remote-apps.json;
  // the real file may be absent (public repository).
  console.log('initial app (not embedded, ToDo 495/604): ' + a.displayName +
    ' (download ' + a.file + ', ' + a.size + ' bytes)');
}
console.log('bundleApp: ' + bundle.files.length + ' files present, all accounted for (' +
  bundle.apps.length + ' embedded apps + ' + bundle.pdbs.length +
  ' pdb + System.prc) + ' + bundle.remote.length +
  ' initial download apps from tools/remote-apps.json');
// ToDo 437: gzip-packed boot payloads. Format: one line of JSON
// metadata, a newline, then the raw parts concatenated in metadata
// order; gzip level 9, base64-embedded. The page unpacks them
// behind the boot screen (DecompressionStream, with a synchronous
// inflate fallback in template.html).
function gzPayload(meta, buffers) {
  const raw = Buffer.concat([Buffer.from(JSON.stringify(meta) + '\n', 'utf8'), ...buffers]);
  return zlib.gzipSync(raw, { level: 9 }).toString('base64');
}
const { JP_FONT_DATA } = require('./jpfont.js');
const jpSets = [];
const jpBuffers = [];
for (const [name, set] of Object.entries(JP_FONT_DATA)) {
  const raw = Buffer.from(set.glyphsB64, 'base64');
  jpSets.push([name, set.w, set.h, set.ascent, set.rowBytes, raw.length]);
  jpBuffers.push(raw);
}
const jpFontGzB64 = gzPayload({ sets: jpSets }, jpBuffers);
const appsGzB64 = gzPayload(
  { apps: appsList.map((a) => [a.label, a.bytes.length, a.kind]),
    // ToDo 495/604: initial-app catalog (no bytes): the page
    // offers these for download from the placed initial-app
    // directory at startup and
    // again from the post-startup reinstall menu item.
    remote: bundle.remote.map((a) =>
      [a.file, a.displayName, a.size, a.type, a.creator]) },
  appsList.map((a) => a.bytes));
// Size accounting per measure (ToDo 434/435/437), against the
// previous embedding forms.
const appsObjB64Json = JSON.stringify(Object.fromEntries(
  appsList.map((a) => [a.file, a.bytes.toString('base64')])));
console.log('gzip jpfont: ' + jpFontGzB64.length + ' bytes (was jpfont.js ' + byteLen(jpFontJs) + ')');
console.log('gzip apps: ' + appsGzB64.length + ' bytes (was base64 JSON ' + appsObjB64Json.length + ')');

const template = fs.readFileSync(path.join(dir, 'template.html'), 'utf8');
// ToDo 387: one placeholder table drives substitution AND the
// leftover check (the two lists used to be maintained apart,
// and the check named a '__FONT__' placeholder that no longer
// exists). Each placeholder must occur exactly once in the
// template and none may survive into the output.
const PLACEHOLDERS = [
  ['/*__CPU68K__*/', cpuJs],
  ['/*__PARMFONT__*/', parmFontJs],
  ['__JPFONT_GZ_B64__', jpFontGzB64],
  ['/*__PARMOS__*/', palmJs],
  ['/*__PRCLOADER__*/', prcJs],
  ['__EMBEDDED_APPS_GZ_B64__', appsGzB64],
  ['"__SYSTEMPRC_B64__"', JSON.stringify(systemPrcB64)],
  ['"__REMOVED_SYS_RES_JSON__"', JSON.stringify(removedSysRes)],
];
let html = template;
for (const [ph, value] of PLACEHOLDERS) {
  const count = html.split(ph).length - 1;
  if (count !== 1) throw new Error('placeholder ' + ph + ' occurs ' + count + ' times in template.html');
  html = html.replace(ph, () => value);
}
for (const [ph] of PLACEHOLDERS) {
  const bare = ph.replace(/^\/|\*\/$/g, '').replace(/"/g, '');
  if (html.includes(bare)) throw new Error('placeholder left in output: ' + ph);
}
// ToDo 434: strip comments from every script block in the final
// page (HTML/CSS comments stay: user decision 2026-12-20). The
// tokenizer copies string/template/regex literals verbatim.
let scriptBefore = 0, scriptAfter = 0;
const scriptBlocks = [];
html = html.replace(/<script>([\s\S]*?)<\/script>/g, (m, body) => {
  const stripped = stripJsComments(body);
  scriptBefore += byteLen(body);
  scriptAfter += byteLen(stripped);
  scriptBlocks.push(stripped);
  return '<script>' + stripped + '</script>';
});
console.log('script comments stripped: ' + scriptBefore + ' -> ' + scriptAfter +
  ' bytes (saved ' + (scriptBefore - scriptAfter) + ')');
// Compile check: each block alone and all blocks together (page
// classic scripts share one global lexical scope).
for (const [idx, body] of scriptBlocks.entries()) {
  new vm.Script(body, { filename: 'index.html script ' + idx });
}
new vm.Script(scriptBlocks.join('\n'), { filename: 'index.html all scripts' });
console.log('script compile check: ' + scriptBlocks.length + ' blocks OK');
fs.writeFileSync(path.join(dir, 'index.html'), html);
console.log('index.html: ' + byteLen(html) + ' bytes');
