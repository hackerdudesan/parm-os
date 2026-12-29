'use strict';
/*
 * ToDo 599-33 (user report 2026-12-28): Japanese app names were
 * garbled in the initial-app reinstall dialog (予定表2, メモ帳2,
 * アドレス2 shown as mojibake). The manifest builder decoded
 * every locale's tAIN display name as Palm Latin; Japanese tAIN
 * bytes are Shift_JIS. prcIdentity must decode by the locale's
 * encoding (LANG_TABLE sjis), and the staged jaJP manifest must
 * carry the real Japanese names.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tool = require('../tools/i18n-manifest.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// Minimal resource PRC carrying one tAIN 1000 with the given
// raw name bytes (the shape prcDisplayName reads).
function prcWithTain(nameBytes) {
  const header = Buffer.alloc(78 + 10);
  header.write('TestDB', 0, 'latin1');
  header.writeUInt16BE(0x0001, 0x20); // dmHdrAttrResDB
  header.write('appl', 0x3C, 'latin1');
  header.write('test', 0x40, 'latin1');
  header.writeUInt16BE(1, 0x4C); // resource count
  header.write('tAIN', 78, 'latin1');
  header.writeUInt16BE(1000, 78 + 4);
  header.writeUInt32BE(78 + 10, 78 + 6);
  return Buffer.concat([header, Buffer.from(nameBytes), Buffer.of(0)]);
}

// 予定表2 in Shift_JIS, Mémo2 in Palm Latin (é = 0xE9).
const sjis = (s) => {
  // Encode via the platform decoder inverse is overkill here;
  // the bytes are pinned from the real jaJP Date2.prc tAIN.
  const table = { '予定表2': [0x97, 0x5C, 0x92, 0xE8, 0x95, 0x5C, 0x32] };
  return table[s];
};
const ja = tool.prcIdentity(prcWithTain(sjis('予定表2')), 'jaJP');
check('jaJP tAIN decodes as Shift_JIS', ja.displayName === '予定表2',
  JSON.stringify(ja.displayName));
const fr = tool.prcIdentity(
  prcWithTain([0x4D, 0xE9, 0x6D, 0x6F, 0x32]), 'frFR');
check('frFR tAIN still decodes as Palm Latin',
  fr.displayName === 'Mémo2', JSON.stringify(fr.displayName));
const en = tool.prcIdentity(
  prcWithTain([...'Date2'].map((c) => c.charCodeAt(0))), 'enUS');
check('enUS tAIN unchanged', en.displayName === 'Date2',
  JSON.stringify(en.displayName));

// The staged Japanese set (gitignored; absent = SKIP, not PASS).
const manifestPath = path.join(ROOT, 'i18n/out/jaJP/manifest.json');
if (!fs.existsSync(manifestPath)) {
  console.log('SKIP jaJP staged manifest (i18n/out/jaJP absent; ' +
    'not counted as pass)');
} else {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const byFile = {};
  for (const f of manifest.files) byFile[f.file] = f.displayName;
  check('jaJP manifest carries real Japanese display names',
    byFile['Address2.prc'] === 'アドレス2' &&
    byFile['Date2.prc'] === '予定表2' &&
    byFile['Memo2.prc'] === 'メモ帳2' &&
    byFile['ToDo2.prc'] === 'ToDo2',
    JSON.stringify(byFile));
  const problems = tool.verifyDir(
    path.join(ROOT, 'i18n/out/jaJP'), manifest);
  check('jaJP directory verifies against its manifest',
    problems.length === 0, problems.join('; '));
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
