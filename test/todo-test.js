'use strict';
// Parm OS ToDo-numbered integrated regression test (2026-12-12,
// user order: "ToDoのテストもまとめて").
//
// The 13 former ToDo-numbered test files (test/todo*-test.js,
// including todo-record-size) are consolidated into this single
// regression entry. Each former file now lives beside this one
// as a *.suite.js file (so the runner's test/*-test.js glob no
// longer picks it up individually) and is executed here,
// unchanged, as a child process in sequence. Running each suite
// in its own process keeps the exact checks and the state
// isolation the separate files had; no check was dropped or
// rewritten in the consolidation. (todo202-launcher-enum-cap
// was already consolidated into launcher-flow-test.js.)
//
// Suite coverage, in run order:
//  1. todo-record-size.suite.js — ToDo 123: Todo2 DB integrity
//     error from field-region resize.
//  2. todo190-traps.suite.js — ToDo 190: eight monkey-surfaced
//     traps (MemPtrDataStorage, ExgDBRead, WinModal, SndPlaySmf,
//     ...).
//  3. todo196-197-traps-heap.suite.js — ToDo 196/197: traps and
//     dynamic-heap exhaustion from the 1M monkey run.
//  4. todo198-prefs-db.suite.js — ToDo 198: Saved/Unsaved
//     Preferences DBs and appPrefs mirroring (FileZ).
//  5. todo199-wincolors-palette.suite.js — ToDo 199: Star
//     Soldier text color, live display palette conversion.
//  6. todo199b-drawmode-text.suite.js — ToDo 199b: Draw text
//     always paints; only WinPaint honours WinSetDrawMode.
//  7. todo199c-stasol-color.suite.js — ToDo 199c: Star Soldier
//     color .prc, WinRGBToIndex duplicate-color index.
//  8. todo200-frmcloseallforms.suite.js — ToDo 200: ChromaGames
//     exit leak check, FrmCloseAllForms synchronous close.
//  9. todo201-datebook-day-limit.suite.js — ToDo 201: Date2
//     100-appointment day limit, table load-data Err handling.
// 10. todo204-chroma-da-leak.suite.js — ToDo 204: ChromaGames
//     leak after DA launch, SysAppExit cleanup.
// 11. todo205-repeater-menu.suite.js — ToDo 205: repeater must
//     not arm while a menu/overlay is displayed.
// 12. todo206-cmdbar-feedback-repeater.suite.js — ToDo 206:
//     Todo2 record errors via command-bar feedback repeater.
// 13. todo207-code-segment-cells.suite.js — ToDo 207:
//     SysGetOSVersionString fresh buffer; many-segment code
//     placement must not overwrite record cells.
//
// Timing: the 13 suites total ~72s in the 2026-12-12 regression
// log, well under the 180s per-test timeout; no timeout
// override or heavy-phase move is needed.
//
// Exit code: 0 when every suite passes, 77 when every suite
// SKIPs (missing third-party fixture), 1 otherwise.
const { spawnSync } = require('child_process');
const path = require('path');

const SUITES = [
  'todo-record-size.suite.js',
  'todo190-traps.suite.js',
  'todo196-197-traps-heap.suite.js',
  'todo198-prefs-db.suite.js',
  'todo199-wincolors-palette.suite.js',
  'todo199b-drawmode-text.suite.js',
  'todo199c-stasol-color.suite.js',
  'todo200-frmcloseallforms.suite.js',
  'todo201-datebook-day-limit.suite.js',
  'todo204-chroma-da-leak.suite.js',
  'todo205-repeater-menu.suite.js',
  'todo206-cmdbar-feedback-repeater.suite.js',
  'todo207-code-segment-cells.suite.js',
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
console.log(`TODO SUITES pass=${passed} skip=${skipped} fail=${failed.length}` +
  (failed.length ? ' failed=' + failed.join(',') : '') + ` sec=${totalSec}`);
if (failed.length) process.exit(1);
process.exit(passed === 0 && skipped === SUITES.length ? 77 : 0);
