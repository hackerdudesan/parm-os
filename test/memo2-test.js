'use strict';
// Parm OS Memo2 integrated regression test (2026-12-12, user
// order: "memoもまとめて").
//
// The 5 former Memo-related test files are consolidated into
// this single regression entry. Each former file now lives
// beside this one as a *.suite.js file (so the runner's
// test/*-test.js glob no longer picks it up individually) and
// is executed here, unchanged, as a child process in sequence.
// Running each suite in its own process keeps the exact checks
// and the state isolation the separate files had; no check was
// dropped or rewritten in the consolidation.
//
// Suite coverage, in run order:
//  1. memo-list.suite.js — Memo Pad list rendering (row IDs,
//     seek, scroll bar / scl events, thumb drag).
//  2. memo-edit.suite.js — Edit-form scroll bar and field
//     scrolling for memos longer than the visible lines.
//  3. memo-open-speed.suite.js — list-tap open speed (pen-poll
//     spin parking; no ~1s freeze per tap).
//  4. memo-restore-page.suite.js — page-level state restoration
//     across app switches (appStopEvent on PIM-button switch).
//  5. japanese-memo.suite.js — Japanese (SJIS) memo display in
//     Memo Pad through WinDrawChars / Misaki glyphs.
//
// Exit code: 0 when every suite passes, 77 when every suite
// SKIPs (missing third-party fixture), 1 otherwise.
const { spawnSync } = require('child_process');
const path = require('path');

const SUITES = [
  'memo-list.suite.js',
  'memo-edit.suite.js',
  'memo-open-speed.suite.js',
  'memo-restore-page.suite.js',
  'japanese-memo.suite.js',
];

let passed = 0, skipped = 0;
const failed = [];
const t0 = Date.now();
for (const suite of SUITES) {
  const start = Date.now();
  const r = spawnSync(process.execPath, [path.join(__dirname, suite)], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const sec = Math.round((Date.now() - start) / 1000);
  const status = r.status === 0 ? 'PASS' : r.status === 77 ? 'SKIP' : 'FAIL';
  console.log(`=== ${status} ${suite} sec=${sec} ===`);
  if (r.stdout) process.stdout.write(r.stdout.endsWith('\n') ? r.stdout : r.stdout + '\n');
  if (r.stderr) process.stderr.write(r.stderr.endsWith('\n') ? r.stderr : r.stderr + '\n');
  if (r.error) console.log('spawn error: ' + r.error.message);
  if (status === 'PASS') passed++;
  else if (status === 'SKIP') skipped++;
  else failed.push(suite);
}
const totalSec = Math.round((Date.now() - t0) / 1000);
console.log(`MEMO2 SUITES pass=${passed} skip=${skipped} fail=${failed.length}` +
  (failed.length ? ' failed=' + failed.join(',') : '') + ` sec=${totalSec}`);
if (failed.length) process.exit(1);
process.exit(passed === 0 && skipped === SUITES.length ? 77 : 0);
