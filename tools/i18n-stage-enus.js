#!/usr/bin/env node
// Stage the English (enUS) initial-app set under i18n/out/enUS/
// (ToDo 599-28).
//
// English and Japanese language packs are embedded in the HTML,
// but their initial-app sets are downloads like every other
// language's: without an enUS/jaJP manifest set, changing the
// language back to English (or to Japanese) left the previous
// language's Launcher/Preferences/System installed, because the
// base download catalog carries none of them (user report
// 2026-12-28). jaJP is staged from the provided localized PRCs;
// enUS is staged here from the bundleApp originals.
//
// The downloaded en pack carries Unicode strings (the register
// path converts layer A to Palm Latin bytes); the embedded en
// pack in i18n/packs.js is already in byte-string form and
// cannot be reused as the download file. Strings come from
// i18n/catalog.json, the same source as the embedded pack.
//
//   node tools/i18n-stage-enus.js
// then place i18n/out/enUS/ at https://tatsushi.com/parmos/apps/enUS/
// together with the other locale sets (599-13).
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'i18n/out/enUS');
fs.mkdirSync(OUT, { recursive: true });

const FILES = [
  ['AddressBook.prc', 'Address2.prc'],
  ['Datebook.prc', 'Date2.prc'],
  ['ToDo.prc', 'ToDo2.prc'],
  ['MemoPad.prc', 'Memo2.prc'],
  ['Preferences.prc', 'Preferences.prc'],
  ['Launcher.prc', 'Launcher.prc'],
  ['System.prc', 'System.prc'],
];
for (const [src, dst] of FILES) {
  const bytes = fs.readFileSync(path.join(ROOT, 'bundleApp', src));
  fs.writeFileSync(path.join(OUT, dst), bytes);
  console.log('staged ' + dst + ' (' + bytes.length + ' bytes)');
}

const catalog = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'i18n/catalog.json'), 'utf8'));
const strings = {};
for (const entry of catalog.entries) strings[entry.id] = entry.en;
const pack = {
  format: 'parmos-i18n-pack/1',
  locale: 'enUS',
  lang: 'en',
  packVersion: 4, // ToDo 651/652: hard-key assignment strings added
  parmOs: { minInternal: null, maxInternal: null },
  localeRef: { language: 0, country: 23, encoding: 3 },
  keyboard: null,
  translationNotice: null,
  strings,
};
fs.writeFileSync(path.join(OUT, 'en.pack.json'),
  JSON.stringify(pack, null, 2) + '\n');
console.log('staged en.pack.json (' + Object.keys(strings).length +
  ' strings, Unicode form)');

execFileSync(process.execPath,
  [path.join(__dirname, 'i18n-manifest.js'), 'build', '--locale', 'enUS'],
  { stdio: 'inherit' });
execFileSync(process.execPath,
  [path.join(__dirname, 'i18n-manifest.js'), 'verify', '--locale', 'enUS'],
  { stdio: 'inherit' });
